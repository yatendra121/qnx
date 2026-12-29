import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { readOnlyTool, textResult } from './shared'

const errorClasses = ['install', 'http-responses', 'ApiError', 'ValidationError', 'InvalidValueError', 'UnauthenticatedUserError', 'http-errors',
    'ServerError', 'FieldErrorCollection', 'ApiResponseErrorsValue', 'all'] as const

type ErrorClassKey = Exclude<(typeof errorClasses)[number], 'all'>

export const errorClassDocs: Record<ErrorClassKey, string> = {
    install: `## Install

\`\`\`bash
npm install @qnx/errors
\`\`\`

It has no dependencies. Use it with \`@qnx/response\` 1.x, which needs \`@qnx/errors\` 1.x.`,

    'http-responses': `## What Each Class Sends

The response \`apiHandler\` sends when you throw each class:

| You throw | Status | Body | Does your message reach the client? |
| --- | --- | --- | --- |
| \`BadRequestError\` | 400 | \`{ message, error, errorCode: 'bad_request' }\`, plus \`errors\` if given | Yes |
| \`ValidationError\` | 400 | \`{ message, error, errorCode: 'validation_failed', errors }\` | **No.** \`message\` and \`error\` are the first field's first message |
| \`InvalidValueError\` | 400 | \`{ message, error, errorCode: 'validation_failed', errors }\` | Yes |
| \`UnauthenticatedUserError\` | 401 | \`{ message, error, errorCode: 'unauthenticated' }\` | Yes |
| \`ForbiddenError\`, \`NotFoundError\`, \`ConflictError\`, \`TooManyRequestsError\` | 403, 404, 409, 429 | \`{ message, error, errorCode }\`, plus \`errors\` if given | Yes |
| \`ServerError\` | 500 | \`{ message, error, errorCode: 'server_error' }\` | Yes, so keep it safe to show |
| \`ApiError\` and your own subclasses | The \`status\` you pass, 400-599 | \`{ message, error, errorCode }\`, plus \`errors\` if given. Without a \`code\`, \`errorCode\` comes from the status, such as \`unprocessable_entity\` for 422 | Yes |
| Any other error | 500 | \`{ message: 'Something went wrong. Please try again.', error, errorCode: 'server_error' }\` | No, only to \`onServerError\` |

Every error body has \`message\`, \`error\` and \`errorCode\`. Every 5xx, including a thrown \`ServerError\`, is passed to \`onServerError\` from \`@qnx/response\`. Convert errors from other libraries, such as database errors, with the \`mapError\` option of \`setResponseOptions\` instead of a try/catch.`,

    ApiError: `## \`ApiError\`

> Base error class. All other error classes extend this, and so do your own.

**Constructor**
\`\`\`ts
new ApiError(message: string, options: { status: number } & ApiErrorOptions)

interface ApiErrorOptions {
  // Field errors, sent as \`errors\`: one message or a list per field
  errors?: FieldErrors | FieldErrorCollection
  code?: string   // sent as \`errorCode\`, e.g. 'rate_limited'
  cause?: unknown // the original error, for logs; never sent
}
\`\`\`

Every error class takes \`(message, options)\`. Only \`ApiError\` takes a \`status\`, an integer from 400 to 599; the others have their own. Any other status throws a \`RangeError\`. The 0.x form \`new ApiError(message, 409)\` throws a \`TypeError\` that shows the 1.0 form.

**Properties**
| Property | Type | Description |
| --- | --- | --- |
| \`status\` | \`number\` | The HTTP status |
| \`errors\` | \`ApiResponseErrors | undefined\` | Field errors, sent as \`errors\`. \`undefined\` when there are none |
| \`code\` | \`string | undefined\` | Sent as \`errorCode\` |

**Example**
\`\`\`ts
import { ApiError } from '@qnx/errors'

const error = new ApiError('Code is taken.', {
  status: 409,
  errors: { code: ['This code is already in use.'] }
})

error.message // 'Code is taken.'
error.status  // 409
error.errors  // { code: ['This code is already in use.'] }
\`\`\`

**Your own error classes:** extend \`ApiError\`. The class name becomes \`name\`, so no \`this.name\` line is needed. 400, 403, 404, 409 and 429 are built in: see http-errors.

\`\`\`ts
import type { ApiErrorOptions } from '@qnx/errors'

class PaymentRequiredError extends ApiError {
  constructor(message = 'Upgrade your plan to continue.', options: ApiErrorOptions = {}) {
    super(message, { ...options, status: 402, code: options.code ?? 'payment_required' })
  }
}

new PaymentRequiredError().name // 'PaymentRequiredError'
\`\`\`

> **Note:** \`ApiError\` is exported from \`@qnx/errors\`, along with the \`ApiErrorOptions\` type. Use it for custom statuses (e.g. 409); prefer the specialized subclasses where one fits.`,

    ValidationError: `## \`ValidationError\`

> For multi-field form or schema validation failures.

**Extends:** \`ApiError\`

**Status:** \`400\` · **errorCode:** \`validation_failed\`

**Constructor**
\`\`\`ts
new ValidationError(message: string, options: {
  errors: FieldErrors | FieldErrorCollection
  code?: string
  cause?: unknown
})
\`\`\`

**Example**
\`\`\`ts
import { ValidationError } from '@qnx/errors'

throw new ValidationError('Validation failed', {
  errors: {
    email: ['Email is invalid'],
    password: ['Password must be at least 8 characters']
  }
})
\`\`\`

**Use when:** Multiple fields fail validation at once (e.g. form submission, request body parsing). To collect the errors one check at a time, use \`FieldErrorCollection\`.

> The response's \`message\` and \`error\` are the first field's first message. The message passed to the constructor is only sent when there are no field errors.`,

    InvalidValueError: `## \`InvalidValueError\`

> For a single-field validation failure.

**Extends:** \`ValidationError\` → \`ApiError\`

**Status:** \`400\` · **errorCode:** \`validation_failed\`

**Constructor**
\`\`\`ts
new InvalidValueError(message: string, options: { key: string, code?: string, cause?: unknown })
\`\`\`

The \`key\` becomes the field name in \`errors\`, with the message as its value.

**Example**
\`\`\`ts
import { InvalidValueError } from '@qnx/errors'

const error = new InvalidValueError('Username cannot contain spaces', { key: 'username' })

error.errors // { username: ['Username cannot contain spaces'] }
\`\`\`

**Use when:** Exactly one field is invalid (e.g. checking a single query param or path value).`,

    UnauthenticatedUserError: `## \`UnauthenticatedUserError\`

> For missing or invalid authentication.

**Extends:** \`ApiError\`

**Status:** \`401\`

**Constructor**
\`\`\`ts
new UnauthenticatedUserError(message = 'Unauthenticated', options?: { code?: string })
\`\`\`

\`code\` defaults to \`'unauthenticated'\`, sent as \`errorCode\`.

**Example**
\`\`\`ts
import { UnauthenticatedUserError } from '@qnx/errors'

throw new UnauthenticatedUserError('Session expired.')
// → 401 { message: 'Session expired.', error: 'Session expired.', errorCode: 'unauthenticated' }
\`\`\`

**Use when:** The request lacks a valid session or bearer token.

> The message is sent to the client. If clients must not tell login failures apart, throw the same message for each.`,

    'http-errors': `## \`BadRequestError\`, \`ForbiddenError\`, \`NotFoundError\`, \`ConflictError\`, \`TooManyRequestsError\`

> The common HTTP errors, each with a default message and \`errorCode\`.

**Extends:** \`ApiError\`

| Class | Status | Default message | \`code\` |
| --- | --- | --- | --- |
| \`BadRequestError\` | 400 | The request is invalid. | \`bad_request\` |
| \`ForbiddenError\` | 403 | You do not have permission to do this. | \`forbidden\` |
| \`NotFoundError\` | 404 | Resource not found. | \`not_found\` |
| \`ConflictError\` | 409 | This conflicts with existing data. | \`conflict\` |
| \`TooManyRequestsError\` | 429 | Too many requests. Please try again later. | \`too_many_requests\` |

**Constructor**
\`\`\`ts
new NotFoundError(message?: string, options?: { errors?: FieldErrors, code?: string, cause?: unknown })
// The same for BadRequestError, ForbiddenError, ConflictError and TooManyRequestsError.
\`\`\`

**Example**
\`\`\`ts
import { ConflictError, ForbiddenError, NotFoundError } from '@qnx/errors'

if (!store) throw new NotFoundError('Store not found.')
// → 404 { message: 'Store not found.', error: 'Store not found.', errorCode: 'not_found' }

if (store.ownerId !== user.id) throw new ForbiddenError()

throw new ConflictError('Email is taken.', { errors: { email: ['Email is taken.'] } })
// → 409 { message: 'Email is taken.', error: 'Email is taken.', errorCode: 'conflict', errors: { email: [...] } }
\`\`\`

Every class's status is fixed. For another status, use \`ApiError\` or your own subclass.`,

    ServerError: `## \`ServerError\`

> For internal failures the user cannot fix, with a message that is safe to show.

**Extends:** \`ApiError\`

**Status:** \`500\` · **errorCode:** \`server_error\`

**Constructor**
\`\`\`ts
new ServerError(message = 'Something went wrong. Please try again.', options?: { code?: string, cause?: unknown })
\`\`\`

**Example**
\`\`\`ts
import { ServerError } from '@qnx/errors'

throw new ServerError('Report generation failed.', { cause: err })
// → 500 { message: 'Report generation failed.', error: 'Report generation failed.', errorCode: 'server_error' }
\`\`\`

**Use when:** An external service is unreachable, or any failure you want to describe to the user.

> The message reaches the client with no stack trace, so keep it safe to show. Like every 5xx, it is passed to \`onServerError\`; pass the original error as \`cause\` so the log has it. A plain \`throw new Error()\` sends only the \`serverErrorMessage\` option.`,

    FieldErrorCollection: `## \`FieldErrorCollection\`

> Collects field errors one check at a time, so one response has all of them.

**Example**
\`\`\`ts
import { FieldErrorCollection, ValidationError } from '@qnx/errors'

const errors = new FieldErrorCollection()
if (!body.email) errors.addError('email', 'Email is required.')
if (body.password.length < 8) errors.addError('password', 'Use at least 8 characters.')
// Ask the database only about an email that can be valid.
if (!errors.hasErrors('email') && (await User.exists({ email: body.email }))) {
  errors.addError('email', 'Email is taken.')
}

if (errors.hasErrors()) throw new ValidationError('Validation failed', { errors })
\`\`\`

**Methods.** \`addError\`, \`addErrors\` and \`clear\` return the collection.

| Method | Description |
| --- | --- |
| \`addError(field, message)\` | Adds a message to a field. One the field already has isn't added again |
| \`addErrors(errors)\` | Adds several: \`{ email: 'Required.', name: ['Too short.'] }\`, or another collection |
| \`hasErrors(field?)\` | Whether there are errors, or errors for one field |
| \`clear()\` | Removes all errors |
| \`toJSON()\` | The errors as a plain object, with a list per field. \`JSON.stringify\` uses it too |

Every error class takes it as \`errors\`, and so does \`setErrors\` in \`@qnx/response\`. The status, \`code\` and \`cause\` belong to the error, not to the collection. Any field name works, also one from the request.

**Use when:** Several checks can each find an error. When you know the errors at once, pass a plain object: \`{ errors: { email: 'Email is taken.' } }\`.`,

    ApiResponseErrorsValue: `## \`ApiResponseErrorsValue\` (removed in 1.0)

Use \`FieldErrorCollection\` instead:

| 0.x | 1.0 |
| --- | --- |
| \`ApiResponseErrorsValue.getInstance()\` | \`new FieldErrorCollection()\` |
| \`.addError(key, message)\` | Unchanged, but a message the field already has isn't added again |
| \`.hasErrors()\` | Unchanged |
| \`.setError(key, message)\` | \`.clear().addError(key, message)\` |
| \`.getErrors()\` | \`.toJSON()\`, which is \`{}\` instead of \`undefined\` without errors |
| \`{ errRes: errors.getErrorResponse() }\` | \`{ errors }\` |

\`\`\`ts
import { FieldErrorCollection, ValidationError } from '@qnx/errors'

const errors = new FieldErrorCollection().addError('email', 'Email is required.')
if (errors.hasErrors()) throw new ValidationError('Validation failed', { errors })
\`\`\``
}

export const errorSummaryDocs = `## Summary

| Error Class | Purpose | Status | Use When |
| --- | --- | --- | --- |
| \`ApiError\` | Generic base error, and the base of your own classes | The \`status\` you pass | No subclass fits, e.g. a 409 conflict |
| \`BadRequestError\` | A request that can't be read | 400 | A malformed or unsupported request |
| \`ValidationError\` | Multi-field validation | 400 | Input or schema validation fails |
| \`InvalidValueError\` | Single-field validation | 400 | One field like \`email\` or \`username\` is bad |
| \`UnauthenticatedUserError\` | Auth failure | 401 | User not logged in or token missing |
| \`ForbiddenError\` | No permission | 403 | Signed in, but not allowed |
| \`NotFoundError\` | Missing resource | 404 | The record or route doesn't exist |
| \`ConflictError\` | Conflicting data | 409 | A duplicate email, a stale update |
| \`TooManyRequestsError\` | Rate limit | 429 | The client sent too many requests |
| \`ServerError\` | Internal system failure | 500 | Something broke that the user cannot fix |`

export const errorCodesDocs = `## Status codes are fixed

\`setErrorCodes\` and \`errorCodes\` were removed in 1.0: each class has a fixed status. For another status, throw \`ApiError\` or your own subclass:

\`\`\`ts
import { ApiError } from '@qnx/errors'

// 0.x: setErrorCodes({ VALIDATION_ERROR_CODE: 422 })
throw new ApiError('Validation failed', { status: 422, errors: { email: 'Email is invalid.' } })
// → 422 { message, error, errorCode: 'unprocessable_entity', errors: { email: ['Email is invalid.'] } }
\`\`\`

Requests that fail an \`apiHandler\` schema always get a 400.

An app that set the codes to 200, so clients read only the body, now sends the real statuses. Update those clients before upgrading.`

export function registerCreateErrorInstanceTool(server: McpServer) {
    server.registerTool(
        'get-error-class-docs',
        {
            ...readOnlyTool('@qnx/errors docs'),
            description: 'Get documentation for @qnx/errors — structured error types (BadRequestError, ValidationError, InvalidValueError, UnauthenticatedUserError, ForbiddenError, NotFoundError, ConflictError, TooManyRequestsError, ServerError) that integrate with @qnx/response to produce consistent HTTP error responses, and FieldErrorCollection to collect field errors. http-responses shows what each class sends to the client. Pass "all" for the full reference including the summary table and custom codes guide.',
            inputSchema: {
                errorClass: z.enum(errorClasses).describe(
                    errorClasses.join(' | ')
                )
            }
        },
        async ({ errorClass }) => textResult(
            errorClass === 'all'
                ? ['# `@qnx/errors` Reference\n', ...Object.values(errorClassDocs), errorSummaryDocs, errorCodesDocs].join('\n\n---\n\n')
                : errorClassDocs[errorClass]
        )
    )
}
