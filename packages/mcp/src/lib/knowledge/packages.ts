import type { McpServerConfig } from '../server'

export type ExportKind = 'function' | 'class' | 'const' | 'type'

export interface PackageExport {
    name: string
    kind: ExportKind
    signature: string
}

export interface PackageInfo {
    name: string
    summary: string
    runsIn: string
    install: string
    /** Mirrors package.json. tools.contract.spec.ts fails if this drifts. */
    peerDependencies: string[]
    /** The package's tools, if it has its own scope. */
    scope?: keyof McpServerConfig
    docsTool?: string
    exports: PackageExport[]
    example?: string
    notes?: string[]
}

const type = (name: string, signature = name): PackageExport => ({ name, kind: 'type', signature })
const fn = (name: string, signature: string): PackageExport => ({ name, kind: 'function', signature })
const cls = (name: string, signature = name): PackageExport => ({ name, kind: 'class', signature })
const constant = (name: string, signature: string): PackageExport => ({ name, kind: 'const', signature })

/** Every published @qnx/* library. tools.contract.spec.ts checks the exports against the real packages. */
export const packages: PackageInfo[] = [
    {
        name: '@qnx/response',
        summary: 'Express route wrapper and response builder: return values to respond, throw to send an error',
        runsIn: 'Node.js with Express 4 or 5',
        install: 'npm install @qnx/response @qnx/errors express @types/express',
        peerDependencies: ['@qnx/errors', 'express', '@types/express'],
        scope: 'response',
        docsTool: 'get-response-docs { "pattern": "all" }',
        exports: [
            fn('apiHandler',
                "apiHandler(func: ExecuteFun<Req, Res>): AsyncHandler, or apiHandler({ body?, query?, params? }, func: ExecuteFun<ValidatedRequest<Schemas, Req>, Res>): AsyncHandler. TypeScript infers every type argument. With schemas, the request is validated first (400 with every field error) and req.body, req.query and req.params have the schemas' output types"
            ),
            fn('asyncValidatorHandler', 'asyncValidatorHandler: the old name of apiHandler, deprecated. The same function. Versions before 1.0.0-beta.4 have only this name'),
            fn('createHandler',
                "createHandler({ context: (req) => Context | Promise<Context> }): ContextHandler<Context>. Returns a version of apiHandler, called with or without schemas, whose functions receive (req, ctx, res, next). context runs before validation, once each time a handler runs, and an error it throws is sent like one the function throws"
            ),
            cls('ApiResponse', 'class ApiResponse<T = unknown>. Build with setData, setMessage, setStatusCode and the other setters, then send(res)'),
            fn('initializeApiResponse', 'initializeApiResponse<T>(): ApiResponse<T>'),
            fn('setResponseOptions',
                "setResponseOptions(options: ResponseOptions): void. { onServerError: (error, req) => ... } is called for unexpected errors, { mapError: (error, req) => ApiError | undefined } converts other libraries' errors, and { serverErrorMessage } sets the 500 message"
            ),
            constant('apiErrorHandler', 'apiErrorHandler: ErrorRequestHandler. Express error middleware that sends errors the way apiHandler does: app.use(apiErrorHandler) after the routes'),
            constant('notFoundHandler', 'notFoundHandler: RequestHandler. Sends 404 { message: "Route not found.", error, errorCode: "not_found" }: app.use(notFoundHandler) after the routes, before apiErrorHandler'),
            fn('errorApiResponse', 'errorApiResponse(response: Response, error: unknown): Response. Sends any thrown value the way apiHandler does, for plain Express middleware'),
            type('AsyncHandler', 'AsyncHandler = (req, res: Response, next: NextFunction) => Promise<void>, for any Express request. What apiHandler returns'),
            type('RequestSchemas', 'RequestSchemas = { body?: StandardSchemaV1; query?: StandardSchemaV1; params?: StandardSchemaV1 }'),
            type('ValidatedRequest', 'ValidatedRequest<Schemas, Req = Request>: Req with body, query and params replaced by the output types of their schemas'),
            type('StandardSchemaV1', 'StandardSchemaV1: the Standard Schema interface (standardschema.dev), implemented by zod 4, zod/mini, valibot and ArkType'),
            type('ExecuteFun', 'ExecuteFun<Req = Request, Res = Response> = (req: Req, res: Res, next: NextFunction) => unknown. Without a schema or an annotation, each of req.params is a string; annotate an Express 5 wildcard, a list, as Request<{ path: string[] }>'),
            type('ContextHandler', 'ContextHandler<Context>: what createHandler returns. Called as handler(func) or handler({ body?, query?, params? }, func)'),
            type('ContextExecuteFun', 'ContextExecuteFun<Req, Context, Res = Response> = (req: Req, ctx: Context, res: Res, next: NextFunction) => unknown'),
            type('ApiSuccessBody', 'ApiSuccessBody<T> = { data?: T; message?: string; [key: string]: unknown }. The body below status 400; it never has errorCode'
            ),
            type(
                'ApiErrorBody',
                'ApiErrorBody = { message?: string; error?: string; errorCode: string; errors?: ApiResponseErrors; [key: string]: unknown }'),
            type('ApiResponseBody', 'ApiResponseBody<T> = ApiSuccessBody<T> | ApiErrorBody. body.errorCode !== undefined narrows it to ApiErrorBody. Without strict, use "errorCode" in body'),
            type('AdditionalFields', 'AdditionalFields: what setAdditional takes. Any field except data, message, error, errors and errorCode'),
            type('ResponseOptions', 'ResponseOptions = { onServerError?: ServerErrorHandler | null; mapError?: ErrorMapper | null; serverErrorMessage?: string }'),
            type('ServerErrorHandler', 'ServerErrorHandler = (error: Error, req: Request | undefined) => unknown'),
            type('ErrorMapper', 'ErrorMapper = (error: unknown, req: Request | undefined) => ApiError | null | undefined')
        ]
    },
    {
        name: '@qnx/errors',
        summary: 'Error classes that @qnx/response turns into HTTP responses',
        runsIn: 'Node.js and browsers',
        install: 'npm install @qnx/errors',
        peerDependencies: [],
        scope: 'errors',
        docsTool: 'get-error-class-docs { "errorClass": "all" }',
        exports: [
            cls('ApiError',
                "new ApiError(message: string, { status, errors?, code?, cause? }). status is the HTTP status, 400-599; code is sent as errorCode. A subclass's name is its class name"
            ),
            cls(
                'BadRequestError',
                'new BadRequestError(message = "The request is invalid.", { errors?, code?, cause? }). Status 400, code defaults to "bad_request"'),
            cls('ValidationError', 'new ValidationError(message: string, { errors, code?, cause? }). Status 400, code defaults to "validation_failed"'),
            cls('InvalidValueError', 'new InvalidValueError(message: string, { key, code?, cause? }). A ValidationError for one field'),
            cls('UnauthenticatedUserError', 'new UnauthenticatedUserError(message = "Unauthenticated", { code? }). Status 401, code defaults to "unauthenticated"'),
            cls('ForbiddenError', 'new ForbiddenError(message = "You do not have permission to do this.", { errors?, code? }). Status 403, code defaults to "forbidden"'),
            cls('NotFoundError', 'new NotFoundError(message = "Resource not found.", { errors?, code? }). Status 404, code defaults to "not_found"'),
            cls('ConflictError', 'new ConflictError(message = "This conflicts with existing data.", { errors?, code? }). Status 409, code defaults to "conflict"'),
            cls('TooManyRequestsError', 'new TooManyRequestsError(message = "Too many requests. Please try again later.", { code? }). Status 429, code defaults to "too_many_requests"'),
            cls('ServerError', 'new ServerError(message = "Something went wrong. Please try again.", { code?, cause? }). Status 500, code defaults to "server_error"'),
            type('ApiResponseErrors', 'ApiResponseErrors = Record<string, string[]>. Field errors as they are sent'),
            type('FieldErrors', 'FieldErrors = Record<string, string | string[]>. Field errors as you pass them: one message or a list per field'
            ),
            type(
                'ApiErrorOptions',
                'ApiErrorOptions = { errors?: FieldErrors; code?: string; cause?: unknown }. Shared by every error class; ApiError also takes status'
            ),
            type(
                'ApiErrorJSON',
                'ApiErrorJSON = { name, message, status, code?, errors? }. What JSON.stringify(error) gives; the stack and cause are left out')
        ]
    },
    {
        name: '@qnx/client',
        summary: 'Typed access to @qnx/response bodies in a frontend or another service: the data and message of a success, the message, code and field errors of an error',
        runsIn: 'Browsers and Node.js',
        install: 'npm install @qnx/client',
        peerDependencies: [],
        scope: 'client',
        docsTool: 'get-client-docs { "topic": "all" }',
        exports: [
            cls('ApiSuccessResponse', 'new ApiSuccessResponse<T, Extra>(body); getData(): T, getMessage(): string | undefined, getField(name): Extra[name] for setAdditional fields such as total'),
            cls('ApiErrorResponse', 'new ApiErrorResponse(body); getError(): string | undefined, getErrorCode(): string, getErrors(): ApiResponseErrors'),
            cls('ApiResponse', 'new ApiResponse<T, Extra>(body?); getData(): T | undefined, getMessage(), getError(), getErrorCode(), getErrors(), getField(name): Extra[name] | undefined'),
            fn('isApiErrorResponse', 'isApiErrorResponse(value: unknown): value is ApiErrorResponseValue. True for an object with a string errorCode, which every @qnx/response error body has, whatever its status'),
            type('ApiResponseValue', 'ApiResponseValue<T, Extra>: data?, message?, error?, errorCode?, errors?, plus setAdditional fields typed by Extra, all optional'),
            type('ApiSuccessResponseValue', 'ApiSuccessResponseValue<T, Extra>: data?, message?, plus setAdditional fields typed by Extra'),
            type('ApiErrorResponseValue', 'ApiErrorResponseValue: errorCode, message?, error?, errors?'),
            type('ApiResponseErrors', 'ApiResponseErrors = Record<string, string[]>'),
            type('ApiErrorCode', "ApiErrorCode = 'validation_failed' | 'bad_request' | 'unauthenticated' | 'forbidden' | 'not_found' | 'conflict' | 'too_many_requests' | 'server_error' | (string & {}). What getErrorCode() returns: the built-in codes for autocomplete, or your own")
        ],
        notes: ['It reads a body you already have; it makes no requests. getErrors() is {} when there are none. See get-client-docs { "topic": "upgrading" } for what changed from 0.x.']
    },
    {
        name: '@qnx/crypto',
        summary: 'JWT signing, JWE encryption and encrypted auth tokens, built on jose',
        runsIn: 'Node.js',
        install: 'npm install @qnx/crypto jose uuid',
        peerDependencies: ['jose', 'uuid'],
        scope: 'crypto',
        docsTool: 'get-crypto-docs { "topic": "all" }',
        exports: [
            fn('generateAuthToken', 'generateAuthToken(subject: string): Promise<{ token: string; dbToken: string }>'),
            fn('decryptAuthToken', 'decryptAuthToken(jwe: string): Promise<JWTPayload>'),
            fn('jwtSign', 'jwtSign(payload: JWTPayload, key, options?: { alg?, jti?, subject?, issuer?, expirationTime? }): Promise<string>'),
            fn('jwtVerify', 'jwtVerify(token: string, key, options?): Promise<{ payload, protectedHeader }>. Re-exported from jose'),
            fn('jweEncrypt', 'jweEncrypt(plaintext: string, key, options?: { alg: string; enc: string }): Promise<string>'),
            fn('jweDecrypt', 'jweDecrypt(jwe: string, key, options?): Promise<{ plaintext: string; protectedHeader }>'),
            fn('toSymmetricSecret', 'toSymmetricSecret(key: string): Uint8Array'),
            fn('toPKCS8Secret', 'toPKCS8Secret(pem: string, alg: string): Promise<CryptoKey>. jose importPKCS8'),
            fn('toSPKISecret', 'toSPKISecret(pem: string, alg: string): Promise<CryptoKey>. jose importSPKI'),
            fn('toJWKSecret', 'toJWKSecret(jwk: JWK, alg?: string): Promise<CryptoKey | Uint8Array>. jose importJWK'),
            fn('generateAuthKeys', 'generateAuthKeys(options?: GenerateAuthKeysOptions): Promise<GeneratedAuthKeys>. From 0.8.19: new JWT and JWE key pairs as .env values, and the public keys as a JWKS'),
            fn('formatAuthKeyEnv', 'formatAuthKeyEnv(env: AuthKeyEnv): string. From 0.8.19: the keys as .env lines'),
            constant('authTokenSigningAlgorithms', "authTokenSigningAlgorithms: ['ES256', 'ES384', 'ES512', 'EdDSA']. From 0.8.19, recommended first"),
            constant('authTokenEncryptionAlgorithms', "authTokenEncryptionAlgorithms: ['ECDH-ES+A128KW', 'ECDH-ES+A256KW']. From 0.8.19, recommended first"),
            type('GenerateAuthKeysOptions', 'GenerateAuthKeysOptions = { jwtAlg?: AuthTokenSigningAlgorithm; jweAlg?: AuthTokenEncryptionAlgorithm }'),
            type('AuthTokenSigningAlgorithm', 'AuthTokenSigningAlgorithm = "ES256" | "ES384" | "ES512" | "EdDSA"'),
            type('AuthTokenEncryptionAlgorithm', 'AuthTokenEncryptionAlgorithm = "ECDH-ES+A128KW" | "ECDH-ES+A256KW"'),
            type('AuthKeyEnv', 'AuthKeyEnv = { JWT_ALG; JWT_PRIVATE_KEY; JWT_PUBLIC_KEY; JWE_ALG; JWE_PRIVATE_KEY; JWE_PUBLIC_KEY }'),
            type('GeneratedAuthKeys', 'GeneratedAuthKeys = { env: AuthKeyEnv; jwks: PublicJwks }'),
            type('PublicJwks', 'PublicJwks = { keys: JWK[] }. Public keys only')
        ],
        notes: ['Start with get-crypto-docs { "topic": "setup" } to generate keys. From 0.8.19, npx @qnx/crypto generate-keys does it too. Auth tokens never expire on their own: see get-guide { "topic": "auth-session" }.']
    },
    {
        name: '@qnx/winston',
        summary: 'Shared logger with request logging: JSON lines in production, readable lines in development, optional daily files',
        runsIn: 'Node.js',
        install: 'npm install @qnx/winston winston winston-daily-rotate-file',
        peerDependencies: ['winston', 'winston-daily-rotate-file'],
        scope: 'winston',
        docsTool: 'get-file-logger-docs { "topic": "all" }',
        exports: [
            constant('logger', 'logger: winston.Logger. Shared by every module. An Error passed anywhere in a call is written under error, with its stack and cause'),
            fn('configureLogger', 'configureLogger(options: LoggerOptions): void. Changes only the options passed; throws TypeError for a wrong type'),
            fn('requestLogger', 'requestLogger(req, res, next): void. Express middleware: a request id, context for every entry, and one entry per request'),
            fn('logServerError', 'logServerError(error: unknown, req?: IncomingMessage): void. For setResponseOptions({ onServerError: logServerError })'),
            fn('withLogContext', 'withLogContext<T>(fields: LogContext, fn: () => T): T. Adds fields to every entry fn logs'),
            fn('addLogContext', 'addLogContext(fields: LogContext): void. Adds fields to the current context'),
            fn('getLogContext', 'getLogContext(): Readonly<LogContext> | undefined'),
            type('Logger', "winston's Logger type"),
            type('LoggerOptions', 'LoggerOptions = { level?; format?: "json" | "pretty"; console?: boolean; file?: boolean | FileOptions; defaultMeta?: object | null; handleExceptions?: boolean }'),
            type('FileOptions', 'FileOptions = { dir?: string; maxSize?: string; maxFiles?: string }. Defaults: logs, 20m, 14d'),
            type('LogLevel', 'LogLevel = "error" | "warn" | "info" | "http" | "verbose" | "debug" | "silly"'),
            type('LogContext', 'LogContext = Record<string, unknown>'),
            type('SerializedError', 'SerializedError = { name; message; stack?; cause?; [field]: unknown }. How an Error is written')
        ],
        notes: ['In an Express API: app.use(requestLogger) and setResponseOptions({ onServerError: logServerError }). Console by default; files with configureLogger({ file: true }). See get-file-logger-docs { "topic": "request-logging" }.']
    },
    {
        name: '@qnx/pino',
        summary: 'A pino logger with production defaults, redaction, request context and one entry per request',
        runsIn: 'Node.js',
        install: 'npm install @qnx/pino pino pino-pretty',
        peerDependencies: ['pino', 'pino-pretty'],
        exports: [
            fn('createLogger', 'createLogger(options?: LoggerOptions, destination?: DestinationStream): Logger. A plain pino logger; every pino option replaces its default'),
            fn('requestLogger', 'requestLogger(logger: Logger): Express middleware. A request id (X-Request-Id), context for every entry, and one entry per request'),
            fn('logServerError', 'logServerError(error: unknown, req?: IncomingMessage): void. For setResponseOptions({ onServerError: logServerError }); writes a 500 in its request entry'),
            fn('withLogContext', 'withLogContext<T>(fields: LogContext, fn: () => T): T. Adds fields to every entry fn logs'),
            fn('addLogContext', 'addLogContext(fields: LogContext): void. Adds fields to the current context'),
            type('Logger', "pino's Logger type"),
            type('LoggerOptions', "LoggerOptions = pino's LoggerOptions & { pretty?: boolean }"),
            type('LogContext', 'LogContext = Record<string, unknown>')
        ],
        example: `import express from 'express'
import { apiErrorHandler, notFoundHandler, setResponseOptions } from '@qnx/response'
import { createLogger, logServerError, requestLogger } from '@qnx/pino'

export const logger = createLogger({ base: { service: 'api' } })
setResponseOptions({ onServerError: logServerError })

const app = express()
app.get('/health', (_req, res) => res.json({ ok: true })) // before requestLogger: not logged
app.use(requestLogger(logger))
app.use(express.json())
// routes; log with logger.info({ orderId }, 'Loading order')
app.use(notFoundHandler)
app.use(apiErrorHandler)`,
        notes: [
            'pino-pretty is optional: it is only used for readable output outside production, so it can be a dev dependency.',
            'Defaults: level from LOG_LEVEL, else silent under NODE_ENV=test, info in production, debug otherwise. pino-pretty output in development when installed.',
            'Errors go under err (or error) with stack, own fields and cause: logger.error({ err }, "msg"). pino ignores an error passed after the message.',
            'password, token, accessToken, refreshToken, secret, apiKey, authorization and cookie are redacted at the top level and one level down; pino\'s redact option replaces that list.'
        ]
    },
    {
        name: '@qnx/log',
        summary: 'Colored console output with icons, for development and scripts',
        runsIn: 'Node.js',
        install: 'npm install @qnx/log chalk',
        peerDependencies: ['chalk'],
        scope: 'log',
        docsTool: 'get-console-log-docs { "topic": "all" }',
        exports: [
            fn('consoleLog', 'consoleLog(message: unknown, { type }?: { type?: Type }): void'),
            type('Type', '"info" | "success" | "warn" | "warning" | "error" | "debug" | "trace"')
        ]
    },
    {
        name: '@qnx/core-helpers',
        summary: 'Small utilities: process an array in chunks, read a value with a default, check for a function',
        runsIn: 'Node.js and browsers',
        install: 'npm install @qnx/core-helpers',
        peerDependencies: [],
        exports: [
            fn('asyncSubArrayGenerator', 'asyncSubArrayGenerator<T>(array: T[], size: number, delayMs = 0): AsyncGenerator<T[]>. Throws RangeError if size is 0 or less'),
            fn('collectTypeValue', 'collectTypeValue<T>(value: any, defaultValue: T): T. Returns value ?? defaultValue, converted with Number() if the default is a number'),
            fn('isFunction', 'isFunction(value: unknown): boolean')
        ],
        example: `import { asyncSubArrayGenerator, collectTypeValue, isFunction } from '@qnx/core-helpers'

// Process 2 items at a time, waiting 100 ms between chunks
for await (const chunk of asyncSubArrayGenerator([1, 2, 3, 4, 5], 2, 100)) {
    console.log(chunk) // [1, 2], then [3, 4], then [5]
}

collectTypeValue('42', 0)           // 42
collectTypeValue(undefined, 10)     // 10
collectTypeValue(null, 'fallback')  // 'fallback'

isFunction(() => undefined)         // true`,
        notes: [
            "collectTypeValue doesn't validate: collectTypeValue('abc', 0) returns NaN. Only a number default converts the value, so collectTypeValue(42, 'text') returns the number 42."
        ]
    },
    {
        name: '@qnx/interfaces',
        summary: 'Shared TypeScript types for Express apps, including a Request with a typed user',
        runsIn: 'TypeScript only: it has no runtime code, so use import type',
        install: 'npm install @qnx/interfaces express',
        peerDependencies: ['express'],
        exports: [
            type('Request', 'A request with user: User. Read the first note below before using it'),
            type('Response', 'Express Response'),
            type('NextFunction', 'Express NextFunction'),
            type('User', 'User = { id: string; name: string; email: string; password: string }'),
            type('Message', 'Message = { message: string }')
        ],
        example: `import type { User } from '@qnx/interfaces'
import { apiHandler } from '@qnx/response'
import { Router, type Request } from 'express'

// Use this rather than the package's own Request type: see the note below
type AuthRequest = Request & { user: User }

const router = Router()

// Pass the type to apiHandler to get a typed req.user
router.get('/me', apiHandler<AuthRequest>(async (req) => {
    return { id: req.user.id, name: req.user.name, query: req.query }
}))`,
        notes: [
            "Known issue up to at least 0.8.15: the published Request type extends the global Fetch Request, not Express's, because of a build problem. It has user, url and method, but not params or query, and asyncValidatorHandler<Request> fails with TS2344. Define your own type as the example does. User, Message, Response and NextFunction are fine.",
            "Nothing sets req.user for you: your auth middleware has to, and it's undefined at runtime if that middleware didn't run.",
            "User includes password, so don't return a whole User in a response."
        ]
    },
    {
        name: '@qnx/message',
        summary: 'Standard text for user-facing messages',
        runsIn: 'Node.js and browsers',
        install: 'npm install @qnx/message',
        peerDependencies: [],
        exports: [
            fn('requiredField', 'requiredField(field: string): string. Returns "<field> is a required field."'),
            fn('message', 'message(): string. A placeholder that returns "message"')
        ],
        example: `import { requiredField } from '@qnx/message'
import { InvalidValueError } from '@qnx/errors'

throw new InvalidValueError(requiredField('Email'), { key: 'email' })
// → 400 { errors: { email: ['Email is a required field.'] }, error: 'Email is a required field.' }`
    }
]

export function renderPackage(info: PackageInfo) {
    const rows = info.exports.map(({ name, kind, signature }) =>
        `| \`${name}\` | ${kind} | ${signature.replace(/\|/g, '\\|')} |`
    )
    return [
        `# \`${info.name}\``,
        info.summary,
        `**Runs in:** ${info.runsIn}`,
        `**Install**\n\`\`\`bash\n${info.install}\n\`\`\``,
        info.peerDependencies.length > 0 ? `**Peer dependencies:** ${info.peerDependencies.join(', ')}` : '**Peer dependencies:** none',
        `**Public exports**\n\n| Name | Kind | Signature |\n| --- | --- | --- |\n${rows.join('\n')}`,
        ...(info.example ? [`**Example**\n\`\`\`ts\n${info.example}\n\`\`\``] : []),
        ...(info.notes ?? []).map((note) => `> ${note}`),
        info.docsTool ? `**Full documentation:** ${info.docsTool}` : `**Full documentation:** this page covers the whole package, and it has no other tools.`
    ].join('\n\n')
}

export function renderCatalogue() {
    return [
        '# `@qnx/*` Packages',
        'Node.js and TypeScript packages for building Express APIs and their clients. There are no UI components, composables or plugins, and this is unrelated to the QNX operating system.',
        '| Package | What it does | Runs in | Details |\n| --- | --- | --- | --- |\n' + packages.map(({ name, summary, runsIn }) =>
            `| \`${name}\` | ${summary} | ${runsIn} | get-package-info { "package": "${name}" } |`
        ).join('\n'),
        '**Which do I need?**\n\n- An Express API: `@qnx/response` and `@qnx/errors`\n- A frontend calling that API: `@qnx/client`\n- Login sessions or tokens: `@qnx/crypto`\n- Application and request logs: `@qnx/winston`. Terminal output in development or scripts: `@qnx/log`\n- To build a feature end to end: get-guide'
    ].join('\n\n')
}
