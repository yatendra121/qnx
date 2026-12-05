// What @qnx/client reads from a real @qnx/response server, with fetch and with axios.
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import axios from 'axios'
import express from 'express'
import { z } from 'zod'
import * as errors from '@qnx/errors'
import { ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError, UnauthenticatedUserError, ValidationError } from '@qnx/errors'
import { apiErrorHandler, asyncValidatorHandler, initializeApiResponse, notFoundHandler, setResponseOptions } from '@qnx/response'
import { ApiErrorResponse, ApiResponse, ApiSuccessResponse, isApiErrorResponse } from '@qnx/client'
import { builtInErrorCodes } from './builtInErrorCodes'

let server: Server
let base: string

beforeAll(async () => {
    // The default reports unexpected errors with console.error.
    setResponseOptions({ onServerError: () => undefined })
    const app = express()
    app.use(express.json())
    app.get('/users/:id', asyncValidatorHandler(async (req) => {
        if (req.params['id'] === '0') throw new NotFoundError('No such user.')
        return { id: Number(req.params['id']), name: 'Ada' }
    }))
    app.post('/users', asyncValidatorHandler({ body: z.object({ email: z.email(), name: z.string().min(2) }) }, async (req) =>
        initializeApiResponse().setStatusCode(201).setData(req.body).setMessage('User created.')
    ))
    app.put('/users/:id', asyncValidatorHandler(async () => {
        throw new ValidationError('Check the form.', { errors: { email: 'Email is invalid.', name: ['Too short.', 'Needs a letter.'] } })
    }))
    app.get('/conflict', asyncValidatorHandler(async () => {
        throw new ConflictError('Email is taken.', { code: 'email_taken', errors: { email: 'Email is taken.' } })
    }))
    app.get('/users', asyncValidatorHandler(async () =>
        initializeApiResponse().setData([{ id: 1, name: 'Ada' }]).setAdditional({ total: 41, page: 1 })
    ))
    app.get('/admin', asyncValidatorHandler(async () => { throw new ForbiddenError('Admins only.') }))
    app.get('/slow-down', asyncValidatorHandler(async () => { throw new TooManyRequestsError('Try again in a minute.') }))
    app.get('/me', asyncValidatorHandler(async () => { throw new UnauthenticatedUserError('Session expired.') }))
    app.get('/crash', asyncValidatorHandler(async () => { throw new Error('db password is wrong') }))
    app.use(notFoundHandler)
    app.use(apiErrorHandler)
    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
    server.closeAllConnections()
    server.close()
})

/** The body of a request, with fetch and with axios, which must be the same. */
async function body(path: string, init: { method?: string; body?: unknown } = {}) {
    const method = init.method ?? 'GET'
    const viaFetch = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body)
    }).then((response) => response.json())
    const viaAxios = await axios
        .request({ url: base + path, method, data: init.body, validateStatus: () => true })
        .then((response) => response.data)
    expect(viaAxios).toEqual(viaFetch)
    return viaFetch
}

describe('successes', () => {
    it('a returned value', async () => {
        const response = new ApiSuccessResponse<{ id: number; name: string }>(await body('/users/7'))
        expect(response.getData()).toEqual({ id: 7, name: 'Ada' })
        expect(response.getMessage()).toBeUndefined()
    })

    it('a 201 with a message', async () => {
        const input = { email: 'ada@example.com', name: 'Ada' }
        const response = new ApiResponse(await body('/users', { method: 'POST', body: input }))
        expect(response.getErrorCode()).toBeUndefined()
        expect(response.getData()).toEqual(input)
        expect(response.getMessage()).toBe('User created.')
    })
})

describe('error responses', () => {
    it.each([
        ['a schema validation failure', '/users', 'POST', { email: 'nope', name: 'A' }, 'validation_failed', ['email', 'name']],
        ['a thrown ValidationError', '/users/7', 'PUT', undefined, 'validation_failed', ['email', 'name']],
        ['a NotFoundError', '/users/0', 'GET', undefined, 'not_found', []],
        ['a route that does not exist', '/nothing-here', 'GET', undefined, 'not_found', []],
        ['an UnauthenticatedUserError', '/me', 'GET', undefined, 'unauthenticated', []],
        ['a ConflictError with its own code', '/conflict', 'GET', undefined, 'email_taken', ['email']],
        ['an unexpected error', '/crash', 'GET', undefined, 'server_error', []]
    ])('%s', async (_name, path, method, input, code, fields) => {
        const response = new ApiErrorResponse(await body(path, { method, body: input }))
        expect(response.getErrorCode()).toBe(code)
        expect(Object.keys(response.getErrors())).toEqual(fields)
        expect(response.getError()).toEqual(expect.any(String))
        expect(response.getError()).not.toContain('password')
    })

    it('a ValidationError gives each field its messages', async () => {
        const response = new ApiErrorResponse(await body('/users/7', { method: 'PUT' }))
        expect(response.getError()).toBe('Email is invalid.')
        expect(response.getErrors()).toEqual({ email: ['Email is invalid.'], name: ['Too short.', 'Needs a letter.'] })
    })
})

describe('a paginated list', () => {
    it('gives the data and the fields added with setAdditional', async () => {
        const response = new ApiSuccessResponse<Array<{ id: number; name: string }>, { total: number; page: number }>(await body('/users'))
        expect(response.getData()).toEqual([{ id: 1, name: 'Ada' }])
        expect(response.getField('total')).toBe(41)
        expect(response.getField('page')).toBe(1)
    })

    it('reads the same fields through ApiResponse', async () => {
        const response = new ApiResponse<Array<{ id: number; name: string }>, { total: number }>(await body('/users'))
        expect(response.getErrorCode()).toBeUndefined()
        expect(response.getField('total')).toBe(41)
        const error = new ApiResponse<unknown, { total: number }>(await body('/users/0'))
        expect(error.getErrorCode()).toBe('not_found')
        expect(error.getField('total')).toBeUndefined()
    })
})

describe('isApiErrorResponse', () => {
    it.each([
        ['/users', 'POST', { email: 'nope' }, 400],
        ['/me', 'GET', undefined, 401],
        ['/admin', 'GET', undefined, 403],
        ['/users/0', 'GET', undefined, 404],
        ['/conflict', 'GET', undefined, 409],
        ['/slow-down', 'GET', undefined, 429],
        ['/crash', 'GET', undefined, 500]
    ])('is true for every error body: %s %s', async (path, method, input, status) => {
        const response = await axios.request({ url: base + path, method, data: input, validateStatus: () => true })
        expect(response.status).toBe(status)
        expect(isApiErrorResponse(response.data)).toBe(true)
        expect(new ApiErrorResponse(response.data).getError()).toEqual(expect.any(String))
    })

    it('is false for a success body', async () => {
        expect(isApiErrorResponse(await body('/users/7'))).toBe(false)
        expect(isApiErrorResponse(await body('/users'))).toBe(false)
    })

    it('reads the body of an error axios throws, whatever its status', async () => {
        const thrown = await axios.get(base + '/conflict').catch((error: unknown) => error)
        if (!axios.isAxiosError(thrown)) throw new Error('expected an AxiosError')
        const data: unknown = thrown.response?.data
        expect(isApiErrorResponse(data)).toBe(true)
        if (isApiErrorResponse(data)) expect(new ApiErrorResponse(data).getErrors()).toEqual({ email: ['Email is taken.'] })
    })
})

describe('ApiErrorCode', () => {
    it('lists exactly the codes the @qnx/errors classes send', () => {
        // Every built-in class, so a new class or code in @qnx/errors must be added to ApiErrorCode.
        const sent = new Set<string>()
        for (const [name, value] of Object.entries(errors)) {
            if (typeof value !== 'function' || name === 'ApiError') continue
            const ErrorClass = value as new (message: string, options: { key: string }) => { code?: string }
            const code = new ErrorClass('x', { key: 'field' }).code
            if (code) sent.add(code)
        }
        expect([...sent].sort()).toEqual([...builtInErrorCodes].sort())
    })
})
