import type { NextFunction, Request as ExRequest, Response as ExResponse } from 'express'
import { ApiResponse } from './apiResponse'
import { errorApiResponse, reportServerError } from './errorResponse'
import { assertRequestSchemas, validateRequest } from './validation'
import type { AnyRequest, DefaultRequest, RequestSchemas, ValidatedRequest } from './validation'

/** An Express response with `res.locals` of any type, for the same reason as `AnyRequest`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyResponse = ExResponse<any, any>

/**
 * The function `apiHandler` runs for each request, usually async. What it returns is
 * the response: an `ApiResponse`, or any other value to send as `data`.
 */
export type ExecuteFun<Req = DefaultRequest, Res = ExResponse> = (
    req: Req,
    res: Res,
    next: NextFunction
) => unknown

/**
 * The Express handler `apiHandler` returns. It takes any request, so it fits after middleware that
 * types the request, and Express still infers `req.params` for the route's other handlers.
 */
export type AsyncHandler = <Req extends AnyRequest>(
    req: Req,
    res: ExResponse,
    next: NextFunction
) => Promise<void>

/**
 * The function a handler from `createHandler` runs for each request. Like `ExecuteFun`, with the
 * request's context as the second argument.
 */
export type ContextExecuteFun<Req, Context, Res = ExResponse> = (
    req: Req,
    ctx: Context,
    res: Res,
    next: NextFunction
) => unknown

/** What `createHandler` returns. Call it like `apiHandler`, with or without schemas. */
export interface ContextHandler<Context> {
    /** Runs `func(req, ctx, res, next)` for each request and sends what it returns. */
    <Req extends AnyRequest = DefaultRequest, Res extends AnyResponse = ExResponse>(
        func: ContextExecuteFun<Req, Context, Res>
    ): AsyncHandler
    /** Validates the request first, so `func` receives the parsed `body`, `query` and `params`. */
    <
        Schemas extends RequestSchemas,
        Req extends AnyRequest = DefaultRequest,
        Res extends AnyResponse = ExResponse
    >(
        schemas: Schemas,
        func: ContextExecuteFun<ValidatedRequest<Schemas, Req>, Context, Res>
    ): AsyncHandler
}

/**
 * Turns an async function into an Express handler. What it returns is sent as the response, and
 * anything it throws becomes an error response, so no try/catch is needed.
 *
 * Returning nothing sends 204 No Content, or the error status set by `res.status(...)`.
 *
 * Middleware calls `next()` to continue, as in plain Express; after it, nothing is sent, and an
 * error thrown is passed to `onServerError`. In middleware mounted with `app.use` or `router.use`,
 * returning nothing continues too, as in 0.x, unless the function has a `next` parameter, or may
 * have one, as `(...args)` does: then the request waits until it calls `next()` or responds, which
 * it can do in a callback.
 *
 * `res.sendFile`, `res.download`, `res.render` and `res.format` work as in plain Express. To send a
 * stream, use `await pipeline(stream, res)` from `node:stream/promises`: with `stream.pipe(res)`, an
 * error in the stream, such as a missing file, is an uncaught exception. A response sent later in a
 * callback needs a promise that waits for it, or the 204 is sent first and the callback's response
 * throws.
 *
 * Data is sent with the status set by `res.status(...)`, or 200. A returned Error is handled like
 * a thrown one.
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
export function apiHandler<
    Req extends AnyRequest = DefaultRequest,
    Res extends AnyResponse = ExResponse
>(func: ExecuteFun<Req, Res>): AsyncHandler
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
export function apiHandler<
    Schemas extends RequestSchemas,
    Req extends AnyRequest = DefaultRequest,
    Res extends AnyResponse = ExResponse
>(schemas: Schemas, func: ExecuteFun<ValidatedRequest<Schemas, Req>, Res>): AsyncHandler
export function apiHandler(
    schemasOrFunc: RequestSchemas | ExecuteFun<ExRequest>,
    maybeFunc?: ExecuteFun<ExRequest>
): AsyncHandler {
    const { schemas, func } = readArguments('apiHandler', schemasOrFunc, maybeFunc)
    return toAsyncHandler(
        async (req, res, next) => {
            if (schemas) await validateRequest(req, schemas)
            return func(req, res, next)
        },
        mayTakeNext(func, 3)
    )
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
export function createHandler<R, Req extends AnyRequest = DefaultRequest>(options: {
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

    const contextHandler = (
        schemasOrFunc: RequestSchemas | ContextExecuteFun<ExRequest, Awaited<R>>,
        maybeFunc?: ContextExecuteFun<ExRequest, Awaited<R>>
    ): AsyncHandler => {
        const { schemas, func } = readArguments(
            'A handler from createHandler',
            schemasOrFunc,
            maybeFunc
        )
        return toAsyncHandler(
            async (req, res, next) => {
                const ctx = await context(req)
                if (schemas) await validateRequest(req, schemas)
                return func(req, ctx, res, next)
            },
            mayTakeNext(func, 4)
        )
    }
    return contextHandler as ContextHandler<Awaited<R>>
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
    // such as schemas that are undefined because of a circular import. So is a second function: the
    // first may be a schema that can be called, such as ArkType's, passed without `{ body: ... }`.
    const extra = typeof maybeFunc === 'object' || typeof maybeFunc === 'function'
    if (!schemas && (typeof schemasOrFunc !== 'function' || extra)) {
        throw new TypeError(
            `${caller} takes (handler) or (schemas, handler), with schemas such as { body: schema }.`
        )
    }
    if (schemas) assertRequestSchemas(caller, schemas)
    return { schemas, func }
}

/**
 * Whether the function may take `next`, its parameter at this position. `length` stops at the first
 * rest or default parameter and doesn't show `arguments`, so for those this looks at the source.
 * Otherwise a wrapper such as `(...args) => checkToken(...args)` would continue, and let the
 * request through, while the check is still running. The source of a bound function can't be read,
 * so without visible parameters it may take `next` too: a method wrapped by a decorator does.
 */
function mayTakeNext(func: (...args: never[]) => unknown, position: number): boolean {
    const hidden = /^[^(=]*\((?:[^(){}[\]]*=|[^()]*\.{3}[^(){}]*\))|\barguments\s*[)\][]/
    const source = String(func)
    const unreadable = func.length === 0 && source.includes('[native code]')
    return func.length >= position || unreadable || hidden.test(source)
}

/**
 * The Express handler that sends what `run` returns, or an error response for what it throws.
 * `apiHandler` and `createHandler` differ only in what they run.
 *
 * @param takesNext - Whether the function may take `next`, and so decides when to continue.
 */
function toAsyncHandler(run: ExecuteFun<ExRequest>, takesNext: boolean): AsyncHandler {
    return async (req, res, next) => {
        // The function may call next() itself, e.g. as middleware. Calling it again would run
        // later handlers twice, and a 204 would answer a request that another handler continues.
        let nextCalled = false
        let nextError: unknown
        const onceNext: NextFunction = (err?: unknown) => {
            if (nextCalled) {
                // 'route' and 'router' aren't errors: they tell Express to skip handlers.
                if (err && err !== 'route' && err !== 'router') reportLateError(err)
                return
            }
            nextCalled = true
            nextError = err
            next(err)
        }
        // After next(), a later handler owns the response: sending an error here would race it.
        // The error still goes to the logs, unless it is the one next() already passed on.
        const reportLateError = (error: unknown) => {
            if (!error || error !== nextError) reportServerError(error, req)
        }

        try {
            const late = trackLateResponse(res)
            const result = await run(req, res, onceNext)
            // A file or view is still being sent: it owns the response, as `res` itself would.
            if (late.pending > 0 || (late.called && result === undefined)) return
            // An `app.use` middleware that returns nothing continues the chain instead of
            // answering 204. Express sets req.route for route handlers, but leaves it set for the
            // middleware after a route that called next(), such as `app.all('*', auth)`. Those get
            // the router's own next(), which is also req.next; route handlers get the route's.
            if (result === undefined && (req.route === undefined || next === req.next)) {
                // A function that takes next() decides when to continue, perhaps in a callback that
                // hasn't run yet. Continuing for it would let a request past an authentication check.
                if (!takesNext && !res.headersSent) onceNext()
                return
            }
            sendResult(res, result, nextCalled)
        } catch (error: unknown) {
            if (nextCalled) {
                reportLateError(error)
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
 * Tracks the function's calls to the Express methods that may respond later: after reading a file or
 * rendering a view, or for `format`, in its callback or as a 406 that Express passes to the router's
 * `next`. Without it, a function that returns nothing would get a 204 (or, as middleware, `next()`)
 * before that response.
 *
 * - `called`: it called one, so returning nothing doesn't mean 204.
 * - `pending`: calls that own the response, so even a returned value isn't sent. A call with a
 *   callback stops owning it when the callback runs: the function may then return something else,
 *   such as a default for a missing file.
 */
function trackLateResponse(res: ExResponse) {
    const late = { called: false, pending: 0 }
    const methods = res as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>
    // Express 4 also has `sendfile`, the old name of `sendFile`.
    for (const name of ['sendFile', 'sendfile', 'download', 'render', 'format']) {
        const original = methods[name]
        // A response Express didn't create, such as a test double, may not have them.
        if (!original) continue
        methods[name] = (...args) => {
            const result = original.apply(
                res,
                args.map((arg) => {
                    if (typeof arg !== 'function') return arg
                    return (...results: unknown[]): unknown => {
                        late.pending--
                        return arg(...results)
                    }
                })
            )
            // Not reached when it throws, such as for a relative path: then nothing will be sent.
            // The callbacks of `format` may only choose what the function then returns.
            if (name !== 'format') late.pending++
            late.called = true
            return result
        }
    }
    return late
}

/**
 * Sends what the function returned:
 *
 * - an `ApiResponse` as built;
 * - `res` itself (`return res.json(...)`) is already sent;
 * - nothing, in a route: 204, or the error status it set, unless it already responded without a
 *   `return`;
 * - an Error as if it had been thrown;
 * - a stream, fetch Response or Blob is a mistake, reported as a 500;
 * - any other value as `data`.
 *
 * Nothing is sent after the function called next(): a later handler owns the response. A file or
 * view still being sent is handled before this.
 */
function sendResult(res: ExResponse, result: unknown, nextCalled: boolean) {
    // As data it would be a 200 with whatever fields the error has, such as the request headers an
    // HTTP client attaches. First, so that an error after next() is logged, as a thrown one is.
    if (result instanceof Error) throw result
    if (nextCalled || result === res || res.headersSent) return
    if (result === undefined) {
        // `res.status(404)` and nothing more must not tell the client that the request succeeded.
        if (res.statusCode >= 400) new ApiResponse().send(res)
        else res.status(204).end()
        return
    }
    if (result instanceof ApiResponse) {
        result.send(res)
        return
    }
    if (isUnreadBody(result)) {
        discardBody(result)
        throw new TypeError(
            'The handler returned a stream, fetch Response or Blob, which can\'t be sent as data. Use "await pipeline(stream, res)" from node:stream/promises, or return its content, such as "return response.json()".'
        )
    }
    new ApiResponse().setData(result).send(res)
}

/** The members that tell the kinds of body apart, and those that close them. */
interface UnreadBody {
    pipe?: unknown
    on?: (event: 'error', listener: () => void) => unknown
    destroy?: () => unknown
    getReader?: unknown
    cancel?: () => unknown
    arrayBuffer?: unknown
    body?: { cancel?: () => unknown } | null
}

/**
 * A Node.js stream, web stream, fetch Response or Blob. As JSON it would be `{}` or its internal
 * state, such as a file's path on the server, instead of its content.
 */
function isUnreadBody(value: unknown): value is UnreadBody {
    if (typeof value !== 'object' || value === null) return false
    const body = value as UnreadBody
    return (
        (typeof body.pipe === 'function' && typeof body.on === 'function') ||
        typeof body.getReader === 'function' ||
        typeof body.arrayBuffer === 'function'
    )
}

/** Closes what a body nothing will read holds open: a stream's file, or a fetch's connection. */
function discardBody(body: UnreadBody) {
    if (typeof body.pipe === 'function') {
        // A file that doesn't exist fails only after this, and an 'error' event without a listener
        // stops the process.
        body.on?.('error', () => undefined)
        body.destroy?.()
        return
    }
    const webStream = typeof body.getReader === 'function' ? body : body.body
    // Rejects for a stream that is already being read, which its reader then closes.
    Promise.resolve()
        .then(() => webStream?.cancel?.())
        .catch(() => undefined)
}
