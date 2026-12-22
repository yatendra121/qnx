import { STATUS_CODES } from 'node:http'
import { ApiError, ValidationError } from '@qnx/errors'
import type { ApiResponseErrors } from '@qnx/errors'
import type { Request as ExRequest, Response as ExResponse } from 'express'
import { ApiResponse } from './apiResponse'
import { fieldKey, firstError, groupFieldErrors } from './fieldErrors'
import type { PathSegment } from './fieldErrors'
import { responseOptions } from './options'

/**
 * Sends the response for any thrown value. `apiHandler`, `apiErrorHandler` and
 * `notFoundHandler` call it, and you can call it in plain Express middleware:
 * `errorApiResponse(res, new ForbiddenError())`. Errors are handled in this order:
 *
 * 1. `ApiError` and its subclasses: its status, message, field errors and code.
 * 2. The `mapError` option, when it returns an `ApiError`. It comes before the rules below, so it
 *    can change them.
 * 3. A ZodError: 400 with the field errors, like a `ValidationError`.
 * 4. A 4xx error from Express or its middleware (http-errors), such as body-parser's malformed JSON
 *    (400), body too large (413) or a malformed URL parameter (400). A message that isn't safe to
 *    show (`expose: false`), such as a missing file's path from `res.sendFile`, is replaced by the
 *    status text.
 * 5. Anything else: 500, like a `ServerError`, with the `serverErrorMessage` option.
 *
 * Every 5xx, including a thrown `ServerError`, is passed to `onServerError` (or `console.error`
 * without it). Every error response has `message`, `error` and `errorCode`, plus `errors`
 * when present. An error without a code gets one from its status text, such as
 * `'payload_too_large'` for 413.
 *
 * Headers that describe the content the handler meant to send (`Content-Type`,
 * `Content-Disposition`, `ETag` and the like) are removed, and `Cache-Control` becomes `no-store`;
 * others, such as CORS headers, are kept. Headers that a 4xx error from Express or its middleware
 * asks for, such as `WWW-Authenticate`, are added. If the response has already started, the error can't
 * be sent: it is passed to `onServerError`, and an unfinished response is closed.
 *
 * @param response - The Express response object to send the response with.
 * @param error - The caught value. Anything can be thrown, so any value is accepted.
 * @returns The Express response.
 */
export function errorApiResponse(response: ExResponse, error: unknown): ExResponse {
    // Express sets res.req, so the request reaches mapError and onServerError without a new parameter.
    // Typed as always set, but a response Express didn't create may not have one.
    const req: ExRequest | undefined = response.req
    if (response.headersSent) {
        // The client will never see this error, whatever its status, so it goes to the logs.
        reportServerError(error, req)
        // A response that has started but not finished would wait for a body that never comes.
        // Closing it, as Express's own error handler does, tells the client it failed instead
        // of letting a truncated body look complete.
        // Optional calls: a response Express didn't create, such as a test double, may lack them.
        if (!response.writableEnded) response.destroy?.()
        return response
    }

    const reply = describeError(error, req)
    // The original error, not a mapped one, is what helps when reading the logs.
    if (reply.status >= 500) reportServerError(error, req)
    resetContentHeaders(response)
    if (reply.headers) addErrorHeaders(response, reply.headers)

    const apiRes = ApiResponse.getInstance().setStatusCode(reply.status)
    if (reply.serverError) apiRes.setAdditional({ serverError: reply.serverError })
    if (reply.message !== undefined) apiRes.setMessage(reply.message)
    if (reply.errors) apiRes.setErrors(reply.errors)
    if (reply.code) apiRes.setErrorCode(reply.code)
    return apiRes.send(response)
}

/** What an error response contains. */
interface ErrorReply {
    status: number
    message?: string
    errors?: ApiResponseErrors
    code?: string
    /** Headers an http-error asks for, such as `WWW-Authenticate` for a 401. */
    headers?: object
    /** An unexpected error's details, only with the `exposeServerError` option. */
    serverError?: { name?: string; message?: string; stack?: string }
}

/**
 * Headers the handler set for the response it meant to send, which would mislabel the error:
 * a JSON error sent as `text/csv`, as a download, or with the ETag of other content. The last two
 * are for streams: with the `Content-Length` of a JSON body, clients reject the response for a
 * `Transfer-Encoding`, and Node throws for a `Trailer`.
 */
const contentHeaders = [
    'content-type',
    'content-disposition',
    'content-encoding',
    'content-language',
    'content-range',
    'etag',
    'last-modified',
    'expires',
    'transfer-encoding',
    'trailer'
]

/**
 * Removes the headers and status message of the response the handler meant to send. Other headers,
 * such as CORS, `Retry-After` or a request id, are kept. A `Cache-Control` header becomes
 * `no-store`, so an error isn't cached by a CDN for as long as the content would have been.
 */
function resetContentHeaders(response: Partial<ExResponse>) {
    // Optional calls: a response Express didn't create, such as a test double, may lack them.
    for (const header of contentHeaders) {
        // Only when set: after removeHeader('transfer-encoding'), Node no longer sends a body of
        // unknown length in chunks, which the compression middleware needs.
        if (response.hasHeader?.(header)) response.removeHeader?.(header)
    }
    if (response.hasHeader?.('cache-control')) response.setHeader?.('cache-control', 'no-store')
    // Empty, Node sends the status's own text. One that Node rejects would fail this response too.
    if (response.statusMessage) response.statusMessage = ''
}

/**
 * Adds the headers an http-error asks for, as Express's own error handler does: `Content-Range`
 * for a 416 from `res.sendFile`, or `WWW-Authenticate` for a 401. Those that describe the error's
 * own body are skipped, because the body is this package's JSON, and so are those Node rejects.
 */
function addErrorHeaders(response: Partial<ExResponse>, headers: object) {
    for (const [name, value] of Object.entries(headers) as Array<[string, unknown]>) {
        if (bodyHeaders.has(name.toLowerCase())) continue
        if (typeof value === 'string' || typeof value === 'number' || Array.isArray(value)) {
            try {
                response.setHeader?.(name, value as string | number | string[])
            } catch {
                // An invalid name or value, such as one with a line break. The error itself matters
                // more: throwing here would send Express's HTML page instead.
            }
        }
    }
}

const bodyHeaders: ReadonlySet<string> = new Set([
    'content-type',
    'content-length',
    'content-encoding',
    'transfer-encoding'
])

/** Decides the response for a thrown value, in the order `errorApiResponse` documents. */
function describeError(error: unknown, req: ExRequest | undefined): ErrorReply {
    try {
        if (error instanceof ApiError) return describeApiError(error)
        // Before the rules below, so an app can change them: a ZodError from its own data, for
        // example, is a bug to log rather than the client's mistake.
        const mapped = mapError(error, req)
        if (mapped) return describeApiError(mapped)
        if (isZodError(error)) {
            const errors = groupFieldErrors(
                error.issues.map((issue) => [fieldKey(issue.path), issue.message])
            )
            return describeApiError(new ValidationError('Validation failed.', { errors }))
        }
        if (isClientHttpError(error)) {
            // An error that isn't safe to show, such as a missing file from res.sendFile, whose
            // message has its path on the server, gets its status text: "Not Found".
            return {
                status: error.status,
                message: error.expose === false ? STATUS_CODES[error.status] : error.message,
                headers: isObject(error.headers) ? error.headers : undefined
            }
        }
    } catch {
        // A thrown value that can't be read, such as one whose `name` getter throws, is a 500 too.
    }
    return unexpectedErrorReply(error)
}

/** The 500 for an error this package doesn't know. */
function unexpectedErrorReply(error: unknown): ErrorReply {
    return {
        status: 500,
        code: 'server_error',
        message: responseOptions.serverErrorMessage,
        serverError: responseOptions.exposeServerError ? errorDetails(error) : undefined
    }
}

/**
 * A validation error's `message` is its first field error, because the thrown message is often
 * a placeholder such as "Validation failed".
 */
function describeApiError(error: ApiError): ErrorReply {
    const { status, errors, code } = error
    const fieldMessage = error instanceof ValidationError && errors ? firstError(errors) : undefined
    return {
        status,
        message: fieldMessage ?? error.message,
        errors,
        code
    }
}

/** An error's name, message and stack. Anything can be thrown, including primitives and null. */
function errorDetails(error: unknown): ErrorReply['serverError'] {
    if (!isObject(error)) return { message: describeValue(error) }
    return {
        name: readString(error, 'name'),
        message: readString(error, 'message'),
        stack: readString(error, 'stack')
    }
}

/**
 * Passes an error to `onServerError`, or `console.error` without it, after the response has been
 * sent: every 5xx, and any error that came too late to be sent. Internal: index.ts doesn't
 * export it.
 */
export function reportServerError(error: unknown, req: ExRequest | undefined) {
    // Loggers are typed to receive an Error and run outside this try/catch, so a thrown
    // primitive or null must not reach one that reads `error.stack` and crash the process.
    const loggable = toError(error)
    const logger = responseOptions.onServerError
    // A logger that throws or rejects would otherwise be an uncaught exception or an
    // unhandled rejection, which stops the process. Like queueMicrotask, this runs it after
    // the response has been sent.
    Promise.resolve()
        // Without a logger, an unexpected error would leave no trace once exposeServerError is off.
        .then(() => (logger ? logger(loggable, req) : console.error(loggable)))
        .catch((loggerError: unknown) => {
            if (!logger) return
            // A broken logger must not hide the error it was given, or its own failure.
            console.error(loggable)
            console.error('@qnx/response: onServerError failed:', loggerError)
        })
        // Nothing is left to report to.
        .catch(() => undefined)
}

/**
 * Calls the `mapError` option. A mapper that throws must not hide the original error, which is
 * handled as if there were no mapper; the mapper's own error is reported too, since it is a bug.
 */
function mapError(error: unknown, req: ExRequest | undefined): ApiError | undefined {
    if (!responseOptions.mapError) return undefined
    try {
        const mapped: unknown = responseOptions.mapError(error, req)
        if (mapped instanceof Promise) {
            // JavaScript callers get no compile error for an async mapper. Unhandled, its rejection
            // would stop the process.
            mapped.catch(() => undefined)
            throw new TypeError('mapError must return an ApiError or undefined, not a Promise.')
        }
        return mapped instanceof ApiError ? mapped : undefined
    } catch (mapperError: unknown) {
        reportServerError(mapperError, req)
        return undefined
    }
}

/**
 * A 4xx error from http-errors, which Express and its middleware use. body-parser throws these
 * for malformed JSON (400) and bodies over the limit (413), and `res.sendFile` passes one to
 * `next` for a missing file (404). Their `expose` says whether the message is safe to show; other
 * libraries' errors with a `status`, such as an HTTP client's for an upstream 404, have no
 * `expose` and stay a 500.
 *
 * The exception is a URL parameter that can't be decoded, such as `/users/%ZZ`: Express sets a
 * `status` of 400 on the URIError, but no `expose`. Its message only quotes the parameter. A
 * URIError from your own code has no `status`, and stays a 500.
 */
function isClientHttpError(
    error: unknown
): error is { status: number; message: string; expose?: boolean; headers?: unknown } {
    return (
        isObject(error) &&
        (typeof error.expose === 'boolean' || error instanceof URIError) &&
        // An integer: any other status would make the error response itself throw.
        typeof error.status === 'number' &&
        Number.isInteger(error.status) &&
        error.status >= 400 &&
        error.status < 500 &&
        typeof error.message === 'string'
    )
}

/** The part of a ZodError this package reads, so it needs no zod types. */
interface ZodLikeError {
    issues: ReadonlyArray<{ readonly path: ReadonlyArray<PathSegment>; readonly message: string }>
}

/**
 * Detects a ZodError by shape rather than `instanceof`, so errors thrown by a different
 * zod module instance (e.g. zod v3, or a duplicated install) are still treated as
 * validation errors instead of falling through to a 500 server error.
 * zod classic and v3 name the error 'ZodError'; zod-mini throws the core '$ZodError'.
 */
function isZodError(error: unknown): error is ZodLikeError {
    // Anything can be thrown or rejected, including null and undefined (`Promise.reject()`).
    return (
        isObject(error) &&
        (error.name === 'ZodError' || error.name === '$ZodError') &&
        Array.isArray(error.issues)
    )
}

/** An object or function, whose properties can be read safely. Thrown values can be anything. */
function isObject(value: unknown): value is { readonly [key: PropertyKey]: unknown } {
    return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/** A string property of a thrown value, or undefined. A getter that throws gives undefined. */
function readString(value: unknown, key: string): string | undefined {
    if (!isObject(value)) return undefined
    try {
        const property = value[key]
        return typeof property === 'string' ? property : undefined
    } catch {
        return undefined
    }
}

/** `String(value)`, which throws for an object without a prototype or with a throwing `toString`. */
function describeValue(value: unknown): string {
    try {
        return String(value)
    } catch {
        return Object.prototype.toString.call(value)
    }
}

/**
 * The value `onServerError` receives, which is typed as an `Error`. A thrown primitive or plain
 * object becomes an Error with the original as its `cause`, so a logger reading `error.stack`
 * can't crash.
 */
function toError(error: unknown): Error {
    if (error instanceof Error) return error
    return new Error(readString(error, 'message') ?? describeValue(error), { cause: error })
}
