/** A path segment as schema libraries report it: a key, or an object holding one. */
export type PathSegment = PropertyKey | { readonly key: PropertyKey }

/**
 * The field an issue is about: its path joined with dots (`address.city`, `tags.0`), or
 * `rootKey` for an issue about the whole value.
 *
 * @internal
 */
export function fieldKey(path: ReadonlyArray<PathSegment> | undefined, rootKey: string): string {
    if (!path?.length) return rootKey
    // String() rather than join(), which throws on a symbol segment.
    return path
        .map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.')
}
