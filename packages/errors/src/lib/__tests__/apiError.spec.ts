import {
    ApiError,
    ValidationError,
    InvalidValueError,
    NotFoundError,
    ConflictError
} from '@qnx/errors'

const errors = { field1: ['Error message 1'], field2: ['Error message 2'] }

describe('ApiError', () => {
    it('takes the message and an options object', () => {
        const apiError = new ApiError('API error', { status: 409, errors, code: 'conflict' })

        expect(apiError).toBeInstanceOf(ApiError)
        expect(apiError).toBeInstanceOf(Error)
        expect(apiError.name).toBe('ApiError')
        expect(apiError.message).toBe('API error')
        expect(apiError.status).toBe(409)
        expect(apiError.errors).toEqual(errors)
        expect(apiError.code).toBe('conflict')
    })

    it('leaves errors and code undefined when they are not given', () => {
        const apiError = new ApiError('error', { status: 400 })
        expect(apiError.errors).toBeUndefined()
        expect(apiError.code).toBeUndefined()
    })

    it("gives a consumer's subclass its class name", () => {
        class NotFoundError extends ApiError {
            constructor() {
                super('Not found.', { status: 404 })
            }
        }
        expect(new NotFoundError().name).toBe('NotFoundError')
        expect(new NotFoundError().status).toBe(404)
    })

    it('keeps Error.stackTraceLimit, and a full stack, after collecting the stack once', () => {
        const limit = Error.stackTraceLimit
        const stack = new InvalidValueError('x', { key: 'a' }).stack ?? ''
        expect(Error.stackTraceLimit).toBe(limit)
        expect(stack.split('\n')[1]).toContain('apiError.spec.ts')
        expect(stack).not.toContain('new ApiError')
        expect(stack).not.toContain('new ValidationError')
    })

    it('restores Error.stackTraceLimit when the message cannot be converted to a string', () => {
        const limit = Error.stackTraceLimit
        const message = {
            toString() {
                throw new Error('no string')
            }
        } as unknown as string
        expect(() => new ApiError(message, { status: 400 })).toThrow('no string')
        expect(Error.stackTraceLimit).toBe(limit)
    })

    it('points the stack at the throw site, not the constructor', () => {
        expect(new ApiError('x', { status: 400 }).stack?.split('\n')[1]).not.toContain(
            'new ApiError'
        )
    })
})

describe('Error.stackTraceLimit', () => {
    it.each([undefined, 'ten'])(
        'behaves like a plain Error when the limit is %o, as some tools set it',
        (limit) => {
            const original = Error.stackTraceLimit
            ;(Error as { stackTraceLimit: unknown }).stackTraceLimit = limit
            try {
                const error = new NotFoundError()
                expect(error.message).toBe('Resource not found.')
                expect(error.status).toBe(404)
                // V8 collects no stack at all then, for any Error.
                expect(error.stack).toBe(new Error('x').stack)
                expect((Error as { stackTraceLimit: unknown }).stackTraceLimit).toBe(limit)
            } finally {
                Error.stackTraceLimit = original
            }
        }
    )

    it('collects no frames when the limit is 0, and leaves it at 0', () => {
        const original = Error.stackTraceLimit
        Error.stackTraceLimit = 0
        try {
            expect(new NotFoundError().stack).toBe('NotFoundError: Resource not found.')
            expect(Error.stackTraceLimit).toBe(0)
        } finally {
            Error.stackTraceLimit = original
        }
    })
})

describe('the 0.x forms, for JavaScript callers', () => {
    // TypeScript rejects these; plain JavaScript gets a message showing the 1.0 form.
    const untyped = ApiError as unknown as new (message: string, options?: unknown) => ApiError
    const untypedValidation = ValidationError as unknown as new (
        message: string,
        options?: unknown
    ) => ValidationError

    it('explains a status passed as a number', () => {
        expect(() => new untyped('Taken.', 409)).toThrow(TypeError)
        expect(() => new untyped('Taken.', 409)).toThrow('new ApiError(message, { status: 409 })')
    })

    it('explains missing options', () => {
        expect(() => new untyped('Taken.')).toThrow('ApiError needs options with a status')
    })

    it('rejects errRes instead of dropping its field errors', () => {
        const errRes = { errors: { email: ['Email is taken.'] } }
        expect(() => new untypedValidation('Invalid.', { errRes })).toThrow(
            'The errRes option was removed in 1.0'
        )
        expect(() => new untyped('Taken.', { status: 409, errRes })).toThrow(TypeError)
    })

    it('explains a ValidationError without field errors', () => {
        expect(() => new untypedValidation('Invalid.')).toThrow(TypeError)
        expect(() => new untypedValidation('Invalid.')).toThrow('throw BadRequestError')
    })
})

describe('status', () => {
    it.each([200, 302, 399, 600, 1001, 404.5, NaN])(
        'throws a RangeError for %s, which is not an error status',
        (status) => {
            expect(() => new ApiError('x', { status })).toThrow(RangeError)
            expect(() => new ApiError('x', { status })).toThrow(
                `An ApiError status must be an integer from 400 to 599, not ${status}.`
            )
        }
    )

    it('accepts every status from 400 to 599', () => {
        expect(new ApiError('x', { status: 400 }).status).toBe(400)
        expect(new ApiError('x', { status: 599 }).status).toBe(599)
    })
})

describe('toJSON', () => {
    it('gives JSON.stringify the fields a client may see, without the stack or cause', () => {
        const error = new InvalidValueError('Email is taken.', {
            key: 'email',
            cause: new Error('duplicate key')
        })
        expect(JSON.parse(JSON.stringify(error))).toEqual({
            name: 'InvalidValueError',
            message: 'Email is taken.',
            status: 400,
            code: 'validation_failed',
            errors: { email: ['Email is taken.'] }
        })
        expect(JSON.stringify(new ApiError('x', { status: 402 }))).toBe(
            '{"name":"ApiError","message":"x","status":402}'
        )
    })
})

describe('cause', () => {
    it('keeps the cause like Error does: only when given, and not enumerable', () => {
        const cause = new Error('duplicate key value violates unique constraint')
        const error = new ConflictError('Email is taken.', { cause })
        expect(error.cause).toBe(cause)
        expect(Object.keys(error)).not.toContain('cause')
        expect(JSON.stringify(error)).not.toContain('duplicate key')
        expect('cause' in new ConflictError()).toBe(false)
    })

    it('is accepted by ApiError, ValidationError and InvalidValueError', () => {
        expect(new ApiError('x', { status: 400, cause: 1 }).cause).toBe(1)
        expect(new ValidationError('x', { errors: {}, cause: 2 }).cause).toBe(2)
        expect(new InvalidValueError('x', { key: 'a', cause: 3 }).cause).toBe(3)
    })
})

describe('instanceof', () => {
    // Simulates an error created by a second copy of @qnx/errors (an ESM and a CJS copy, or two
    // versions): another class with the same global brand on its prototype.
    const fromOtherCopy = (name: string) => {
        class Other extends Error {}
        Object.defineProperty(Other.prototype, Symbol.for(`@qnx/errors.${name}`), { value: true })
        Object.defineProperty(Other.prototype, Symbol.for('@qnx/errors.ApiError'), { value: true })
        return new Other('x')
    }

    it('matches errors from another copy of the package', () => {
        expect(fromOtherCopy('NotFoundError')).toBeInstanceOf(ApiError)
        expect(fromOtherCopy('NotFoundError')).toBeInstanceOf(NotFoundError)
        expect(fromOtherCopy('NotFoundError')).not.toBeInstanceOf(ConflictError)
        expect(fromOtherCopy('ValidationError')).toBeInstanceOf(ValidationError)
    })

    it('still works for subclasses and other values', () => {
        class PaymentRequiredError extends ApiError {
            constructor() {
                super('Payment required.', { status: 402 })
            }
        }
        const error = new PaymentRequiredError()
        expect(error).toBeInstanceOf(PaymentRequiredError)
        expect(error).toBeInstanceOf(ApiError)
        expect(new NotFoundError()).not.toBeInstanceOf(PaymentRequiredError)
        expect(new InvalidValueError('x', { key: 'a' })).toBeInstanceOf(ValidationError)
        expect(new ValidationError('x', { errors: {} })).not.toBeInstanceOf(InvalidValueError)
        for (const value of [new Error('x'), null, undefined, 'ApiError', 404, {}]) {
            expect(value instanceof ApiError).toBe(false)
        }
    })
})
