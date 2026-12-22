import { NotFoundError } from '@qnx/errors'
import type { ErrorRequestHandler, RequestHandler } from 'express'
import { errorApiResponse } from './errorResponse'

/**
 * Express error middleware that sends errors the same way `apiHandler` does: for
 * errors from body-parser, other middleware and `next(error)`. Register it after the routes:
 * `app.use(apiErrorHandler)`. An error after the response has started is passed to
 * `onServerError`, and an unfinished response is closed.
 */
// Express treats a function as error middleware only when it declares four parameters.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const apiErrorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    errorApiResponse(res, error)
}

/**
 * Express middleware that sends a 404 for requests no route matched. Register it after the
 * routes and before `apiErrorHandler`: `app.use(notFoundHandler)`. Like Express's own 404, it does
 * nothing when a handler has already started the response and then called `next()`.
 */
export const notFoundHandler: RequestHandler = (_req, res) => {
    if (res.headersSent) return
    errorApiResponse(res, new NotFoundError('Route not found.'))
}
