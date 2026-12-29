import { ApiError, registerBuiltIn } from './apiError'
import type { ApiErrorOptions } from './apiError'
import type { FieldErrorCollection, FieldErrors } from './fieldErrorCollection'

/**
 * The request is invalid in a way that isn't about one field, such as an unreadable body.
 * Status 400, `errorCode` `'bad_request'`. Use `ValidationError` or `InvalidValueError` for
 * field errors.
 */
export class BadRequestError extends ApiError {
    static {
        registerBuiltIn(this, 'BadRequestError')
    }

    /** Always 400. */
    declare readonly status: 400

    /**
     * @param message - The message sent to the client. Defaults to `'The request is invalid.'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(message = 'The request is invalid.', options: ApiErrorOptions = {}) {
        super(message, { ...options, status: 400, code: options.code ?? 'bad_request' })
    }
}

/** Several fields are invalid. Status 400, `errorCode` `'validation_failed'`. */
export class ValidationError extends ApiError {
    static {
        registerBuiltIn(this, 'ValidationError')
    }

    /** Always 400. */
    declare readonly status: 400

    /**
     * @param message - Sent only when `errors` is empty; otherwise the first field error is sent.
     * @param options - The field `errors`, and an optional `code` and `cause`.
     */
    constructor(
        message: string,
        options: ApiErrorOptions & { errors: FieldErrors | FieldErrorCollection }
    ) {
        // JavaScript callers get no compile error for a missing options object.
        if (typeof options !== 'object' || options === null) {
            throw new TypeError(
                "ValidationError needs the field errors: new ValidationError(message, { errors: { email: ['Email is required.'] } }). For a message without field errors, throw BadRequestError."
            )
        }
        super(message, { ...options, status: 400, code: options.code ?? 'validation_failed' })
    }
}

/** One field is invalid. Status 400, `errorCode` `'validation_failed'`. */
export class InvalidValueError extends ValidationError {
    static {
        registerBuiltIn(this, 'InvalidValueError')
    }

    /**
     * @param message - The field's error, sent as `message` and in `errors[key]`.
     * @param options - The field name as `key`, and an optional `code` and `cause`.
     */
    constructor(message: string, options: Omit<ApiErrorOptions, 'errors'> & { key: string }) {
        super(message, { ...options, errors: { [options.key]: message } })
    }
}

/** The request isn't authenticated. Status 401, `errorCode` `'unauthenticated'`. */
export class UnauthenticatedUserError extends ApiError {
    static {
        registerBuiltIn(this, 'UnauthenticatedUserError')
    }

    /** Always 401. */
    declare readonly status: 401

    /**
     * @param message - The message sent to the client. Defaults to `'Unauthenticated'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(message = 'Unauthenticated', options: ApiErrorOptions = {}) {
        super(message, { ...options, status: 401, code: options.code ?? 'unauthenticated' })
    }
}

/** The user is signed in but not allowed to do this. Status 403, `errorCode` `'forbidden'`. */
export class ForbiddenError extends ApiError {
    static {
        registerBuiltIn(this, 'ForbiddenError')
    }

    /** Always 403. */
    declare readonly status: 403

    /**
     * @param message - The message sent to the client. Defaults to `'You do not have permission to do this.'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(message = 'You do not have permission to do this.', options: ApiErrorOptions = {}) {
        super(message, { ...options, status: 403, code: options.code ?? 'forbidden' })
    }
}

/** The resource doesn't exist. Status 404, `errorCode` `'not_found'`. */
export class NotFoundError extends ApiError {
    static {
        registerBuiltIn(this, 'NotFoundError')
    }

    /** Always 404. */
    declare readonly status: 404

    /**
     * @param message - The message sent to the client. Defaults to `'Resource not found.'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(message = 'Resource not found.', options: ApiErrorOptions = {}) {
        super(message, { ...options, status: 404, code: options.code ?? 'not_found' })
    }
}

/**
 * The request conflicts with existing data, such as a duplicate email. Status 409, `errorCode`
 * `'conflict'`. Pass `errors` to point at the field: `{ errors: { email: ['Already in use.'] } }`.
 */
export class ConflictError extends ApiError {
    static {
        registerBuiltIn(this, 'ConflictError')
    }

    /** Always 409. */
    declare readonly status: 409

    /**
     * @param message - The message sent to the client. Defaults to `'This conflicts with existing data.'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(message = 'This conflicts with existing data.', options: ApiErrorOptions = {}) {
        super(message, { ...options, status: 409, code: options.code ?? 'conflict' })
    }
}

/** The client sent too many requests. Status 429, `errorCode` `'too_many_requests'`. */
export class TooManyRequestsError extends ApiError {
    static {
        registerBuiltIn(this, 'TooManyRequestsError')
    }

    /** Always 429. */
    declare readonly status: 429

    /**
     * @param message - The message sent to the client. Defaults to `'Too many requests. Please try again later.'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(
        message = 'Too many requests. Please try again later.',
        options: ApiErrorOptions = {}
    ) {
        super(message, { ...options, status: 429, code: options.code ?? 'too_many_requests' })
    }
}

/**
 * A failure the user can't fix, with a message that is safe to show. Status 500, `errorCode`
 * `'server_error'`. `@qnx/response` reports it to `onServerError` like any other 500.
 */
export class ServerError extends ApiError {
    static {
        registerBuiltIn(this, 'ServerError')
    }

    /** Always 500. */
    declare readonly status: 500

    /**
     * @param message - The message sent to the client. Defaults to `'Something went wrong. Please try again.'`.
     * @param options - Optional field `errors`, `code` and `cause`.
     */
    constructor(
        message = 'Something went wrong. Please try again.',
        options: ApiErrorOptions = {}
    ) {
        super(message, { ...options, status: 500, code: options.code ?? 'server_error' })
    }
}
