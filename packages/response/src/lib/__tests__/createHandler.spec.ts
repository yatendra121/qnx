import { createHmac, timingSafeEqual } from 'node:crypto'
import { get } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ServerError,
    UnauthenticatedUserError
} from '@qnx/errors'
import {
    apiErrorHandler,
    apiHandler,
    createHandler,
    initializeApiResponse,
    setResponseOptions
} from '@qnx/response'
import type { ContextExecuteFun, RequestSchemas } from '@qnx/response'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function jsonApp() {
    const app = express()
    app.use(express.json())
    return app
}

interface Auth {
    userId: string
}

const getAuth = (req: Request): Auth => {
    const userId = req.get('x-user')
    if (!userId) throw new UnauthenticatedUserError()
    return { userId }
}

const unauthenticated = {
    message: 'Unauthenticated',
    error: 'Unauthenticated',
    errorCode: 'unauthenticated'
}

const idParams = z.object({ id: z.coerce.number().int() })

afterEach(() => setResponseOptions({ onServerError: null, mapError: null }))

describe('createHandler context', () => {
    const contexts: Array<[string, (req: Request) => Auth | PromiseLike<Auth>]> = [
        ['sync', getAuth],
        [
            'async',
            async (req) => {
                await tick()
                return getAuth(req)
            }
        ],
        // Not a Promise instance, as some query builders return.
        [
            'thenable',
            (req) => ({
                then: (onValue, onError) => Promise.resolve(getAuth(req)).then(onValue, onError)
            })
        ]
    ]

    it.each(contexts)('passes what a %s function returns to both forms', async (_, context) => {
        const handlerWithAuth = createHandler({ context })
        const app = jsonApp()
        app.get(
            '/me',
            handlerWithAuth((_req, ctx) => ctx)
        )
        app.get(
            '/orders/:id',
            handlerWithAuth({ params: idParams }, (req, ctx) => ({ ...ctx, id: req.params.id }))
        )

        const me = await request(app).get('/me').set('x-user', 'ada')
        expect(me.status).toBe(200)
        expect(me.body).toEqual({ data: { userId: 'ada' } })

        const order = await request(app).get('/orders/7').set('x-user', 'ada')
        expect(order.status).toBe(200)
        expect(order.body).toEqual({ data: { userId: 'ada', id: 7 } })
    })

    it.each([undefined, null, 0, ''])('passes a context of %j as it is', async (value) => {
        const func = vi.fn<ContextExecuteFun<Request, unknown>>(() => 'ok')
        const app = jsonApp()
        app.get('/', createHandler({ context: () => value })(func))

        expect((await request(app).get('/')).body).toEqual({ data: 'ok' })
        expect(func.mock.calls[0][1]).toBe(value)
    })

    it('calls the function with (req, ctx, res, next)', async () => {
        const ctx = { userId: 'ada' }
        const func = vi.fn<ContextExecuteFun<unknown, Auth>>(() => 'ok')
        const handlerWithAuth = createHandler({ context: () => ctx })
        const seen: Array<[Request, Response]> = []
        const app = jsonApp()
        app.use((req, res, next) => {
            seen.push([req, res])
            next()
        })
        app.get('/plain', handlerWithAuth(func))
        app.get('/schemas/:id', handlerWithAuth({ params: idParams }, func))

        await request(app).get('/plain')
        await request(app).get('/schemas/1')

        expect(func).toHaveBeenCalledTimes(2)
        for (const [index, args] of func.mock.calls.entries()) {
            expect(args).toHaveLength(4)
            expect(args[0]).toBe(seen[index][0])
            expect(args[1]).toBe(ctx)
            expect(args[2]).toBe(seen[index][1])
            expect(args[3]).toBeTypeOf('function')
        }
    })

    it('runs context once per request, with the request only', async () => {
        const context = vi.fn((req: Request) => getAuth(req))
        const handlerWithAuth = createHandler({ context })
        const app = jsonApp()
        app.get(
            '/orders/:id',
            handlerWithAuth({ params: idParams }, (_req, ctx) => [ctx.userId, ctx.userId])
        )
        // Not when the handler is created: there is no request yet.
        expect(context).not.toHaveBeenCalled()

        await request(app).get('/orders/1').set('x-user', 'ada')
        expect(context).toHaveBeenCalledTimes(1)
        expect(context.mock.calls[0]).toHaveLength(1)

        await request(app).get('/orders/1').set('x-user', 'grace')
        expect(context).toHaveBeenCalledTimes(2)
    })

    it('runs context, then validation, then the function', async () => {
        const order: string[] = []
        const handler = createHandler({
            context: async (req) => {
                await tick()
                // Still the raw request: the schema hasn't turned the id into a number.
                order.push(`context ${typeof req.params.id}`)
            }
        })
        const params = idParams.refine(() => order.push('validation') > 0)
        const app = jsonApp()
        app.get(
            '/:id',
            handler({ params }, (req) => void order.push(`function ${typeof req.params.id}`))
        )

        await request(app).get('/1')

        expect(order).toEqual(['context string', 'validation', 'function number'])
    })

    it("keeps concurrent requests' contexts apart", async () => {
        const handlerWithAuth = createHandler({
            context: async (req) => {
                const auth = getAuth(req)
                // The first request finishes last.
                await new Promise((resolve) => setTimeout(resolve, auth.userId === 'a' ? 30 : 0))
                return auth
            }
        })
        const app = jsonApp()
        app.get(
            '/',
            handlerWithAuth(async (req, ctx) => {
                await tick()
                return [req.get('x-user'), ctx.userId]
            })
        )

        const responses = await Promise.all(
            ['a', 'b', 'c'].map((user) => request(app).get('/').set('x-user', user))
        )

        expect(responses.map(({ body }) => body.data)).toEqual([
            ['a', 'a'],
            ['b', 'b'],
            ['c', 'c']
        ])
    })
})

describe('createHandler in the request lifecycle', () => {
    it('keeps many overlapping requests apart, whatever their outcome', async () => {
        const context = vi.fn(async (req: Request) => {
            await new Promise((resolve) => setTimeout(resolve, Math.random() * 10))
            return getAuth(req)
        })
        const func = vi.fn<ContextExecuteFun<Request, Auth>>()
        const app = jsonApp()
        app.get(
            '/orders/:id',
            createHandler({ context })({ params: idParams }, async (req, ctx, res, next) => {
                func(req as never, ctx, res, next)
                await tick()
                return { header: req.get('x-user'), ctx: ctx.userId, id: req.params.id }
            })
        )
        const server = app.listen(0)

        try {
            await Promise.all(
                Array.from({ length: 60 }, async (_value, index) => {
                    const valid = index % 3 !== 1
                    const call = request(server).get(`/orders/${valid ? index : 'nope'}`)
                    // A third are signed out, a third invalid, and a third succeed.
                    const response = await (index % 3 === 0
                        ? call
                        : call.set('x-user', `user-${index}`))
                    expect(response.status).toBe([401, 400, 200][index % 3])
                    if (response.status === 200)
                        expect(response.body.data).toEqual({
                            header: `user-${index}`,
                            ctx: `user-${index}`,
                            id: index
                        })
                })
            )
        } finally {
            server.close()
        }
        expect(context).toHaveBeenCalledTimes(60)
        expect(func).toHaveBeenCalledTimes(20)
    })

    it("passes next('route') on, and the next handler creates its own context", async () => {
        let contexts = 0
        const handler = createHandler({ context: () => ++contexts })
        const skipped = vi.fn()
        const app = jsonApp()
        app.get(
            '/',
            handler((_req, _ctx, _res, next) => next('route')),
            skipped
        )
        app.get(
            '/',
            handler((_req, ctx) => ctx)
        )

        expect((await request(app).get('/')).body).toEqual({ data: 2 })
        expect(skipped).not.toHaveBeenCalled()
    })

    it('keeps the first response when the request was answered while context ran', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = jsonApp()
        app.use((_req, res, next) => {
            setTimeout(() => res.status(503).json({ timeout: true }), 5)
            next()
        })
        const done = new Promise<void>((resolve) => {
            app.get(
                '/',
                createHandler({
                    context: () => new Promise((ready) => setTimeout(ready, 30))
                })(() => {
                    setTimeout(resolve, 5)
                    return 'late'
                })
            )
        })

        const response = await request(app).get('/')
        await done

        expect(response.status).toBe(503)
        expect(response.body).toEqual({ timeout: true })
        expect(onServerError).not.toHaveBeenCalled()
    })

    it('survives a client that disconnects while context runs', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        let contextStarted: () => void = () => undefined
        const started = new Promise<void>((resolve) => (contextStarted = resolve))
        const app = jsonApp()
        const finished = new Promise<boolean>((resolve) => {
            app.get(
                '/',
                createHandler({
                    context: async (req) => {
                        const closed = new Promise((done) => req.res?.once('close', done))
                        contextStarted()
                        await closed
                    }
                })((_req, _ctx, res) => {
                    setTimeout(() => resolve(res.closed), 5)
                    return 'nobody reads this'
                })
            )
        })
        const server = app.listen(0)

        try {
            const client = get({ port: (server.address() as AddressInfo).port })
            client.on('error', () => undefined)
            await started
            client.destroy()
            // An unhandled rejection or exception would fail the test run.
            expect(await finished).toBe(true)
            expect(onServerError).not.toHaveBeenCalled()
        } finally {
            server.close()
        }
    })

    it('leaves the request body readable as a stream after an async context', async () => {
        const app = express()
        app.post(
            '/',
            createHandler({ context: tick })(async (req) => {
                let length = 0
                for await (const chunk of req) length += (chunk as Buffer).length
                return length
            })
        )

        const response = await request(app)
            .post('/')
            .set('content-type', 'application/octet-stream')
            .send(Buffer.alloc(200_000))
        expect(response.body).toEqual({ data: 200_000 })
    })

    it('continues from middleware that calls next(), also after a route that did', async () => {
        const app = jsonApp()
        // Express leaves req.route set after this route, so returning nothing in the middleware
        // would send 204 here; calling next() always continues.
        app.all('/items', (_req, _res, next) => next())
        app.use(
            createHandler({ context: getAuth })((_req, ctx, res, next) => {
                res.locals.user = ctx.userId
                next()
            })
        )
        app.get('/items', (_req, res) => void res.json(res.locals))

        const response = await request(app).get('/items').set('x-user', 'ada')
        expect(response.status).toBe(200)
        expect(response.body).toEqual({ user: 'ada' })
    })
})

describe('createHandler for a signed webhook', () => {
    type RawRequest = Request & { rawBody?: Buffer }
    const sign = (body: string) => createHmac('sha256', 'test-key').update(body).digest('hex')
    const app = express()
    // The signature covers the bytes as sent, which express.json() doesn't keep by itself.
    app.use(
        express.json({
            verify: (req, _res, buffer) => {
                ;(req as RawRequest).rawBody = buffer
            }
        })
    )
    const handlerWithWebhook = createHandler({
        context: (req: RawRequest) => {
            const expected = Buffer.from(sign(req.rawBody?.toString() ?? ''))
            const received = Buffer.from(req.get('x-signature') ?? '')
            if (received.length !== expected.length || !timingSafeEqual(received, expected))
                throw new ForbiddenError('Bad signature.')
            return { provider: 'shop' as const }
        }
    })
    app.post(
        '/webhook',
        handlerWithWebhook({ body: z.object({ event: z.string() }) }, (req, ctx) => ({
            ...ctx,
            event: req.body.event
        }))
    )
    const post = (body: string, signature: string) =>
        request(app)
            .post('/webhook')
            .set('content-type', 'application/json')
            .set('x-signature', signature)
            .send(body)

    it('checks the signature of the raw body before validating it', async () => {
        // Spacing that JSON.stringify(req.body) wouldn't reproduce.
        const body = '{ "event" : "paid" }'
        expect((await post(body, sign(body))).body).toEqual({
            data: { provider: 'shop', event: 'paid' }
        })
        expect((await post('{}', sign('{}'))).status).toBe(400)
        // Forged and invalid: the sender learns nothing about the schema.
        const forged = await post('{}', sign(body))
        expect(forged.status).toBe(403)
        expect(forged.body.errors).toBeUndefined()
    })
})

describe('createHandler when context throws', () => {
    const contexts: Array<[string, (error: unknown) => (req: Request) => unknown]> = [
        [
            'throws',
            (error) => () => {
                throw error
            }
        ],
        ['rejects', (error) => () => Promise.reject(error)]
    ]

    it.each(contexts)(
        'sends 401 when it %s, without validating or running the function',
        async (_, failing) => {
            const validate = vi.fn(() => true)
            const func = vi.fn()
            const handler = createHandler({ context: failing(new UnauthenticatedUserError()) })
            const app = jsonApp()
            app.post('/plain', handler(func))
            app.post('/schemas', handler({ body: z.any().refine(validate) }, func))

            for (const path of ['/plain', '/schemas']) {
                const response = await request(app).post(path).send({})
                expect(response.status, path).toBe(401)
                expect(response.body, path).toEqual(unauthenticated)
            }
            expect(validate).not.toHaveBeenCalled()
            expect(func).not.toHaveBeenCalled()
        }
    )

    it('prefers the authentication error to validation errors', async () => {
        const app = jsonApp()
        app.get(
            '/orders/:id',
            createHandler({ context: getAuth })({ params: idParams }, (req) => req.params.id)
        )

        expect((await request(app).get('/orders/nope')).body).toEqual(unauthenticated)

        const signedIn = await request(app).get('/orders/nope').set('x-user', 'ada')
        expect(signedIn.status).toBe(400)
        expect(signedIn.body.errorCode).toBe('validation_failed')
        expect(Object.keys(signedIn.body.errors)).toEqual(['id'])
    })

    it.each(contexts)('passes an error to mapError when it %s', async (_, failing) => {
        const error = new Error('session store is busy')
        const mapError = vi.fn(() => new ConflictError('Sign in again.'))
        const onServerError = vi.fn()
        setResponseOptions({ mapError, onServerError })
        const app = jsonApp()
        app.get('/', createHandler({ context: failing(error) })(vi.fn()))

        const response = await request(app).get('/')
        await tick()

        expect(response.status).toBe(409)
        expect(response.body.message).toBe('Sign in again.')
        expect(mapError).toHaveBeenCalledExactlyOnceWith(error, expect.anything())
        expect(onServerError).not.toHaveBeenCalled()
    })

    it.each(contexts)(
        'sends a generic 500 and calls onServerError when it %s an unexpected error',
        async (_, failing) => {
            const error = new Error('redis://secret@10.0.0.5 refused')
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const app = jsonApp()
            app.get('/', createHandler({ context: failing(error) })(vi.fn()))

            const response = await request(app).get('/')
            await tick()

            expect(response.status).toBe(500)
            expect(response.body.errorCode).toBe('server_error')
            expect(response.text).not.toContain('secret')
            expect(onServerError).toHaveBeenCalledTimes(1)
            expect(onServerError.mock.calls[0][0]).toBe(error)
            expect(onServerError.mock.calls[0][1].originalUrl).toBe('/')
        }
    )
})

describe('createHandler when context throws something unusual', () => {
    const throwingName = Object.defineProperty({}, 'name', {
        get() {
            throw new Error('no name')
        }
    })
    it.each([
        ['undefined', undefined],
        ['null', null],
        ['a string', 'no session'],
        ['an object without a prototype', Object.create(null)],
        ['an object whose name throws', throwingName]
    ])('sends a 500 and reports an Error for %s', async (_label, thrown) => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const func = vi.fn()
        const app = jsonApp()
        app.get('/', createHandler({ context: () => Promise.reject(thrown) })(func))

        const response = await request(app).get('/')
        await tick()

        expect(response.status).toBe(500)
        expect(response.body.errorCode).toBe('server_error')
        expect(func).not.toHaveBeenCalled()
        expect(onServerError).toHaveBeenCalledTimes(1)
        expect(onServerError.mock.calls[0][0]).toBeInstanceOf(Error)
    })
})

describe('handlers created separately', () => {
    it('each use their own context', async () => {
        const getWebhook = vi.fn((req: Request) => {
            if (req.get('x-signature') !== 'valid') throw new ForbiddenError('Bad signature.')
            return { event: 'paid' }
        })
        const auth = vi.fn(getAuth)
        const handlerWithAuth = createHandler({ context: auth })
        const handlerWithWebhook = createHandler({ context: getWebhook })
        const app = jsonApp()
        app.get(
            '/me',
            handlerWithAuth((_req, ctx) => ctx)
        )
        app.post(
            '/webhook',
            handlerWithWebhook((_req, ctx) => ctx)
        )

        expect((await request(app).get('/me').set('x-user', 'ada')).body.data).toEqual({
            userId: 'ada'
        })
        expect(getWebhook).not.toHaveBeenCalled()

        const webhook = await request(app).post('/webhook').set('x-signature', 'valid')
        expect(webhook.body.data).toEqual({ event: 'paid' })
        expect(auth).toHaveBeenCalledTimes(1)

        // Each fails with its own error, and the other still works.
        expect((await request(app).post('/webhook')).status).toBe(403)
        expect((await request(app).get('/me')).status).toBe(401)
    })
})

describe('createHandler mistakes fail at startup', () => {
    it.each([
        ['no options', undefined],
        ['null', null],
        ['no context', {}],
        ['a context that is a value', { context: { userId: 'ada' } }],
        ['a context that is null', { context: null }],
        ['the function itself', getAuth]
    ])('for %s', (_label, options) => {
        expect(() => createHandler(options as never)).toThrow(
            new TypeError(
                'createHandler needs a context function, such as { context: (req) => getAuth(req) }.'
            )
        )
    })

    const handler = createHandler({ context: () => 1 })

    it('for a route without a function', () => {
        const message = 'A handler from createHandler needs a function to run for each request.'
        expect(() => handler(undefined as never)).toThrow(new TypeError(message))
        expect(() => handler({ params: idParams }, undefined as never)).toThrow(
            new TypeError(message)
        )
    })

    // Each would skip validation on every request. `undefined` gets past TypeScript when the
    // schemas come from a circular import.
    it.each<[string, unknown[]]>([
        ['undefined schemas', [undefined, () => 1]],
        ['null schemas', [null, () => 1]],
        ['schemas after the function', [() => 1, { params: idParams }]]
    ])('for %s', (_label, args) => {
        expect(() => (handler as (...args: unknown[]) => unknown)(...args)).toThrow(
            new TypeError(
                'A handler from createHandler takes (handler) or (schemas, handler), with schemas such as { body: schema }.'
            )
        )
    })

    it('for invalid schemas', () => {
        expect(() => handler({ headers: idParams } as never, () => 1)).toThrow(
            new TypeError(
                'A handler from createHandler validates only body, query and params, not "headers".'
            )
        )
        expect(() => handler({ body: {} } as never, () => 1)).toThrow(
            /body schema isn't a Standard Schema/
        )
        expect(() => handler({ body: undefined }, () => 1)).toThrow(/body schema is undefined/)
    })
})

describe('everything else is the same as apiHandler', () => {
    type Func = (req: Request, res: Response, next: NextFunction) => unknown
    const withContext = createHandler({ context: async () => ({ userId: 'ada' }) })
    /** The same function and schemas, through each API. */
    const unusedNext = () => expect.unreachable('func does not take next')
    const both = (func: Func, schemas?: RequestSchemas) =>
        schemas
            ? [
                  apiHandler(schemas, func as never),
                  withContext(schemas, (req, _ctx, res, next) => func(req as never, res, next))
              ]
            : [
                  apiHandler(func),
                  // Middleware that takes next() has to call it, so take it only when func does.
                  func.length < 3
                      ? withContext((req, _ctx, res) => func(req, res, unusedNext))
                      : withContext((req, _ctx, res, next) => func(req, res, next))
              ]

    const call = async (register: (app: express.Express) => void, send: object = {}) => {
        const app = jsonApp()
        register(app)
        app.use((_req, res) => void res.status(404).json({ reached: 'next' }))
        app.use(apiErrorHandler)
        const { status, body, text, headers } = await request(app)
            .post('/items/5?page=2')
            .send(send)
        return { status, body, text, type: headers['content-type'], custom: headers['x-custom'] }
    }

    const body = z.object({ name: z.string().min(1), tags: z.array(z.string()).default([]) })
    const query = z.object({ page: z.coerce.number() })

    const cases: Array<[string, number, Func, { schemas?: RequestSchemas; send?: object }?]> = [
        ['returns data', 200, () => ({ ok: true })],
        ['returns null', 200, () => null],
        ['returns a promise of data', 200, async () => [1, 2]],
        [
            'returns an ApiResponse',
            201,
            () => initializeApiResponse().setData(1).setStatusCode(201)
        ],
        ['returns nothing', 204, () => undefined],
        ['responds with res and returns it', 202, (_req, res) => res.status(202).send('raw')],
        ['responds with res and returns nothing', 200, (_req, res) => void res.json({ raw: 1 })],
        ['sets a header', 200, (_req, res) => void res.set('x-custom', 'yes').json({})],
        ['calls next()', 404, (_req, _res, next) => next()],
        ['calls next() and returns a value', 404, (_req, _res, next) => (next(), 'ignored')],
        ['calls next(error)', 403, (_req, _res, next) => next(new ForbiddenError())],
        ['throws an ApiError', 404, () => Promise.reject(new NotFoundError('No item.'))],
        ['throws a ZodError', 400, () => z.object({ a: z.string() }).parse({})],
        ['throws an unexpected error', 500, () => Promise.reject(new Error('secret'))],
        ['throws a ServerError', 500, () => Promise.reject(new ServerError('Down.'))],
        [
            'gets a valid request',
            200,
            (req) => ({ body: req.body, query: req.query, params: req.params }),
            { schemas: { body, query, params: idParams }, send: { name: 'x' } }
        ],
        [
            'gets an invalid request',
            400,
            () => 'never',
            { schemas: { body, query: z.object({ page: z.literal('1') }) }, send: { name: '' } }
        ],
        ['returns nothing, with schemas', 204, () => undefined, { schemas: { query } }]
    ]

    it.each(cases)('when it %s: %i', async (_label, status, func, options) => {
        const { schemas, send } = options ?? {}
        setResponseOptions({ onServerError: () => undefined })
        const [plain, contextual] = await Promise.all(
            both(func, schemas).map((handler) =>
                call((app) => app.post('/items/:id', handler), send)
            )
        )
        expect(plain.status).toBe(status)
        expect(contextual).toEqual(plain)
    })

    it.each<[string, number, Func]>([
        ['returns nothing', 404, () => undefined],
        ['returns a value', 200, () => ({ down: true })],
        ['responds without a return', 200, (_req, res) => void res.json({ early: true })],
        ['calls next() in a callback', 404, (_req, _res, next) => void setTimeout(() => next(), 5)],
        ['throws', 403, () => Promise.reject(new ForbiddenError())]
    ])('as middleware mounted with use(), when it %s: %i', async (_label, status, func) => {
        const [plain, contextual] = await Promise.all(
            both(func).map((handler) => call((app) => app.use(handler)))
        )
        expect(plain.status).toBe(status)
        expect(contextual).toEqual(plain)
    })

    it('reports an error thrown after next() instead of sending it', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const error = new Error('late')
        const app = jsonApp()
        app.get(
            '/',
            withContext(async (_req, _ctx, _res, next) => {
                next()
                throw error
            }) satisfies RequestHandler,
            (_req, res) => void res.json({ reached: true })
        )

        expect((await request(app).get('/')).body).toEqual({ reached: true })
        await tick()
        expect(onServerError).toHaveBeenCalledExactlyOnceWith(error, expect.anything())
    })
})

describe('apiHandler without schemas', () => {
    it('still calls the function in the same tick as Express', () => {
        const func = vi.fn()
        void apiHandler(func)({} as Request, { status: vi.fn() } as never, vi.fn())
        expect(func).toHaveBeenCalledTimes(1)
    })
})
