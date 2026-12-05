import type { ApiResponseErrors } from '@qnx/errors'

/** A path segment as schema libraries report it: a key, or an object holding one. */
export type PathSegment = PropertyKey | { readonly key: PropertyKey }

/**
 * The field an issue is about: its path joined with dots (`address.city`, `tags.0`), or
 * `rootKey` for an issue about the whole value.
 */
export function fieldKey(path: ReadonlyArray<PathSegment> | undefined, rootKey = ''): string {
    if (!path?.length) return rootKey
    // Most fields are top-level: skip building and joining an array.
    if (path.length === 1 && typeof path[0] === 'string') return path[0]
    // String() rather than join(), which throws on a symbol segment.
    return path
        .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.')
}

/** Groups `[field, message]` pairs into field errors, keeping their order. */
export function groupFieldErrors(entries: Iterable<readonly [string, string]>): ApiResponseErrors {
    // Keys can come from request data, so a key such as "constructor" or "__proto__" must not
    // resolve to something inherited from Object.prototype: collect into a Map first.
    const grouped = new Map<string, string[]>()
    for (const [key, message] of entries) {
        const messages = grouped.get(key)
        if (messages) messages.push(message)
        else grouped.set(key, [message])
    }
    return Object.fromEntries(grouped)
}

/**
 * Creates an error without collecting a stack trace, which is most of the cost of creating one.
 * Only for errors this package creates and answers itself, such as a request that fails
 * validation: their stack would always point here, and 4xx errors are never logged.
 */
export function withoutStack<E>(create: () => E): E {
    if (!canSetStackLimit) return create()
    const limit = Error.stackTraceLimit
    Error.stackTraceLimit = 0
    try {
        return create()
    } finally {
        Error.stackTraceLimit = limit
    }
}

/**
 * Whether `Error.stackTraceLimit` can be changed: false where it is missing (non-V8) or frozen
 * (e.g. SES lockdown). Checked once, because a plain assignment is about twice as fast as
 * Reflect.set, and would throw if it were frozen.
 */
const canSetStackLimit =
    Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')?.writable === true

/** The first message of the first field, which an error response sends as `message`. */
export function firstError(errors: ApiResponseErrors): string | undefined {
    const firstKey = Object.keys(errors)[0]
    return firstKey === undefined ? undefined : errors[firstKey]?.[0]
}
