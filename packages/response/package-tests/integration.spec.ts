import request from 'supertest'
import { z } from 'zod'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { matrix, tick } from './load'
import type { Packages } from './load'
import type expressModule from 'express'

/**
 * One app, built the way the README shows, run against every published build and Express
 * version. Each route covers one documented behaviour.
 */
function buildApp(express: typeof expressModule, { response, errors }: Packages) {
    const {
        asyncValidatorHandler,
        createHandler,
        initializeApiResponse,
        notFoundHandler,
        apiErrorHandler
    } = response
    const { NotFoundError, ConflictError, ApiError, UnauthenticatedUserError } = errors
    const users = new Map([['1', { id: '1', email: 'ada@example.com' }]])

    const app = express()
    app.use(express.json({ limit: '1kb' }))

    app.get(
        '/users/:id',
        // Express 5 types params as string | string[]; a schema narrows it to a string.
        asyncValidatorHandler({ params: z.object({ id: z.string() }) }, async (req) => {
            const user = users.get(req.params.id)
            if (!user) throw new NotFoundError('User not found.')
            return user
        })
    )

    app.get(
        '/users',
        asyncValidatorHandler(
            { query: z.object({ page: z.coerce.number().int().min(1).default(1) }) },
            async (req) => {
                return initializeApiResponse()
                    .setData([...users.values()])
                    .setAdditional({ page: req.query.page, pageType: typeof req.query.page })
            }
        )
    )

    app.post(
        '/users',
        asyncValidatorHandler(
            {
                body: z.object({ email: z.email(), password: z.string().min(8) }),
                query: z.object({ invite: z.string().optional() })
            },
            async (req, res) => {
                const taken = [...users.values()].some((user) => user.email === req.body.email)
                if (taken) {
                    throw new ConflictError('Email taken.', {
                        errors: { email: 'This email is already in use.' }
                    })
                }
                const user = { id: String(users.size + 1), email: req.body.email }
                res.location(`/users/${user.id}`)
                return initializeApiResponse()
                    .setStatusCode(201)
                    .setData(user)
                    .setMessage('Created.')
            }
        )
    )

    app.delete(
        '/users/:id',
        asyncValidatorHandler(async () => undefined)
    )

    app.get(
        '/rate-limited',
        asyncValidatorHandler(async (_req, res) => {
            res.set('Retry-After', '30')
            throw new ApiError('Slow down.', { status: 429, code: 'rate_limited' })
        })
    )

    app.get(
        '/crash',
        asyncValidatorHandler(async () => {
            throw new Error('connect ECONNREFUSED postgres://app:secret@db')
        })
    )

    app.get(
        '/stream',
        asyncValidatorHandler(async (_req, res) => {
            res.write('[1,')
            throw new Error('stream failed')
        })
    )

    app.get('/plain-middleware', (_req, _res, next) => next(new NotFoundError('Store not found.')))

    app.get(
        '/auth',
        asyncValidatorHandler(async (_req, res, next) => {
            res.locals.user = 'ada'
            next()
        }),
        (_req, res) => void res.json({ user: res.locals.user })
    )

    // Middleware mounted with use() that returns nothing continues, as in 0.x.
    const account = express.Router()
    account.use(
        asyncValidatorHandler(async (req, res) => {
            if (req.headers.authorization !== 'Bearer ada') throw new UnauthenticatedUserError()
            res.locals.user = 'ada'
        })
    )
    account.get('/me', (_req, res) => void res.json({ user: res.locals.user }))
    app.use('/account', account)

    const authHandler = createHandler({
        context: async (req) => {
            const user = req.get('x-user')
            if (!user) throw new UnauthenticatedUserError()
            return { user }
        }
    })
    app.get(
        '/profile',
        authHandler((_req, ctx) => ctx)
    )
    app.put(
        '/orders/:id',
        authHandler(
            {
                params: z.object({ id: z.coerce.number() }),
                body: z.object({ note: z.string() })
            },
            (req, ctx) => ({ id: req.params.id, note: req.body.note, by: ctx.user })
        )
    )

    app.use(notFoundHandler)
    app.use(apiErrorHandler)
    return app
}

describe.each(matrix)('%s', (name, load, express) => {
    const isExpress4 = name.endsWith('Express 4')
    let app: ReturnType<typeof buildApp>
    let packages: Packages
    const onServerError = vi.fn()
    const unhandled = vi.fn()

    beforeAll(async () => {
        packages = await load()
        app = buildApp(express, packages)
        // An async error that escaped would crash an Express 4 app in production.
        process.on('unhandledRejection', unhandled)
    })
    afterAll(() => {
        process.off('unhandledRejection', unhandled)
        packages.response.setResponseOptions({ onServerError: null, mapError: null })
    })
    beforeEach(() => {
        onServerError.mockClear()
        packages.response.setResponseOptions({ onServerError, mapError: null })
    })

    it('sends returned data as 200 { data }', async () => {
        const res = await request(app).get('/users/1')
        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toMatch(/^application\/json/)
        expect(res.body).toEqual({ data: { id: '1', email: 'ada@example.com' } })
    })

    it('sends a built ApiResponse with its status, headers, message and data', async () => {
        const res = await request(app)
            .post('/users')
            .send({ email: 'grace@example.com', password: 'long enough' })
        expect(res.status).toBe(201)
        expect(res.headers.location).toBe('/users/2')
        expect(res.body).toEqual({
            data: { id: '2', email: 'grace@example.com' },
            message: 'Created.'
        })
    })

    it('replaces req.query with the parsed, coerced value', async () => {
        const res = await request(app).get('/users?page=3')
        expect(res.body).toMatchObject({ page: 3, pageType: 'number' })
        expect((await request(app).get('/users')).body.page).toBe(1)
    })

    it('sends every field error of body and query at once', async () => {
        const res = await request(app)
            .post('/users?invite=1&invite=2')
            .send({ email: 'not-an-email', password: 'short' })
        expect(res.status).toBe(400)
        expect(res.body.errorCode).toBe('validation_failed')
        expect(Object.keys(res.body.errors).sort()).toEqual(['email', 'invite', 'password'])
        expect(res.body.message).toBe(res.body.error)
    })

    it('rejects a request without a body', async () => {
        const res = await request(app).post('/users')
        expect(res.status).toBe(400)
        // Express 4's body parser sets req.body to {} when there is no body, so each required
        // field is missing; Express 5 leaves it undefined, so the error is about the body.
        expect(Object.keys(res.body.errors).sort()).toEqual(
            isExpress4 ? ['email', 'password'] : ['body']
        )
    })

    it('sends a thrown ApiError with its status, code and field errors', async () => {
        const res = await request(app)
            .post('/users')
            .send({ email: 'ada@example.com', password: 'long enough' })
        expect(res.status).toBe(409)
        expect(res.body).toEqual({
            message: 'Email taken.',
            error: 'Email taken.',
            errorCode: 'conflict',
            errors: { email: ['This email is already in use.'] }
        })
    })

    it('keeps headers such as Retry-After on an error response', async () => {
        const res = await request(app).get('/rate-limited')
        expect(res.status).toBe(429)
        expect(res.headers['retry-after']).toBe('30')
        expect(res.body.errorCode).toBe('rate_limited')
    })

    it('sends 204 when the function returns nothing', async () => {
        const res = await request(app).delete('/users/1')
        expect(res.status).toBe(204)
        expect(res.text).toBe('')
    })

    it('continues after use() middleware that returns nothing, and sends what it throws', async () => {
        const res = await request(app).get('/account/me').set('Authorization', 'Bearer ada')
        expect(res.status).toBe(200)
        expect(res.body).toEqual({ user: 'ada' })

        const denied = await request(app).get('/account/me')
        expect(denied.status).toBe(401)
        expect(denied.body.errorCode).toBe('unauthenticated')
    })

    it('passes the context from createHandler, and sends its 401 before validating', async () => {
        const profile = await request(app).get('/profile').set('x-user', 'ada')
        expect(profile.status).toBe(200)
        expect(profile.body).toEqual({ data: { user: 'ada' } })

        const order = request(app).put('/orders/7').set('x-user', 'ada')
        expect((await order.send({ note: 'Glass' })).body).toEqual({
            data: { id: 7, note: 'Glass', by: 'ada' }
        })
        expect((await request(app).put('/orders/nope').set('x-user', 'ada')).status).toBe(400)

        const denied = await request(app).put('/orders/nope')
        expect(denied.status).toBe(401)
        expect(denied.body.errorCode).toBe('unauthenticated')
    })

    it('sends 404 for an unknown route and for a NotFoundError', async () => {
        const unknown = await request(app).get('/nope')
        expect(unknown.status).toBe(404)
        expect(unknown.body).toEqual({
            message: 'Route not found.',
            error: 'Route not found.',
            errorCode: 'not_found'
        })
        expect((await request(app).get('/users/9')).body.message).toBe('User not found.')
    })

    it('sends body-parser errors: malformed JSON (400) and a body over the limit (413)', async () => {
        const malformed = await request(app)
            .post('/users')
            .set('Content-Type', 'application/json')
            .send('{"email":')
        expect(malformed.status).toBe(400)
        expect(malformed.body.errorCode).toBe('bad_request')

        const tooLarge = await request(app)
            .post('/users')
            .send({ email: 'a@b.co', password: 'x'.repeat(2000) })
        expect(tooLarge.status).toBe(413)
        expect(tooLarge.body.errorCode).toBe('payload_too_large')
    })

    it('hides an unexpected error behind a 500 and passes it, with the request, to onServerError', async () => {
        const res = await request(app).get('/crash')
        await tick()
        expect(res.status).toBe(500)
        expect(JSON.stringify(res.body)).not.toContain('secret')
        expect(res.body.errorCode).toBe('server_error')
        expect(onServerError).toHaveBeenCalledTimes(1)
        const [error, req] = onServerError.mock.calls[0]
        expect(error.message).toContain('ECONNREFUSED')
        expect(req.path).toBe('/crash')
    })

    it('maps library errors with mapError', async () => {
        packages.response.setResponseOptions({
            mapError: (error) =>
                error instanceof Error && error.message.includes('ECONNREFUSED')
                    ? new packages.errors.ApiError('Try again soon.', { status: 503 })
                    : undefined
        })
        const res = await request(app).get('/crash')
        expect(res.status).toBe(503)
        expect(res.body).toMatchObject({
            message: 'Try again soon.',
            errorCode: 'service_unavailable'
        })
    })

    it('sends errors from plain middleware through apiErrorHandler', async () => {
        const res = await request(app).get('/plain-middleware')
        expect(res.status).toBe(404)
        expect(res.body.message).toBe('Store not found.')
    })

    it('runs as middleware when the function calls next()', async () => {
        expect((await request(app).get('/auth')).body).toEqual({ user: 'ada' })
    })

    it('closes a half-sent response and reports the error', async () => {
        const outcome = await request(app)
            .get('/stream')
            .timeout(2000)
            .then(
                () => 'completed',
                (error: { code?: string }) => error.code
            )
        await tick()
        expect(outcome).toBe('ECONNRESET')
        expect(onServerError.mock.calls[0][0].message).toBe('stream failed')
    })

    it('never leaves an unhandled rejection behind', async () => {
        await tick()
        expect(unhandled).not.toHaveBeenCalled()
    })
})
