import { ValidationError } from '@qnx/errors'
import type { Request as ExRequest } from 'express'
import { fieldKey, groupFieldErrors } from './fieldErrors'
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

/** Schemas for the parts of a request that `apiHandler` validates before your function runs. */
export interface RequestSchemas {
    body?: StandardSchemaV1
    query?: StandardSchemaV1
    params?: StandardSchemaV1
}

type RequestPart = keyof RequestSchemas

/**
 * An Express request with params, a body and a query of any type. `ExRequest` alone accepts only
 * types with an index signature, which an interface such as `{ id: string }` doesn't have.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRequest = ExRequest<any, any, any, any>

/**
 * The request of a function that doesn't declare its type: Express's, with each param a `string`,
 * which every named param is. Express 5's own type is `string | string[]`, since a wildcard such as
 * `/files/*path` gives a list. The route's path, which tells them apart, isn't known here.
 */
export type DefaultRequest = ExRequest<Record<string, string>>

/**
 * The request your function receives: `body`, `query` and `params` have the types of their
 * schemas' output, and the rest is unchanged.
 */
export type ValidatedRequest<
    Schemas extends RequestSchemas,
    Req extends AnyRequest = DefaultRequest
> = Omit<Req, RequestPart> & {
    [Part in RequestPart]: Schemas[Part] extends StandardSchemaV1<unknown, infer Output>
        ? Output
        : Req[Part]
}

const requestParts: readonly RequestPart[] = ['params', 'query', 'body']

/**
 * Checks the schemas when the route is registered, so a mistake fails at startup instead of on
 * every request: a key other than `body`, `query` and `params` (which would skip validation
 * silently), a schema that is undefined (which would too), or a value that isn't a Standard
 * Schema, such as a zod version before 3.24.
 *
 * @internal
 */
export function assertRequestSchemas(schemas: unknown) {
    // Undefined schemas, such as from a circular import, would skip validation. A function is a
    // schema that can be called, such as ArkType's, passed without `{ body: ... }`.
    if (typeof schemas !== 'object' || schemas === null) {
        throw new TypeError(
            'apiHandler takes (handler) or (schemas, handler), with schemas such as { body: schema }.'
        )
    }
    for (const [part, schema] of Object.entries(schemas as RequestSchemas)) {
        if (!requestParts.some((known) => known === part)) {
            throw new TypeError(`apiHandler validates only body, query and params, not "${part}".`)
        }
        if (schema === undefined) {
            throw new TypeError(
                `The ${part} schema is undefined. Check for a circular import, or leave out "${part}" if it needs no validation.`
            )
        }
        if (typeof schema?.['~standard']?.validate !== 'function') {
            throw new TypeError(
                `The ${part} schema isn't a Standard Schema. Use zod 3.24 or later, valibot, ArkType or another Standard Schema library.`
            )
        }
    }
}

/**
 * Validates each part that has a schema and replaces it with the schema's output, so defaults
 * and coercions apply. Every part is checked before throwing, so the client gets all field
 * errors at once.
 *
 * @throws ValidationError with the field errors of every part that failed.
 * @internal
 */
export async function validateRequest(req: ExRequest, schemas: RequestSchemas): Promise<void> {
    const failures: Array<[field: string, message: string]> = []
    const parsed: PropertyDescriptorMap = {}

    for (const part of requestParts) {
        const schema = schemas[part]
        if (!schema) continue
        const result = await schema['~standard'].validate(req[part])
        if (!result.issues) {
            parsed[part] = {
                value: result.value,
                writable: true,
                enumerable: true,
                configurable: true
            }
            continue
        }
        // A failure without issues still fails: the part's raw value must not reach the function.
        if (result.issues.length === 0) failures.push([part, 'Invalid value.'])
        // An issue about the whole part, such as a missing body, is keyed by the part's name.
        for (const issue of result.issues)
            failures.push([fieldKey(issue.path, part), issue.message])
    }

    if (failures.length > 0) {
        throw new ValidationError('Validation failed', { errors: groupFieldErrors(failures) })
    }

    // The schemas' output types reach your function through ValidatedRequest; Express's own
    // types for these fields don't know them. Express 5 defines `query` as a getter on the
    // request prototype, so it can't be assigned: an own property on this request takes its
    // place, the same way for every part.
    Object.defineProperties(req, parsed)
}
