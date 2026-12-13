import { ValidationError } from '@qnx/errors'
import type { Request as ExRequest } from 'express'
import { fieldKey, groupFieldErrors, withoutStack } from './fieldErrors'
import type { PathSegment } from './fieldErrors'

/**
 * The Standard Schema interface (https://standardschema.dev), implemented by zod 4, valibot,
 * ArkType and others. Copied here as the spec recommends, so this package needs none of them.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
    readonly '~standard': {
        readonly version: 1
        readonly vendor: string
        readonly validate: (
            value: unknown
        ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>
        readonly types?: { readonly input: Input; readonly output: Output } | undefined
    }
}

type StandardSchemaResult<Output> =
    | { readonly value: Output; readonly issues?: undefined }
    | { readonly issues: ReadonlyArray<StandardSchemaIssue> }

interface StandardSchemaIssue {
    readonly message: string
    readonly path?: ReadonlyArray<PathSegment> | undefined
}

/** A schema's output type, or `unknown` for a schema that doesn't declare its types. */
type InferOutput<Schema extends StandardSchemaV1> = Schema['~standard']['types'] extends
    { readonly output: infer Output } | undefined
    ? Output
    : unknown

/** Schemas for the parts of a request that `asyncValidatorHandler` validates before your function runs. */
export interface RequestSchemas {
    body?: StandardSchemaV1
    query?: StandardSchemaV1
    params?: StandardSchemaV1
}

type RequestPart = keyof RequestSchemas

/**
 * The request your function receives: `body`, `query` and `params` have the types of their
 * schemas' output, and the rest is unchanged.
 */
export type ValidatedRequest<
    Schemas extends RequestSchemas,
    Req extends ExRequest = ExRequest
> = Omit<Req, keyof Schemas & RequestPart> & {
    [Part in keyof Schemas & RequestPart]: Schemas[Part] extends StandardSchemaV1
        ? InferOutput<Schemas[Part]>
        : Req[Part]
}

const requestParts: readonly RequestPart[] = ['params', 'query', 'body']

function isRequestPart(key: string): key is RequestPart {
    return (requestParts as readonly string[]).includes(key)
}

function isStandardSchema(value: unknown): value is StandardSchemaV1 {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
    const standard: unknown = (value as { '~standard'?: unknown })['~standard']
    return (
        typeof standard === 'object' &&
        standard !== null &&
        typeof (standard as { validate?: unknown }).validate === 'function'
    )
}

/**
 * Checks the schemas when the route is registered, so a mistake fails at startup instead of on
 * every request: a key other than `body`, `query` and `params` (which would skip validation
 * silently), a schema that is undefined (which would too), or a value that isn't a Standard
 * Schema, such as a zod version before 3.24.
 *
 * @param caller - Who received the schemas, for the error message.
 */
export function assertRequestSchemas(caller: string, schemas: RequestSchemas) {
    for (const [part, schema] of Object.entries(schemas)) {
        if (!isRequestPart(part)) {
            throw new TypeError(`${caller} validates only body, query and params, not "${part}".`)
        }
        if (schema === undefined) {
            throw new TypeError(
                `The ${part} schema is undefined. Check for a circular import, or leave out "${part}" if it needs no validation.`
            )
        }
        if (!isStandardSchema(schema)) {
            throw new TypeError(
                `The ${part} schema isn't a Standard Schema. Use zod 3.24 or later, valibot, ArkType or another Standard Schema library.`
            )
        }
    }
}

/**
 * Runs a schema without collecting stack traces. zod creates an Error for every failed
 * validation, and its stack, which is never used here, is most of the cost of rejecting a request.
 * If the schema itself throws or rejects, such as a bug in a refinement or a lost database
 * connection in an async check, it runs again with stack traces, so that error reaches your logs
 * with its stack. Failed validation is a result, not an error, so it never runs twice.
 */
function validateWithoutStack(
    schema: StandardSchemaV1,
    value: unknown
): StandardSchemaResult<unknown> | Promise<StandardSchemaResult<unknown>> {
    const validate = schema['~standard'].validate
    let result: ReturnType<typeof validate>
    try {
        result = withoutStack(() => validate(value))
    } catch {
        return toNativePromise(validate(value))
    }
    // zod retries a schema that threw as an async one, so the error can also arrive as a rejection.
    return isThenable(result)
        ? Promise.resolve(result).catch(() => toNativePromise(validate(value)))
        : result
}

/**
 * Any thenable as a native Promise, so a result from another realm or a promise library is
 * awaited rather than read as a result without `value`.
 */
function toNativePromise<R>(result: R | PromiseLike<R>): R | Promise<R> {
    return isThenable(result) ? Promise.resolve(result) : result
}

function isThenable<R>(value: R | PromiseLike<R>): value is PromiseLike<R> {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { then?: unknown }).then === 'function'
    )
}

/**
 * Validates each part that has a schema and replaces it with the schema's output, so defaults
 * and coercions apply. Every part is checked before throwing, so the client gets all field
 * errors at once.
 *
 * @throws ValidationError with the field errors of every part that failed.
 */
export async function validateRequest(req: ExRequest, schemas: RequestSchemas): Promise<void> {
    const failures: Array<[field: string, message: string]> = []
    const values: Partial<Record<RequestPart, unknown>> = {}

    for (const part of requestParts) {
        const schema = schemas[part]
        if (!schema) continue
        const pending = validateWithoutStack(schema, req[part])
        // Most schemas validate synchronously; awaiting only a promise saves a microtask per part.
        const result = pending instanceof Promise ? await pending : pending
        if (!result.issues) {
            values[part] = result.value
            continue
        }
        // A failure without issues still fails: the part's raw value must not reach the function.
        if (result.issues.length === 0) failures.push([part, 'Invalid value.'])
        // An issue about the whole part, such as a missing body, is keyed by the part's name.
        for (const issue of result.issues)
            failures.push([fieldKey(issue.path, part), issue.message])
    }

    if (failures.length > 0) {
        const errors = groupFieldErrors(failures)
        throw withoutStack(() => new ValidationError('Validation failed', { errors }))
    }

    // The schemas' output types reach your function through ValidatedRequest; Express's own
    // types for these fields don't know them. Express 5 defines `query` as a getter on the
    // request prototype, so it can't be assigned: an own property on this request takes its
    // place, the same way for every part.
    for (const part of requestParts) {
        if (!(part in values)) continue
        Object.defineProperty(req, part, {
            value: values[part],
            writable: true,
            enumerable: true,
            configurable: true
        })
    }
}
