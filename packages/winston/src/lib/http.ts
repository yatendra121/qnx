import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { storage } from './context'
import type { ContextStore, LogContext } from './context'
import { logger } from './logger'

/** The request types these functions need. Express's request and response satisfy them. */
type Request = IncomingMessage & { originalUrl?: string }

/** Where `requestLogger` keeps a request's context, so `logServerError` finds it from `req`. */
const CONTEXT = Symbol.for('@qnx/winston.request')

/** A request id from the client is kept only if it's printable ASCII without spaces. */
const VALID_REQUEST_ID = /^[\x21-\x7e]{1,128}$/

/**
 * Express middleware that gives each request an id and writes one entry when its response ends.
 * Register it before your routes: `app.use(requestLogger)`.
 *
 * - The id is the `X-Request-Id` header the client sent, if it's valid, or a new UUID. The
 *   response has it as its `X-Request-Id` header.
 * - Every entry logged while handling the request has its `requestId`, `method` and `path`, even
 *   from services that never see `req`. Add more fields with `addLogContext`.
 * - The entry, such as `GET /users/1 200 12ms`, is `info` below 400, `warn` for a 4xx or a
 *   response the client abandoned, and `error` for a 5xx. With `logServerError` as
 *   `onServerError`, a 500's error and stack are in this entry, so a failed request is one entry.
 *
 * The path is logged without its query string, which may hold tokens.
 */
export function requestLogger(req: Request, res: ServerResponse, next: (error?: unknown) => void): void {
    const start = performance.now()
    const sent = req.headers['x-request-id']
    const requestId = typeof sent === 'string' && VALID_REQUEST_ID.test(sent) ? sent : randomUUID()
    if (!res.headersSent) res.setHeader('X-Request-Id', requestId)

    const method = req.method ?? 'GET'
    const path = pathOf(req)
    const context: ContextStore = {
        fields: { requestId, method, path },
        request: { open: true }
    }
    Object.defineProperty(req, CONTEXT, { value: context, configurable: true })

    const done = () => {
        const request = context.request
        if (!request?.open) return
        request.open = false
        const status = res.statusCode
        const aborted = !res.writableFinished
        const durationMs = Math.round(performance.now() - start)
        const failed = request.error !== undefined || status >= 500
        logger.log(failed ? 'error' : status >= 400 || aborted ? 'warn' : 'info', `${method} ${path} ${status} ${durationMs}ms`, {
            ...context.fields,
            status,
            durationMs,
            ...(aborted && { aborted: true }),
            ...(request.error !== undefined && { error: request.error })
        })
    }
    // 'close' follows 'finish', and comes alone when the client disconnects first.
    res.once('finish', done)
    res.once('close', done)
    storage.run(context, () => next())
}

/**
 * Logs an unexpected error with its request. Pass it to `@qnx/response`:
 * `setResponseOptions({ onServerError: logServerError })`.
 *
 * With `requestLogger`, an error reported before the response ends is written with the request's
 * entry, so a failed request is one entry with its status, duration and stack. Otherwise it's
 * written at once, with the request's method and path.
 */
export function logServerError(error: unknown, req?: IncomingMessage): void {
    const context = (req as { [CONTEXT]?: ContextStore } | undefined)?.[CONTEXT] ?? storage.getStore()
    const request = context?.request
    if (request?.open && request.error === undefined) {
        request.error = error
        return
    }
    const fields: LogContext = context?.fields ?? (req ? describeRequest(req) : {})
    const where = typeof fields.method === 'string' ? `${fields.method} ${String(fields.path)} failed` : 'Unexpected error'
    logger.error(where, { ...fields, error })
}

function describeRequest(req: Request): LogContext {
    const sent = req.headers?.['x-request-id']
    return {
        ...(typeof sent === 'string' && VALID_REQUEST_ID.test(sent) && { requestId: sent }),
        method: req.method,
        path: pathOf(req)
    }
}

function pathOf(req: Request): string {
    const url = req.originalUrl ?? req.url ?? ''
    const query = url.indexOf('?')
    return query === -1 ? url : url.slice(0, query)
}
