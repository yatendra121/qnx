/** Field errors as they are read back and sent: every field has a list of messages. */
export type ApiResponseErrors = Record<string, string[]>

/**
 * Field errors as you pass them: one message or a list per field,
 * `{ email: 'Email is required.' }` or `{ email: ['Too short.', 'Needs a digit.'] }`. To collect
 * them one check at a time, use a `FieldErrorCollection`.
 */
export type FieldErrors = Record<string, string | string[]>

/**
 * Collects field errors one check at a time, so you can throw all of them at once:
 *
 * ```ts
 * const errors = new FieldErrorCollection()
 * if (!email) errors.addError('email', 'Email is required.')
 * if (password.length < 8) errors.addError('password', 'Use at least 8 characters.')
 * if (errors.hasErrors()) throw new ValidationError('Validation failed', { errors })
 * ```
 *
 * It holds only the messages of each field. The status, `code` and `cause` belong to the error
 * you throw.
 */
export class FieldErrorCollection {
    // A Map, because field names can come from the request, and an object already has something
    // under a name such as "constructor". A Set, so a message isn't repeated.
    private readonly fields = new Map<string, Set<string>>()

    /**
     * Adds a message to a field. A message the field already has isn't added again.
     *
     * @throws TypeError when the message isn't a string.
     */
    addError(field: string, message: string): this {
        // TypeScript reports this, but not in JavaScript or for an `any` value. An object here
        // would reach clients where they expect text.
        if (typeof message !== 'string') {
            throw new TypeError(`Each error of "${field}" must be a string.`)
        }
        const messages = this.fields.get(field) ?? new Set()
        this.fields.set(field, messages.add(message))
        return this
    }

    /**
     * Adds the errors of several fields: an object with one message or a list per field, such as
     * `{ email: 'Email is required.' }`, or another collection. A field that is undefined, null or
     * an empty list has no errors, so it isn't added.
     *
     * @throws TypeError for any other structure, such as a nested object.
     */
    addErrors(errors: FieldErrors | FieldErrorCollection): this {
        const fields = isCollection(errors) ? errors.toJSON() : errors
        if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
            throw new TypeError(
                "Field errors must be an object, such as { email: 'Email is required.' }."
            )
        }
        for (const [field, messages] of Object.entries(fields)) {
            for (const message of [messages ?? []].flat()) this.addError(field, message)
        }
        return this
    }

    /** Whether there are errors, or with a field name, whether that field has any. */
    hasErrors(field?: string): boolean {
        return field === undefined ? this.fields.size > 0 : this.fields.has(field)
    }

    /** Removes all errors. An error that was created from this collection keeps its own copy. */
    clear(): this {
        this.fields.clear()
        return this
    }

    /**
     * The errors as a plain object with a list per field, `{ email: ['Email is required.'] }`.
     * `JSON.stringify`, `res.json` and JSON loggers use it too. Changing it doesn't change the
     * collection.
     */
    toJSON(): ApiResponseErrors {
        // fromEntries makes a field named "__proto__" an own property instead of the prototype.
        return Object.fromEntries(
            Array.from(this.fields, ([field, messages]) => [field, [...messages]])
        )
    }
}

/** Unlike `instanceof`, also true for a collection from another copy of this package (ESM and CJS). */
function isCollection(errors: FieldErrors | FieldErrorCollection): errors is FieldErrorCollection {
    return typeof errors?.toJSON === 'function'
}
