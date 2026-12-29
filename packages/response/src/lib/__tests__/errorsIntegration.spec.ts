import express from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    ApiError,
    BadRequestError,
    ConflictError,
    FieldErrorCollection,
    ForbiddenError,
    InvalidValueError,
    NotFoundError,
    ServerError,
    TooManyRequestsError,
    UnauthenticatedUserError,
    ValidationError
} from '@qnx/errors'
import {
    apiErrorHandler,
    apiHandler,
    errorApiResponse,
    initializeApiResponse,
    setResponseOptions
} from '@qnx/response'

afterEach(() => setResponseOptions({ onServerError: null }))

/** Each error class of @qnx/errors, and the body it must produce. */
const cases: Array<{
    name: string
    create: () => ApiError
    status: number
    body: Record<string, unknown>
}> = [
    {
        name: 'BadRequestError',
        create: () => new BadRequestError('Bad input.'),
        status: 400,
        body: { message: 'Bad input.', error: 'Bad input.', errorCode: 'bad_request' }
    },
    {
        name: 'ValidationError',
        create: () =>
            new ValidationError('Validation failed', {
                errors: { email: 'Email is required.', age: ['Too low.', 'Not a number.'] }
            }),
        status: 400,
        body: {
            message: 'Email is required.',
            error: 'Email is required.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is required.'], age: ['Too low.', 'Not a number.'] }
        }
    },
    {
        name: 'ValidationError with a FieldErrorCollection',
        create: () =>
            new ValidationError('Validation failed', {
                errors: new FieldErrorCollection()
                    .addError('email', 'Email is required.')
                    .addErrors({ age: ['Too low.', 'Not a number.', 'Too low.'] })
            }),
        status: 400,
        body: {
            message: 'Email is required.',
            error: 'Email is required.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is required.'], age: ['Too low.', 'Not a number.'] }
        }
    },
    {
        name: 'ConflictError with a FieldErrorCollection and a code',
        create: () =>
            new ConflictError('Already registered.', {
                errors: new FieldErrorCollection().addError('email', 'Email is taken.'),
                code: 'email_taken'
            }),
        status: 409,
        body: {
            message: 'Already registered.',
            error: 'Already registered.',
            errorCode: 'email_taken',
            errors: { email: ['Email is taken.'] }
        }
    },
    {
        name: 'InvalidValueError',
        create: () => new InvalidValueError('Code is invalid.', { key: 'code' }),
        status: 400,
        body: {
            message: 'Code is invalid.',
            error: 'Code is invalid.',
            errorCode: 'validation_failed',
            errors: { code: ['Code is invalid.'] }
        }
    },
    {
        name: 'UnauthenticatedUserError',
        create: () => new UnauthenticatedUserError(),
        status: 401,
        body: { message: 'Unauthenticated', error: 'Unauthenticated', errorCode: 'unauthenticated' }
    },
    {
        name: 'ForbiddenError',
        create: () => new ForbiddenError(),
        status: 403,
        body: {
            message: 'You do not have permission to do this.',
            error: 'You do not have permission to do this.',
            errorCode: 'forbidden'
        }
    },
    {
        name: 'NotFoundError',
        create: () => new NotFoundError('User not found.'),
        status: 404,
        body: { message: 'User not found.', error: 'User not found.', errorCode: 'not_found' }
    },
    {
        name: 'ConflictError',
        create: () =>
            new ConflictError('Email is taken.', { errors: { email: 'Email is taken.' } }),
        status: 409,
        body: {
            message: 'Email is taken.',
            error: 'Email is taken.',
            errorCode: 'conflict',
            errors: { email: ['Email is taken.'] }
        }
    },
    {
        name: 'TooManyRequestsError',
        create: () => new TooManyRequestsError(),
        status: 429,
        body: {
            message: 'Too many requests. Please try again later.',
            error: 'Too many requests. Please try again later.',
            errorCode: 'too_many_requests'
        }
    },
    {
        name: 'ServerError',
        create: () => new ServerError(),
        status: 500,
        body: {
            message: 'Something went wrong. Please try again.',
            error: 'Something went wrong. Please try again.',
            errorCode: 'server_error'
        }
    },
    {
        name: 'a consumer ApiError subclass without a code',
        create: () =>
            new (class PaymentRequiredError extends ApiError {})('Pay first.', { status: 402 }),
        status: 402,
        body: { message: 'Pay first.', error: 'Pay first.', errorCode: 'payment_required' }
    }
]

function appThrowing(create: () => unknown) {
    const app = express()
    app.get(
        '/handler',
        apiHandler(async () => {
            throw create()
        })
    )
    app.get('/next', (_req, _res, next) => next(create()))
    app.get('/direct', (_req, res) => void errorApiResponse(res, create()))
    app.use(apiErrorHandler)
    return app
}

describe('every @qnx/errors class', () => {
    describe.each(cases)('$name', ({ create, status, body }) => {
        it.each(['/handler', '/next', '/direct'])('is sent the same way from %s', async (path) => {
            setResponseOptions({ onServerError: () => undefined })

            const response = await request(appThrowing(create)).get(path)

            expect(response.status).toBe(status)
            expect(response.headers['content-type']).toMatch(/^application\/json/)
            expect(response.body).toStrictEqual(body)
        })
    })

    it('sends a custom code instead of the default one', async () => {
        const response = await request(
            appThrowing(() => new ForbiddenError('No.', { code: 'plan_limit' }))
        ).get('/handler')

        expect(response.body).toStrictEqual({
            message: 'No.',
            error: 'No.',
            errorCode: 'plan_limit'
        })
    })

    it('never sends the cause or the stack', async () => {
        const cause = new Error('password=hunter2')
        const response = await request(
            appThrowing(() => new ConflictError('Taken.', { cause }))
        ).get('/handler')

        expect(response.status).toBe(409)
        expect(response.text).not.toContain('hunter2')
        expect(response.text).not.toContain('stack')
    })

    it('reports a thrown ServerError, with its cause, to onServerError but not a 4xx', async () => {
        const onServerError = vi.fn()
        setResponseOptions({ onServerError })
        const cause = new Error('db down')
        const app = appThrowing(() => new ServerError(undefined, { cause }))

        await request(app).get('/handler')
        await request(appThrowing(() => new NotFoundError())).get('/handler')
        await vi.waitFor(() => expect(onServerError).toHaveBeenCalledTimes(1))

        const [error] = onServerError.mock.calls[0] as [ServerError]
        expect(error).toBeInstanceOf(ServerError)
        expect(error.cause).toBe(cause)
    })

    it.each([
        ['an empty object', {}],
        ['only empty lists', { email: [] }],
        ['an empty collection', new FieldErrorCollection()]
    ])('sends a ValidationError with %s with its own message and no errors', async (_, errors) => {
        const response = await request(
            appThrowing(() => new ValidationError('Nothing to save.', { errors }))
        ).get('/handler')

        expect(response.status).toBe(400)
        expect(response.body).toStrictEqual({
            message: 'Nothing to save.',
            error: 'Nothing to save.',
            errorCode: 'validation_failed'
        })
    })

    // A client that checks for 'unauthenticated' must not miss a 401 that was raised another way.
    it.each([
        new BadRequestError(),
        new UnauthenticatedUserError(),
        new ForbiddenError(),
        new NotFoundError(),
        new ConflictError(),
        new TooManyRequestsError(),
        new ServerError()
    ])('has the code that any other error with its status gets: $status $code', async (error) => {
        setResponseOptions({ onServerError: () => undefined })
        const { status, code } = error
        const app = express()
        app.get('/class', () => {
            throw error
        })
        app.get('/api-error', () => {
            throw new ApiError('x', { status })
        })
        app.get('/express-error', () => {
            throw Object.assign(new Error('x'), { status, expose: true })
        })
        app.get(
            '/builder',
            apiHandler(() => initializeApiResponse().setStatusCode(status))
        )
        app.use(apiErrorHandler)

        for (const path of ['/class', '/api-error', '/express-error', '/builder']) {
            const response = await request(app).get(path)
            expect([path, response.status, response.body.errorCode]).toEqual([path, status, code])
        }
    })
})
