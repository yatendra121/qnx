/**
 * An Error as a plain object. JSON.stringify writes an Error as `{}`, because its message and
 * stack aren't enumerable, so every Error is converted to this before it's written.
 */
export interface SerializedError {
    name: string
    message: string
    stack?: string
    /** The `cause`, serialized the same way when it's an Error. */
    cause?: unknown
    /** The error's own fields, such as an `ApiError`'s `status`, `code` and `errors`. */
    [field: string]: unknown
}

/** How many errors one entry may contain, counting causes, before the rest are left out. */
const MAX_ERRORS = 10

/**
 * Whether a value is an Error, including one from another realm (a vm context or a worker), for
 * which `instanceof Error` is false.
 */
export function isError(value: unknown): value is Error {
    return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]'
}

/**
 * Copies an Error's name, message, stack, own fields and `cause` chain into a plain object.
 * A property whose getter throws is left out, so logging never fails because of the error.
 */
export function serializeError(error: Error): SerializedError {
    return serialize(error, new Set())
}

/** Serializes the value if it's an Error, and returns any other value as it is. */
export function serializeIfError(value: unknown): unknown {
    return isError(value) ? serializeError(value) : value
}

function serialize(error: Error, seen: Set<unknown>): SerializedError {
    seen.add(error)
    const name = read(error, 'name')
    const message = read(error, 'message')
    const result: SerializedError = {
        name: typeof name === 'string' ? name : 'Error',
        message: typeof message === 'string' ? message : ''
    }
    for (const key of ownKeys(error)) {
        if (key === 'name' || key === 'message' || key === 'stack' || key === 'cause') continue
        const value = read(error, key)
        if (value !== undefined) result[key] = nested(value, seen)
    }
    // An AggregateError's list of errors isn't enumerable.
    const errors = result.errors === undefined ? read(error, 'errors') : undefined
    if (Array.isArray(errors)) result.errors = errors.map((item: unknown) => nested(item, seen))
    const stack = read(error, 'stack')
    if (typeof stack === 'string') result.stack = stack
    const cause = read(error, 'cause')
    if (cause !== undefined) result.cause = nested(cause, seen)
    return result
}

function nested(value: unknown, seen: Set<unknown>): unknown {
    if (!isError(value)) return value
    if (seen.has(value)) return '[Circular]'
    if (seen.size >= MAX_ERRORS) return '[Too many nested errors]'
    return serialize(value, seen)
}

function read(error: Error, key: string): unknown {
    try {
        return (error as unknown as Record<string, unknown>)[key]
    } catch {
        return undefined
    }
}

function ownKeys(error: Error): string[] {
    try {
        return Object.keys(error)
    } catch {
        return []
    }
}
