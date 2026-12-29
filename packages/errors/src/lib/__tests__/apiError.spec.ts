import {
    ApiError,
    ConflictError,
    FieldErrorCollection,
    InvalidValueError,
    NotFoundError,
    ServerError,
    ValidationError
} from '@qnx/errors'
import type { FieldErrors } from '@qnx/errors'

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

    // One way to say it, so `if (error.errors)` is enough to know whether there are any.
    it.each([
        ['undefined', undefined],
        ['null, as another API may send', null],
        ['false, from `{ errors: invalid && { ... } }`', false],
        ['an empty object', {}],
        ['only fields without errors', { email: [], name: undefined }],
        ['an empty collection', new FieldErrorCollection()]
    ])('has undefined errors, also in JSON, for %s', (_, none) => {
        const apiError = new ApiError('Declined.', {
            status: 402,
            errors: none as unknown as FieldErrors
        })
        expect(apiError.errors).toBeUndefined()
        expect(JSON.stringify(apiError)).toBe(
            '{"name":"ApiError","message":"Declined.","status":402}'
        )
    })

    it('does not change the options it is given, and keeps its own copy of the errors', () => {
        const options = { status: 409, errors: { email: ['Taken.'] }, code: 'taken' }
        const before = structuredClone(options)
        const apiError = new ApiError('Taken.', options)
        expect(options).toEqual(before)

        options.errors.email.push('Added later.')
        expect(apiError.errors).toEqual({ email: ['Taken.'] })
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

    it('starts the stack at the code that threw, without the constructors', () => {
        const stack = new InvalidValueError('x', { key: 'a' }).stack ?? ''
        expect(stack.split('\n')[0]).toBe('InvalidValueError: x')
        expect(stack.split('\n')[1]).toContain('apiError.spec.ts')
        expect(stack).not.toMatch(/new (ApiError|ValidationError|InvalidValueError)/)
    })

    it("does the same for a consumer's subclass, with its class name in the first line", () => {
        class BusinessRuleError extends ApiError {
            constructor(message: string) {
                super(message, { status: 422 })
            }
        }
        const [header, firstFrame] = (new BusinessRuleError('Closed.').stack ?? '').split('\n')
        expect(header).toBe('BusinessRuleError: Closed.')
        expect(firstFrame).toContain('apiError.spec.ts')
        expect(firstFrame).not.toContain('BusinessRuleError')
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

    it("leaves out a subclass's own fields, which it can add in its own toJSON", () => {
        class LockedError extends ApiError {
            constructor(readonly until: string) {
                super('Locked.', { status: 423 })
            }
        }
        class PublicLockedError extends LockedError {
            override toJSON() {
                return { ...super.toJSON(), until: this.until }
            }
        }
        const json = { message: 'Locked.', status: 423 }
        expect(JSON.parse(JSON.stringify(new LockedError('noon')))).toEqual({
            ...json,
            name: 'LockedError'
        })
        expect(JSON.parse(JSON.stringify(new PublicLockedError('noon')))).toEqual({
            ...json,
            name: 'PublicLockedError',
            until: 'noon'
        })
    })

    it('has what is needed to create the error again, such as in another service', () => {
        const error = new ConflictError('Taken.', { errors: { email: 'Taken.' }, code: 'taken' })
        const received = JSON.parse(JSON.stringify(error))
        expect(new ApiError(received.message, received).toJSON()).toEqual({
            ...error.toJSON(),
            name: 'ApiError'
        })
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

    // Anything can be thrown, so a caught value may not be an Error.
    it.each([null, 0, '', 'timeout', { code: 'ECONNRESET' }])('can be any value: %j', (cause) => {
        const error = new ServerError(undefined, { cause })
        expect(error.cause).toBe(cause)
        expect(error.toJSON()).not.toHaveProperty('cause')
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
