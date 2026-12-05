import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { NotFoundError } from '@qnx/errors'
import {
    asyncValidatorHandler,
    apiErrorHandler,
    notFoundHandler,
    setResponseOptions
} from '@qnx/response'

/** An app with one route, then both middlewares, registered as the README shows. */
function appWithRoute() {
    const app = express()
    app.get(
        '/items',
        asyncValidatorHandler(async () => 'ok')
    )
    app.use(notFoundHandler)
    app.use(apiErrorHandler)
    return app
}

describe('notFoundHandler', () => {
    it('sends a 404 for unmatched routes', async () => {
        const response = await request(appWithRoute()).get('/missing')
        expect(response.status).toBe(404)
        expect(response.body).toEqual({
            message: 'Route not found.',
            error: 'Route not found.',
            errorCode: 'not_found'
        })
    })
})

describe('apiErrorHandler', () => {
    it('sends errors passed to next() like asyncValidatorHandler does', async () => {
        const app = express()
        app.get('/', (_req, _res, next) => next(new NotFoundError('Store not found.')))
        app.use(apiErrorHandler)
        const response = await request(app).get('/')
        expect(response.status).toBe(404)
        expect(response.body).toEqual({
            message: 'Store not found.',
            error: 'Store not found.',
            errorCode: 'not_found'
        })
    })

    it('reports an error after the response has started and closes the connection', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get('/', (_req, res, next) => {
            res.write('partial')
            next(new Error('failed mid-stream'))
        })
        app.use(apiErrorHandler)

        const outcome = await request(app)
            .get('/')
            .then(
                () => 'completed',
                (error: { code?: string }) => error.code
            )
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(outcome).toBe('ECONNRESET')
        expect(onServerError.mock.calls[0][0].message).toBe('failed mid-stream')
        setResponseOptions({ onServerError: null })
    })
})
