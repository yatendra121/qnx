import { FieldErrorCollection } from './fieldErrorCollection'
import type { ApiResponseErrors, FieldErrors } from './fieldErrorCollection'

/** Options shared by every error class. `ApiError` also needs a `status`. */
export interface ApiErrorOptions {
    /**
     * Field errors, sent as `errors`: `{ email: 'Email is required.' }`, a list per field, or a
     * `FieldErrorCollection`.
     */
    errors?: FieldErrors | FieldErrorCollection | undefined
    /** A machine-readable code for clients, sent as `errorCode`, e.g. `'rate_limited'`. */
    code?: string | undefined
    /** The error that caused this one, such as a database error. Kept for logs, never sent. */
    cause?: unknown
}

/** What `JSON.stringify(error)` and `res.json(error)` send: the fields a client may see. */
export interface ApiErrorJSON {
    name: string
    message: string
    status: number
    code?: string
    errors?: ApiResponseErrors
}

/** The name and global brand of each class this package defines. */
const builtIns = new Map<unknown, { name: string; brand: symbol }>()

/**
 * Registers one of this package's classes, from a `static` block in its body:
 *
 * - `name` is the error's `name`. A string literal survives minification, which mangles class names.
 * - A global symbol on its prototype lets `instanceof` match an error from a second copy of this
 *   package (an ESM and a CJS copy, or two versions).
 *
 * Internal: index.ts doesn't export it.
 */
export function registerBuiltIn(
    errorClass: abstract new (...args: never[]) => ApiError,
    name: string
) {
    const brand = Symbol.for(`@qnx/errors.${name}`)
    builtIns.set(errorClass, { name, brand })
    Object.defineProperty(errorClass.prototype, brand, { value: true })
}

/**
 * The base class of every error that `@qnx/response` turns into an HTTP response. Extend it for
 * your own errors:
 *
 * ```ts
 * class PaymentRequiredError extends ApiError {
 *     constructor(message = 'Payment required.') { super(message, { status: 402 }) }
 * }
 * ```
 */
export class ApiError extends Error {
    static {
        registerBuiltIn(this, 'ApiError')
    }

    /** The HTTP status of the response. */
    readonly status: number
    /** Field errors, sent as `errors`. Undefined when there are none. */
    readonly errors: ApiResponseErrors | undefined
    /** A machine-readable code, sent as `errorCode`. */
    readonly code: string | undefined
    /** The error that caused this one, when one was given. */
    declare readonly cause?: unknown

    /**
     * @param message - The message sent to the client.
     * @param options - The HTTP `status`, and optional field `errors`, `code` and `cause`.
     * @throws RangeError when `status` isn't an error status, an integer from 400 to 599.
     * @throws TypeError when a field in `errors` isn't a message or a list of messages.
     */
    constructor(message: string, options: ApiErrorOptions & { status: number }) {
        assertOptions(options)
        const { status, errors, code } = options
        // Caught here, at the throw site, rather than as a crash when the response is sent.
        if (!Number.isInteger(status) || status < 400 || status > 599) {
            throw new RangeError(
                `An ApiError status must be an integer from 400 to 599, not ${String(status)}.`
            )
        }
        // Error itself keeps the `cause` from the options, out of JSON, and ignores the rest.
        super(message, options)
        // A consumer's subclass (`class PaymentRequiredError extends ApiError`) gets its class
        // name without a `this.name = ...` line.
        this.name = builtIns.get(new.target)?.name ?? new.target.name
        this.status = status
        // The error's own copy, as a plain object, whichever form was passed. `||`, because in
        // JavaScript `errors` can also be the false of `{ errors: invalid && { ... } }`.
        const collected = new FieldErrorCollection().addErrors(errors || {})
        this.errors = collected.hasErrors() ? collected.toJSON() : undefined
        this.code = code
    }

    /**
     * What `JSON.stringify` and `res.json` send: the fields a client may see. The stack and
     * `cause` are left out.
     */
    toJSON(): ApiErrorJSON {
        const { name, message, status, code, errors } = this
        return { name, message, status, code, errors }
    }

    /** For this package's classes, also matches errors from another copy of it; see `registerBuiltIn`. */
    static [Symbol.hasInstance](value: unknown): boolean {
        const builtIn = builtIns.get(this)
        return builtIn ? builtIn.brand in Object(value) : super[Symbol.hasInstance](value)
    }
}

/**
 * Catches the 0.x forms, which JavaScript callers get no compile error for, with a message that
 * shows the 1.0 form. Without it, `new ApiError('Taken.', 409)` would fail with "status must be
 * an integer ... not undefined", and `{ errRes: { errors } }` would drop the field errors.
 */
function assertOptions(options: unknown) {
    if (typeof options === 'number') {
        throw new TypeError(
            `Pass the status in the options: new ApiError(message, { status: ${options} }). A status number as the second argument was the 0.x form.`
        )
    }
    if (typeof options !== 'object' || options === null) {
        throw new TypeError(
            'ApiError needs options with a status: new ApiError(message, { status: 409 }).'
        )
    }
    if ('errRes' in options) {
        throw new TypeError(
            "The errRes option was removed in 1.0. Pass field errors directly: { errors: { email: ['Email is taken.'] } }."
        )
    }
}
