import { test } from 'vitest'
import { z } from 'zod'
import { ApiError, InvalidValueError, ValidationError } from '@qnx/errors'
import type { NextFunction, Request as ExRequest, Response as ExResponse } from 'express'
import {
    apiHandler,
    errorApiResponse,
    initializeApiResponse,
    notFoundHandler,
    setResponseOptions
} from '../../index'

// Run with `pnpm bench` in packages/response.

// A stand-in for Express's response. json() serializes the body like res.json does, so each
// result includes the JSON cost a real response pays; the socket write isn't included. The
// methods that send later are here because apiHandler wraps them on every request.
const responseMethods = {
    headersSent: false,
    req: undefined,
    status() {
        return this
    },
    json(body: unknown) {
        JSON.stringify(body)
        return this
    },
    sendFile: () => undefined,
    download: () => undefined,
    render: () => undefined
}
// A new response each time, as Express creates one per request.
const createRes = () => Object.create(responseMethods) as ExResponse
const res = createRes()
const req = {} as ExRequest
const next: NextFunction = () => undefined

// Keep the 500 path quiet: without a handler it logs to the console.
setResponseOptions({ onServerError: () => undefined })

const user = { id: 1, name: 'Alice', email: 'alice@example.com', roles: ['admin'] }
const zodError = z
    .object({ email: z.email(), name: z.string().min(2), tags: z.array(z.string()) })
    .safeParse({ email: 'nope', name: 'a', tags: [1, 2, 3] }).error

test('send a success response', async ({ bench }) => {
    await bench.compare(
        bench('setData + setMessage', () => {
            initializeApiResponse().setData(user).setMessage('User fetched.').send(res)
        }),
        bench('setData + setAdditional', () => {
            initializeApiResponse().setData(user).setAdditional({ page: 1, total: 20 }).send(res)
        })
    )
})

test('send an error response', async ({ bench }) => {
    await bench.compare(
        bench('ApiError 409', () => {
            errorApiResponse(res, new ApiError('Conflict detected.', { status: 409 }))
        }),
        bench('InvalidValueError', () => {
            errorApiResponse(res, new InvalidValueError('Email is required.', { key: 'email' }))
        }),
        bench('ValidationError, 3 fields', () => {
            errorApiResponse(
                res,
                new ValidationError('Validation failed', {
                    errors: {
                        email: ['Email is required.'],
                        name: ['Too short.'],
                        age: ['Must be a number.']
                    }
                })
            )
        }),
        bench('ZodError, 5 issues', () => {
            errorApiResponse(res, zodError)
        }),
        bench('unexpected Error (500)', () => {
            errorApiResponse(res, new Error('boom'))
        }),
        // Created without a stack trace, like the ValidationError for an invalid request.
        bench('notFoundHandler (404)', () => {
            notFoundHandler(req, res, next)
        })
    )
})

test('apiHandler', async ({ bench }) => {
    const returnsData = apiHandler(async () => user)
    const returnsApiResponse = apiHandler(async () =>
        initializeApiResponse().setData(user).setMessage('User fetched.')
    )
    const throwsApiError = apiHandler(async () => {
        throw new ApiError('Conflict detected.', { status: 409 })
    })

    await bench.compare(
        bench('returns data', async () => {
            await returnsData(req, createRes(), next)
        }),
        bench('returns an ApiResponse', async () => {
            await returnsApiResponse(req, createRes(), next)
        }),
        bench('throws an ApiError', async () => {
            await throwsApiError(req, createRes(), next)
        })
    )
})

test('apiHandler with schemas', async ({ bench }) => {
    const body = z.object({ name: z.string(), email: z.email(), age: z.number().optional() })
    const params = z.object({ id: z.coerce.number() })
    const plain = apiHandler(async (r) => r.body)
    const validated = apiHandler({ body, params }, async (r) => r.body)
    // A fresh request each time, as Express creates one per request.
    const validReq = () =>
        ({
            body: { name: 'Alice', email: 'alice@example.com' },
            params: { id: '7' }
        }) as unknown as ExRequest
    const invalidReq = () =>
        ({ body: { name: 1, email: 'nope' }, params: { id: 'x' } }) as unknown as ExRequest

    await bench.compare(
        bench('no schemas', async () => {
            await plain(validReq(), createRes(), next)
        }),
        bench('body + params, valid', async () => {
            await validated(validReq(), createRes(), next)
        }),
        bench('body + params, invalid (400)', async () => {
            await validated(invalidReq(), createRes(), next)
        })
    )
})

test('build an error response without a thrown error', async ({ bench }) => {
    await bench.compare(
        bench('429 with errorCode from the status', () => {
            initializeApiResponse().setMessage('Slow down.').setStatusCode(429).send(res)
        }),
        bench('400 with field errors', () => {
            initializeApiResponse().setErrors({ email: 'Already registered.' }).send(res)
        })
    )
})
