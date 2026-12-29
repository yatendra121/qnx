import type { NextFunction, Request as ExRequest, Response as ExResponse } from 'express'
import { ApiResponse } from './apiResponse'
import { errorApiResponse, reportServerError } from './errorResponse'
import { assertRequestSchemas, validateRequest } from './validation'
import type { AnyRequest, DefaultRequest, RequestSchemas, ValidatedRequest } from './validation'

/** An Express response with `res.locals` of any type, for the same reason as `AnyRequest`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyResponse = ExResponse<any, any>

/** The function `apiHandler` runs: a normal Express handler that can also return its response. */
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
 * Turns a function into an Express handler. What it returns is sent as the response, and what it
 * throws becomes an error response, so no try/catch is needed:
 *
 * ```ts
 * router.get('/users/:id', apiHandler(async (req) => {
 *     const user = await User.findById(req.params.id)
 *     if (!user) throw new NotFoundError('User not found.')
 *     return user
 * }))
 * ```
 *
 * The rest is plain Express, and the function's parameters show what it does:
 *
 * - `(req)` returns the response. Returning nothing sends 204 No Content.
 * - `(req, res)` can also respond itself, now or later in a callback. Returning nothing sends
 *   nothing.
 * - `(req, res, next)` is middleware, and calls `next()` to continue.
 *
 * @param func - The function to run for each request.
 */
export function apiHandler<
    Req extends AnyRequest = DefaultRequest,
    Res extends AnyResponse = ExResponse
>(func: ExecuteFun<Req, Res>): AsyncHandler
/**
 * Validates the request first, with a schema for each of `body`, `query` and `params`, from zod,
 * valibot, ArkType or any other Standard Schema library. Invalid requests get a 400 with every
 * field error, and your function receives the parsed values, typed:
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
    const { schemas, func } = readArguments(schemasOrFunc, maybeFunc)

    return async (req, res, next) => {
        let continued = false
        const nextOnce: NextFunction = (error?: unknown) => {
            if (!continued) {
                continued = true
                next(error)
            } else if (error) {
                reportServerError(error, req)
            }
        }

        try {
            if (schemas) await validateRequest(req, schemas)
            const result = await func(req, res, nextOnce)
            // Sent as data, it would be a 200 with the error's own fields.
            if (result instanceof Error) throw result
            // Another handler owns the response, or the function has responded.
            if (continued || res.headersSent || result === res) return
            rejectStream(result)
            if (result instanceof ApiResponse) result.send(res)
            else if (result !== undefined) new ApiResponse().setData(result).send(res)
            // As in Express, a function that takes `res` responds itself, perhaps after it returns.
            else if (func.length < 2) res.status(204).end()
        } catch (error: unknown) {
            if (continued) {
                reportServerError(error, req)
                return
            }
            try {
                errorApiResponse(res, error)
            } catch (sendError: unknown) {
                // Express 5 does this with a rejected promise. In Express 4 it would stop the process.
                next(sendError)
            }
        }
    }
}

/**
 * The old name of `apiHandler`, kept so existing imports work. It is the same function.
 *
 * @deprecated Use `apiHandler`.
 */
export const asyncValidatorHandler = apiHandler

/**
 * Tells `(func)` and `(schemas, func)` apart. A mistake in either, such as schemas that are undefined
 * because of a circular import, fails when the app starts instead of skipping validation.
 */
function readArguments(schemasOrFunc: unknown, maybeFunc: unknown) {
    // `functions.map(apiHandler)` passes an index as the second argument.
    const onlyFunc = maybeFunc === undefined || typeof maybeFunc === 'number'
    const [schemas, func] = onlyFunc ? [undefined, schemasOrFunc] : [schemasOrFunc, maybeFunc]
    if (!onlyFunc) assertRequestSchemas(schemas)
    if (typeof func !== 'function') {
        throw new TypeError('apiHandler needs a function to run for each request.')
    }
    return { schemas: schemas as RequestSchemas | undefined, func: func as ExecuteFun<ExRequest> }
}

/**
 * Fails for a returned stream, fetch Response or Blob. As data, each would be a 200 with `{}`, or
 * with a file stream's path on the server. Their methods tell them apart from data, because packages
 * such as archiver and node-fetch have their own classes.
 */
function rejectStream(result: unknown) {
    const body = Object(result)
    const isNodeStream = typeof body.pipe === 'function' && typeof body.on === 'function'
    const isWebBody = typeof body.getReader === 'function' || typeof body.arrayBuffer === 'function'
    if (!isNodeStream && !isWebBody) return
    if (isNodeStream) {
        // Closes its file. If the file doesn't exist, an error without a listener would stop the
        // process.
        body.on('error', () => undefined)
        body.destroy?.()
    }
    throw new TypeError(
        'The handler returned a stream, fetch Response or Blob, which can\'t be sent as data. Use "await pipeline(stream, res)" from node:stream/promises, or return its content, such as "return response.json()".'
    )
}
