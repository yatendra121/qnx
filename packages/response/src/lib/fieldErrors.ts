import type { ApiResponseErrors } from '@qnx/errors'

/** A path segment as schema libraries report it: a key, or an object holding one. */
export type PathSegment = PropertyKey | { readonly key: PropertyKey }

/**
 * The field an issue is about: its path joined with dots (`address.city`, `tags.0`), or
 * `rootKey` for an issue about the whole value.
 *
 * @internal
 */
export function fieldKey(path: ReadonlyArray<PathSegment> | undefined, rootKey = ''): string {
    if (!path?.length) return rootKey
    // String() rather than join(), which throws on a symbol segment.
    return path
        .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.')
}

/**
 * Groups `[field, message]` pairs into field errors, keeping their order.
 *
 * @internal
 */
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
 * The first field error, which an error response sends as `message`. A field can have an empty
 * list, as in `{ email: emailErrors, name: nameErrors }` when only the name is invalid.
 *
 * @internal
 */
export function firstError(errors: ApiResponseErrors): string | undefined {
    return Object.values(errors).find((messages) => messages?.length > 0)?.[0]
}
