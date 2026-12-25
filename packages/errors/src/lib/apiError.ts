import type { ApiResponseErrors, FieldErrors } from './types'

/** Options shared by every error class. `ApiError` also needs a `status`. */
export interface ApiErrorOptions {
    /** Field errors, sent as `errors`: `{ email: 'Email is required.' }`, or a list per field. */
    errors?: FieldErrors | undefined
    /** A machine-readable code for clients, sent as `errorCode`, e.g. `'rate_limited'`. */
    code?: string | undefined
    /** The error that caused this one, such as a database error. Kept for logs, never sent. */
    cause?: unknown
}

/**
 * V8's stack API (Node, Chrome), typed locally because these lib types target browsers, where
 * it may be missing.
 */
const V8Error: {
    captureStackTrace?: (
        targetObject: object,
        constructorOpt?: abstract new (...args: never[]) => unknown
    ) => void
    stackTraceLimit?: number
} = Error

/**
 * Whether `Error.stackTraceLimit` can be changed: false where it is missing (non-V8) or frozen
 * (e.g. SES lockdown). Checked once, because a plain assignment is about twice as fast as
 * Reflect.set, and would throw if it were frozen.
 */
const canSetStackLimit =
    typeof V8Error.captureStackTrace === 'function' &&
    Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')?.writable === true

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
    /** Field errors, sent as `errors`. */
    readonly errors: ApiResponseErrors | undefined
    /** A machine-readable code, sent as `errorCode`. */
    readonly code: string | undefined
    /** The error that caused this one, when one was given. */
    declare readonly cause?: unknown

    /**
     * @param message - The message sent to the client.
     * @param options - The HTTP `status`, and optional field `errors`, `code` and `cause`.
     * @throws RangeError when `status` isn't an error status, an integer from 400 to 599.
     */
    constructor(message: string, options: ApiErrorOptions & { status: number }) {
        assertOptions(options)
        const { status, errors, code, cause } = options
        // Caught here, at the throw site, rather than as a crash when the response is sent.
        if (!Number.isInteger(status) || status < 400 || status > 599) {
            throw new RangeError(
                `An ApiError status must be an integer from 400 to 599, not ${String(status)}.`
            )
        }
        // V8 collects a stack trace in Error's constructor and again in captureStackTrace below,
        // which leaves out the constructor frames. Collecting it once nearly halves the cost of
        // creating an error. Where the limit can't be changed, Error's own stack is kept.
        const limit = V8Error.stackTraceLimit
        const captureStack = canSetStackLimit && typeof limit === 'number'
        if (captureStack) V8Error.stackTraceLimit = 0
        try {
            super(message)
        } finally {
            // Restored even if converting the message to a string throws.
            if (captureStack) V8Error.stackTraceLimit = limit
        }
        // A consumer's subclass (`class PaymentRequiredError extends ApiError`) gets its class
        // name without a `this.name = ...` line.
        this.name = builtIns.get(new.target)?.name ?? new.target.name
        this.status = status
        this.errors = errors && toListPerField(errors)
        this.code = code
        // Defined like Error's own `cause` option: only when given, and not enumerable, so it is
        // never serialized into a response.
        if (cause !== undefined) {
            Object.defineProperty(this, 'cause', {
                value: cause,
                writable: true,
                configurable: true
            })
        }
        // Omit the constructor frames from the stack so it points at the throw site.
        if (captureStack) V8Error.captureStackTrace?.(this, new.target)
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
        if (!builtIn) return Function.prototype[Symbol.hasInstance].call(this, value)
        return (
            (typeof value === 'object' || typeof value === 'function') &&
            value !== null &&
            builtIn.brand in value
        )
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
