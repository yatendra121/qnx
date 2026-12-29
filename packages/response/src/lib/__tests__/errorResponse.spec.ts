import express from 'express'
import express4 from 'express4'
import type { Request, Response } from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import * as zMini from 'zod/mini'
import {
    ApiError,
    BadRequestError,
    ConflictError,
    InvalidValueError,
    ServerError,
    UnauthenticatedUserError,
    ValidationError
} from '@qnx/errors'
import { errorApiResponse, apiHandler, apiErrorHandler, setResponseOptions } from '@qnx/response'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Consumer classes, written the way the README shows: no `this.name` line.
class NotFoundError extends ApiError {
    constructor(entity = 'Resource') {
        super(`${entity} not found.`, { status: 404 })
    }
}
class TooManyRequestsError extends ApiError {
    constructor() {
        super('Too many requests.', { status: 429, code: 'rate_limited' })
    }
}

/** A drizzle-style error: the postgres error is its `cause`. */
const uniqueViolation = () =>
    Object.assign(new Error('Failed query: insert into "stores"'), {
        cause: Object.assign(new Error('duplicate key'), {
            code: '23505',
            constraint_name: 'stores_code_unique'
        })
    })

/** An app whose only route throws the given error. */
function appThrowing(error: () => unknown) {
    const app = express()
    app.use(express.json({ limit: '50b' }))
    app.all(
        '/',
        apiHandler(async () => {
            throw error()
        })
    )
    app.use(apiErrorHandler)
    return app
}

const get = async (error: () => unknown) => {
    const response = await request(appThrowing(error)).get('/')
    return { status: response.status, body: response.body as Record<string, unknown> }
}

afterEach(() => {
    setResponseOptions({
        onServerError: null,
        mapError: null,
        serverErrorMessage: 'Something went wrong. Please try again.'
    })
    vi.restoreAllMocks()
})

function fakeRes() {
    const sent: { status?: number; body?: Record<string, unknown> } = {}
    const res = {
        headersSent: false,
        status(code: number) {
            sent.status = code
            return res
        },
        json(body: Record<string, unknown>) {
            sent.body = JSON.parse(JSON.stringify(body))
            res.headersSent = true
            return res
        }
    }
    return { res: res as unknown as Response, sent }
}

function jsonApp() {
    const app = express()
    app.use(express.json())
    return app
}

describe('@qnx/errors', () => {
    it("gives a consumer's subclass its class name", () => {
        expect(new NotFoundError().name).toBe('NotFoundError')
        expect(new ApiError('x', { status: 400 }).name).toBe('ApiError')
        expect(new InvalidValueError('x', { key: 'a' }).name).toBe('InvalidValueError')
    })

    it('exposes status, errors and code', () => {
        const errors = { email: ['Email is required.'] }
        const error = new ApiError('x', { status: 409, errors, code: 'conflict' })
        expect([error.status, error.errors, error.code]).toEqual([409, errors, 'conflict'])
        expect(new ValidationError('x', { errors }).errors).toEqual(errors)
    })
})

describe('error response body', () => {
    it('sends an errorCode from the status text when the error has no code', async () => {
        class BusinessRuleError extends ApiError {
            constructor(message: string) {
                super(message, { status: 422 })
            }
        }
        expect(await get(() => new BusinessRuleError('Not enough stock.'))).toEqual({
            status: 422,
            body: {
                message: 'Not enough stock.',
                error: 'Not enough stock.',
                errorCode: 'unprocessable_entity'
            }
        })
    })

    it('sends message and error for an ApiError', async () => {
        expect(await get(() => new NotFoundError('Store'))).toEqual({
            status: 404,
            body: { message: 'Store not found.', error: 'Store not found.', errorCode: 'not_found' }
        })
    })

    it('sends code as errorCode', async () => {
        expect(await get(() => new TooManyRequestsError())).toEqual({
            status: 429,
            body: {
                message: 'Too many requests.',
                error: 'Too many requests.',
                errorCode: 'rate_limited'
            }
        })
    })

    it('sends the field errors of an ApiError', async () => {
        const { body } = await get(
            () => new ApiError('Conflict', { status: 409, errors: { code: ['Taken.'] } })
        )
        expect(body).toMatchObject({ message: 'Conflict', errors: { code: ['Taken.'] } })
    })

    it('uses the first field error as the message of a ValidationError', async () => {
        const errors = { code: ['Code is required.'], name: ['Name is required.'] }
        expect(await get(() => new ValidationError('Error', { errors }))).toEqual({
            status: 400,
            body: {
                message: 'Code is required.',
                error: 'Code is required.',
                errors,
                errorCode: 'validation_failed'
            }
        })
    })

    it('does the same for InvalidValueError and a ZodError', async () => {
        const invalid = await get(() => new InvalidValueError('Email is taken.', { key: 'email' }))
        expect(invalid.body).toEqual({
            message: 'Email is taken.',
            error: 'Email is taken.',
            errors: { email: ['Email is taken.'] },
            errorCode: 'validation_failed'
        })

        const zod = await get(() =>
            z.object({ name: z.string().min(1, 'Name is required.') }).parse({ name: '' })
        )
        expect(zod).toEqual({
            status: 400,
            body: {
                message: 'Name is required.',
                error: 'Name is required.',
                errors: { name: ['Name is required.'] },
                errorCode: 'validation_failed'
            }
        })
    })

    it('sends the thrown message for a 401, with errorCode unauthenticated', async () => {
        expect(await get(() => new UnauthenticatedUserError('Session expired.'))).toEqual({
            status: 401,
            body: {
                message: 'Session expired.',
                error: 'Session expired.',
                errorCode: 'unauthenticated'
            }
        })
    })

    it('sends "Unauthenticated" for an UnauthenticatedUserError without a message, also from plain middleware', async () => {
        const app = express()
        app.get('/', (_req, res) => {
            errorApiResponse(res, new UnauthenticatedUserError())
        })
        expect((await request(app).get('/')).body).toEqual(
            (await get(() => new UnauthenticatedUserError())).body
        )
        expect((await get(() => new UnauthenticatedUserError())).body).toEqual({
            message: 'Unauthenticated',
            error: 'Unauthenticated',
            errorCode: 'unauthenticated'
        })
    })

    it('sends the same text as message and error when an error has field errors', async () => {
        const errors = { email: ['This email is already in use.'] }
        expect(await get(() => new ConflictError(undefined, { errors }))).toEqual({
            status: 409,
            body: {
                message: 'This conflicts with existing data.',
                error: 'This conflicts with existing data.',
                errors,
                errorCode: 'conflict'
            }
        })
    })
})

describe('body-parser errors', () => {
    it('sends 400 for malformed JSON', async () => {
        const response = await request(appThrowing(() => new Error('unreachable')))
            .post('/')
            .set('content-type', 'application/json')
            .send('{"a":')
        expect(response.status).toBe(400)
        expect(response.body.message).toBe(response.body.error)
    })

    it('sends 413 for a body over the limit', async () => {
        const response = await request(appThrowing(() => new Error('unreachable')))
            .post('/')
            .send({ text: 'x'.repeat(200) })
        expect(response.status).toBe(413)
        expect(response.body).toEqual({
            message: 'request entity too large',
            error: 'request entity too large',
            errorCode: 'payload_too_large'
        })
    })

    it("does not treat an error with a 4xx status but no expose, such as an HTTP client's, as a client error", async () => {
        const { status } = await get(() => Object.assign(new Error('secret'), { status: 400 }))
        expect(status).toBe(500)
    })

    it('sends the status text, not the message, for a 4xx http-error that is not safe to show', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const missing = Object.assign(new Error('ENOENT: no such file, stat /srv/app/secret.txt'), {
            status: 404,
            expose: false
        })
        expect(await get(() => missing)).toEqual({
            status: 404,
            body: { message: 'Not Found', error: 'Not Found', errorCode: 'not_found' }
        })
        await sleep(0)
        // A 4xx is the client's, so it isn't logged as a server error.
        expect(onServerError).not.toHaveBeenCalled()
    })

    it('sends the headers of a 4xx http-error, except those about its own body', async () => {
        const app = express()
        app.get(
            '/',
            apiHandler(() => {
                throw Object.assign(new Error('Sign in first.'), {
                    status: 401,
                    expose: true,
                    headers: {
                        'WWW-Authenticate': 'Basic',
                        'Content-Type': 'text/plain',
                        'Content-Encoding': 'gzip',
                        'Transfer-Encoding': 'chunked',
                        'Retry-After': 30,
                        'X-Invalid': null
                    }
                })
            })
        )

        const response = await request(app).get('/')

        expect(response.status).toBe(401)
        expect(response.headers['www-authenticate']).toBe('Basic')
        expect(response.headers['content-type']).toMatch(/^application\/json/)
        expect(response.headers['retry-after']).toBe('30')
        expect(response.headers).not.toHaveProperty('content-encoding')
        expect(response.headers).not.toHaveProperty('transfer-encoding')
        expect(response.headers).not.toHaveProperty('x-invalid')
        expect(response.body.message).toBe('Sign in first.')
    })

    it("skips a header Node rejects, instead of sending Express's HTML page", async () => {
        const app = express()
        app.get('/', (_req, _res, next) => {
            next(
                Object.assign(new Error('Sign in first.'), {
                    status: 401,
                    expose: true,
                    headers: { 'X-Broken': 'a\nb', 'WWW-Authenticate': 'Basic' }
                })
            )
        })
        app.use(apiErrorHandler)

        const response = await request(app).get('/')

        expect(response.status).toBe(401)
        expect(response.body.message).toBe('Sign in first.')
        expect(response.headers['www-authenticate']).toBe('Basic')
        expect(response.headers).not.toHaveProperty('x-broken')
    })

    it('sends a 5xx http-error, such as the 503 of connect-timeout, with its own status, and logs it', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const timeout = Object.assign(new Error('Response timeout'), {
            status: 503,
            expose: false,
            headers: { 'Retry-After': '30' }
        })
        const app = appThrowing(() => timeout)

        const response = await request(app).get('/')

        expect([response.status, response.body]).toEqual([
            503,
            {
                message: 'Service Unavailable',
                error: 'Service Unavailable',
                errorCode: 'service_unavailable'
            }
        ])
        expect(response.headers['retry-after']).toBe('30')
        await vi.waitFor(() => expect(onServerError).toHaveBeenCalledOnce())
        expect(onServerError.mock.calls[0]?.[0]).toBe(timeout)
    })

    it('treats a 500 http-error as an unexpected error', async () => {
        const { status, body } = await get(() =>
            Object.assign(new Error('stream encoding should not be set'), {
                status: 500,
                expose: false
            })
        )
        expect(status).toBe(500)
        expect(body).toEqual({
            message: 'Something went wrong. Please try again.',
            error: 'Something went wrong. Please try again.',
            errorCode: 'server_error'
        })
    })

    it.each([600, 399, 200])(
        'sends a 500 for an http-error with the status %s, which no error has',
        async (status) => {
            const error = Object.assign(new Error('Odd.'), { status, expose: true })

            expect((await get(() => error)).status).toBe(500)
        }
    )
})

describe("a URL parameter that can't be decoded", () => {
    it.each([
        ['Express 4', express4 as unknown as typeof express],
        ['Express 5', express]
    ])('sends 400 in %s, without logging it', async (_, createApp) => {
        const onServerError = vi.fn()
        const handler = vi.fn()
        setResponseOptions({ onServerError })
        const app = createApp()
        app.get('/users/:id', apiHandler(handler))
        app.use(apiErrorHandler)

        const { status, body } = await request(app).get('/users/%ZZ')
        await sleep(5)

        expect(status).toBe(400)
        expect(body).toEqual({
            message: "Failed to decode param '%ZZ'",
            error: "Failed to decode param '%ZZ'",
            errorCode: 'bad_request'
        })
        expect(handler).not.toHaveBeenCalled()
        expect(onServerError).not.toHaveBeenCalled()
    })

    it('keeps a URIError from your own code a 500', async () => {
        const { status, body } = await get(() => decodeURIComponent('%ZZ'))
        expect(status).toBe(500)
        expect(body.errorCode).toBe('server_error')
    })
})

describe('mapError', () => {
    const mapDatabaseError = (error: unknown) => {
        const cause = (error as { cause?: { code?: string } }).cause
        return cause?.code === '23505'
            ? new ApiError('A store with this code already exists.', { status: 409 })
            : undefined
    }

    it('turns a database error into its ApiError response', async () => {
        setResponseOptions({ mapError: mapDatabaseError })
        expect(await get(uniqueViolation)).toEqual({
            status: 409,
            body: {
                message: 'A store with this code already exists.',
                error: 'A store with this code already exists.',
                errorCode: 'conflict'
            }
        })
    })

    it('leaves the error as a 500 when it returns nothing', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ mapError: mapDatabaseError, onServerError })
        const { status } = await get(() => new Error('connection refused'))
        await sleep(0)
        expect(status).toBe(500)
        expect(onServerError).toHaveBeenCalledTimes(1)
    })

    const postMalformedJson = () =>
        request(appThrowing(() => 0))
            .post('/')
            .set('content-type', 'application/json')
            .send('{')

    it('is not called for an ApiError', async () => {
        const mapError = vi.fn(() => new ConflictError())
        setResponseOptions({ mapError })
        expect((await get(() => new NotFoundError())).status).toBe(404)
        expect(mapError).not.toHaveBeenCalled()
    })

    it('leaves a ZodError and a body-parser error as they are when it returns nothing', async () => {
        const mapError = vi.fn(() => undefined)
        setResponseOptions({ mapError })
        const zod = await get(() => z.string('Not a string.').parse(1))
        expect([zod.status, zod.body.message]).toEqual([400, 'Not a string.'])
        const malformed = await postMalformedJson()
        expect([malformed.status, malformed.body.errorCode]).toEqual([400, 'bad_request'])
        expect(mapError).toHaveBeenCalledTimes(2)
    })

    it('can make a ZodError a 500, which is logged and names no fields', async () => {
        const onServerError = vi.fn()
        setResponseOptions({
            onServerError,
            mapError: (error) => (error instanceof z.ZodError ? new ServerError() : undefined)
        })
        const { status, body } = await get(() =>
            z.object({ DB_PASSWORD: z.string() }).parse({ DB_PASSWORD: undefined })
        )
        await sleep(0)
        expect(status).toBe(500)
        expect(JSON.stringify(body)).not.toContain('DB_PASSWORD')
        expect(onServerError.mock.calls[0]?.[0]).toBeInstanceOf(z.ZodError)
    })

    it('can change the response of an Express error', async () => {
        setResponseOptions({
            mapError: (error) =>
                error instanceof SyntaxError ? new BadRequestError('Send valid JSON.') : undefined
        })
        const { status, body } = await postMalformedJson()
        expect([status, body.message]).toEqual([400, 'Send valid JSON.'])
    })

    it('still sends a ZodError as a 400 when the mapper throws on it', async () => {
        const onServerError = vi.fn()
        setResponseOptions({
            onServerError,
            mapError: () => {
                throw new Error('mapper bug')
            }
        })
        expect((await get(() => z.string().parse(1))).status).toBe(400)
        await sleep(0)
        expect(onServerError.mock.calls.map(([error]) => error.message)).toEqual(['mapper bug'])
    })

    it('receives the request', async () => {
        const mapError = vi.fn(
            (_error: unknown, req: Request | undefined) =>
                new ApiError(`Failed ${req?.method} ${req?.path}`, { status: 409 })
        )
        setResponseOptions({ mapError })
        expect((await get(uniqueViolation)).body.message).toBe('Failed GET /')
    })

    it('sends the original error as a 500 when the mapper throws, and reports both', async () => {
        const onServerError = vi.fn()
        setResponseOptions({
            onServerError,
            mapError: () => {
                throw new Error('mapper bug')
            }
        })
        const { status } = await get(uniqueViolation)
        await sleep(0)
        expect(status).toBe(500)
        expect(onServerError.mock.calls.map(([error]) => error.message).sort()).toEqual([
            'Failed query: insert into "stores"',
            'mapper bug'
        ])
    })

    it.each([
        ['rejects', () => Promise.reject(new Error('mapper failed'))],
        ['resolves', () => Promise.resolve(new ConflictError('Taken.'))]
    ])('reports an async mapper that %s, without an unhandled rejection', async (_, mapper) => {
        const onServerError = vi.fn()
        setResponseOptions({ mapError: mapper as never, onServerError })
        expect((await get(uniqueViolation)).status).toBe(500)
        await vi.waitFor(() => expect(onServerError).toHaveBeenCalledTimes(2))
        const messages = onServerError.mock.calls.map(([error]) => (error as Error).message)
        expect(messages).toContain('mapError must return an ApiError or undefined, not a Promise.')
    })

    it('ignores a mapper result that is not an ApiError', async () => {
        const notApiError = Object.assign(new Error('not an ApiError'), { status: 404 })
        setResponseOptions({ mapError: (() => notApiError) as never })
        expect((await get(uniqueViolation)).status).toBe(500)
    })
})

describe('server errors', () => {
    it('passes the request to onServerError', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        await request(appThrowing(() => new Error('boom')))
            .get('/')
            .set('x-request-id', 'req-42')
        await sleep(0)
        const [error, req] = onServerError.mock.calls[0]
        expect(error.message).toBe('boom')
        expect((req as Request).header('x-request-id')).toBe('req-42')
    })

    it('sends serverErrorMessage as the message', async () => {
        setResponseOptions({ serverErrorMessage: 'Something went wrong. Please try again.' })
        expect(await get(() => new Error('connect ECONNREFUSED postgres://app:secret@db'))).toEqual(
            {
                status: 500,
                body: {
                    message: 'Something went wrong. Please try again.',
                    error: 'Something went wrong. Please try again.',
                    errorCode: 'server_error'
                }
            }
        )
    })

    it('logs with console.error when no logger is set', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        await get(() => new Error('nobody is listening'))
        await sleep(0)

        expect(consoleError).toHaveBeenCalledTimes(1)
        expect((consoleError.mock.calls[0][0] as Error).message).toBe('nobody is listening')
    })

    it('does not log with console.error when a logger is set', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        setResponseOptions({ onServerError: () => undefined })
        await get(() => new Error('boom'))
        await sleep(0)
        expect(consoleError).not.toHaveBeenCalled()
    })
})

describe('server error logger', () => {
    const escaped = vi.fn()
    beforeEach(() => {
        escaped.mockClear()
        process.on('uncaughtException', escaped)
        process.on('unhandledRejection', escaped)
    })
    afterEach(() => {
        process.off('uncaughtException', escaped)
        process.off('unhandledRejection', escaped)
        setResponseOptions({ onServerError: null })
    })

    it('does not crash the process when the logger throws', async () => {
        const serverError = vi.fn(() => {
            throw new Error('logger down')
        })
        setResponseOptions({ onServerError: serverError })
        const { res, sent } = fakeRes()

        errorApiResponse(res, new Error('boom'))
        await sleep(0)

        expect(serverError).toHaveBeenCalledTimes(1)
        expect(escaped).not.toHaveBeenCalled()
        expect(sent.status).toBe(500)
    })

    it('logs the error and the logger failure with console.error when the logger fails', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const loggerFailure = new Error('logger down')
        setResponseOptions({
            onServerError: async () => {
                throw loggerFailure
            }
        })
        const error = new Error('boom')

        errorApiResponse(fakeRes().res, error)
        await sleep(0)

        expect(consoleError).toHaveBeenCalledWith(error)
        expect(consoleError).toHaveBeenCalledWith(
            '@qnx/response: onServerError failed:',
            loggerFailure
        )
    })

    it('does not cause an unhandled rejection when an async logger rejects', async () => {
        const serverError = vi.fn(async () => {
            throw new Error('async logger down')
        })
        setResponseOptions({ onServerError: serverError })

        errorApiResponse(fakeRes().res, new Error('boom'))
        await sleep(0)

        expect(serverError).toHaveBeenCalledTimes(1)
        expect(escaped).not.toHaveBeenCalled()
    })

    it('still runs after the response has been sent', async () => {
        const order: string[] = []
        setResponseOptions({ onServerError: () => void order.push('logged') })
        const { res } = fakeRes()
        const json = res.json.bind(res)
        res.json = ((body: unknown) => {
            order.push('sent')
            return json(body)
        }) as Response['json']

        errorApiResponse(res, new Error('boom'))
        order.push('returned')
        await sleep(0)

        expect(order).toEqual(['sent', 'returned', 'logged'])
    })
})

describe('setResponseOptions', () => {
    it("adds the options an older copy of this package doesn't have", async () => {
        const key = Symbol.for('@qnx/response.options')
        const shared = globalThis as { [key: symbol]: object | undefined }
        const current = shared[key]
        // An older version, loaded first, whose app has already set an option.
        const older = { exposeServerError: true, onServerError: null, mapError: null }
        shared[key] = older
        try {
            vi.resetModules()
            const { responseOptions, setResponseOptions } = await import('../options')
            expect(responseOptions).toBe(older)
            expect(responseOptions).toEqual({
                exposeServerError: true,
                onServerError: null,
                mapError: null,
                serverErrorMessage: 'Something went wrong. Please try again.'
            })
            setResponseOptions({ serverErrorMessage: 'Try again later.' })
            expect(responseOptions.serverErrorMessage).toBe('Try again later.')
        } finally {
            shared[key] = current
            vi.resetModules()
        }
    })

    it.each([
        [
            { onServerError: 'console' },
            'The onServerError option must be a function or null, not string.'
        ],
        [{ mapError: {} }, 'The mapError option must be a function or null, not object.'],
        [{ serverErrorMessage: 42 }, 'The serverErrorMessage option must be a string, not number.']
    ])('rejects %o when it is set, changing nothing', (options, message) => {
        expect(() =>
            setResponseOptions({ serverErrorMessage: 'New', ...options } as never)
        ).toThrow(new TypeError(message))
        expect(errorApiResponseBody(new Error('x')).message).not.toBe('New')
    })

    // 0.8.18 to 1.0.0-beta.6 had an option to send an unexpected error's name, message and stack.
    it.each([true, false])('sends no error details, even with exposeServerError: %s', (value) => {
        setResponseOptions({ exposeServerError: value } as never)
        const { res, sent } = fakeRes()

        errorApiResponse(res, new TypeError('secret detail'))

        expect(sent.body).toEqual({
            message: 'Something went wrong. Please try again.',
            error: 'Something went wrong. Please try again.',
            errorCode: 'server_error'
        })
    })

    it('sends the serverErrorMessage option as the 500 message', () => {
        setResponseOptions({ serverErrorMessage: 'Try again later' })
        const sent = fakeRes()

        errorApiResponse(sent.res, new Error('secret'))
        setResponseOptions({ serverErrorMessage: 'Something went wrong. Please try again.' })

        expect(sent.sent.body).toEqual({
            message: 'Try again later',
            error: 'Try again later',
            errorCode: 'server_error'
        })
    })

    it('changes only the options that are passed', () => {
        setResponseOptions({ serverErrorMessage: 'Try again later' })
        setResponseOptions({})
        const { res, sent } = fakeRes()

        errorApiResponse(res, new Error('x'))

        expect(sent.body?.message).toBe('Try again later')
    })

    it('does not affect errors from @qnx/errors', () => {
        setResponseOptions({ serverErrorMessage: 'Try again later' })
        const { res, sent } = fakeRes()

        errorApiResponse(res, new ApiError('Already exists', { status: 409 }))

        expect(sent).toEqual({
            status: 409,
            body: { message: 'Already exists', error: 'Already exists', errorCode: 'conflict' }
        })
    })
})

describe('onServerError', () => {
    const escaped = vi.fn()
    beforeEach(() => {
        escaped.mockClear()
        process.on('uncaughtException', escaped)
        process.on('unhandledRejection', escaped)
    })
    afterEach(() => {
        process.off('uncaughtException', escaped)
        process.off('unhandledRejection', escaped)
        setResponseOptions({ onServerError: null })
    })

    it('is called with the error, after the response is sent', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const error = new TypeError('boom')
        const { res, sent } = fakeRes()

        errorApiResponse(res, error)

        expect(sent.status).toBe(500)
        expect(onServerError).not.toHaveBeenCalled()
        await sleep(0)
        // The request is the second argument; this fake response has none.
        expect(onServerError).toHaveBeenCalledWith(error, undefined)
    })

    it('gets an Error for a thrown primitive', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })

        errorApiResponse(fakeRes().res, 'boom')
        await sleep(0)

        expect(onServerError.mock.calls[0][0]).toBeInstanceOf(Error)
        expect(onServerError.mock.calls[0][0].message).toBe('boom')
    })

    it('is kept when other options change', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        setResponseOptions({ serverErrorMessage: 'Try again later' })

        errorApiResponse(fakeRes().res, new Error('boom'))
        await sleep(0)

        expect(onServerError).toHaveBeenCalledTimes(1)
    })

    it('is not called for errors from @qnx/errors or zod', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })

        errorApiResponse(fakeRes().res, new ApiError('Already exists', { status: 409 }))
        errorApiResponse(
            fakeRes().res,
            Object.assign(new Error('invalid'), { name: 'ZodError', issues: [] })
        )
        await sleep(0)

        expect(onServerError).not.toHaveBeenCalled()
    })

    it('is called for a thrown ServerError, whose message is still sent', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const sent = fakeRes()
        const error = new ServerError('Payment provider is down.')

        errorApiResponse(sent.res, error)
        await sleep(0)

        expect(sent.sent).toEqual({
            status: 500,
            body: {
                message: 'Payment provider is down.',
                error: 'Payment provider is down.',
                errorCode: 'server_error'
            }
        })
        expect(onServerError).toHaveBeenCalledWith(error, undefined)
    })

    it('is called with the original error when mapError returns a 5xx', async () => {
        const onServerError = vi.fn()
        const original = new Error('connection refused')
        setResponseOptions({
            onServerError,
            mapError: () => new ServerError('Database is unavailable.')
        })

        errorApiResponse(fakeRes().res, original)
        errorApiResponse(fakeRes().res, new ConflictError())
        await sleep(0)
        setResponseOptions({ mapError: null })

        expect(onServerError).toHaveBeenCalledTimes(1)
        expect(onServerError).toHaveBeenCalledWith(original, undefined)
    })

    it.each([
        [
            'throws',
            () => {
                throw new Error('down')
            }
        ],
        ['rejects', async () => Promise.reject(new Error('down'))]
    ])('does not crash the process when it %s', async (_label, onServerError) => {
        setResponseOptions({ onServerError })
        const { res, sent } = fakeRes()

        errorApiResponse(res, new Error('boom'))
        await sleep(0)

        expect(sent.status).toBe(500)
        expect(escaped).not.toHaveBeenCalled()
    })

    it('runs for errors thrown inside apiHandler', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const app = express()
        app.get(
            '/',
            apiHandler(async () => {
                throw new Error('boom')
            })
        )

        expect((await request(app).get('/')).status).toBe(500)
        await sleep(0)
        expect(onServerError.mock.calls[0][0].message).toBe('boom')
    })
})

describe('zod errors keyed by request data', () => {
    const app = jsonApp()
    app.post(
        '/record',
        apiHandler(async (req) => z.record(z.string(), z.number()).parse(req.body))
    )

    // JSON.stringify would drop none of these, and each one exists on Object.prototype.
    it.each(['constructor', 'toString', 'hasOwnProperty', 'valueOf'])(
        'answers 400 for the body key "%s"',
        async (key) => {
            const response = await request(app)
                .post('/record')
                .set('Content-Type', 'application/json')
                .send(`{"${key}":"not a number"}`)

            expect(response.status).toBe(400)
            expect(Object.keys(response.body.errors)).toEqual([key])
            expect(response.body.error).toBe(response.body.errors[key][0])
        }
    )

    it('does not pollute the prototype through a "__proto__" path', () => {
        const send = vi.fn()
        const res = { headersSent: false, status: () => ({ json: send }) } as unknown as Response
        const error = Object.assign(new Error('invalid'), {
            name: 'ZodError',
            issues: [{ path: ['__proto__'], message: 'bad' }]
        })

        errorApiResponse(res, error)

        const body = send.mock.calls[0][0]
        expect(Object.keys(body.errors)).toEqual(['__proto__'])
        expect(({} as Record<string, unknown>)['message']).toBeUndefined()
    })

    it('groups several issues on one path, in order', () => {
        const send = vi.fn()
        const res = { headersSent: false, status: () => ({ json: send }) } as unknown as Response
        const error = Object.assign(new Error('invalid'), {
            name: 'ZodError',
            issues: [
                { path: ['posts', 0, 'title'], message: 'first' },
                { path: ['posts', 0, 'title'], message: 'second' },
                { path: [], message: 'root' }
            ]
        })

        errorApiResponse(res, error)

        expect(send.mock.calls[0][0].errors).toEqual({
            'posts.0.title': ['first', 'second'],
            '': ['root']
        })
    })

    it('accepts a symbol path segment', () => {
        const send = vi.fn()
        const res = { headersSent: false, status: () => ({ json: send }) } as unknown as Response
        const error = Object.assign(new Error('invalid'), {
            name: 'ZodError',
            issues: [{ path: [Symbol('key')], message: 'bad' }]
        })

        errorApiResponse(res, error)

        expect(send.mock.calls[0][0].errors).toEqual({ 'Symbol(key)': ['bad'] })
    })
})

/** The body errorApiResponse sends for an error, with a fake response. */
function errorApiResponseBody(error: unknown) {
    const { res, sent } = fakeRes()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    errorApiResponse(res, error)
    return sent.body ?? {}
}

describe('error edge cases', () => {
    it('sends the 400 of a ZodError from zod/mini too, but not for any error with issues', async () => {
        const invalid = await get(() => zMini.string().safeParse(1).error)
        expect([invalid.status, invalid.body.errorCode]).toEqual([400, 'validation_failed'])

        const other = Object.assign(new Error('Build failed.'), {
            name: 'BuildError',
            issues: [{ path: ['src/secret.ts'], message: 'Missing module.' }]
        })
        expect((await get(() => other)).status).toBe(500)
    })

    it.each([200, 700, 'failed'])(
        'sends a 500, and logs the error, for an ApiError whose status was overwritten with %o',
        async (status) => {
            const onServerError = vi.fn()
            setResponseOptions({ onServerError })
            const declined = new ApiError('Card declined.', { status: 402 })
            const upstream = { status }

            const response = await get(() => Object.assign(declined, upstream))

            expect([response.status, response.body]).toEqual([
                500,
                {
                    message: 'Card declined.',
                    error: 'Card declined.',
                    errorCode: 'server_error'
                }
            ])
            expect(onServerError.mock.calls.map(([error]) => error)).toEqual([declined])
        }
    )

    it("sends JSON, not Express's HTML page, for an http error with a non-integer status", async () => {
        setResponseOptions({ onServerError: () => undefined })
        const app = express()
        app.get('/', (_req, _res, next) =>
            next(Object.assign(new Error('Odd.'), { status: 400.5, expose: true }))
        )
        app.use(apiErrorHandler)

        const response = await request(app).get('/')

        expect(response.status).toBe(500)
        expect(response.headers['content-type']).toMatch(/^application\/json/)
        expect(response.body.errorCode).toBe('server_error')
    })

    it("sends a ValidationError's first field error when an earlier field has none", () => {
        const errors = { email: [], name: ['Name is required.'] }

        const { message } = errorApiResponseBody(
            new ValidationError('Validation failed', { errors })
        )

        expect(message).toBe('Name is required.')
    })

    it('sends a ValidationError with a field that is undefined, as JavaScript code may throw', () => {
        const errors = { email: undefined, name: 'Name is required.' } as never

        expect(errorApiResponseBody(new ValidationError('Validation failed', { errors }))).toEqual({
            message: 'Name is required.',
            error: 'Name is required.',
            errorCode: 'validation_failed',
            errors: { name: ['Name is required.'] }
        })
    })

    it('sends a 500 when the field errors of an error were overwritten with something else', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const error = Object.assign(new ValidationError('x', { errors: { a: 'b' } }), {
            errors: { email: [{ message: 'Bad.' }] }
        })

        const { status, body } = await get(() => error)

        expect(status).toBe(500)
        expect(body.errorCode).toBe('server_error')
        await sleep(0)
        expect(onServerError.mock.calls[0]?.[0]).toBe(error)
    })

    it.each([null, false, ''])(
        'sends an error whose field errors were overwritten with %j without them',
        async (errors) => {
            const upstream = { errors }

            const response = await get(() =>
                Object.assign(new ConflictError('Email is taken.'), upstream)
            )

            expect([response.status, response.body]).toEqual([
                409,
                { message: 'Email is taken.', error: 'Email is taken.', errorCode: 'conflict' }
            ])
        }
    )

    it('gives a ZodError without issues a message', () => {
        const error = Object.assign(new Error(''), { name: 'ZodError', issues: [] })

        expect(errorApiResponseBody(error)).toEqual({
            message: 'Validation failed.',
            error: 'Validation failed.',
            errorCode: 'validation_failed'
        })
    })

    it('sends a 500 when the returned data cannot be serialized', async () => {
        setResponseOptions({ onServerError: () => undefined })
        const app = express()
        app.get(
            '/',
            apiHandler(async () => ({ id: 1n }))
        )

        const response = await request(app).get('/')

        expect(response.status).toBe(500)
        expect(response.headers['content-type']).toMatch(/^application\/json/)
        expect(response.body.errorCode).toBe('server_error')
    })

    it.each([undefined, null, 'dev'])('rejects %o as setResponseOptions options', (options) => {
        expect(() => setResponseOptions(options as never)).toThrow(
            new TypeError(
                'setResponseOptions needs an options object, such as { onServerError: logError }.'
            )
        )
    })
})
