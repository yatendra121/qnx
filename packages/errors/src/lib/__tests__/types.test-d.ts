import { describe, expectTypeOf, it } from 'vitest'
import {
    ApiError,
    FieldErrorCollection,
    InvalidValueError,
    ServerError,
    UnauthenticatedUserError,
    ValidationError,
    NotFoundError,
    ForbiddenError,
    ConflictError,
    TooManyRequestsError,
    BadRequestError
} from '@qnx/errors'
import type { ApiErrorJSON, ApiErrorOptions, ApiResponseErrors, FieldErrors } from '@qnx/errors'
import * as errorsModule from '@qnx/errors'

// Type-checked by vitest (typecheck in vite.config.ts) on every test run.
describe('public types', () => {
    it('takes (message, options) in every constructor', () => {
        expectTypeOf<ApiErrorOptions>().toEqualTypeOf<{
            errors?: FieldErrors | FieldErrorCollection
            code?: string
            cause?: unknown
        }>()
        expectTypeOf(ApiError).constructorParameters.toEqualTypeOf<
            [message: string, options: ApiErrorOptions & { status: number }]
        >()
        expectTypeOf(ValidationError).constructorParameters.toEqualTypeOf<
            [
                message: string,
                options: ApiErrorOptions & { errors: FieldErrors | FieldErrorCollection }
            ]
        >()
        expectTypeOf(InvalidValueError).constructorParameters.toEqualTypeOf<
            [message: string, options: Omit<ApiErrorOptions, 'errors'> & { key: string }]
        >()
        expectTypeOf(UnauthenticatedUserError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()
        expectTypeOf(ServerError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()
        expectTypeOf(NotFoundError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()
        expectTypeOf(ForbiddenError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()
        expectTypeOf(ConflictError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()
        expectTypeOf(BadRequestError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()
        expectTypeOf(TooManyRequestsError).constructorParameters.toEqualTypeOf<
            [message?: string, options?: ApiErrorOptions]
        >()

        // @ts-expect-error the status is an option, not a second argument
        void (() => new ApiError('x', 404))
        // @ts-expect-error ApiError needs a status
        void (() => new ApiError('x', {}))
        // @ts-expect-error ValidationError needs errors
        void (() => new ValidationError('x', {}))
        // @ts-expect-error errRes was removed
        void (() => new ValidationError('x', { errRes: { errors: {} } }))
        // ValidationError always has its own status
        // @ts-expect-error status is not an option of ValidationError
        void (() => new ValidationError('x', { errors: {}, status: 422 }))
    })

    it('exposes status, errors and code', () => {
        expectTypeOf<InvalidValueError>().toExtend<ValidationError>()
        expectTypeOf<ValidationError>().toExtend<ApiError>()
        expectTypeOf<ServerError>().toExtend<ApiError>()
        expectTypeOf<ApiError>().toExtend<Error>()
        expectTypeOf<ApiError['status']>().toEqualTypeOf<number>()
        expectTypeOf<ApiError['errors']>().toEqualTypeOf<ApiResponseErrors | undefined>()
        expectTypeOf<ApiError['code']>().toEqualTypeOf<string | undefined>()
        expectTypeOf<ApiError>().not.toHaveProperty('getCode')
        expectTypeOf<ApiError>().not.toHaveProperty('getErrorResponse')
        expectTypeOf<ApiError>().not.toHaveProperty('errorCode')
    })

    it('keeps the errors type, and drops the removed helpers', () => {
        expectTypeOf<ApiResponseErrors>().toEqualTypeOf<Record<string, string[]>>()
        expectTypeOf<FieldErrors>().toEqualTypeOf<Record<string, string | string[]>>()
        // A field can have one message or a list; what is read back is always a list.
        expectTypeOf(
            new ValidationError('x', { errors: { email: 'Required.' } }).errors
        ).toEqualTypeOf<ApiResponseErrors | undefined>()
        expectTypeOf<ApiError['cause']>().toEqualTypeOf<unknown>()
        expectTypeOf(errorsModule).not.toHaveProperty('ApiResponseErrorsValue')
        expectTypeOf(errorsModule).not.toHaveProperty('setErrorCodes')
        expectTypeOf(errorsModule).not.toHaveProperty('errorCodes')
    })

    it('collects field errors with five methods, and nothing else is public', () => {
        expectTypeOf<keyof FieldErrorCollection>().toEqualTypeOf<
            'addError' | 'addErrors' | 'hasErrors' | 'clear' | 'toJSON'
        >()
        expectTypeOf(FieldErrorCollection).constructorParameters.toEqualTypeOf<[]>()
        const errors = new FieldErrorCollection()
        expectTypeOf(errors.addError('email', 'Required.')).toEqualTypeOf<FieldErrorCollection>()
        expectTypeOf(errors.addErrors(errors).clear()).toEqualTypeOf<FieldErrorCollection>()
        expectTypeOf(errors.hasErrors).parameters.toEqualTypeOf<[field?: string]>()
        expectTypeOf(errors.toJSON()).toEqualTypeOf<ApiResponseErrors>()

        // What a validator returns, with a list for each field that failed.
        const found = {} as { email?: string[]; name?: string[] }
        void (() => errors.addErrors(found))

        // @ts-expect-error one message at a time: addErrors takes lists
        void (() => errors.addError('email', ['Required.']))
        // @ts-expect-error a message is text
        void (() => errors.addErrors({ email: { message: 'Required.' } }))
        // @ts-expect-error errors belong to a field
        void (() => errors.addErrors(['Required.']))
        // @ts-expect-error pass error.errors, not the error
        void (() => errors.addErrors(new ConflictError()))
        // @ts-expect-error a Map is not a collection
        void (() => new ValidationError('x', { errors: new Map([['email', 'Required.']]) }))
    })

    it('gives each fixed-status class a literal status', () => {
        expectTypeOf<NotFoundError['status']>().toEqualTypeOf<404>()
        expectTypeOf<ValidationError['status']>().toEqualTypeOf<400>()
        expectTypeOf<InvalidValueError['status']>().toEqualTypeOf<400>()
        expectTypeOf<BadRequestError['status']>().toEqualTypeOf<400>()
        expectTypeOf<UnauthenticatedUserError['status']>().toEqualTypeOf<401>()
        expectTypeOf<ForbiddenError['status']>().toEqualTypeOf<403>()
        expectTypeOf<ConflictError['status']>().toEqualTypeOf<409>()
        expectTypeOf<TooManyRequestsError['status']>().toEqualTypeOf<429>()
        expectTypeOf<ServerError['status']>().toEqualTypeOf<500>()
        expectTypeOf<ApiError['status']>().toEqualTypeOf<number>()
    })

    it('narrows with instanceof, including your own subclasses', () => {
        class PaymentRequiredError extends ApiError {
            plan = 'pro'
        }
        const error: unknown = undefined
        if (error instanceof NotFoundError) expectTypeOf(error).toEqualTypeOf<NotFoundError>()
        if (error instanceof PaymentRequiredError) expectTypeOf(error.plan).toEqualTypeOf<string>()
        if (error instanceof ApiError) expectTypeOf(error.code).toEqualTypeOf<string | undefined>()
    })

    it('names the JSON shape', () => {
        expectTypeOf<ReturnType<ApiError['toJSON']>>().toEqualTypeOf<ApiErrorJSON>()
        expectTypeOf<ApiErrorJSON>().toEqualTypeOf<{
            name: string
            message: string
            status: number
            code?: string
            errors?: ApiResponseErrors
        }>()
    })
})
