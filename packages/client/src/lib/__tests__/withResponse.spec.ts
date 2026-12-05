// What @qnx/client reads from a real @qnx/response server, with fetch and with axios.
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import axios from 'axios'
import express from 'express'
import { z } from 'zod'
import { ConflictError, NotFoundError, UnauthenticatedUserError, ValidationError } from '@qnx/errors'
import { apiErrorHandler, asyncValidatorHandler, initializeApiResponse, notFoundHandler, setResponseOptions } from '@qnx/response'
import { ApiErrorResponse, ApiResponse, ApiSuccessResponse } from '@qnx/client'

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
