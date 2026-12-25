import type { McpServerConfig } from '../server'
import { findClosingBrace, findClosingParen, limitedMatches, lineOfIndex, maskSource, type MaskedSource } from './source-scan'

export type Severity = 'error' | 'warning' | 'info'

export interface Finding {
    rule: string
    package: string
    severity: Severity
    line: number
    code: string
    problem: string
    fix: string
    docs?: string
}

type Report = (index: number, rule: Omit<Finding, 'line' | 'code'>) => void

interface Rule {
    package: keyof McpServerConfig
    check: (source: MaskedSource, report: Report) => void
}

const has = (text: string, pattern: RegExp) => pattern.test(text)

/** Finds each function body passed to apiHandler, or to asyncValidatorHandler, its old name. */
function handlerBlocks({ structure }: MaskedSource) {
    const blocks: { index: number; start: number; end: number; body: string }[] = []
    for (const match of limitedMatches(structure, /\b(?:apiHandler|asyncValidatorHandler)\s*(?:<[^>]{0,200}>)?\s*\(/g)) {
        const open = match.index + match[0].length - 1
        const close = findClosingParen(structure, open)
        if (close === -1) continue
        const args = structure.slice(open + 1, close)
        const arrow = args.indexOf('=>')
        const fn = /\bfunction\b[^{]*\{/.exec(args)
        const brace = arrow !== -1 ? /^\s*\{/.exec(args.slice(arrow + 2)) : fn ? fn : null
        if (!brace) continue
        const braceIndex = arrow !== -1
            ? open + 1 + arrow + 2 + brace[0].length - 1
            : open + 1 + brace.index + brace[0].length - 1
        const end = findClosingBrace(structure, braceIndex)
        if (end === -1) continue
        blocks.push({ index: match.index, start: braceIndex, end, body: structure.slice(braceIndex + 1, end) })
    }
    return blocks
}

const forEachMatch = (text: string, pattern: RegExp, callback: (match: RegExpMatchArray & { index: number }) => void) => {
    for (const match of limitedMatches(text, pattern)) callback(match)
}

const RESPONSE = '@qnx/response'
const ERRORS = '@qnx/errors'
const CLIENT = '@qnx/client'
const WINSTON = '@qnx/winston'
const CRYPTO = '@qnx/crypto'
const LOG = '@qnx/log'

const LEGACY_ROUTE = /\b(?:app|router)\s*\.\s*(?:get|post|put|patch|delete)\s*\(\s*[^,]{1,300},\s*(?:async\s*)?(?:\([^)]{0,100}\bres\b[^)]{0,100}\)|function\s*\([^)]{0,100}\bres\b[^)]{0,100}\))/g

const removedResponseFixes: Record<string, string> = {
    throwInvalidValueApiResponse:
        'Throw InvalidValueError from @qnx/errors: throw new InvalidValueError(message, { key }). It sends the same response.',
    invalidValueApiResponse:
        'Throw InvalidValueError from @qnx/errors, or return errorApiResponse(new InvalidValueError(message, { key })).',
    invalidApiResponse:
        'Throw ValidationError from @qnx/errors with the field errors, or return errorApiResponse(error).',
    serverErrorApiResponse:
        'Throw ServerError from @qnx/errors, or return errorApiResponse(new ServerError(message)).',
    unauthenticateApiResponse: 'Throw UnauthenticatedUserError from @qnx/errors.',
    resourceRoute:
        "Register each route explicitly: router.get('/', apiHandler(list)), router.post(...), and so on.",
    errorFormatter: 'Field errors are a plain { field: string[] } object now; build it directly.',
    setCallback: 'Return a value, or call res yourself, from the apiHandler function.',
    setServerError:
        'Throw ServerError. To log errors, set the onServerError option with setResponseOptions.'
}

export const reviewRules: Rule[] = [
    {
        package: 'response',
        check(source, report) {
            for (const { index, body } of handlerBlocks(source)) {
                // Setting res.locals isn't a response.
                const responds = has(body, /\breturn\b/) || has(body, /\bres\s*\.(?!\s*locals\b)/) || has(body, /\bnext\s*\(/)
                const endsWithThrow = /\bthrow\b[^;]*;?\s*$/.test(body.trim())
                if (!responds && !endsWithThrow) {
                    report(index, {
                        rule: 'handler-returns-nothing',
                        package: RESPONSE,
                        severity: 'info',
                        problem: 'This handler never returns a value, responds or calls next(). With @qnx/response 1.0, a function that takes only req answers 204 No Content with no body, also in app.use(), and one that takes res leaves the request waiting. Before 1.0 it continued to the next handler: a route usually ended in an HTML 404 even though the work was done.',
                        fix: "In middleware, take next and call it. Fine for a DELETE that takes only req. If the client expects a body, return a value, such as initializeApiResponse().setMessage('Done.').",
                        docs: 'get-response-docs { "pattern": "handler-return-values" }'
                    })
                }
            }
        }
    },
    {
        package: 'response',
        check(source, report) {
            for (const { start, body } of handlerBlocks(source)) {
                forEachMatch(body, /\bthrow\s+new\s+(?:Error|TypeError|RangeError|ReferenceError|SyntaxError)\s*\(/g, (match) => {
                    report(start + 1 + match.index, {
                        rule: 'plain-error-reaches-client',
                        package: RESPONSE,
                        severity: 'warning',
                        problem: 'A plain Error thrown here is an unexpected error: the client gets a 500 with the generic serverErrorMessage, never this message.',
                        fix: 'Throw an error from @qnx/errors with the right status and a message that is safe to show, such as NotFoundError, ConflictError or ServerError.',
                        docs: 'get-response-docs { "pattern": "server-error" }'
                    })
                })
            }
        }
    },
    {
        package: 'response',
        check({ structure }, report) {
            forEachMatch(structure, /\b(throwInvalidValueApiResponse|invalidValueApiResponse|invalidApiResponse|serverErrorApiResponse|unauthenticateApiResponse|resourceRoute|errorFormatter)\s*\(|\.\s*(setCallback|setServerError)\s*\(/g, (match) => {
                    const name = match[1] ?? match[2]
                    report(match.index, {
                    rule: 'deprecated-response-helper',
                    package: RESPONSE,
                    severity: 'error',
                    problem: `${name} was removed in @qnx/response 1.0.0.`,
                    fix: removedResponseFixes[name] ?? 'See the 1.0 upgrade guide.',
                    docs: 'get-response-docs { "pattern": "api-reference" }'
                })
            })
        }
    },
    {
        package: 'response',
        check({ noComments }, report) {
            if (has(noComments, /@qnx\/response/) || has(noComments, /\b(?:apiHandler|asyncValidatorHandler)\b/)) {
                forEachMatch(noComments, LEGACY_ROUTE, (match) => {
                    report(match.index, {
                        rule: 'route-without-async-handler',
                        package: RESPONSE,
                        severity: 'info',
                        problem: 'This route handles the response itself in a file that otherwise uses @qnx/response, so its errors and response shape can differ from the others.',
                        fix: 'Pass the source to transform-to-async-handler for line-by-line conversions that keep its status codes.',
                        docs: 'transform-to-async-handler'
                    })
                })
            }
        }
    },
    {
        package: 'errors',
        check({ structure }, report) {
            forEachMatch(structure, /\b(ApiResponseErrorsValue|setErrorCodes|errorCodes)\b/g, (match) => {
                    report(match.index, {
                        rule: 'removed-errors-api',
                        package: ERRORS,
                        severity: 'error',
                        problem: `${match[1]} was removed in @qnx/errors 1.0.0.`,
                        fix:
                            match[1] === 'ApiResponseErrorsValue'
                                ? "Build a plain object of field errors, { email: ['Email is taken.'] }, and pass it to ValidationError or ApiError's errors option."
                                : 'Status codes are fixed per class. For another status, throw ApiError with { status } or a subclass of it.',
                        docs:
                            match[1] === 'ApiResponseErrorsValue'
                                ? 'get-error-class-docs { "errorClass": "ApiResponseErrorsValue" }'
                                : 'get-error-class-docs { "errorClass": "all" }'
                })
            })
        }
    },
    {
        package: 'client',
        check({ structure }, report) {
            forEachMatch(structure, /\bif\s*\(\s*!?\s*[\w$.]+\s*\.\s*getError\s*\(\s*\)\s*\)/g, (match) => {
                report(match.index, {
                    rule: 'client-get-error-check',
                    package: CLIENT,
                    severity: 'error',
                    problem: 'getError() is undefined for an error sent without a message, such as setStatusCode(500) alone, and for a body that is not from @qnx/response, so this check can treat a failure as a success.',
                    fix: 'Decide from the status (res.ok), or from getErrorCode(): every @qnx/response error body has one. Then read the body with ApiSuccessResponse or ApiErrorResponse.',
                    docs: 'get-client-docs { "topic": "handling-responses" }'
                })
            })
        }
    },
    {
        package: 'client',
        check({ structure }, report) {
            forEachMatch(structure, /\bif\s*\(\s*!\s*(?:raw|json|body|result|payload|res|response)\s*\.\s*data\s*\)/g, (match) => {
                report(match.index, {
                    rule: 'client-missing-data-check',
                    package: CLIENT,
                    severity: 'error',
                    problem: 'A message-only success, such as a DELETE responding { message: "Deleted." }, has no data, so this check treats it as a failure.',
                    fix: 'Decide from the status (res.ok), then read the body with ApiSuccessResponse or ApiErrorResponse from @qnx/client: a message-only success has getData() undefined.',
                    docs: 'get-client-docs { "topic": "handling-responses" }'
                })
            })
        }
    },
    {
        package: 'client',
        check({ noComments, structure }, report) {
            forEachMatch(structure, /\bfetch\s*\(/g, (match) => {
                const open = match.index + match[0].length - 1
                const close = findClosingParen(structure, open)
                if (close === -1) return
                const call = noComments.slice(open, close)
                if (has(call, /\bbody\s*:\s*JSON\.stringify/) && !has(call, /content-type/i) && !has(call, /\bheaders\b/)) {
                    report(match.index, {
                        rule: 'fetch-without-content-type',
                        package: CLIENT,
                        severity: 'error',
                        problem: 'This JSON body has no Content-Type header, so express.json() skips it, req.body is undefined, and validation fails with "expected object, received undefined".',
                        fix: "Add headers: { 'Content-Type': 'application/json' }.",
                        docs: 'get-client-docs { "topic": "handling-responses" }'
                    })
                }
            })
        }
    },
    {
        package: 'winston',
        check({ structure }, report) {
            // onServerError: (error, req) => { logger.error(...) }
            forEachMatch(structure, /\bonServerError\s*:\s*(?:async\s*)?(?:\([^()]{0,100}\)|[\w$]+)\s*=>\s*\{?[^{}]{0,300}?\b(?:logger|log)\s*\.\s*error\s*\(/g, (match) => {
                report(match.index, {
                    rule: 'on-server-error-logs-by-hand',
                    package: WINSTON,
                    severity: 'info',
                    problem: 'This writes each unexpected error as its own entry, apart from its request, and repeats what logServerError does.',
                    fix: 'Use setResponseOptions({ onServerError: logServerError }) with app.use(requestLogger): a failed request is then one entry with its request id, status, duration and stack.',
                    docs: 'get-file-logger-docs { "topic": "request-logging" }'
                })
            })
        }
    },
    {
        package: 'winston',
        check({ structure }, report) {
            // catch (err) { logger.error('...', err); throw err }
            forEachMatch(structure, /\bcatch\s*\(\s*([\w$]+)[^)]{0,100}\)\s*\{\s*(?:logger|log)\s*\.\s*error\s*\([^;]{0,300}?\b\1\b[^;]{0,300}?\)\s*;?\s*throw\s+\1\b/g, (match) => {
                report(match.index + match[0].search(/\b(?:logger|log)\s*\./), {
                    rule: 'log-and-rethrow',
                    package: WINSTON,
                    severity: 'warning',
                    problem: 'The error is logged here and again wherever it is caught, such as by @qnx/response, so one failure gives several entries.',
                    fix: 'Rethrow without logging, and log unexpected errors once with onServerError: logServerError. To add details, rethrow a new error with { cause: err }.',
                    docs: 'get-file-logger-docs { "topic": "logging-errors" }'
                })
            })
        }
    },
    {
        package: 'winston',
        check({ structure }, report) {
            forEachMatch(structure, /\blogger\s*\.\s*silly\s*\(/g, (match) => {
                report(match.index, {
                    rule: 'silly-never-written',
                    package: WINSTON,
                    severity: 'warning',
                    problem: 'The default level is debug in development and info in production, so this entry is written only when LOG_LEVEL or configureLogger sets the level to silly.',
                    fix: 'Use logger.debug, which is written in development.',
                    docs: 'get-file-logger-docs { "topic": "levels" }'
                })
            })
        }
    },
    {
        package: 'crypto',
        check({ noComments, structure }, report) {
            // Worked out once: doing this per call would make the rule quadratic on a crafted file.
            const symmetricKeys = new Set([...limitedMatches(noComments, /\b([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?toSymmetricSecret\s*\(/g)].map((found) => found[1]))
            const otherAlgImport = /toPKCS8Secret\s*\([^)]{0,300},\s*['"`](?!ES256)[^'"`]{1,30}['"`]\s*\)/.exec(noComments)

            forEachMatch(structure, /\bjwtSign\s*\(/g, (match) => {
                const open = match.index + match[0].length - 1
                const close = findClosingParen(structure, open)
                if (close === -1) return
                const call = noComments.slice(open, close)
                const hasAlg = has(call, /\balg\s*:/)
                const symmetric = has(call, /toSymmetricSecret/) || [...limitedMatches(call, /\b([A-Za-z_$][\w$]*)\b/g)].some(([, name]) => symmetricKeys.has(name))
                const otherAlg = otherAlgImport && otherAlgImport.index < match.index

                if (!hasAlg && symmetric) {
                    report(match.index, {
                        rule: 'symmetric-sign-without-alg',
                        package: CRYPTO,
                        severity: 'error',
                        problem: 'jwtSign defaults to ES256, so a symmetric secret without alg throws "Key for the ES256 algorithm must be...".',
                        fix: "Pass alg: 'HS256'.",
                        docs: 'get-crypto-docs { "topic": "jwt" }'
                    })
                } else if (!hasAlg && otherAlg) {
                    report(match.index, {
                        rule: 'asymmetric-sign-without-alg',
                        package: CRYPTO,
                        severity: 'error',
                        problem: 'The key was imported for another algorithm, but jwtSign defaults to ES256, so this throws "CryptoKey does not support this operation".',
                        fix: 'Pass the same alg to jwtSign as to toPKCS8Secret.',
                        docs: 'get-crypto-docs { "topic": "jwt" }'
                    })
                }
                if (!has(call, /\bexpirationTime\s*:/)) {
                    report(match.index, {
                        rule: 'jwt-without-expiry',
                        package: CRYPTO,
                        severity: 'warning',
                        problem: 'This token has no expirationTime, so it never expires.',
                        fix: "Pass expirationTime, such as '2h'.",
                        docs: 'get-crypto-docs { "topic": "jwt" }'
                    })
                }
            })
        }
    },
    {
        package: 'crypto',
        check({ noComments }, report) {
            forEachMatch(noComments, /\btoSymmetricSecret\s*\(\s*(['"`])([^'"`]*)\1\s*\)/g, (match) => {
                const bytes = new TextEncoder().encode(match[2]).length
                report(match.index, {
                    rule: 'hardcoded-secret',
                    package: CRYPTO,
                    severity: 'error',
                    problem: `This secret is written in the source${bytes < 32 ? `, and at ${bytes} bytes it is below the 32-byte minimum for HS256` : ''}.`,
                    fix: 'Read it from an environment variable, and use at least 32 random bytes for HS256.',
                    docs: 'get-crypto-docs { "topic": "key-helpers" }'
                })
            })
        }
    },
    {
        package: 'crypto',
        check({ structure }, report) {
            // Any expiry handling in the file counts, so this only needs checking once.
            const handlesExpiry = has(structure, /expires?(At|_at|In)?\b/i) || has(structure, /\bttl\b/i)
            forEachMatch(structure, /\bgenerateAuthToken\s*\(/g, (match) => {
                if (!handlesExpiry) {
                    report(match.index, {
                        rule: 'auth-token-without-expiry',
                        package: CRYPTO,
                        severity: 'warning',
                        problem: 'Auth tokens have no exp claim and stay valid forever. No session expiry is visible in this code.',
                        fix: 'Store an expiry with dbToken and check it on every request. If that is handled elsewhere, this is fine.',
                        docs: 'get-guide { "topic": "auth-session" }'
                    })
                }
            })
        }
    },
    {
        package: 'log',
        check({ noComments }, report) {
            forEachMatch(noComments, /\bconsoleLog\s*\(\s*`[^`]{0,500}\$\{\s*\w{1,100}\.message\s*\}[^`]{0,500}`/g, (match) => {
                report(match.index, {
                    rule: 'console-log-error-message',
                    package: LOG,
                    severity: 'info',
                    problem: 'Logging only the message drops the stack trace and cause chain.',
                    fix: "Pass the Error itself: consoleLog(err, { type: 'error' }).",
                    docs: 'get-console-log-docs { "topic": "types" }'
                })
            })
        }
    }
]

const SEVERITY_ORDER: Severity[] = ['error', 'warning', 'info']

export function reviewCode(code: string, config: McpServerConfig): Finding[] {
    const source = maskSource(code)
    const lines = code.split('\n')
    const findings: Finding[] = []

    for (const rule of reviewRules) {
        if (!config[rule.package]) continue
        rule.check(source, (index, finding) => {
            const line = lineOfIndex(code, index)
            findings.push({ ...finding, line, code: lines[line - 1].trim() })
        })
    }

    return findings.slice().sort((a, b) =>
        SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.line - b.line
    )
}
