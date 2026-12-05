/**
 * Typed access to the JSON bodies `@qnx/response` sends. The types are declared here, not
 * imported, so this package has no dependencies and runs in browsers. A type test checks they
 * match the server's.
 */

/** Field errors: every field has a list of messages, such as `{ email: ['Email is taken.'] }`. */
export type ApiResponseErrors = Record<string, string[]>

/** Any body `@qnx/response` sends, success or error. */
export interface ApiResponseValue<T = unknown> {
    readonly data?: T
    readonly message?: string
    readonly error?: string
    readonly errorCode?: string
    readonly errors?: ApiResponseErrors
    /** An unexpected error's details, sent only when the server turns on `exposeServerError`. */
    readonly serverError?: { name?: string; message?: string; stack?: string }
    /** Fields the server added, such as pagination. */
    readonly [field: string]: unknown
}

/** The body of a success response (status below 400). */
export interface ApiSuccessResponseValue<T = unknown> {
    readonly data?: T
    readonly message?: string
    readonly [field: string]: unknown
}

/** The body of an error response (status 400 or higher). */
export interface ApiErrorResponseValue {
    readonly message?: string
    readonly error?: string
    readonly errorCode: string
    readonly errors?: ApiResponseErrors
    readonly serverError?: { name?: string; message?: string; stack?: string }
    readonly [field: string]: unknown
}

/**
 * Any response body, when you don't know yet whether it's a success or an error.
 *
 * @example
 * const response = new ApiResponse<User>(await res.json())
 * if (response.getErrorCode()) showError(response.getError())
 * else showUser(response.getData())
 */
export class ApiResponse<T = unknown> {
    constructor(private readonly response: ApiResponseValue<T> = {}) {}

    /** The body's `data`. */
    getData(): T | undefined {
        return this.response.data
    }

    /** The body's `message`, such as `'User created.'`. */
    getMessage(): string | undefined {
        return this.response.message
    }

    /** The error message of an error response. */
    getError(): string | undefined {
        return this.response.error
    }

    /** The `errorCode` of an error response, such as `'validation_failed'`. Undefined for a success. */
    getErrorCode(): string | undefined {
        return this.response.errorCode
    }

    /** Field errors, such as `{ email: ['Email is taken.'] }`. `{}` when there are none. */
    getErrors(): ApiResponseErrors {
        return this.response.errors ?? {}
    }
}

/**
 * The body of a success response.
 *
 * @example
 * const user = new ApiSuccessResponse<User>(await res.json()).getData()
 */
export class ApiSuccessResponse<T = unknown> {
    constructor(private readonly response: ApiSuccessResponseValue<T>) {}

    /** The body's `data`, typed as you declare it (nothing checks it). */
    getData(): T {
        return this.response.data as T
    }

    /** The body's `message`, such as `'User created.'`. */
    getMessage(): string | undefined {
        return this.response.message
    }
}

/**
 * The body of an error response.
 *
 * @example
 * const error = new ApiErrorResponse(await res.json())
 * if (error.getErrorCode() === 'validation_failed') form.setErrors(error.getErrors())
 */
export class ApiErrorResponse {
    constructor(private readonly response: ApiErrorResponseValue) {}

    /** The error message, safe to show to the user. */
    getError(): string | undefined {
        return this.response.error
    }

    /** The `errorCode`, such as `'validation_failed'` or `'not_found'`. */
    getErrorCode(): string {
        return this.response.errorCode
    }

    /** Field errors, such as `{ email: ['Email is taken.'] }`. `{}` when there are none. */
    getErrors(): ApiResponseErrors {
        return this.response.errors ?? {}
    }
}
