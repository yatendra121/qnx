import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Logger } from 'pino'
import { storage } from './context'
import type { ContextStore } from './context'
import { appLogger } from './logger'

type Request = IncomingMessage & { originalUrl?: string }

/** Each request's context, so `logServerError` finds it from `req` even if async context was lost. */
const contexts = new WeakMap<IncomingMessage, ContextStore>()

/**
 * Express middleware that writes one entry per request, such as `GET /orders/7 200 12ms`: `info`
 * below 400, `warn` for a 4xx and `error` for a 5xx. Register it before your routes:
 * `app.use(requestLogger(logger))`. Register routes you don't want logged, such as a health
 * check, before it.
 *
 * Each request gets an id: the client's `X-Request-Id` header if it's valid, or a new UUID, sent
 * back as `X-Request-Id`. Every entry logged while handling the request has its `requestId`,
 * `method` and `path`. Headers, bodies and the query string aren't logged.
 */
export function requestLogger(logger: Logger) {
    return function requestLoggerMiddleware(req: Request, res: ServerResponse, next: (error?: unknown) => void): void {
        const start = performance.now()
        const sent = req.headers['x-request-id']
        const requestId = typeof sent === 'string' && /^[\x21-\x7e]{1,128}$/.test(sent) ? sent : randomUUID()
        res.setHeader('X-Request-Id', requestId)

        const method = req.method ?? 'GET'
        const path = (req.originalUrl ?? req.url ?? '').split('?')[0]
        const request: NonNullable<ContextStore['request']> = { logger, ended: false }
        const context: ContextStore = { fields: { requestId, method, path }, request }
        contexts.set(req, context)

        const done = () => {
            if (request.ended) return
            request.ended = true
            const status = res.statusCode
            const aborted = !res.writableFinished
            const durationMs = Math.round(performance.now() - start)
            const level = status >= 500 || request.error !== undefined ? 'error' : status >= 400 || aborted ? 'warn' : 'info'
            logger[level](
                { ...context.fields, status, durationMs, ...(aborted && { aborted }), ...(request.error !== undefined && { err: request.error }) },
                `${method} ${path} ${status} ${durationMs}ms`
            )
        }
        // 'close' follows 'finish', or comes alone when the client disconnects first.
        res.once('finish', done)
        res.once('close', done)
        storage.run(context, next)
    }
}

/**
 * Logs an unexpected error. Pass it to `@qnx/response`:
 * `setResponseOptions({ onServerError: logServerError })`.
 *
 * Inside a request `requestLogger` saw, the error is written in the request's entry, so a failed
 * request is one entry with its status, duration and stack. Otherwise it's written at once.
 */
export function logServerError(error: unknown, req?: IncomingMessage): void {
    const context = (req && contexts.get(req)) || storage.getStore()
    const request = context?.request
    if (request && !request.ended && request.error === undefined) {
        request.error = error
        return
    }
    const logger = request?.logger ?? appLogger
    const fields = context?.fields
    const message = request ? `${String(fields?.method)} ${String(fields?.path)} failed` : 'Unexpected error'
    if (logger) logger.error({ ...fields, err: error }, message)
    else console.error(error)
}
