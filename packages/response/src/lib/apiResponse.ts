import { STATUS_CODES } from 'node:http'
import type { Response as ExResponse } from 'express'
import type { ApiResponseErrors, FieldErrors } from '@qnx/errors'
import { firstError } from './fieldErrors'

/** On the prototype of every `ApiResponse`, from any copy of this package. */
const brand = Symbol.for('@qnx/response.ApiResponse')

/** The body fields `ApiResponse` sets itself, which `setAdditional` can't replace. */
type StandardField = 'data' | 'message' | 'error' | 'errors' | 'errorCode'
const standardFields: ReadonlySet<string> = new Set<StandardField>([
    'data',
    'message',
    'error',
    'errors',
    'errorCode'
])

/** Extra top-level fields for `setAdditional`. The standard fields are rejected at compile time too. */
export type AdditionalFields = { [key: string]: unknown } & { [K in StandardField]?: never }

/**
 * The body of a success response (status below 400), plus any `setAdditional` fields. It never
 * has `errorCode` or `error`, so `body.errorCode !== undefined` tells an error body apart.
 */
export interface ApiSuccessBody<T = unknown> {
    data?: T
    message?: string
    errorCode?: undefined
    error?: undefined
    [key: string]: unknown
}

/** The body of an error response (status 400 or higher), plus any `setAdditional` fields. */
export interface ApiErrorBody {
    message?: string
    /** The same text as `message`. */
    error?: string
    errorCode: string
    errors?: ApiResponseErrors
    /** An unexpected error's details, sent only with the `exposeServerError` option. */
    serverError?: { name?: string; message?: string; stack?: string }
    [key: string]: unknown
}

/**
 * Any body this package sends, for typing a client or a test. `body.errorCode !== undefined`
 * narrows it to an `ApiErrorBody`; otherwise it is an `ApiSuccessBody<T>`.
 */
export type ApiResponseBody<T = unknown> = ApiSuccessBody<T> | ApiErrorBody

/**
 * Builds a JSON response. Success and error responses have the same shape:
 *
 * - `data` and `message` when set.
 * - From status 400: `error` (the same text as `message`) and `errorCode`: the one you set, or
 *   `'validation_failed'` for a 400 with field errors, or one from the status text, such as
 *   `'too_many_requests'` for 429.
 * - `errors` when set. Without a message, the first field error is the message, and without a
 *   status, set here or on `res`, the status is 400.
 *
 * @template T - The type of the data included in the response.
 */
export class ApiResponse<T = unknown> {
    static {
        Object.defineProperty(this.prototype, brand, { value: true })
    }

    /**
     * `instanceof ApiResponse` matches a builder from any copy of this package, as an app that
     * loads both its ESM and CommonJS builds has. A handler from one copy then sends a builder
     * from the other as built, not as `{ data: builder }` with a 200. Subclasses keep the usual
     * check.
     */
    static [Symbol.hasInstance](value: unknown): boolean {
        if (this !== ApiResponse) return Function.prototype[Symbol.hasInstance].call(this, value)
        return typeof value === 'object' && value !== null && brand in value
    }

    /** Unset until `setStatusCode`: then `send` uses the status set on `res`, 400 or 200. */
    #statusCode: number | undefined
    /** A Map, so a `"__proto__"` field from parsed JSON is kept as a field, not a prototype. */
    #additionalData = new Map<string, unknown>()

    protected data?: T
    protected errorCode?: string
    protected errors?: ApiResponseErrors
    protected message?: string

    /**
     * Returns a new instance of ApiResponse.
     *
     * @returns A new ApiResponse instance.
     */
    static getInstance<T = unknown>(): ApiResponse<T> {
        return new ApiResponse<T>()
    }

    /**
     * Sets the data for the response.
     *
     * @param data - The data to be included in the response.
     * @returns The current ApiResponse instance.
     */
    setData(data: T) {
        this.data = data
        return this
    }

    /**
     * Sets the error code for the response. An error response without one gets
     * `'validation_failed'` for a 400 with field errors, or a code from its status text.
     *
     * @param errorCode - The error code to be included in the response.
     * @returns The current ApiResponse instance.
     */
    setErrorCode(errorCode: string) {
        this.errorCode = errorCode
        return this
    }

    /**
     * Sets field errors for the response: one message or a list per field. Without a message,
     * the first field error is the message; without a status code, the status is 400.
     *
     * @param errors - The field errors, such as `{ email: 'Email is required.' }`.
     * @returns The current ApiResponse instance.
     */
    setErrors(errors: FieldErrors) {
        this.errors = toListPerField(errors)
        return this
    }

    /**
     * Sets a message for the response.
     *
     * @param message - The message to be included in the response.
     * @returns The current ApiResponse instance.
     */
    setMessage(message: string) {
        this.message = message
        return this
    }

    /**
     * Sets the HTTP status code. Without it, the status is the one set by `res.status(...)`, or
     * 400 when there are field errors, or 200.
     *
     * @param statusCode - An integer from 200 to 599.
     * @returns The current ApiResponse instance.
     * @throws RangeError for any other status code, where it is set rather than when it is sent.
     */
    setStatusCode(statusCode: number) {
        if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode > 599) {
            throw new RangeError(
                `A response status code must be an integer from 200 to 599, not ${String(statusCode)}.`
            )
        }
        this.#statusCode = statusCode
        return this
    }

    /**
     * Adds top-level fields to the response body, such as pagination. Each call adds to the
     * fields of earlier calls.
     *
     * @param data - The fields to add.
     * @returns The current ApiResponse instance.
     * @throws TypeError for a field this class sets itself (`data`, `message`, `error`,
     * `errors`, `errorCode`): use its own method instead.
     */
    setAdditional(data: AdditionalFields) {
        for (const key of Object.keys(data)) {
            if (standardFields.has(key)) {
                throw new TypeError(
                    `setAdditional can't set "${key}", which ApiResponse sets itself. Use its own method, such as setData or setMessage.`
                )
            }
        }
        for (const [key, value] of Object.entries(data)) this.#additionalData.set(key, value)
        return this
    }

    /**
     * Sends the response as JSON with the given Express response, keeping headers set on it.
     * If a response has already been sent, this does nothing instead of raising
     * ERR_HTTP_HEADERS_SENT. The builder isn't changed, so it can be sent again.
     *
     * @param response - The Express response object to send the response with.
     * @returns The Express response.
     */
    send(response: ExResponse): ExResponse {
        if (response.headersSent) return response
        // An empty object, such as errors collected from a loop that found none, is no errors.
        const errors = this.errors && Object.keys(this.errors).length > 0 ? this.errors : undefined
        // Field errors are never sent as a success because of a status set earlier on `res`.
        const status =
            this.#statusCode ?? statusSetOn(response, errors ? 400 : 201) ?? (errors ? 400 : 200)
        // The standard fields always come in this order, whichever setter ran first: data,
        // message, error, errorCode, errors. Then a subclass's own fields, then setAdditional's.
        const body: Record<string, unknown> = {}
        if (this.data !== undefined) body.data = this.data
        const message = this.message ?? (errors ? firstError(errors) : undefined)
        if (message !== undefined) body.message = message
        // Only error responses have an error code, so a client can tell them apart by it. Field
        // errors with a 400 get the code a thrown ValidationError has, so a client handles both
        // the same way.
        if (status >= 400) {
            if (message !== undefined) body.error = message
            body.errorCode =
                this.errorCode ??
                (status === 400 && errors ? 'validation_failed' : codeForStatus(status))
        }
        if (errors) body.errors = errors
        // Class fields exist on the instance even when unset, so undefined ones are skipped.
        for (const key of Object.keys(this)) {
            const value = this[key as keyof this]
            if (value !== undefined && !standardFields.has(key)) body[key] = value
        }
        for (const [key, value] of this.#additionalData) {
            // Defined rather than assigned: assigning "__proto__" would set the body's prototype
            // and drop the field.
            Object.defineProperty(body, key, {
                value,
                writable: true,
                enumerable: true,
                configurable: true
            })
        }
        return response.status(status).json(body)
    }
}

/**
 * The status the handler set with `res.status(...)`. Undefined for 200, which every response
 * starts with, for one below `min`, and for one that can't be sent, such as a test double's.
 */
function statusSetOn(response: ExResponse, min: number): number | undefined {
    const status: unknown = response.statusCode
    return typeof status === 'number' && Number.isInteger(status) && status >= min && status <= 599
        ? status
        : undefined
}

/**
 * The `errorCode` of an error response that has none, from its status text: 413 is
 * `'payload_too_large'`, 422 is `'unprocessable_entity'`.
 */
function codeForStatus(status: number): string {
    let code = statusCodes.get(status)
    if (code === undefined) {
        const text = STATUS_CODES[status] ?? `http ${status}`
        code = text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_|_$/g, '')
        statusCodes.set(status, code)
    }
    return code
}

/** `codeForStatus` results. At most 400 entries, one per status from 200 to 599. */
const statusCodes = new Map<number, string>()

/**
 * `{ email: 'Required.' }` becomes `{ email: ['Required.'] }`. Field errors that are already
 * lists, the usual case, are kept as they are, without a copy.
 */
function isListPerField(errors: FieldErrors): errors is ApiResponseErrors {
    return Object.values(errors).every((value) => typeof value !== 'string')
}

function toListPerField(errors: FieldErrors): ApiResponseErrors {
    if (isListPerField(errors)) return errors
    // fromEntries makes a field named "__proto__" an own property instead of the prototype.
    return Object.fromEntries(
        Object.entries(errors).map(([field, value]) => [
            field,
            typeof value === 'string' ? [value] : value
        ])
    )
}

/**
 * Initializes and returns a new instance of ApiResponse.
 *
 * @returns A new instance of the ApiResponse class.
 */
export function initializeApiResponse<T = unknown>() {
    return ApiResponse.getInstance<T>()
}
