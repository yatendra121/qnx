import type { NextFunction, Request as ExRequest, Response as ExResponse } from 'express'
import { ApiResponse } from './apiResponse'
import { errorApiResponse, reportServerError } from './errorResponse'
import { assertRequestSchemas, validateRequest } from './validation'
import type { RequestSchemas, ValidatedRequest } from './validation'

/**
 * The function `asyncValidatorHandler` runs for each request, usually async. What it returns is
 * the response: an `ApiResponse`, or any other value to send as `data`.
 */
export type ExecuteFun<T> = (req: T, res: ExResponse, next: NextFunction) => unknown

/** The Express handler `asyncValidatorHandler` returns. */
export type AsyncHandler = (req: ExRequest, res: ExResponse, next: NextFunction) => Promise<void>

/**
 * Turns an async function into an Express handler. What it returns is sent as the response, and
 * anything it throws becomes an error response, so no try/catch is needed.
 *
 * Returning nothing sends 204 No Content in a route (`router.get`, `router.post`, ...). In
 * middleware mounted with `app.use` or `router.use`, it continues to the next handler instead,
 * as in 0.x. Middleware can also call `next()`, as in plain Express; after it, nothing is sent,
 * and an error thrown is passed to `onServerError`.
 *
 * A response sent in another callback, such as `stream.pipe(res)`, must be returned
 * (`return stream.pipe(res)`), or the 204 is sent first.
 *
 * ```ts
 * router.get('/users/:id', asyncValidatorHandler(async (req) => {
 *     const user = await User.findById(req.params.id)
 *     if (!user) throw new NotFoundError('User not found.')
 *     return user
 * }))
 * ```
 *
 * @param func - The function to run for each request.
 */
export function asyncValidatorHandler<T extends ExRequest = ExRequest>(
    func: ExecuteFun<T>
): AsyncHandler
/**
 * Validates the request first, with a zod 4 (or any Standard Schema) schema for each of `body`,
 * `query` and `params`. Invalid requests get a 400 with every field error, and your function
 * receives the parsed values, typed:
 *
 * ```ts
 * router.post('/users', asyncValidatorHandler({ body: createUserSchema }, async (req) => {
 *     return User.create(req.body) // req.body is the schema's output type
 * }))
 * ```
 *
 * @param schemas - The schemas for `body`, `query` and `params`. Each is optional.
 * @param func - The function to run with the validated request.
 */
export function asyncValidatorHandler<S extends RequestSchemas, T extends ExRequest = ExRequest>(
    schemas: S,
    func: ExecuteFun<ValidatedRequest<S, T>>
): AsyncHandler
export function asyncValidatorHandler(
    schemasOrFunc: RequestSchemas | ExecuteFun<ExRequest>,
    maybeFunc?: ExecuteFun<ExRequest>
): AsyncHandler {
    const [schemas, func] =
        typeof schemasOrFunc === 'function'
            ? [undefined, schemasOrFunc]
            : [schemasOrFunc, maybeFunc]
    // A route registered without a function fails when the app starts, not on every request.
    if (typeof func !== 'function') {
        throw new TypeError('asyncValidatorHandler needs a function to run for each request.')
    }
    if (schemas) assertRequestSchemas(schemas)

    return async (req, res, next) => {
        // The function may call next() itself, e.g. as middleware. Calling it again would run
        // later handlers twice, and a 204 would answer a request that another handler continues.
        let nextCalled = false
        const onceNext: NextFunction = (err?: unknown) => {
            if (nextCalled) return
            nextCalled = true
            next(err)
        }

        try {
            if (schemas) await validateRequest(req, schemas)
            const result = await func(req, res, onceNext)
            // Express sets req.route only for route handlers, so an `app.use` middleware that
            // returns nothing continues the chain instead of answering 204.
            if (result === undefined && req.route === undefined && !nextCalled) {
                if (!res.headersSent) onceNext()
                return
            }
            sendResult(res, result, nextCalled)
        } catch (error: unknown) {
            // After next(), a later handler owns the response: sending an error here would race
            // it. The error still goes to the logs.
            if (nextCalled) {
                reportServerError(error, req)
                return
            }
            try {
                errorApiResponse(res, error)
            } catch (sendError: unknown) {
                // The error response itself failed, e.g. a response object whose json() throws.
                // Express 5 would pass a rejected promise to next(); Express 4 ignores it and the
                // process gets an unhandled rejection. Do what Express 5 does.
                onceNext(sendError)
            }
        }
    }
}

/**
 * Sends what the function returned:
 *
 * - an `ApiResponse` as built;
 * - `res` itself (`return res.json(...)`) is already sent;
 * - nothing, in a route: 204, unless it already responded without a `return`;
 * - any other value as `data`.
 *
 * Nothing is sent after the function called next(): a later handler owns the response.
 */
function sendResult(res: ExResponse, result: unknown, nextCalled: boolean) {
    if (nextCalled || result === res) return
    if (result instanceof ApiResponse) result.send(res)
    else if (result === undefined) {
        if (!res.headersSent) res.status(204).end()
    } else ApiResponse.getInstance().setData(result).send(res)
}
