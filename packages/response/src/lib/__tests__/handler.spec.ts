import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import express from 'express'
import express4 from 'express4'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiError, UnauthenticatedUserError, NotFoundError } from '@qnx/errors'
import {
    apiErrorHandler,
    apiHandler,
    createHandler,
    asyncValidatorHandler,
    initializeApiResponse,
    notFoundHandler,
    setResponseOptions
} from '@qnx/response'
import type { ExecuteFun } from '@qnx/response'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function jsonApp() {
    const app = express()
    app.use(express.json())
    return app
}

afterEach(() => setResponseOptions({ onServerError: null }))

describe('apiHandler chain control', () => {
    it('does not advance the chain twice when the function calls next() itself', async () => {
        const order: string[] = []
        const app = jsonApp()
        app.get(
            '/guarded',
            apiHandler(async (_req, _res, next) => {
                order.push('wrapped')
                next()
            }),
            async (_req, res) => {
                order.push('auth start')
                await sleep(20)
                order.push('auth deny')
                res.status(403).json({ denied: true })
            },
            (_req, res) => {
                order.push('protected')
                res.json({ secret: true })
            }
        )

        const response = await request(app).get('/guarded')

        expect(response.status).toBe(403)
        expect(response.body).toEqual({ denied: true })
        expect(order).toEqual(['wrapped', 'auth start', 'auth deny'])
    })

    it('ignores repeated next() calls from the function', async () => {
        const later = vi.fn((_req: Request, res: Response) => void res.json({ ok: true }))
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(async (_req, _res, next) => {
                next()
                next()
            }),
            later
        )

        expect((await request(app).get('/')).status).toBe(200)
        expect(later).toHaveBeenCalledTimes(1)
    })

    it('forwards an error passed to next()', async () => {
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(async (_req, _res, next) => next(new Error('forwarded')))
        )
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express needs all four parameters
        app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
            res.status(418).json({ message: err.message })
        })

        const response = await request(app).get('/')

        expect(response.status).toBe(418)
        expect(response.body).toEqual({ message: 'forwarded' })
    })

    it('sends 204 when a route function returns nothing, and does not continue the chain', async () => {
        const later = vi.fn((_req: Request, res: Response) => void res.json({ reached: true }))
        const app = jsonApp()
        app.delete(
            '/',
            apiHandler(async () => {
                await Promise.resolve()
            }),
            later
        )
        app.use(notFoundHandler)

        const response = await request(app).delete('/')

        expect(response.status).toBe(204)
        expect(response.text).toBe('')
        expect(later).not.toHaveBeenCalled()
    })

    describe('in middleware mounted with use()', () => {
        it('continues the chain when the function returns nothing', async () => {
            const app = jsonApp()
            app.use(
                apiHandler(async (_req, res) => {
                    res.locals.user = 'ada'
                })
            )
            app.get('/', (_req, res) => void res.json({ user: res.locals.user }))

            const response = await request(app).get('/')

            expect(response.status).toBe(200)
            expect(response.body).toEqual({ user: 'ada' })
        })

        it.each([
            ['Express 5', express],
            ['Express 4', express4 as unknown as typeof express]
        ])('continues after a route that called next(), in %s', async (_, createExpress) => {
            const app = createExpress()
            const router = createExpress.Router()
            app.all(/.*/, (_req, _res, next) => next())
            app.use(apiHandler(() => undefined))
            router.use(apiHandler(() => undefined))
            router.get('/found', (_req, res) => void res.json({ found: true }))
            router.get(
                '/nothing',
                apiHandler(() => undefined)
            )
            app.use('/api', router)

            expect((await request(app).get('/api/found')).body).toEqual({ found: true })
            expect((await request(app).get('/api/nothing')).status).toBe(204)
        })

        it('sends what it throws, and does not continue', async () => {
            const later = vi.fn((_req: Request, res: Response) => void res.json({}))
            const app = jsonApp()
            app.use(
                apiHandler(async () => {
                    throw new UnauthenticatedUserError()
                })
            )
            app.get('/', later)

            const response = await request(app).get('/')

            expect(response.status).toBe(401)
            expect(later).not.toHaveBeenCalled()
        })

        it('sends what it returns, and does not continue', async () => {
            const later = vi.fn((_req: Request, res: Response) => void res.json({}))
            const app = jsonApp()
            app.use(
                '/maintenance',
                apiHandler(async () => ({ down: true }))
            )
            app.get('/maintenance', later)

            expect((await request(app).get('/maintenance')).body).toEqual({ data: { down: true } })
            expect(later).not.toHaveBeenCalled()
        })

        it('does not continue after it responded without a return', async () => {
            const later = vi.fn((_req: Request, res: Response) => void res.json({ later: true }))
            const app = jsonApp()
            app.use(
                apiHandler(async (_req, res) => {
                    res.json({ early: true })
                })
            )
            app.get('/', later)

            expect((await request(app).get('/')).body).toEqual({ early: true })
            expect(later).not.toHaveBeenCalled()
        })
    })

    it('continues the chain when the function calls next(), as middleware does', async () => {
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(async (_req, _res, next) => {
                next()
            }),
            (_req, res) => void res.json({ reached: true })
        )

        expect((await request(app).get('/')).body).toEqual({ reached: true })
    })

    it('accepts a function that is not async', async () => {
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(() => ({ ok: true }))
        )

        expect((await request(app).get('/')).body).toEqual({ data: { ok: true } })
    })

    it('does not run later middleware once the function has responded', async () => {
        const notFound = vi.fn((_req: Request, res: Response) => void res.status(404).json({}))
        const onError = vi.fn((_err: Error, _req: Request, _res: Response, next: NextFunction) =>
            next()
        )
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(async (_req, res) => {
                res.json({ sent: true })
            })
        )
        app.use(notFound)
        app.use(onError)

        const response = await request(app).get('/')

        expect(response.status).toBe(200)
        expect(response.body).toEqual({ sent: true })
        expect(notFound).not.toHaveBeenCalled()
        expect(onError).not.toHaveBeenCalled()
    })
    it('leaves a returned res alone: return res.status(201).json(...)', async () => {
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(async (_req, res) => res.status(201).json({ raw: true }))
        )

        const response = await request(app).get('/')

        expect(response.status).toBe(201)
        expect(response.body).toEqual({ raw: true })
    })
})

describe('responses in a real Express app', () => {
    it('keeps headers set on res, and sends JSON with the status that was set', async () => {
        const app = jsonApp()
        app.post(
            '/users',
            apiHandler(async (_req, res) => {
                res.setHeader('Location', '/users/1')
                return initializeApiResponse().setStatusCode(201).setData({ id: 1 })
            })
        )

        const response = await request(app).post('/users')

        expect(response.status).toBe(201)
        expect(response.headers.location).toBe('/users/1')
        expect(response.headers['content-type']).toMatch(/^application\/json/)
        expect(response.body).toEqual({ data: { id: 1 } })
    })

    it('sends a hand-built error response with the same shape as a thrown error', async () => {
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(() => initializeApiResponse().setMessage('Slow down.').setStatusCode(429))
        )

        expect((await request(app).get('/')).body).toEqual({
            message: 'Slow down.',
            error: 'Slow down.',
            errorCode: 'too_many_requests'
        })
    })
})

describe('apiHandler with unusual thrown values', () => {
    it.each([
        ['null', () => Promise.reject(null)],
        ['undefined', () => Promise.reject()],
        ['a string', () => Promise.reject('boom')],
        ['a number', () => Promise.reject(42)]
    ])('answers 500 when the function rejects with %s', async (_label, func) => {
        const app = jsonApp()
        app.get('/', apiHandler(func))
        // Express 4 ignores the promise a handler returns, so a rejection here would be
        // unhandled there. This middleware proves the handler never rejects into Express.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express needs all four parameters
        const escaped = vi.fn((_err: Error, _req: Request, res: Response, _next: NextFunction) => {
            res.status(599).end()
        })
        app.use(escaped)

        const response = await request(app).get('/')

        expect(escaped).not.toHaveBeenCalled()
        expect(response.status).toBe(500)
        expect(response.body).toEqual({
            message: 'Something went wrong. Please try again.',
            error: 'Something went wrong. Please try again.',
            errorCode: 'server_error'
        })
    })

    it.each([
        ['null', null, 'null'],
        ['undefined', undefined, 'undefined'],
        ['a string', 'boom', 'boom']
    ])(
        'gives the logger an Error when the function rejects with %s',
        async (_label, value, text) => {
            const serverError = vi.fn()
            setResponseOptions({ onServerError: serverError })
            const app = jsonApp()
            app.get(
                '/',
                apiHandler(() => Promise.reject(value))
            )

            await request(app).get('/')
            await sleep(0)

            const logged = serverError.mock.calls[0][0]
            expect(logged).toBeInstanceOf(Error)
            expect(logged.message).toBe(text)
        }
    )

    it('gives the logger an Error, with the original as cause, for a thrown plain object', async () => {
        const serverError = vi.fn()
        setResponseOptions({ onServerError: serverError })
        const thrown = { message: 'pool exhausted', code: 'ECONN' }
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(() => Promise.reject(thrown))
        )

        await request(app).get('/')
        await sleep(0)

        const logged = serverError.mock.calls[0][0]
        expect(logged).toBeInstanceOf(Error)
        expect(logged.message).toBe('pool exhausted')
        expect(logged.cause).toBe(thrown)
    })

    it('gives the logger the original Error object', async () => {
        const serverError = vi.fn()
        setResponseOptions({ onServerError: serverError })
        const error = new TypeError('bad')
        const app = jsonApp()
        app.get(
            '/',
            apiHandler(() => Promise.reject(error))
        )

        await request(app).get('/')
        await sleep(0)

        expect(serverError.mock.calls[0][0]).toBe(error)
    })
})

describe('apiHandler when the error response cannot be sent', () => {
    it('passes the failure to next() instead of rejecting (Express 4 would crash)', async () => {
        const next = vi.fn()
        const res = {
            headersSent: false,
            status: () => {
                throw new RangeError('Invalid status code: 1001')
            }
        } as unknown as Response
        const handler = apiHandler(async () => {
            throw new ApiError('Conflict', { status: 409 })
        })

        await expect(handler({} as Request, res, next)).resolves.toBeUndefined()

        expect(next).toHaveBeenCalledTimes(1)
        expect(next.mock.calls[0][0]).toBeInstanceOf(RangeError)
    })

    it('reaches the app error handler in Express 5, as before', async () => {
        const app = express()
        // A response that can't be sent, like one broken by another middleware.
        app.use((_req, res, next) => {
            res.status = () => {
                throw new RangeError('Invalid status code')
            }
            next()
        })
        app.get(
            '/',
            apiHandler(async () => {
                throw new ApiError('Conflict', { status: 409 })
            })
        )
        // Express treats middleware as an error handler only when it declares four parameters.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
            res.statusCode = 500
            res.json({ handled: err.name })
        })

        const response = await request(app).get('/')

        expect(response.status).toBe(500)
        expect(response.body).toEqual({ handled: 'RangeError' })
    })

    it('does not call next() again if the function already did', async () => {
        const next = vi.fn()
        const res = {
            headersSent: false,
            status: () => {
                throw new RangeError('Invalid status code')
            }
        } as unknown as Response
        const handler = apiHandler(async (_req, _res, innerNext) => {
            innerNext()
            throw new ApiError('Conflict', { status: 409 })
        })

        await handler({} as Request, res, next)

        expect(next).toHaveBeenCalledTimes(1)
        expect(next.mock.calls[0][0]).toBeUndefined()
    })
})

describe('apiHandler response lifecycle', () => {
    const tick = () => sleep(0)

    it('removes the content headers of the intended response from an error response', async () => {
        const app = express()
        app.get(
            '/report.csv',
            apiHandler(async (_req, res) => {
                res.type('csv')
                res.set({
                    'Content-Disposition': 'attachment; filename=report.csv',
                    'Cache-Control': 'public, max-age=3600',
                    ETag: '"v1"',
                    'Last-Modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
                    Expires: 'Fri, 01 Jan 2027 00:00:00 GMT',
                    'Content-Encoding': 'gzip',
                    'Content-Language': 'de',
                    'Content-Range': 'bytes 0-9/100',
                    'Access-Control-Allow-Origin': '*',
                    'Retry-After': '60'
                })
                throw new ApiError('Too many exports.', { status: 429 })
            })
        )

        const response = await request(app).get('/report.csv')

        expect(response.status).toBe(429)
        expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
        for (const header of [
            'content-disposition',
            'content-encoding',
            'content-language',
            'content-range',
            'last-modified',
            'expires'
        ]) {
            expect(response.headers).not.toHaveProperty(header)
        }
        expect(response.headers.etag).not.toBe('"v1"')
        // An error must not be cached as long as the content would have been.
        expect(response.headers['cache-control']).toBe('no-store')
        // Headers that aren't about the content, such as CORS, are kept.
        expect(response.headers['access-control-allow-origin']).toBe('*')
        expect(response.headers['retry-after']).toBe('60')
    })

    it('leaves Cache-Control out of an error when the function set none', async () => {
        const app = express()
        app.get(
            '/',
            apiHandler(() => {
                throw new NotFoundError()
            })
        )

        expect((await request(app).get('/')).headers).not.toHaveProperty('cache-control')
    })

    it('reports an error thrown after the response was sent, whatever its status', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get(
            '/',
            apiHandler(async (_req, res) => {
                res.json({ saved: true })
                throw new ApiError('Too late.', { status: 409 })
            })
        )

        const response = await request(app).get('/')
        await tick()

        expect(response.body).toEqual({ saved: true })
        expect(onServerError.mock.calls[0][0].message).toBe('Too late.')
    })

    it('closes a response that has started when the function then throws', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get(
            '/',
            apiHandler(async (_req, res) => {
                res.write('[1,')
                throw new Error('stream failed')
            })
        )

        // Without closing it, the request would hang until the client times out.
        const outcome = await request(app)
            .get('/')
            .timeout(2000)
            .then(
                () => 'completed',
                (error: { code?: string }) => error.code
            )
        await tick()

        expect(outcome).toBe('ECONNRESET')
        expect(onServerError.mock.calls[0][0].message).toBe('stream failed')
    })

    it('after next(), reports a thrown error instead of racing the next handler', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get(
            '/',
            apiHandler(async (_req, _res, next) => {
                next()
                await sleep(5)
                throw new Error('audit failed')
            }),
            async (_req, res) => {
                await sleep(20)
                res.json({ from: 'next handler' })
            }
        )

        const response = await request(app).get('/')

        expect(response.body).toEqual({ from: 'next handler' })
        expect(onServerError.mock.calls[0][0].message).toBe('audit failed')
    })

    it('after next(), does not send what the function returns', async () => {
        const app = express()
        app.get(
            '/',
            apiHandler(async (_req, _res, next) => {
                next()
                return { from: 'wrapped' }
            }),
            async (_req, res) => {
                await sleep(5)
                res.json({ from: 'next handler' })
            }
        )

        expect((await request(app).get('/')).body).toEqual({ from: 'next handler' })
    })

    it('sends a JSON 500 for data that cannot be serialized', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get(
            '/',
            apiHandler(async () => ({ total: 10n }))
        )

        const response = await request(app).get('/')
        await tick()

        expect(response.status).toBe(500)
        expect(response.body.errorCode).toBe('server_error')
        expect(onServerError.mock.calls[0][0]).toBeInstanceOf(TypeError)
    })
})

describe('apiHandler with hostile thrown values', () => {
    it.each([
        ['an object without a prototype', () => Object.create(null)],
        [
            'an object whose getters throw',
            () =>
                Object.defineProperties(
                    {},
                    {
                        name: {
                            get: () => {
                                throw new Error('name')
                            }
                        },
                        message: {
                            get: () => {
                                throw new Error('message')
                            }
                        }
                    }
                )
        ]
    ])('sends a JSON 500 for %s', async (_label, makeValue) => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get(
            '/',
            apiHandler(async () => {
                throw makeValue()
            })
        )

        const response = await request(app).get('/')
        await sleep(0)

        expect(response.status).toBe(500)
        expect(response.body.errorCode).toBe('server_error')
        expect(onServerError.mock.calls[0][0]).toBeInstanceOf(Error)
    })
})

describe('asyncValidatorHandler, the deprecated name', () => {
    it('is apiHandler itself, so every test of one covers the other', () => {
        expect(asyncValidatorHandler).toBe(apiHandler)
    })

    it('still works with and without schemas', async () => {
        const app = express()
        app.get(
            '/plain',
            asyncValidatorHandler(async () => ({ ok: true }))
        )
        app.get(
            '/items/:id',
            asyncValidatorHandler(
                { params: z.object({ id: z.coerce.number() }) },
                async (req) => req.params.id
            )
        )

        expect((await request(app).get('/plain')).body).toEqual({ data: { ok: true } })
        expect((await request(app).get('/items/7')).body).toEqual({ data: 7 })
        expect((await request(app).get('/items/x')).status).toBe(400)
    })
})

describe('apiHandler registration', () => {
    it('rejects a schema that is not a Standard Schema when the route is registered', () => {
        for (const body of [{}, null]) {
            expect(() => apiHandler({ body: body as never }, async () => 1)).toThrow(
                /body schema isn't a Standard Schema/
            )
        }
    })

    it('rejects a key other than body, query and params, which would skip validation', () => {
        expect(() => apiHandler({ headers: { '~standard': {} } } as never, async () => 1)).toThrow(
            /only body, query and params, not "headers"/
        )
    })

    // TypeScript allows this one, also when a circular import makes the schema undefined.
    it.each(['body', 'query', 'params'])(
        'rejects an undefined %s schema, which would skip validation',
        (part) => {
            expect(() => apiHandler({ [part]: undefined }, async () => 1)).toThrow(
                new TypeError(
                    `The ${part} schema is undefined. Check for a circular import, or leave out "${part}" if it needs no validation.`
                )
            )
        }
    )

    it.each<[string, unknown[]]>([
        ['undefined schemas', [undefined, () => 1]],
        ['null schemas', [null, () => 1]],
        ['schemas after the function', [() => 1, {}]],
        ['a callable schema without { body }', [Object.assign(() => 1, z.string()), () => 1]]
    ])('rejects %s, which would skip validation', (_label, args) => {
        expect(() => (apiHandler as (...args: unknown[]) => unknown)(...args)).toThrow(
            new TypeError(
                'apiHandler takes (handler) or (schemas, handler), with schemas such as { body: schema }.'
            )
        )
    })

    it('accepts schemas without any part, and a list of functions passed to map', () => {
        expect(apiHandler({}, async () => 1)).toBeTypeOf('function')
        // map also passes the index and the array.
        const functions: Array<() => unknown> = [() => 1, () => 2]
        expect(functions.map(apiHandler as never)).toHaveLength(2)
    })
})

describe('apiHandler with responses sent later: sendFile, download and render', () => {
    let dir: string
    let file: string
    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), 'qnx-response-'))
        file = join(dir, 'report.txt')
        writeFileSync(file, 'report body')
        writeFileSync(join(dir, 'hello.txt'), 'Hello, {name}!')
    })
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    /** A view engine that answers later, as engines that read the template do. */
    function withViews(app: express.Express) {
        app.engine('txt', (path, options, callback) => {
            setTimeout(() => {
                const name = (options as { name?: string }).name ?? ''
                callback(null, readFileSync(path, 'utf8').replace('{name}', name))
            }, 5)
        })
        app.set('views', dir)
        app.set('view engine', 'txt')
        return app
    }

    describe.each([
        ['Express 5', express],
        ['Express 4', express4 as unknown as typeof express]
    ])('%s', (_name, createApp) => {
        it('sends the file a route returns from res.sendFile, not a 204', async () => {
            const app = createApp()
            app.get(
                '/report',
                apiHandler((_req, res) => res.sendFile(file))
            )

            const response = await request(app).get('/report')

            expect(response.status).toBe(200)
            expect(response.text).toBe('report body')
        })

        it('sends the file when res.sendFile is called without a return', async () => {
            const app = createApp()
            app.get(
                '/report',
                apiHandler(async (_req, res) => {
                    await sleep(1)
                    res.sendFile(file)
                })
            )

            const response = await request(app).get('/report')

            expect(response.status).toBe(200)
            expect(response.text).toBe('report body')
        })

        it('sends a download as an attachment', async () => {
            const app = createApp()
            app.get(
                '/report',
                apiHandler((_req, res) => res.download(file, 'monthly.txt'))
            )

            const response = await request(app).get('/report')

            expect(response.status).toBe(200)
            // Express 4 quotes the file name, Express 5 doesn't.
            expect(response.headers['content-disposition']).toMatch(
                /^attachment; filename="?monthly\.txt"?$/
            )
            expect(response.text).toBe('report body')
        })

        it('sends a rendered view', async () => {
            const app = withViews(createApp())
            app.get(
                '/hello',
                apiHandler((_req, res) => res.render('hello', { name: 'Ada' }))
            )

            const response = await request(app).get('/hello')

            expect(response.status).toBe(200)
            expect(response.text).toBe('Hello, Ada!')
        })

        it('does not continue the chain from middleware that sends a file', async () => {
            const later = vi.fn((_req: Request, res: Response) => res.json({ later: true }))
            const app = createApp()
            app.use(apiHandler((_req, res) => res.sendFile(file)))
            app.use(later)

            const response = await request(app).get('/anything')

            expect(response.status).toBe(200)
            expect(response.text).toBe('report body')
            expect(later).not.toHaveBeenCalled()
        })

        it("passes a missing file's error to the error handler", async () => {
            const app = createApp()
            app.get(
                '/missing',
                apiHandler((_req, res) => res.sendFile(join(dir, 'nope.txt')))
            )
            app.use(apiErrorHandler)

            const response = await request(app).get('/missing')

            // Not the file's path on the server, which the error's own message has.
            expect(response.body).toEqual({
                message: 'Not Found',
                error: 'Not Found',
                errorCode: 'not_found'
            })
            expect(response.status).toBe(404)
        })

        it('sends the file or view, not a value returned after calling the method', async () => {
            const app = withViews(createApp())
            app.get(
                '/file',
                apiHandler((_req, res) => {
                    res.sendFile(file)
                    return true
                })
            )
            app.get(
                '/download',
                apiHandler((_req, res) => {
                    res.download(file, () => undefined)
                    return initializeApiResponse().setStatusCode(201)
                })
            )
            app.get(
                '/view',
                apiHandler((_req, res) => {
                    res.render('hello', { name: 'Ada' })
                    return { ok: true }
                })
            )

            expect((await request(app).get('/file')).text).toBe('report body')
            expect((await request(app).get('/download')).text).toBe('report body')
            expect((await request(app).get('/view')).text).toBe('Hello, Ada!')
        })

        it('sends a value returned after the callback ran, such as a default for a missing file', async () => {
            const app = withViews(createApp())
            for (const method of ['sendFile', 'download'] as const) {
                app.get(
                    `/${method}`,
                    apiHandler(async (_req, res) => {
                        const error = await new Promise((resolve) => {
                            res[method](join(dir, 'nope.txt'), resolve)
                        })
                        return error ? { default: true } : undefined
                    })
                )
            }
            app.get(
                '/html',
                apiHandler(async (_req, res) => ({
                    html: await new Promise((resolve) => {
                        res.render('hello', { name: 'Ada' }, (_error, html) => resolve(html))
                    })
                }))
            )

            expect((await request(app).get('/sendFile')).body).toEqual({ data: { default: true } })
            expect((await request(app).get('/download')).body).toEqual({ data: { default: true } })
            expect((await request(app).get('/html')).body).toEqual({
                data: { html: 'Hello, Ada!' }
            })
        })

        it('waits for a render callback that sends the response later', async () => {
            const app = createApp()
            app.engine('txt', (_path, _options, done) => {
                done(null, '<p>Report</p>')
            })
            app.get(
                '/',
                apiHandler((_req, res) => {
                    res.render(file, (_error: Error, html: string) => {
                        setTimeout(() => res.send(html), 5)
                    })
                })
            )

            const response = await request(app).get('/')

            expect(response.status).toBe(200)
            expect(response.text).toBe('<p>Report</p>')
        })

        it('sends what is returned after a call that threw', async () => {
            const app = createApp()
            app.get(
                '/relative',
                apiHandler((_req, res) => {
                    try {
                        return res.sendFile('relative.txt')
                    } catch {
                        return 'fallback'
                    }
                })
            )

            expect((await request(app).get('/relative')).body).toEqual({ data: 'fallback' })
        })

        it('sends Content-Range with the 416 for a range outside the file', async () => {
            const app = createApp()
            app.get(
                '/report',
                apiHandler((_req, res) => res.sendFile(file))
            )
            app.use(apiErrorHandler)

            const response = await request(app).get('/report').set('Range', 'bytes=99-')

            expect(response.status).toBe(416)
            expect(response.headers['content-range']).toBe('bytes */11')
            expect(response.body.errorCode).toBe('range_not_satisfiable')
        })

        it('uses the status set with res.status for returned data', async () => {
            const app = createApp()
            app.get(
                '/data',
                apiHandler((_req, res) => {
                    res.status(201)
                    return { id: 1 }
                })
            )
            app.get(
                '/builder',
                apiHandler((_req, res) => {
                    res.status(202)
                    return initializeApiResponse().setMessage('Queued.')
                })
            )
            app.get(
                '/explicit',
                apiHandler((_req, res) => {
                    res.status(202)
                    return initializeApiResponse().setStatusCode(200).setData(1)
                })
            )
            app.get(
                '/errors',
                apiHandler((_req, res) => {
                    res.status(422)
                    return initializeApiResponse().setErrors({ email: 'Taken.' })
                })
            )
            app.get(
                '/errors-success',
                apiHandler((_req, res) => {
                    res.status(201)
                    return initializeApiResponse().setErrors({ email: 'Taken.' })
                })
            )
            app.get(
                '/nothing',
                apiHandler((_req, res) => void res.status(202))
            )
            app.get(
                '/throws',
                apiHandler((_req, res) => {
                    res.status(201)
                    throw new ApiError('Taken.', { status: 409 })
                })
            )

            const data = await request(app).get('/data')
            expect([data.status, data.body]).toEqual([201, { data: { id: 1 } }])
            const builder = await request(app).get('/builder')
            expect([builder.status, builder.body]).toEqual([202, { message: 'Queued.' }])
            expect((await request(app).get('/explicit')).status).toBe(200)
            const errors = await request(app).get('/errors')
            expect([errors.status, errors.body.errorCode]).toEqual([422, 'unprocessable_entity'])
            // Field errors are never sent as a success.
            expect((await request(app).get('/errors-success')).status).toBe(400)
            expect((await request(app).get('/nothing')).status).toBe(204)
            expect((await request(app).get('/throws')).status).toBe(409)
        })

        it('reports a returned stream as a 500 and closes it, but sends a piped one', async () => {
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const stream = createReadStream(file)
            const app = createApp()
            app.get(
                '/stream',
                apiHandler(() => stream)
            )
            app.get(
                '/piped',
                apiHandler((_req, res) => createReadStream(file).pipe(res.type('txt')))
            )

            const response = await request(app).get('/stream')
            expect(response.status).toBe(500)
            expect(response.text).not.toContain('report.txt')
            expect(stream.destroyed).toBe(true)
            await vi.waitFor(() => expect(onServerError).toHaveBeenCalledOnce())
            expect(onServerError.mock.calls[0]?.[0].message).toContain(
                'await pipeline(stream, res)'
            )

            expect((await request(app).get('/piped')).text).toBe('report body')
        })

        it('sends a stream with pipeline, and logs a missing file without stopping the server', async () => {
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const app = createApp()
            app.get(
                '/:name',
                apiHandler(async (req: Request<{ name: string }>, res) => {
                    res.type('txt')
                    await pipeline(createReadStream(join(dir, req.params.name)), res)
                })
            )

            const sent = await request(app).get('/report.txt')
            expect([sent.status, sent.text]).toEqual([200, 'report body'])

            // pipeline() closes the response with the stream, so the client sees a failure.
            await expect(request(app).get('/missing.txt')).rejects.toThrow('socket hang up')
            await vi.waitFor(() => expect(onServerError).toHaveBeenCalledOnce())
            expect(onServerError.mock.calls[0]?.[0].code).toBe('ENOENT')
        })

        it('reports a returned stream of a missing file, without an uncaught exception', async () => {
            let closed: Promise<unknown> | undefined
            const app = createApp()
            app.get(
                '/',
                apiHandler(() => {
                    const stream = createReadStream(join(dir, 'missing.txt'))
                    closed = new Promise((resolve) => stream.once('close', resolve))
                    return stream
                })
            )

            expect((await request(app).get('/')).status).toBe(500)
            await closed
        })

        it('closes a returned web stream or fetch Response', async () => {
            const cancel = vi.fn()
            const locked = new ReadableStream()
            locked.getReader()
            const app = createApp()
            app.get(
                '/stream',
                apiHandler(() => new ReadableStream({ cancel }))
            )
            app.get(
                '/response',
                apiHandler(() => new Response(new ReadableStream({ cancel })))
            )
            app.get(
                '/locked',
                apiHandler(() => locked)
            )

            expect((await request(app).get('/stream')).status).toBe(500)
            expect((await request(app).get('/response')).status).toBe(500)
            expect(cancel).toHaveBeenCalledTimes(2)
            // Can't be cancelled, which must not be an unhandled rejection.
            expect((await request(app).get('/locked')).status).toBe(500)
        })

        it.each([
            ['fetch Response', () => new Response('secret')],
            ['fetch Response without a body', () => new Response(null)],
            ['Blob', () => new Blob(['secret'])],
            ['web stream', () => new Blob(['secret']).stream()]
        ])('reports a returned %s as a 500', async (_, create) => {
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const app = createApp()
            app.get('/', apiHandler(create))

            const response = await request(app).get('/')

            expect(response.status).toBe(500)
            expect(response.body.errorCode).toBe('server_error')
            await vi.waitFor(() => expect(onServerError).toHaveBeenCalledOnce())
            expect(onServerError.mock.calls[0]?.[0].message).toContain('return response.json()')
        })

        it('handles a returned error like a thrown one', async () => {
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const secret = Object.assign(new Error('request failed'), {
                config: { headers: { Authorization: 'Bearer secret' } }
            })
            const app = createApp()
            app.get(
                '/api-error',
                apiHandler(async () => new NotFoundError('User not found.'))
            )
            app.get(
                '/zod',
                apiHandler(() => z.object({ name: z.string() }).safeParse({}).error)
            )
            app.get(
                '/unexpected',
                apiHandler(() => Promise.reject(secret).catch((error: unknown) => error))
            )
            app.get(
                '/context',
                createHandler({ context: () => 1 })(() => new NotFoundError())
            )

            const notFound = await request(app).get('/api-error')
            expect(notFound.status).toBe(404)
            expect(notFound.body).toEqual({
                message: 'User not found.',
                error: 'User not found.',
                errorCode: 'not_found'
            })
            const invalid = await request(app).get('/zod')
            expect(invalid.status).toBe(400)
            expect(invalid.body.errors).toHaveProperty('name')
            expect((await request(app).get('/context')).status).toBe(404)
            expect(onServerError).not.toHaveBeenCalled()

            const unexpected = await request(app).get('/unexpected')
            expect(unexpected.status).toBe(500)
            expect(unexpected.text).not.toContain('secret')
            await vi.waitFor(() => expect(onServerError).toHaveBeenCalledOnce())
            expect(onServerError.mock.calls[0]?.[0]).toBe(secret)
        })

        it('reports an error returned after next(), without sending it', async () => {
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const error = new NotFoundError()
            const app = createApp()
            app.use(
                apiHandler((_req, _res, next) => {
                    next()
                    return error
                })
            )
            app.get('/', (_req, res) => void res.json({ ok: true }))

            const response = await request(app).get('/')

            expect(response.body).toEqual({ ok: true })
            await vi.waitFor(() => expect(onServerError).toHaveBeenCalledOnce())
            expect(onServerError.mock.calls[0]?.[0]).toBe(error)
        })

        it('still sends 204 for a route that returns nothing', async () => {
            const app = createApp()
            app.get(
                '/empty',
                apiHandler(() => undefined)
            )

            const response = await request(app).get('/empty')

            expect(response.status).toBe(204)
        })
    })
})

describe.each([
    ['Express 5', express],
    ['Express 4', express4 as unknown as typeof express]
])('runtime edge cases in %s', (_, createExpress) => {
    const onServerError = vi.fn()
    const logged = () => onServerError.mock.calls.map(([error]) => (error as Error).message)

    beforeEach(() => {
        onServerError.mockClear()
        setResponseOptions({ onServerError })
    })

    /** An app with one route, and both middlewares registered as the README shows. */
    function appWith(...handlers: ExecuteFun[]) {
        const app = createExpress()
        app.get('/', ...handlers.map((handler) => apiHandler(handler)))
        app.use(notFoundHandler)
        app.use(apiErrorHandler)
        return app
    }

    it.each([
        [400, 'bad_request'],
        [401, 'unauthorized'],
        [503, 'service_unavailable'],
        [599, 'http_599']
    ])(
        'sends a status %s set with res.status as an error, not a 204',
        async (status, errorCode) => {
            const response = await request(appWith((_req, res) => void res.status(status))).get('/')

            expect([response.status, response.body]).toEqual([status, { errorCode }])
        }
    )

    it('sends a status set as text, such as one from another API, as plain Express does', async () => {
        const asText = '404' as unknown as number
        const nothing = appWith((_req, res) => void (res.statusCode = asText))
        const data = appWith((_req, res) => {
            res.statusCode = asText
            return { id: 1 }
        })

        const responses = [await request(nothing).get('/'), await request(data).get('/')]

        expect(responses.map(({ status, body }) => [status, body])).toEqual([
            [404, { errorCode: 'not_found' }],
            [404, { data: { id: 1 }, errorCode: 'not_found' }]
        ])
    })

    it.each([700, 150, 'invalid'])(
        'sends a 500 for the status %o set on res, which no response can have, instead of a 200',
        async (status) => {
            const app = appWith((_req, res) => {
                res.statusCode = status as number
                return { id: 1 }
            })

            const response = await request(app).get('/')

            expect([response.status, response.body.errorCode]).toEqual([500, 'server_error'])
            expect(logged()).toEqual([expect.stringMatching(/must be an integer from 200 to 599/)])
        }
    )

    it('does not respond while Express waits to send the 406 of res.format', async () => {
        // Without apiErrorHandler, Express's own handler sends the 406 once the request has fully
        // arrived. A 204 sent before that makes it throw outside of any request: the server stops.
        const app = createExpress()
        app.post(
            '/',
            apiHandler(async (_req, res) => {
                res.format({ json: () => res.json({ id: 1 }) })
                await sleep(1)
            })
        )
        const server = app.listen(0)
        const { port } = server.address() as { port: number }

        const status = await new Promise((resolve, reject) => {
            const upload = httpRequest({ port, method: 'POST', headers: { Accept: 'text/html' } })
            upload.on('response', (response) => resolve(response.resume().statusCode))
            upload.on('error', reject)
            upload.write('first part')
            setTimeout(() => upload.end('second part'), 20)
        })
        server.close()

        expect(status).toBe(406)
    })

    it('sends the value returned after a res.format callback chose it', async () => {
        const app = appWith((_req, res) => {
            let view = 'full'
            res.format({ json: () => (view = 'compact') })
            return { view }
        })

        expect((await request(app).get('/')).body).toEqual({ data: { view: 'compact' } })
    })

    it('sends all of a large response when the function throws after it', async () => {
        const text = 'x'.repeat(8 * 1024 * 1024)
        const app = appWith((_req, res) => {
            res.json({ text })
            throw new Error('audit log failed')
        })

        const response = await request(app).get('/')

        expect(response.body.text).toHaveLength(text.length)
        expect(logged()).toEqual(['audit log failed'])
    })

    it.each([
        ['Transfer-Encoding', 'chunked'],
        ['Trailer', 'Server-Timing']
    ])('sends an error after the function set %s for a stream', async (name, value) => {
        const app = appWith((_req, res) => {
            res.setHeader(name, value)
            throw new NotFoundError('Report not found.')
        })

        const response = await request(app).get('/')

        expect([response.status, response.body.message]).toEqual([404, 'Report not found.'])
        expect(response.headers[name.toLowerCase()]).toBeUndefined()
        expect(logged()).toEqual([])
    })

    it('still sends an error in chunks when compression removes its length', async () => {
        const app = createExpress()
        app.use((_req, res, next) => {
            const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response
            res.writeHead = ((...args: unknown[]) => {
                res.removeHeader('Content-Length')
                return writeHead(...args)
            }) as typeof res.writeHead
            next()
        })
        app.get(
            '/',
            apiHandler(() => {
                throw new NotFoundError()
            })
        )

        const response = await request(app).get('/')

        expect(response.status).toBe(404)
        expect(response.headers['transfer-encoding']).toBe('chunked')
    })

    it("sends an error with its own status text, not the function's", async () => {
        const app = appWith((_req, res) => {
            res.statusMessage = 'Report ready'
            throw new NotFoundError()
        })
        const server = app.listen(0)
        const { port } = server.address() as { port: number }

        const response = await fetch(`http://localhost:${port}/`)
        server.close()

        expect([response.status, response.statusText]).toEqual([404, 'Not Found'])
    })

    it('sends a JSON 500 for a status message that Node rejects', async () => {
        const app = appWith((_req, res) => {
            res.statusMessage = 'Done \u2713'
            return 'ok'
        })

        const response = await request(app).get('/')

        expect([response.status, response.body.errorCode]).toEqual([500, 'server_error'])
        expect(logged()).toEqual(['Invalid character in statusMessage'])
    })

    it('reports an error passed to next() after next()', async () => {
        const app = appWith(
            (_req, _res, next) => {
                next()
                next(new Error('session store is down'))
            },
            () => 'ok'
        )

        const response = await request(app).get('/')
        await sleep(0)

        expect(response.body).toEqual({ data: 'ok' })
        expect(logged()).toEqual(['session store is down'])
    })

    describe('use() middleware that takes next() and decides in a callback', () => {
        const verify = (token: unknown, callback: (error?: Error) => void) =>
            setTimeout(() => callback(token === 'good' ? undefined : new Error('Bad token.')), 5)
        const withContext = createHandler({ context: () => ({}) })
        const authenticate: RequestHandler = (req, _res, next) => {
            verify(req.query.token, (error) =>
                next(error && new UnauthenticatedUserError('Token expired.'))
            )
        }

        it.each([
            // Wrappers whose `length` doesn't count `next`.
            ['a wrapper with (...args)', apiHandler((...args) => authenticate(...args))],
            [
                'a wrapper with (req, ...rest)',
                apiHandler((req, ...rest) => authenticate(req, ...rest))
            ],
            [
                'a wrapper with arguments',
                apiHandler(function () {
                    // eslint-disable-next-line prefer-rest-params
                    return Reflect.apply(authenticate, undefined, arguments)
                })
            ],
            [
                'a wrapper with ({ query }, ...rest)',
                apiHandler(({ query }, ...rest) => authenticate({ query } as Request, ...rest))
            ],
            // A bound function's source can't be read. A method wrapped by a decorator is one.
            [
                'a bound wrapper with (...args)',
                apiHandler(
                    ((...args: Parameters<RequestHandler>) => authenticate(...args)).bind(null)
                )
            ],
            [
                'a bound wrapper in createHandler',
                withContext(
                    ((...[req, , ...rest]: [Request, unknown, Response, NextFunction]) =>
                        authenticate(req, ...rest)).bind(null)
                )
            ],
            [
                'a default value for next',
                apiHandler((req, res, next = () => undefined) => authenticate(req, res, next))
            ],
            [
                'a wrapper in createHandler',
                withContext((req, _ctx, ...rest) => authenticate(req, ...rest))
            ],
            [
                'apiHandler, passing an error to next()',
                apiHandler((req, _res, next) => {
                    verify(req.query.token, (error) =>
                        next(error && new UnauthenticatedUserError('Token expired.'))
                    )
                })
            ],
            [
                'apiHandler, sending the response itself',
                apiHandler((req, res, next) => {
                    verify(req.query.token, (error) => {
                        if (error) res.status(401).json({ message: 'Token expired.' })
                        else next()
                    })
                })
            ],
            [
                'createHandler',
                withContext((req, _ctx, _res, next) => {
                    verify(req.query.token, (error) =>
                        next(error && new UnauthenticatedUserError('Token expired.'))
                    )
                })
            ]
        ])('waits for it: %s', async (_label, authenticate) => {
            const secret = vi.fn((_req: Request, res: Response) => void res.json({ secret: true }))
            const app = createExpress()
            // Express leaves req.route set after this route.
            app.all('/after-route', (_req, _res, next) => next())
            app.use(authenticate)
            app.get(['/', '/after-route'], secret)
            app.use(apiErrorHandler)

            for (const path of ['/', '/after-route']) {
                const denied = await request(app).get(`${path}?token=bad`)
                expect([denied.status, denied.body.message]).toEqual([401, 'Token expired.'])
                expect(secret).not.toHaveBeenCalled()

                const allowed = await request(app).get(`${path}?token=good`)
                expect(allowed.body).toEqual({ secret: true })
                expect(secret).toHaveBeenCalledOnce()
                secret.mockClear()
            }
            expect(logged()).toEqual([])
        })

        it.each([
            ['no parameters', () => undefined],
            ['a spread in its body', (req: Request) => void Math.max(...[req.url.length])],
            ['a rest in a destructured parameter', ({ url, ...rest }: Request) => void [url, rest]],
            ['a bound method', ((req: Request, res: Response) => void [req, res]).bind(null)]
        ])('continues for a function without next: %s', async (_label, func) => {
            const app = createExpress()
            app.use(apiHandler(func))
            app.get('/', (_req, res) => void res.json({ reached: true }))

            expect((await request(app).get('/')).body).toEqual({ reached: true })
        })

        it('does not continue for it when it returns without calling next()', async () => {
            const secret = vi.fn((_req: Request, res: Response) => void res.json({ secret: true }))
            const app = createExpress()
            app.use(
                apiHandler(async (req, _res, next) => {
                    if (!req.get('authorization')) return
                    next()
                })
            )
            app.get('/', secret)

            await expect(request(app).get('/').timeout(50)).rejects.toThrow(/timeout/i)
            expect(secret).not.toHaveBeenCalled()
            const response = await request(app).get('/').set('authorization', 'Bearer x')
            expect(response.body).toEqual({ secret: true })
        })
    })

    it('handles an error once when the function passes it to next() and throws it', async () => {
        const failed = appWith(async (_req, _res, next) => {
            const error = new Error('Failed.')
            next(error)
            throw error
        })
        const missing = appWith(async (_req, _res, next) => {
            const error = new NotFoundError()
            next(error)
            next(error)
            throw error
        })

        expect((await request(failed).get('/')).status).toBe(500)
        expect((await request(missing).get('/')).status).toBe(404)
        await sleep(0)

        expect(logged()).toEqual(['Failed.'])
    })

    it("does not report next('route') after next()", async () => {
        const app = appWith(
            (_req, _res, next) => {
                next()
                next('route')
                next('router')
            },
            () => 'ok'
        )

        expect((await request(app).get('/')).body).toEqual({ data: 'ok' })
        await sleep(0)

        expect(logged()).toEqual([])
    })

    it('finishes a response the function started before next(), without a 404 for it', async () => {
        const app = appWith((_req, res, next) => {
            res.write('first ')
            setTimeout(() => res.end('second'), 10)
            next()
        })

        const response = await request(app).get('/')

        expect([response.status, response.text]).toEqual([200, 'first second'])
        expect(logged()).toEqual([])
    })
})
