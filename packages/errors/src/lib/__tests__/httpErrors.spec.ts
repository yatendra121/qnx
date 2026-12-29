import {
    ApiError,
    ValidationError,
    InvalidValueError,
    UnauthenticatedUserError,
    ServerError,
    NotFoundError,
    ForbiddenError,
    ConflictError,
    TooManyRequestsError,
    BadRequestError
} from '@qnx/errors'
import type { FieldErrors } from '@qnx/errors'

const errors = { field1: ['Error message 1'], field2: ['Error message 2'] }

describe('ValidationError', () => {
    it('uses the validation status and keeps the errors', () => {
        const validationError = new ValidationError('Validation error', { errors })

        expect(validationError).toBeInstanceOf(ValidationError)
        expect(validationError).toBeInstanceOf(ApiError)
        expect(validationError.name).toBe('ValidationError')
        expect(validationError.status).toBe(400)
        expect(validationError.errors).toEqual(errors)
        expect(validationError.message).toBe('Validation error')
        expect(validationError.code).toBe('validation_failed')
        expect(new InvalidValueError('x', { key: 'email' }).code).toBe('validation_failed')
    })

    it('accepts a code', () => {
        expect(new ValidationError('x', { errors, code: 'invalid_form' }).code).toBe('invalid_form')
    })
})

describe('field errors', () => {
    it('take one message or a list per field, and are always read back as lists', () => {
        const error = new ValidationError('x', {
            errors: { email: 'Email is required.', password: ['Too short.', 'Needs a digit.'] }
        })
        expect(error.errors).toEqual({
            email: ['Email is required.'],
            password: ['Too short.', 'Needs a digit.']
        })
        expect(new ConflictError(undefined, { errors: { email: 'Taken.' } }).errors).toEqual({
            email: ['Taken.']
        })
    })

    it('have a copy of the lists, without the empty ones', () => {
        const errors = { email: ['Required.'], name: [] }
        const error = new ValidationError('x', { errors })
        errors.email.push('Added later.')
        expect(error.errors).toEqual({ email: ['Required.'] })
    })

    // Every structure is covered in fieldErrorCollection.spec.ts.
    it('throw a TypeError for another structure', () => {
        const errors = { address: { city: 'Required.' } } as unknown as FieldErrors
        const message = 'Each error of "address" must be a string.'
        expect(() => new ValidationError('x', { errors })).toThrow(new TypeError(message))
        expect(() => new ApiError('x', { status: 422, errors })).toThrow(new TypeError(message))
    })

    it('can have a field named "__proto__", which does not become the prototype', () => {
        const errors = JSON.parse('{"__proto__": "Bad.", "a": ["b"]}')
        const error = new ValidationError('x', { errors })
        expect(Object.keys(error.errors ?? {})).toEqual(['__proto__', 'a'])
        expect(Object.getPrototypeOf(error.errors)).toBe(Object.prototype)
    })
})

describe('InvalidValueError', () => {
    it('builds the errors from the key and message', () => {
        const invalidValueError = new InvalidValueError('Username is invalid.', { key: 'username' })

        expect(invalidValueError).toBeInstanceOf(InvalidValueError)
        expect(invalidValueError).toBeInstanceOf(ValidationError)
        expect(invalidValueError.name).toBe('InvalidValueError')
        expect(invalidValueError.status).toBe(400)
        expect(invalidValueError.message).toBe('Username is invalid.')
        expect(invalidValueError.errors).toEqual({ username: ['Username is invalid.'] })
    })

    // It builds `{ [key]: ... }` itself, and the key can come from the request.
    it.each(['constructor', 'toString', '__proto__'])('takes "%s" as the key', (key) => {
        const error = new InvalidValueError('Unknown field.', { key })
        expect(Object.entries(error.errors ?? {})).toEqual([[key, ['Unknown field.']]])
        expect(JSON.stringify(error)).toContain(`{"${key}":["Unknown field."]}`)
    })

    it('has only its field error: the key is not kept on the error', () => {
        const error = new InvalidValueError('Taken.', { key: 'email' })
        expect(error).not.toHaveProperty('key')
        expect(Object.keys(error).sort()).toEqual(['code', 'errors', 'name', 'status'])
    })

    it('accepts a code', () => {
        expect(new InvalidValueError('Taken.', { key: 'email', code: 'email_taken' }).code).toBe(
            'email_taken'
        )
    })
})

describe('UnauthenticatedUserError', () => {
    it('uses the 401 status and the code "unauthenticated"', () => {
        const error = new UnauthenticatedUserError('Session expired.')

        expect(error).toBeInstanceOf(UnauthenticatedUserError)
        expect(error).toBeInstanceOf(ApiError)
        expect(error.name).toBe('UnauthenticatedUserError')
        expect(error.status).toBe(401)
        expect(error.code).toBe('unauthenticated')
        expect(error.errors).toBeUndefined()
        expect(error.message).toBe('Session expired.')
    })

    it('defaults the message to "Unauthenticated", and accepts another code', () => {
        expect(new UnauthenticatedUserError().message).toBe('Unauthenticated')
        expect(new UnauthenticatedUserError('Expired.', { code: 'token_expired' }).code).toBe(
            'token_expired'
        )
    })
})

describe('ServerError', () => {
    it('uses the 500 status', () => {
        const serverError = new ServerError('Server error')

        expect(serverError).toBeInstanceOf(ServerError)
        expect(serverError).toBeInstanceOf(ApiError)
        expect(serverError.name).toBe('ServerError')
        expect(serverError.status).toBe(500)
        expect(serverError.errors).toBeUndefined()
        expect(serverError.code).toBe('server_error')
        expect(serverError.message).toBe('Server error')
    })

    it('has a message that is safe to show by default', () => {
        expect(new ServerError().message).toBe('Something went wrong. Please try again.')
    })
})

describe('HTTP error classes', () => {
    it.each([
        [BadRequestError, 400, 'bad_request', 'The request is invalid.'],
        [NotFoundError, 404, 'not_found', 'Resource not found.'],
        [ForbiddenError, 403, 'forbidden', 'You do not have permission to do this.'],
        [ConflictError, 409, 'conflict', 'This conflicts with existing data.'],
        [
            TooManyRequestsError,
            429,
            'too_many_requests',
            'Too many requests. Please try again later.'
        ]
    ] as const)(
        '%o has its status, code and a default message',
        (ErrorClass, status, code, message) => {
            const error = new ErrorClass()
            expect(error).toBeInstanceOf(ApiError)
            expect(error.name).toBe(ErrorClass.name)
            expect(error).toMatchObject({ status, code, message, errors: undefined })
            expect(new ErrorClass('Custom.', { code: 'custom' })).toMatchObject({
                message: 'Custom.',
                code: 'custom',
                status
            })
        }
    )

    it.each([
        BadRequestError,
        NotFoundError,
        ForbiddenError,
        ConflictError,
        TooManyRequestsError,
        UnauthenticatedUserError,
        ServerError
    ])('%o accepts the same options as every other class', (ErrorClass) => {
        const errors = { email: ['This email is already in use.'] }
        const cause = new Error('duplicate key')
        expect(new ErrorClass(undefined, { errors, code: 'custom', cause })).toMatchObject({
            errors,
            code: 'custom',
            cause
        })
    })
})
