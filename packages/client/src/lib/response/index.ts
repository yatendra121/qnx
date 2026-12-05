/**
 * Typed access to the JSON bodies `@qnx/response` sends. The types are declared here, not
 * imported, so this package has no dependencies and runs in browsers. A type test checks they
 * match the server's.
 */

/** Field errors: every field has a list of messages, such as `{ email: ['Email is taken.'] }`. */
export type ApiResponseErrors = Record<string, string[]>

/**
 * An error body's `errorCode`: one of the codes the `@qnx/errors` classes send, or your own,
 * such as `'email_taken'`. The built-in codes are listed so editors suggest them, for example
 * in `switch (error.getErrorCode())`. Any other string is still accepted.
 */
export type ApiErrorCode =
    | 'validation_failed'
    | 'bad_request'
    | 'unauthenticated'
    | 'forbidden'
    | 'not_found'
    | 'conflict'
    | 'too_many_requests'
    | 'server_error'
    // `string & {}` keeps custom codes allowed without collapsing the union into plain `string`.
    | (string & {})

/**
 * Any body `@qnx/response` sends, success or error. `Extra` types the fields a success adds with
 * `setAdditional`, such as `{ total: number }`. They are optional, because an error body has none.
 */
export type ApiResponseValue<T = unknown, Extra extends object = Record<string, unknown>> = {
    readonly data?: T
    readonly message?: string
    readonly error?: string
    readonly errorCode?: string
    readonly errors?: ApiResponseErrors
    /** An unexpected error's details, sent only when the server turns on `exposeServerError`. */
    readonly serverError?: { name?: string; message?: string; stack?: string }
    /** Fields the server added, such as pagination. */
    readonly [field: string]: unknown
} & Partial<Extra>

/**
 * The body of a success response (status below 400). `Extra` types the fields the server adds
 * with `setAdditional`, such as `{ total: number }`.
 */
export type ApiSuccessResponseValue<T = unknown, Extra extends object = Record<string, unknown>> = {
    readonly data?: T
    readonly message?: string
    readonly [field: string]: unknown
} & Extra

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
export class ApiResponse<T = unknown, Extra extends object = Record<string, unknown>> {
    // `[Extra][...]` stops TypeScript inferring Extra from the body; see ApiSuccessResponse.
    constructor(
        private readonly response: ApiResponseValue<T, [Extra][Extra extends unknown ? 0 : never]> = {}
    ) {}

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
    getErrorCode(): ApiErrorCode | undefined {
        return this.response.errorCode
    }

    /** Field errors, such as `{ email: ['Email is taken.'] }`. `{}` when there are none. */
    getErrors(): ApiResponseErrors {
        return this.response.errors ?? {}
    }

    /**
     * A field the server added with `setAdditional`, such as `total`, typed by `Extra` (nothing
     * checks it). Undefined when the body doesn't have it, such as an error body.
     */
    getField<K extends keyof Extra & string>(name: K): Extra[K] | undefined {
        return (this.response as Partial<Extra>)[name]
    }
}

/**
 * Whether a value is an error body that `@qnx/response` sent: an object with a string
 * `errorCode`, which every error body has and a success never does. Use it to decide by the
 * body rather than the status, so 403, 404, 409 and 429 bodies are read too, and a body from
 * something else, such as a proxy's HTML error page, isn't.
 *
 * @example
 * const body = axiosError.response?.data
 * if (isApiErrorResponse(body)) form.setErrors(new ApiErrorResponse(body).getErrors())
 */
export function isApiErrorResponse(value: unknown): value is ApiErrorResponseValue {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { errorCode?: unknown }).errorCode === 'string'
    )
}

/**
 * The body of a success response. `Extra` types the fields the server adds with
 * `setAdditional`, such as pagination.
 *
 * @example
 * const user = new ApiSuccessResponse<User>(await res.json()).getData()
 *
 * const page = new ApiSuccessResponse<User[], { total: number }>(await res.json())
 * page.getData() // User[]
 * page.getField('total') // number
 */
export class ApiSuccessResponse<T = unknown, Extra extends object = Record<string, unknown>> {
    // `[Extra][...]` stops TypeScript inferring Extra from the body, like the built-in NoInfer of
    // TypeScript 5.4, which consumers on older versions don't have. Extra comes only from your
    // type argument, so `getField('total')` compiles without one.
    constructor(
        private readonly response: ApiSuccessResponseValue<T, [Extra][Extra extends unknown ? 0 : never]>
    ) {}

    /** The body's `data`, typed as you declare it (nothing checks it). */
    getData(): T {
        return this.response.data as T
    }

    /** The body's `message`, such as `'User created.'`. */
    getMessage(): string | undefined {
        return this.response.message
    }

    /**
     * A field the server added with `setAdditional`, such as `total`, typed by `Extra`
     * (nothing checks it).
     */
    getField<K extends keyof Extra & string>(name: K): Extra[K] {
        return (this.response as Extra)[name]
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
    getErrorCode(): ApiErrorCode {
        return this.response.errorCode
    }

    /** Field errors, such as `{ email: ['Email is taken.'] }`. `{}` when there are none. */
    getErrors(): ApiResponseErrors {
        return this.response.errors ?? {}
    }
}
