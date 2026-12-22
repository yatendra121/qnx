import type { ApiError } from '@qnx/errors'
import type { Request as ExRequest } from 'express'

/**
 * Called with the error of a 5xx response, after it has been sent, or an error that came too late to
 * be sent. What it returns is not awaited, and if it throws or rejects, both that error and the
 * original go to `console.error`. `req` is the request that failed,
 * for example to log its id; it is undefined only for a response Express didn't create.
 */
export type ServerErrorHandler = (error: Error, req: ExRequest | undefined) => unknown

/**
 * Turns an error that isn't an `ApiError` (for example a database error) into one. Return
 * `undefined` or `null` to leave it as a 500.
 */
export type ErrorMapper = (
    error: unknown,
    req: ExRequest | undefined
) => ApiError | null | undefined

/** Options for every response this package sends. Change them with `setResponseOptions`. */
export interface ResponseOptions {
    /**
     * Whether an unexpected error's name, message and stack are sent to the client as
     * `serverError`. Defaults to `false`, so details such as connection strings or file paths
     * can't leak. Turn it on in development to see errors in the response.
     */
    exposeServerError?: boolean
    /**
     * Called for errors that end as a 5xx, for example to log them. Pass `null` to remove it.
     * Without it, the error is logged with `console.error`.
     */
    onServerError?: ServerErrorHandler | null
    /**
     * Converts errors that aren't an `ApiError`, a ZodError or a body-parser error, so handlers
     * don't need try/catch for them. Pass `null` to remove it. If it throws, the original error
     * is handled as a 500.
     */
    mapError?: ErrorMapper | null
    /**
     * The `message` of a 500 response for an unexpected error. Defaults to `ServerError`'s
     * message, "Something went wrong. Please try again."
     */
    serverErrorMessage?: string
}

interface CurrentOptions {
    exposeServerError: boolean
    onServerError: ServerErrorHandler | null
    mapError: ErrorMapper | null
    serverErrorMessage: string
}

const defaults: CurrentOptions = {
    exposeServerError: false,
    onServerError: null,
    mapError: null,
    serverErrorMessage: 'Something went wrong. Please try again.'
}

/**
 * The current options. Internal: index.ts doesn't export it.
 *
 * They're kept on a global, so every copy of this package in a process shares them. An app that
 * loads both the ESM and the CommonJS build (an ESM app with a CommonJS helper or dependency)
 * otherwise has two sets, and errors from handlers of the other copy skip its `onServerError`.
 */
export const responseOptions: CurrentOptions = sharedOptions()

function sharedOptions(): CurrentOptions {
    const key = Symbol.for('@qnx/response.options')
    const global = globalThis as Record<symbol, Partial<CurrentOptions> | undefined>
    const shared = (global[key] ??= {})
    // A copy of another version may have created it without an option this one has.
    for (const name of Object.keys(defaults) as Array<keyof CurrentOptions>) {
        if (!(name in shared)) Object.assign(shared, { [name]: defaults[name] })
    }
    return shared as CurrentOptions
}

/**
 * Changes the options for every response this package sends. Call it once at startup.
 * Only the options you pass are changed.
 *
 * @param options - The options to change.
 * @throws TypeError for an option of the wrong type. No option is changed then.
 */
export function setResponseOptions(options: ResponseOptions) {
    // JavaScript callers get no compile error for a missing options object.
    if (typeof options !== 'object' || options === null) {
        throw new TypeError(
            'setResponseOptions needs an options object, such as { exposeServerError: true }.'
        )
    }
    // Checked here, at startup, rather than failing on the first error a user hits.
    assertOption(options, 'exposeServerError', 'a boolean', (v) => typeof v === 'boolean')
    assertOption(options, 'onServerError', 'a function or null', isFunctionOrNull)
    assertOption(options, 'mapError', 'a function or null', isFunctionOrNull)
    assertOption(options, 'serverErrorMessage', 'a string', (v) => typeof v === 'string')

    if (options.exposeServerError !== undefined) {
        responseOptions.exposeServerError = options.exposeServerError
    }
    if (options.onServerError !== undefined) {
        responseOptions.onServerError = options.onServerError
    }
    if (options.mapError !== undefined) {
        responseOptions.mapError = options.mapError
    }
    if (options.serverErrorMessage !== undefined) {
        responseOptions.serverErrorMessage = options.serverErrorMessage
    }
}

function isFunctionOrNull(value: unknown): boolean {
    return value === null || typeof value === 'function'
}

function assertOption(
    options: ResponseOptions,
    name: keyof ResponseOptions,
    expected: string,
    isValid: (value: unknown) => boolean
) {
    const value: unknown = options[name]
    if (value !== undefined && !isValid(value)) {
        throw new TypeError(`The ${name} option must be ${expected}, not ${typeof value}.`)
    }
}
