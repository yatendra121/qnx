import type { NextFunction, Request as ExRequest, Response as ExResponse } from 'express'
import { ApiResponse } from './apiResponse'
import { errorApiResponse, reportServerError } from './errorResponse'
import { assertRequestSchemas, validateRequest } from './validation'
import type { RequestSchemas, ValidatedRequest } from './validation'

/**
 * The function `apiHandler` runs for each request, usually async. What it returns is
 * the response: an `ApiResponse`, or any other value to send as `data`.
 */
export type ExecuteFun<T> = (req: T, res: ExResponse, next: NextFunction) => unknown

/** The Express handler `apiHandler` returns. */
export type AsyncHandler = (req: ExRequest, res: ExResponse, next: NextFunction) => Promise<void>

/**
 * The function a handler from `createHandler` runs for each request. Like `ExecuteFun`, with the
 * request's context as the second argument.
 */
export type ContextExecuteFun<T, Context> = (
    req: T,
    ctx: Context,
    res: ExResponse,
    next: NextFunction
) => unknown

/** What `createHandler` returns. Call it like `apiHandler`, with or without schemas. */
export interface ContextHandler<Context> {
    <T extends ExRequest = ExRequest>(func: ContextExecuteFun<T, Context>): AsyncHandler
    <S extends RequestSchemas, T extends ExRequest = ExRequest>(
        schemas: S,
        func: ContextExecuteFun<ValidatedRequest<S, T>, Context>
    ): AsyncHandler
}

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
 * (`return stream.pipe(res)`), or the 204 is sent first. `res.sendFile`, `res.download` and
 * `res.render` need no return: nothing more is sent after them.
 *
 * ```ts
 * router.get('/users/:id', apiHandler(async (req) => {
 *     const user = await User.findById(req.params.id)
 *     if (!user) throw new NotFoundError('User not found.')
 *     return user
 * }))
 * ```
 *
 * @param func - The function to run for each request.
 */
export function apiHandler<T extends ExRequest = ExRequest>(func: ExecuteFun<T>): AsyncHandler
/**
 * Validates the request first, with a zod 4 (or any Standard Schema) schema for each of `body`,
 * `query` and `params`. Invalid requests get a 400 with every field error, and your function
 * receives the parsed values, typed:
 *
 * ```ts
 * router.post('/users', apiHandler({ body: createUserSchema }, async (req) => {
 *     return User.create(req.body) // req.body is the schema's output type
 * }))
 * ```
 *
 * @param schemas - The schemas for `body`, `query` and `params`. Each is optional.
 * @param func - The function to run with the validated request.
 */
export function apiHandler<S extends RequestSchemas, T extends ExRequest = ExRequest>(
    schemas: S,
    func: ExecuteFun<ValidatedRequest<S, T>>
): AsyncHandler
export function apiHandler(
    schemasOrFunc: RequestSchemas | ExecuteFun<ExRequest>,
    maybeFunc?: ExecuteFun<ExRequest>
): AsyncHandler {
    const { schemas, func } = readArguments('apiHandler', schemasOrFunc, maybeFunc)
    if (!schemas) return toAsyncHandler(func)
    return toAsyncHandler(async (req, res, next) => {
        await validateRequest(req, schemas)
        return func(req, res, next)
    })
}

/**
 * The old name of `apiHandler`, kept so existing imports work. It is the same function.
 *
 * @deprecated Use `apiHandler`.
 */
export const asyncValidatorHandler = apiHandler

/**
 * Creates a version of `apiHandler` whose functions also receive a context, such as
 * the signed-in user, as their second argument. Define it once and use it for every route that
 * needs that context:
 *
 * ```ts
 * export const handlerWithAuth = createHandler({ context: (req) => getAuth(req) })
 *
 * router.get('/me', handlerWithAuth((req, ctx) => users.find(ctx.userId)))
 * router.get('/orders/:id', handlerWithAuth({ params: idParams }, (req, ctx) => {
 *     return orders.find(ctx, req.params.id)
 * }))
 * ```
 *
 * `context` runs once each time a handler runs, before validation, so `req.body`, `req.query`
 * and `req.params` aren't validated yet. It can be async, and `ctx` has the type it returns. What
 * it throws becomes the response, as in the function itself: for an `UnauthenticatedUserError`, a
 * 401 without validating the request or running your function.
 *
 * @param options - `context` creates the context from the request.
 */
export function createHandler<R, Req extends ExRequest = ExRequest>(options: {
    context: (req: Req) => R
}): ContextHandler<Awaited<R>>
export function createHandler<R>(options: {
    context: (req: ExRequest) => R
}): ContextHandler<Awaited<R>> {
    // JavaScript callers get no compile error for a missing options object.
    if (typeof options?.context !== 'function') {
        throw new TypeError(
            'createHandler needs a context function, such as { context: (req) => getAuth(req) }.'
        )
    }
    const { context } = options

    function contextHandler<T extends ExRequest = ExRequest>(
        func: ContextExecuteFun<T, Awaited<R>>
    ): AsyncHandler
    function contextHandler<S extends RequestSchemas, T extends ExRequest = ExRequest>(
        schemas: S,
        func: ContextExecuteFun<ValidatedRequest<S, T>, Awaited<R>>
    ): AsyncHandler
    function contextHandler(
        schemasOrFunc: RequestSchemas | ContextExecuteFun<ExRequest, Awaited<R>>,
        maybeFunc?: ContextExecuteFun<ExRequest, Awaited<R>>
    ): AsyncHandler {
        const { schemas, func } = readArguments(
            'A handler from createHandler',
            schemasOrFunc,
            maybeFunc
        )
        return toAsyncHandler(async (req, res, next) => {
            const ctx = await context(req)
            if (schemas) await validateRequest(req, schemas)
            return func(req, ctx, res, next)
        })
    }
    return contextHandler
}

/**
 * Tells `(func)` and `(schemas, func)` apart, and checks both. A route registered without a
 * function, or with invalid schemas, fails when the app starts, not on every request.
 */
function readArguments<Func extends (...args: never[]) => unknown>(
    caller: string,
    schemasOrFunc: RequestSchemas | Func,
    maybeFunc: Func | undefined
): { schemas?: RequestSchemas; func: Func } {
    const [schemas, func] =
        typeof schemasOrFunc === 'function'
            ? [undefined, schemasOrFunc]
            : [schemasOrFunc, maybeFunc]
    if (typeof func !== 'function') {
        throw new TypeError(`${caller} needs a function to run for each request.`)
    }
    // Anything else without schemas is a mistake that would skip validation on every request,
    // such as schemas that are undefined because of a circular import.
    if (!schemas && (typeof schemasOrFunc !== 'function' || typeof maybeFunc === 'object')) {
        throw new TypeError(
            `${caller} takes (handler) or (schemas, handler), with schemas such as { body: schema }.`
        )
    }
    if (schemas) assertRequestSchemas(caller, schemas)
    return { schemas, func }
}

/**
 * The Express handler that sends what `run` returns, or an error response for what it throws.
 * `apiHandler` and `createHandler` differ only in what they run.
 */
function toAsyncHandler(run: ExecuteFun<ExRequest>): AsyncHandler {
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
            const responding = watchDeferredResponse(res)
            const result = await run(req, res, onceNext)
            // A file or view is still being sent: it owns the response, as `res` itself would.
            if (result === undefined && responding()) return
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
 * Express methods that send the response later, after reading a file or rendering a view, and
 * return undefined. A function that calls one returns nothing, but must not get a 204 (or, as
 * middleware, `next()`) before the file or view is sent.
 */
const deferredMethods = ['sendFile', 'download', 'render'] as const

/**
 * Notes whether the function calls `res.sendFile`, `res.download` or `res.render`, by wrapping
 * them on this response only. Returns a function that tells whether one was called.
 */
function watchDeferredResponse(res: ExResponse): () => boolean {
    let called = false
    for (const name of deferredMethods) {
        // A response Express didn't create, such as a test double, may not have them.
        const original: unknown = res[name]
        if (typeof original !== 'function') continue
        Object.defineProperty(res, name, {
            value(this: ExResponse, ...args: unknown[]) {
                called = true
                return (original as (...args: unknown[]) => unknown).apply(this, args)
            },
            writable: true,
            enumerable: false,
            configurable: true
        })
    }
    return () => called
}

/**
 * Sends what the function returned:
 *
 * - an `ApiResponse` as built;
 * - `res` itself (`return res.json(...)`) is already sent;
 * - nothing, in a route: 204, unless it already responded without a `return` (a file or view
 *   still being sent is handled before this);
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
