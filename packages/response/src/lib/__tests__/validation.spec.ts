import express from 'express'
import express4 from 'express4'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import * as zm from 'zod/mini'
import { apiHandler, setResponseOptions, apiErrorHandler, notFoundHandler } from '@qnx/response'
import type { StandardSchemaV1 } from '@qnx/response'

const appWith = (route: express.RequestHandler, method: 'get' | 'post' = 'post') => {
    const app = express()
    app.use(express.json())
    app[method]('/items/:id', route)
    app.use(notFoundHandler)
    app.use(apiErrorHandler)
    return app
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

const params = z.object({ id: z.coerce.number().int() })
const query = z.object({ page: z.coerce.number().default(1) })
const body = z.object({ name: z.string().min(2), tags: z.array(z.string()).default([]) })

describe('apiHandler with schemas', () => {
    it("passes the schemas' output to the function", async () => {
        const route = apiHandler({ body, query, params }, async (req) => ({
            body: req.body,
            query: req.query,
            params: req.params
        }))

        const response = await request(appWith(route)).post('/items/7?page=3').send({ name: 'Pen' })

        expect(response.status).toBe(200)
        expect(response.body.data).toEqual({
            body: { name: 'Pen', tags: [] },
            query: { page: 3 },
            params: { id: 7 }
        })
    })

    it.each([
        ['Express 5', express],
        ['Express 4', express4 as unknown as typeof express]
    ])('passes the parsed values on to later handlers, in %s', async (_name, createApp) => {
        const app = createApp()
        const validate = apiHandler({ params, query }, (_req, _res, next) => next())
        const read = apiHandler((req) => [req.params.id, req.query.page])
        app.get('/route/:id', validate, read)
        app.use('/middleware/:id', validate)
        app.get('/middleware/:id', read)

        expect((await request(app).get('/route/7?page=2')).body.data).toEqual([7, 2])
        // Express sets the params again for each route.
        expect((await request(app).get('/middleware/7?page=2')).body.data).toEqual(['7', 2])
    })

    it('applies query defaults on Express 5, where req.query is a getter', async () => {
        const route = apiHandler({ query }, async (req) => req.query)
        const response = await request(appWith(route, 'get')).get('/items/1')
        expect(response.body.data).toEqual({ page: 1 })
    })

    it('sends every field error from every part, and does not call the function', async () => {
        const fn = vi.fn()
        const route = apiHandler({ body, query, params }, fn)

        const response = await request(appWith(route)).post('/items/abc?page=x').send({ name: 'P' })

        expect(fn).not.toHaveBeenCalled()
        expect(response.status).toBe(400)
        expect(Object.keys(response.body.errors)).toEqual(['id', 'page', 'name'])
        expect(response.body.message).toBe(response.body.errors.id[0])
        expect(response.body.error).toBe(response.body.message)
    })

    it('uses dotted keys for nested fields', async () => {
        const route = apiHandler({ body }, async () => 'ok')
        const response = await request(appWith(route))
            .post('/items/1')
            .send({ name: 'Pen', tags: ['a', 2] })
        expect(Object.keys(response.body.errors)).toEqual(['tags.1'])
    })

    it('sends a message once when two checks of a field fail with the same one', async () => {
        const password = z
            .string()
            .min(8, 'Too weak.')
            .regex(/\d/, 'Too weak.')
            .regex(/[A-Z]/, 'No capital.')
        const route = apiHandler({ body: z.object({ password }) }, () => 'ok')

        const response = await request(appWith(route)).post('/items/1').send({ password: 'abc' })

        expect(response.body.errors).toEqual({ password: ['Too weak.', 'No capital.'] })
    })

    it("keys an error about a whole part by the part's name", async () => {
        const route = apiHandler({ body }, async () => 'ok')
        const response = await request(appWith(route)).post('/items/1')
        expect(response.status).toBe(400)
        expect(Object.keys(response.body.errors)).toEqual(['body'])
    })

    it('runs async refinements', async () => {
        const unique = z.object({
            email: z
                .email()
                .refine(async (email) => email !== 'taken@example.com', 'Email is taken.')
        })
        const route = apiHandler({ body: unique }, async (req) => req.body)

        const response = await request(appWith(route))
            .post('/items/1')
            .send({ email: 'taken@example.com' })

        expect(response.status).toBe(400)
        expect(response.body.errors).toEqual({ email: ['Email is taken.'] })
    })

    it('works with zod/mini and any other Standard Schema', async () => {
        // A hand-written schema whose path segments are objects, as the spec allows.
        const positive: StandardSchemaV1<unknown, { count: number }> = {
            '~standard': {
                version: 1,
                vendor: 'test',
                validate: (value) => {
                    const count = (value as { count?: unknown }).count
                    return typeof count === 'number' && count > 0
                        ? { value: { count } }
                        : { issues: [{ message: 'Must be positive.', path: [{ key: 'count' }] }] }
                }
            }
        }
        const app = appWith(apiHandler({ body: positive }, async (req) => req.body.count))
        expect((await request(app).post('/items/1').send({ count: 2 })).body.data).toBe(2)
        expect((await request(app).post('/items/1').send({ count: 0 })).body.errors).toEqual({
            count: ['Must be positive.']
        })

        const mini = apiHandler({ body: zm.object({ name: zm.string() }) }, async (req) => req.body)
        expect((await request(appWith(mini)).post('/items/1').send({})).status).toBe(400)
    })

    it('awaits a schema that validates asynchronously', async () => {
        const later: StandardSchemaV1<unknown, string> = {
            '~standard': {
                version: 1,
                vendor: 'test',
                validate: async (value) =>
                    isObject(value) && value.token === 'ok'
                        ? { value: 'checked' }
                        : { issues: [{ message: 'Not ok.', path: ['token'] }] }
            }
        }
        const app = appWith(apiHandler({ body: later }, async (req) => req.body))
        expect((await request(app).post('/items/1').send({ token: 'ok' })).body.data).toBe(
            'checked'
        )
        expect((await request(app).post('/items/1').send({})).body.errors).toEqual({
            token: ['Not ok.']
        })
    })

    it('reports an error thrown by a schema with its full stack', async () => {
        const thrown: Error[] = []
        setResponseOptions({ onServerError: (error) => void thrown.push(error) })
        const broken = z.object({
            name: z.string().refine(() => {
                throw new TypeError('bug in a refinement')
            })
        })
        const app = appWith(apiHandler({ body: broken }, async () => 1))

        const response = await request(app).post('/items/1').send({ name: 'Pen' })
        await new Promise((resolve) => setTimeout(resolve, 0))
        setResponseOptions({ onServerError: null })

        expect(response.status).toBe(500)
        expect(thrown[0]?.message).toBe('bug in a refinement')
        expect(thrown[0]?.stack).toContain('validation.spec.ts')
    })

    it('reports a schema that rejects, such as a lost database connection, as a 500', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const outage = new Error('connection lost')
        const validate = vi.fn(() => Promise.reject(outage))
        const unique: StandardSchemaV1 = { '~standard': { version: 1, vendor: 'test', validate } }
        const handler = vi.fn()
        const app = appWith(apiHandler({ body: unique }, handler))

        const response = await request(app).post('/items/1').send({ email: 'a@b.co' })
        await new Promise((resolve) => setTimeout(resolve, 0))
        setResponseOptions({ onServerError: null })

        expect(response.status).toBe(500)
        expect(handler).not.toHaveBeenCalled()
        expect(onServerError.mock.calls[0][0]).toBe(outage)
        expect(validate).toHaveBeenCalledOnce()
    })

    it('keeps field names from request data, such as "__proto__", as plain fields', async () => {
        // Issue paths can echo keys a client sent, as in a record schema.
        const keysAreInvalid: StandardSchemaV1 = {
            '~standard': {
                version: 1,
                vendor: 'test',
                validate: () => ({
                    issues: [
                        { message: 'Unknown key.', path: ['__proto__'] },
                        { message: 'Unknown key.', path: ['constructor'] },
                        { message: 'Also unknown.', path: ['constructor'] }
                    ]
                })
            }
        }
        const app = appWith(apiHandler({ body: keysAreInvalid }, async () => 1))

        const response = await request(app).post('/items/1').send({})

        expect(response.status).toBe(400)
        expect(JSON.parse(response.text).errors).toEqual(
            JSON.parse(
                '{"__proto__": ["Unknown key."], "constructor": ["Unknown key.", "Also unknown."]}'
            )
        )
    })

    // Each of these exists on Object.prototype.
    it.each(['constructor', 'toString', 'hasOwnProperty', 'valueOf'])(
        'sends the error of a body field named "%s"',
        async (key) => {
            const route = apiHandler({ body: z.record(z.string(), z.number()) }, () => 'ok')

            const response = await request(appWith(route))
                .post('/items/1')
                .set('Content-Type', 'application/json')
                .send(`{"${key}":"not a number"}`)

            expect(response.status).toBe(400)
            expect(Object.keys(response.body.errors)).toEqual([key])
            expect(response.body.error).toBe(response.body.errors[key][0])
        }
    )

    it('lets the function change the validated parts', async () => {
        const app = appWith(
            apiHandler({ body }, async (req) => {
                req.body = { ...req.body, name: req.body.name.toUpperCase() }
                return req.body.name
            })
        )
        expect((await request(app).post('/items/1').send({ name: 'ada' })).body.data).toBe('ADA')
    })

    it('validates params, query and body of the same request', async () => {
        const app = appWith(
            apiHandler({ params, query, body }, async (req) => ({
                id: req.params.id,
                page: req.query.page,
                tags: req.body.tags
            }))
        )
        const response = await request(app).post('/items/7?page=2').send({ name: 'Ada' })
        expect(response.body.data).toEqual({ id: 7, page: 2, tags: [] })
    })

    it('keeps the one-argument form', async () => {
        const route = apiHandler(async (req) => req.params)
        expect((await request(appWith(route)).post('/items/5')).body.data).toEqual({ id: '5' })
    })

    it('throws when the route is defined without a function, not on each request', () => {
        expect(() => apiHandler(undefined as never)).toThrow(TypeError)
        expect(() => apiHandler({ body: undefined }, undefined as never)).toThrow(TypeError)
    })
})

describe('apiHandler with unusual Standard Schema results', () => {
    const custom = (validate: (value: unknown) => unknown): StandardSchemaV1 =>
        ({ '~standard': { version: 1, vendor: 'custom', validate } }) as StandardSchemaV1

    it('rejects a failed result that has no issues, without running the function', async () => {
        const func = vi.fn(async () => 'ran')
        const route = apiHandler({ body: custom(() => ({ issues: [] })) }, func)

        const response = await request(appWith(route)).post('/items/1').send({ raw: true })

        expect(response.status).toBe(400)
        expect(response.body).toEqual({
            message: 'Invalid value.',
            error: 'Invalid value.',
            errorCode: 'validation_failed',
            errors: { body: ['Invalid value.'] }
        })
        expect(func).not.toHaveBeenCalled()
    })

    it('awaits a result that is a thenable but not a native Promise', async () => {
        const thenable = (result: unknown) => ({
            then: (resolve: (value: unknown) => void) => resolve(result)
        })
        const route = apiHandler(
            {
                body: custom(() => thenable({ value: { parsed: true } })),
                query: custom(() =>
                    thenable({ issues: [{ message: 'Bad page.', path: ['page'] }] })
                )
            },
            async (req) => req.body
        )

        const failed = await request(appWith(route)).post('/items/1?page=x').send({})
        expect(failed.status).toBe(400)
        expect(failed.body.errors).toEqual({ page: ['Bad page.'] })

        const okRoute = apiHandler(
            { body: custom(() => thenable({ value: { parsed: true } })) },
            async (req) => req.body
        )
        const ok = await request(appWith(okRoute)).post('/items/1').send({})
        expect(ok.body).toEqual({ data: { parsed: true } })
    })

    it('sends a 500 when a thenable schema result rejects', async () => {
        setResponseOptions({ onServerError: () => undefined })
        try {
            const route = apiHandler(
                {
                    body: custom(() => ({
                        then: (_: unknown, reject: (error: unknown) => void) =>
                            reject(new Error('db down'))
                    }))
                },
                async () => 'ran'
            )

            const response = await request(appWith(route)).post('/items/1').send({})

            expect(response.status).toBe(500)
            expect(response.body.errorCode).toBe('server_error')
        } finally {
            setResponseOptions({ onServerError: null })
        }
    })
})
