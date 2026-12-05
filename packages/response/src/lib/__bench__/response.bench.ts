import { test } from 'vitest'
import { z } from 'zod'
import { ApiError, InvalidValueError, ValidationError } from '@qnx/errors'
import type { NextFunction, Request as ExRequest, Response as ExResponse } from 'express'
import {
    asyncValidatorHandler,
    errorApiResponse,
    initializeApiResponse,
    notFoundHandler,
    setResponseOptions
} from '../../index'

// Run with `pnpm bench` in packages/response.

// A stand-in for Express's response. json() serializes the body like res.json does, so each
// result includes the JSON cost a real response pays; the socket write isn't included.
const res = {
    headersSent: false,
    req: undefined,
    status() {
        return this
    },
    json(body: unknown) {
        JSON.stringify(body)
        return this
    }
} as unknown as ExResponse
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

test('asyncValidatorHandler', async ({ bench }) => {
    const returnsData = asyncValidatorHandler(async () => user)
    const returnsApiResponse = asyncValidatorHandler(async () =>
        initializeApiResponse().setData(user).setMessage('User fetched.')
    )
    const throwsApiError = asyncValidatorHandler(async () => {
        throw new ApiError('Conflict detected.', { status: 409 })
    })

    await bench.compare(
        bench('returns data', async () => {
            await returnsData(req, res, next)
        }),
        bench('returns an ApiResponse', async () => {
            await returnsApiResponse(req, res, next)
        }),
        bench('throws an ApiError', async () => {
            await throwsApiError(req, res, next)
        })
    )
})

test('asyncValidatorHandler with schemas', async ({ bench }) => {
    const body = z.object({ name: z.string(), email: z.email(), age: z.number().optional() })
    const params = z.object({ id: z.coerce.number() })
    const plain = asyncValidatorHandler(async (r) => r.body)
    const validated = asyncValidatorHandler({ body, params }, async (r) => r.body)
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
            await plain(validReq(), res, next)
        }),
        bench('body + params, valid', async () => {
            await validated(validReq(), res, next)
        }),
        bench('body + params, invalid (400)', async () => {
            await validated(invalidReq(), res, next)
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
