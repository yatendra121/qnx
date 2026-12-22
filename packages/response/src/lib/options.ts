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
 * `undefined` or `null` for every error it doesn't convert, to keep the usual response.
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
     * Converts errors that aren't an `ApiError`, so handlers don't need try/catch for them. It
     * comes before the rules for ZodErrors and Express's 4xx errors, so it can change those too.
     * Pass `null` to remove it. If it throws, the original error is handled as without it.
     */
    mapError?: ErrorMapper | null
    /**
     * The `message` of a 500 response for an unexpected error. Defaults to `ServerError`'s
     * message, "Something went wrong. Please try again."
     */
    serverErrorMessage?: string
}

const defaults: Required<ResponseOptions> = {
    exposeServerError: false,
    onServerError: null,
    mapError: null,
    serverErrorMessage: 'Something went wrong. Please try again.'
}

/**
 * The current options. Internal: index.ts doesn't export it.
 *
 * They're kept on a global, so an app that loads both the ESM and the CommonJS build (an ESM app
 * with a CommonJS helper or dependency) has one set. Otherwise errors from handlers of the other
 * build would skip its `onServerError`. When an older version created it, the options that version
 * doesn't have get their defaults here; without them, `setResponseOptions` would ignore them.
 */
const shared = globalThis as { [key: symbol]: ResponseOptions | undefined }
const key = Symbol.for('@qnx/response.options')
export const responseOptions: Required<ResponseOptions> = Object.assign((shared[key] ??= {}), {
    ...defaults,
    ...shared[key]
})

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

    for (const name of Object.keys(responseOptions) as Array<keyof ResponseOptions>) {
        if (options[name] !== undefined) Object.assign(responseOptions, { [name]: options[name] })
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
