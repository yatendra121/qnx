# Breaking changes in 1.0

1.0 redesigns `@qnx/response`, `@qnx/errors` and `@qnx/client`, and adds `@qnx/pino`. This page lists everything that changed since 0.8.19 and what to do about it.

All `@qnx/*` packages share one version number, so every package moved to 1.0. Only the packages below have breaking changes.

| Package | Breaking changes | Section |
| --- | --- | --- |
| `@qnx/errors` | Yes | [@qnx/errors](#qnxerrors) |
| `@qnx/response` | Yes | [@qnx/response](#qnxresponse) |
| `@qnx/client` | Yes | [@qnx/client](#qnxclient) |
| `@qnx/pino` | New package | [@qnx/pino](#qnxpino-new) |
| `@qnx/crypto`, `@qnx/log`, `@qnx/message`, `@qnx/core-helpers`, `@qnx/interfaces` | No: same code, new version number | |
| `@qnx/mcp` | No: same tools, with docs updated for 1.0 | |

`@qnx/winston` has its own notes in [its README](packages/winston/README.md#-migrating-from-0x). For new projects, use `@qnx/pino`.

The hosted MCP server at `https://qnx-mcp-server.vercel.app/mcp` always serves the docs for the current `latest` release. Until 1.0 is final, that is 0.8.19. To get the 1.0 docs during the beta, run it over stdio with `npx -y @qnx/mcp@next`. Once 1.0 is final, the hosted server serves 1.0, and projects still on 0.x get matching docs with `npx -y @qnx/mcp@0`.

## Install

A `^0.x` range in your package.json never installs 1.0, so nothing changes until you edit it. Upgrade `@qnx/response` and `@qnx/errors` together: `@qnx/response` 1.0 needs `@qnx/errors` 1.0.

To stay on `@qnx/response` 0.8, list `@qnx/errors` in your package.json too, as `^0.8.19`. `@qnx/response` 0.8 accepts any later `@qnx/errors`, so without that line, an install without a lockfile picks 1.0 once it is `latest`. The app then fails at startup with `does not provide an export named 'errorCodes'`.

The beta is published under the `next` tag:

```bash
npm install @qnx/response@next @qnx/errors@next
```

```bash
npm install @qnx/client@next
```

After the final release:

```bash
npm install @qnx/response@^1.0.0 @qnx/errors@^1.0.0
```

## Requirements and packaging

These apply to `@qnx/response`, `@qnx/errors` and `@qnx/client`.

| 0.x | 1.0 | What to do |
| --- | --- | --- |
| Any Node.js version | Node.js 18 or later | Upgrade Node |
| IIFE builds for `<script>` tags (`unpkg`, `jsdelivr`) | Removed | In a browser, load the ESM build from a CDN, such as `https://cdn.jsdelivr.net/npm/@qnx/client/+esm` |
| TypeScript allowed `import response from '@qnx/response'` in ESM projects, which Node then rejected | Each build has its own declarations, so TypeScript reports it | Use named imports: `import { apiHandler } from '@qnx/response'` |
| `@qnx/response` needed the `zod` 4 peer dependency | No `zod` dependency: any Standard Schema library works, including zod 3.24+ and 4, valibot and ArkType | Nothing, or remove `zod` if you only installed it for this package |
| `@qnx/response` accepted `@qnx/errors` 0.8.8 or later | It needs `@qnx/errors` 1.0 | Upgrade both together |

## @qnx/errors

Every constructor takes `(message, options)`. Every error has the same `status`, `errors` and `code` properties, and each built-in class has a fixed status.

### Code that no longer works

TypeScript reports each of these, except where the error is `any`, as `err` is in an Express error middleware. Search for `getCode`, `getErrorResponse`, `errorResponse` and `errorCode` there: `err.errorCode` is now `undefined`, without an error. In JavaScript, the 0.x constructor forms throw a `TypeError` that shows the 1.0 form.

| 0.x | 1.0 |
| --- | --- |
| `new ApiError(message, 404)` | `new ApiError(message, { status: 404 })` |
| `new ApiError(message, 409, { errRes: { errors } })` | `new ApiError(message, { status: 409, errors })` |
| `new ValidationError(message, { errRes: { errors } })` | `new ValidationError(message, { errors })` |
| `super(message, 404)` in your own classes | `super(message, { status: 404 })` |
| `error.getCode()`, `error.errorCode` | `error.status` |
| `error.getErrorResponse()?.errors`, `error.errorResponse` | `error.errors` |
| `ApiResponseErrorsValue.getInstance()` | `new ApiFieldErrors()`, with the same `addError(key, message)` and `hasErrors()` |
| `.setError(key, message)` on it, which replaced every error | `.clear().addError(key, message)` |
| `.getErrors()` and `{ errRes: errors.getErrorResponse() }` | `.toJSON()` and `{ errors }` |
| `setErrorCodes({ VALIDATION_ERROR_CODE: 422 })` | Removed: statuses are fixed. For a 422, use `new ApiError(message, { status: 422, errors })`. Requests that fail an `apiHandler` schema always get a 400 |
| `errorCodes`, the `ErrorCodes` type | Removed |
| The `ErrorResponse` type | `{ errors?: ApiResponseErrors }`, or `ApiResponseErrors` directly |
| `new ApiError(message, 200)` or another status below 400 | Throws a `RangeError`: an `ApiError` status is from 400 to 599 |

### Behaviour that changed

| 0.x | 1.0 |
| --- | --- |
| `setErrorCodes` could send errors with status 200 | Errors always have their real status: 400, 401, 404, 500... There is no option to keep 200, so update clients that only read the body first |
| Field errors of any structure were sent as they were | Creating the error throws a `TypeError` unless each field has a message or a list of messages. TypeScript reports the wrong ones, except for `any` values |
| A field with an empty list was sent, and a message added twice was sent twice | The field is left out, and the message is sent once. When no field has an error, `error.errors` is `undefined` |
| `JSON.stringify(error)` gave `{ errorCode, errorResponse, name }` and the fields of your own classes | It gives `{ name, message, status, code, errors }`. To add a field, override `toJSON()` |
| `this.name = 'PaymentRequiredError'` was needed in your own classes | The class name is used |

### New

- `BadRequestError` (400), `NotFoundError` (404), `ForbiddenError` (403), `ConflictError` (409) and `TooManyRequestsError` (429). Replace your own copies of these classes with them.
- `ApiFieldErrors` collects field errors one check at a time. Pass it as `errors` to any error class, or to `.setErrors()`.
- Every class takes optional `{ errors, code, cause }`. Field errors can be a string or a list per field. `cause` is kept for logs and never sent.
- `InvalidValueError`, `UnauthenticatedUserError` and `ServerError` keep their constructors. `ServerError`'s message is now optional.

## @qnx/response

### Code that no longer works

TypeScript reports each of these. In JavaScript, a removed function is `undefined` when called.

| 0.x | 1.0 |
| --- | --- |
| `apiResponse.response(res)` | `apiResponse.send(res)` |
| `setCallback({ logger: { serverError } })`, `callbackObj` | `setResponseOptions({ onServerError: (error, req) => ... })` |
| `setResponseOptions({ exposeServerError })` | Delete it; JavaScript ignores it. An unexpected error's details are never sent: read them in the server log |
| `invalidValueApiResponse(res, key, message)`, `throwInvalidValueApiResponse(key, message)` | `throw new InvalidValueError(message, { key })` |
| `invalidApiResponse(res, errors)` | `throw new ValidationError('Validation failed', { errors })`, or `errorApiResponse(res, ...)` outside a handler |
| `unauthenticateApiResponse(res)` | `throw new UnauthenticatedUserError()`, or `errorApiResponse(res, new UnauthenticatedUserError())` outside a handler |
| `serverErrorApiResponse(res, error)` | `errorApiResponse(res, error)` |
| `ApiResponseErrorsValue` | `ApiFieldErrors` from `@qnx/errors`, see [above](#code-that-no-longer-works) |
| `errorFormatter` (express-validator) | `formatWith(({ msg }) => [msg])` |
| `resourceRoute(router, controller)` | Register each route with `router.get(...)` and `apiHandler` |
| `.setError(message)` | `.setMessage(message)`. On an error response, `error` is always the same as `message` |
| `.setServerError(error)` | `errorApiResponse(res, error)`, or throw it |
| `req.params.path as string[]`, for an Express 5 wildcard such as `/files/*path` | `(req: Request<{ path: string[] }>) => ...`. Without an annotation or a schema, TypeScript sees every param as a `string` |

### Behaviour that changed without an error

These compile and run, but behave differently. Check each one.

| 0.x | 1.0 | What to do |
| --- | --- | --- |
| A function that returned nothing continued to the next handler. A route usually ended in a 404, and middleware let the request through, even while a callback was still checking it | Only `next()` continues, as in plain Express. Returning nothing sends `204 No Content` from a function that takes only `req`, and sends nothing from one that takes `res` too | Middleware: take `next` and call it, also in `app.use()` and `router.use()`. Otherwise no request gets past it. Route: return the value to send, or call `res.sendStatus(204)` if the function takes `res`. Name every parameter: `(...args)` counts as `(req)` |
| A ZodError thrown in a handler, such as by `schema.parse(req.body)`, sent a 400 with the field errors | It sends a 500 and goes to `onServerError`, like any other unexpected error, because the invalid data may be your own | Search your handlers for `.parse(` and `.parseAsync(`. Pass those schemas to `apiHandler`, which sends the 400: `apiHandler({ body: schema }, async (req) => ...)`. Where you can't yet, convert the error in `mapError`, as [the README](packages/response/README.md#limitations) shows |
| Unexpected errors sent `serverError` with the stack | Only the `serverErrorMessage` is sent, also in development | Read the details in the server log. `onServerError` receives them, or `console.error` without it |
| Errors from Express and its middleware, such as malformed JSON, were sent as a 500 | They have their own status, such as 400, 413 or 503 | |
| Errors could be sent with status 200 through `setErrorCodes` | Errors have their real status | Update clients that only read the body |
| A thrown `ServerError` wasn't passed to the logger | Every 5xx goes to `onServerError` | Remove your own logging of `ServerError`s, or they're logged twice |
| `.setAdditional()` replaced the fields of an earlier call | It adds to them | |
| `.setAdditional({ data, message, ... })` filled a standard field you hadn't set | It throws a `TypeError` | Use `.setData()`, `.setMessage()` and the other methods |
| `.setStatusCode()` accepted any number, and an invalid one failed when the response was sent | It throws a `RangeError` when called, for anything but an integer from 200 to 599 | |
| A function that called `next()` and then returned a value or threw also sent a response | Nothing is sent after `next()`. A thrown error goes to `onServerError` | |
| An error thrown after the response had started was dropped, and a half-sent response hung | It goes to `onServerError`, and an unfinished response is closed | |
| `.setErrors()` sent any structure as it was | It throws a `TypeError` unless each field has a message or a list of messages. A field that is `undefined`, `null` or an empty list is left out, and a repeated message is sent once | |
| `.setErrors()` without `.setStatusCode()` sent 200 | It sends 400. An empty object, `setErrors({})`, counts as no field errors and still sends 200 | |
| Your own `ApiResponse` subclass could add fields to the body as properties | Only what the methods set is sent | Add them with `this.setAdditional({ page })`. `data`, `message` and the other fields are now private |
| `.setErrorCode()` on a success response sent `errorCode` | `errorCode` is sent only from status 400, so it always means an error | |
| Responses were sent with `res.send()` | They're sent with `res.json()`, and a 204 with `res.end()` | Give hand-written `res` fakes in unit tests `status`, `json` and `end`, or test with supertest |
| Error responses kept the `Content-Type`, `Content-Disposition`, `ETag` and caching headers the handler set | Those are removed, and `Cache-Control` becomes `no-store`. Headers such as CORS and `Retry-After` are kept | |

### What your clients receive

Success bodies are unchanged, except that the fields always come in the same order: `data`, `message`, then your `setAdditional` fields. Error bodies gain fields:

| 0.x | 1.0 |
| --- | --- |
| Validation errors had `errors` and `error` (the first field error), without `message` | They also have `message`, the same first field error, and `errorCode: "validation_failed"` |
| Other errors with field errors sent their first field error as `error` | `error` is always the same as `message` |
| `UnauthenticatedUserError` always sent `Unauthenticated` | Its message is sent |
| Validation errors, unexpected 500s, body-parser errors and `ApiError`s without a `code` had no `errorCode` | Every error response has one: `validation_failed`, `server_error`, the class's default such as `not_found`, or one from the status, such as `unprocessable_entity` for 422 |
| The default 500 message was "Internal Server Error" | "Something went wrong. Please try again." Set `serverErrorMessage` to change it |

A 1.0 error body:

```json
{
  "message": "Email is required.",
  "error": "Email is required.",
  "errorCode": "validation_failed",
  "errors": { "email": ["Email is required."] }
}
```

### New in 1.0

**`apiHandler`, a shorter name.** `asyncValidatorHandler` is now called `apiHandler`. The old name still works, with or without schemas, because it is the same function. It is deprecated, so editors strike it through. To switch, replace `asyncValidatorHandler` with `apiHandler` everywhere; nothing else changes, except that the errors thrown at startup for a mistake now say `apiHandler`.

**Schema validation in `apiHandler`.** Pass schemas for `body`, `query` and `params` as the first argument, and your function runs only when they all pass:

- It works with zod 3.24 or later, valibot, ArkType and any other [Standard Schema](https://standardschema.dev) library. `@qnx/response` doesn't depend on any of them.
- Every part is checked before responding, so the client gets one 400 with the field errors of all three. Each field is keyed by its name, such as `email`. An error about a whole part, such as a missing body, is keyed `body`, `query` or `params`.
- `req.body`, `req.query` and `req.params` are replaced with the schemas' output, so coercions and defaults apply, and TypeScript knows their types. This works with Express 5's read-only `req.query` too.
- A schema key other than `body`, `query` or `params`, or a value that isn't a schema, throws when the route is registered, not on the first request. Since 1.0.0-beta.3, so does a schema that is `undefined`, such as `{ body: undefined }`, which skipped validation in earlier betas. Leave the key out instead.
- Schemas are optional: `apiHandler(async (req) => ...)` still works. But a ZodError that `schema.parse()` throws in your function is now a 500, see [Behaviour that changed without an error](#behaviour-that-changed-without-an-error).

```ts
import express from 'express'
import { z } from 'zod'
import { apiErrorHandler, apiHandler } from '@qnx/response'

const app = express()
app.use(express.json())

app.patch(
    '/teams/:teamId/users',
    apiHandler(
        {
            params: z.object({ teamId: z.coerce.number().int() }),
            query: z.object({ notify: z.enum(['yes', 'no']).default('no') }),
            body: z.object({ email: z.email(), role: z.enum(['admin', 'member']) })
        },
        async (req) => {
            // req.params.teamId is a number, req.query.notify is 'yes' | 'no', and req.body has the schema's type.
            return { teamId: req.params.teamId, notify: req.query.notify, ...req.body }
        }
    )
)

app.use(apiErrorHandler)
```

`PATCH /teams/abc/users?notify=maybe` with the body `{ "email": "nope" }` gets:

```json
{
  "message": "Invalid input: expected number, received NaN",
  "error": "Invalid input: expected number, received NaN",
  "errorCode": "validation_failed",
  "errors": {
    "teamId": ["Invalid input: expected number, received NaN"],
    "notify": ["Invalid option: expected one of \"yes\"|\"no\""],
    "email": ["Invalid email address"],
    "role": ["Invalid option: expected one of \"admin\"|\"member\""]
  }
}
```

**Response options.** `setResponseOptions` replaces `setCallback`:

| Option | What it does |
| --- | --- |
| `onServerError(error, req)` | Called for every error that ends as a 5xx, after the response is sent, for example to log it. Without it, errors go to `console.error` |
| `mapError(error, req)` | Turns errors that aren't an `ApiError`, such as a database's unique-key error, into one, so handlers need no try/catch. Return `undefined` for the errors it doesn't convert, to keep their usual response. Since 1.0.0-beta.7 it also receives Express's 4xx errors, such as malformed JSON |
| `serverErrorMessage` | The `message` of a 500 for an unexpected error |

```ts
import { ConflictError } from '@qnx/errors'
import { setResponseOptions } from '@qnx/response'

setResponseOptions({
    mapError: (error) =>
        error instanceof Error && 'code' in error && error.code === '23505'
            ? new ConflictError('That email is already registered.', { cause: error })
            : undefined
})
```

**Middleware.** `notFoundHandler` sends a 404 in the same format for routes that don't exist. `apiErrorHandler` sends errors passed to `next(error)` and body-parser errors, such as invalid JSON, in the same format too. Register both after your routes.

**Error classes.** `@qnx/errors` adds `BadRequestError`, `NotFoundError`, `ForbiddenError`, `ConflictError` and `TooManyRequestsError`. Throw them from any handler, and every error response has an `errorCode`. See [New](#new) under `@qnx/errors`.

### Code you can delete

| 0.x workaround | 1.0 |
| --- | --- |
| A wrapper around `asyncValidatorHandler` that hides unexpected errors or maps database errors | `setResponseOptions({ mapError, onServerError })`. Unexpected errors are hidden by default |
| Your own `NotFoundError`, `ForbiddenError`, `ConflictError`, `TooManyRequestsError` | Import them from `@qnx/errors` |
| `req.params.id as string`, for a named param with Express 5's types | `req.params.id` |
| `schema.parse(req.body)` inside the handler | `apiHandler({ body: schema }, async (req) => ...)`, which validates `body`, `query` and `params` and types `req` |
| A route-not-found middleware | `app.use(notFoundHandler)` |
| Your own error middleware for body-parser errors and `next(error)` | `app.use(apiErrorHandler)` |

A 1.0 app:

```ts
import express from 'express'
import { z } from 'zod'
import { NotFoundError } from '@qnx/errors'
import {
    apiErrorHandler,
    apiHandler,
    initializeApiResponse,
    notFoundHandler,
    setResponseOptions
} from '@qnx/response'

setResponseOptions({
    onServerError: (error) => console.error(error)
})

const users = new Map<number, { id: number; email: string }>()
const app = express()
app.use(express.json())

app.get(
    '/users/:id',
    apiHandler({ params: z.object({ id: z.coerce.number().int() }) }, async (req) => {
        const user = users.get(req.params.id)
        if (!user) throw new NotFoundError('User not found.')
        return user
    })
)

app.post(
    '/users',
    apiHandler({ body: z.object({ email: z.email() }) }, async (req) => {
        const user = { id: users.size + 1, email: req.body.email }
        users.set(user.id, user)
        return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
    })
)

app.use(notFoundHandler)
app.use(apiErrorHandler)
```

### If you used an earlier 1.0 beta

Two things changed in handlers after 1.0.0-beta.6, and three in errors after 1.0.0-beta.8.

**Only `next()` continues.** Up to beta.6, middleware in `app.use()` and `router.use()` continued when it returned nothing, and a route that takes `res` sent a 204 when it returned nothing. See the first row of [Behaviour that changed without an error](#behaviour-that-changed-without-an-error).

**`createHandler` was removed**, with its types `ContextHandler` and `ContextExecuteFun`. Call the function that reads the context in the handler:

| Up to beta.6 | Now |
| --- | --- |
| `handlerWithAuth(async (req, ctx) => findUser(ctx.userId))` | `apiHandler(async (req) => findUser(getAuth(req).userId))` |
| `handlerWithAuth({ params }, async (req, ctx) => findOrder(ctx, req.params.id))` | `apiHandler({ params }, async (req) => findOrder(getAuth(req), req.params.id))` |

To keep handlers that take `ctx`, define the helper in your app. A handler without schemas passes `{}`:

```ts
import type { Request } from 'express'
import { UnauthenticatedUserError } from '@qnx/errors'
import { apiHandler } from '@qnx/response'
import type { RequestSchemas, ValidatedRequest } from '@qnx/response'

// The function you passed to createHandler as `context`
function getAuth(req: Pick<Request, 'headers'>) {
    const userId = req.headers['x-user-id']
    if (typeof userId !== 'string') throw new UnauthenticatedUserError()
    return { userId }
}

export const handlerWithAuth = <Schemas extends RequestSchemas>(
    schemas: Schemas,
    func: (req: ValidatedRequest<Schemas>, ctx: ReturnType<typeof getAuth>) => unknown
) => apiHandler(schemas, (req) => func(req, getAuth(req)))
```

`context` ran before the validation, and `getAuth` now runs after it. To send the 401 first, check who sent the request in a middleware before the handler, as [the README](packages/response/README.md#give-handlers-the-signed-in-user) shows.

**Field errors are checked and tidied after beta.8.** Creating an error, or calling `.setErrors()`, throws a `TypeError` unless each field has a message or a list of messages. A field that is `undefined`, `null` or an empty list is left out, and a repeated message is kept once. When no field has an error, `error.errors` is `undefined`; up to beta.8 it could be `{}`. Update `@qnx/errors` and `@qnx/response` together, because `@qnx/response` now needs the new `ApiFieldErrors`.

**A status has one `errorCode` after beta.8.** Without a `code` of its own, a 401 now sends `unauthenticated` and a 500 sends `server_error`, as `UnauthenticatedUserError` and `ServerError` do. Up to beta.8, `new ApiError(message, { status: 401 })` and `.setStatusCode(401)` sent `unauthorized`, and with a 500, `internal_server_error`. Check your clients for those two codes.

**A ZodError is a 500 after beta.8.** Up to beta.8, a ZodError thrown in your own code, such as by `schema.parse(req.body)`, sent a 400, while the errors of other validation libraries sent a 500. Requests that fail an `apiHandler` schema still get a 400, whichever library you use. See the second row of [Behaviour that changed without an error](#behaviour-that-changed-without-an-error) for what to do. If your `mapError` turned ZodErrors into a `ServerError`, you can delete that.

## @qnx/client

The classes and types keep their names, and the package still only reads a response body you already have. It doesn't fetch.

| 0.x | 1.0 |
| --- | --- |
| `getErrors()` returned `undefined` when there were none | It returns `{}` |
| `ApiSuccessResponse.getMessage()` was typed `string` | `string \| undefined`, as the server may leave it out |
| `ApiErrorResponse.getError()` was typed `string` | `string \| undefined` |
| `ApiErrorResponseValue` needed `errors` and `error` | It needs `errorCode`, which `@qnx/response` 1.0 always sends |
| `T` defaulted to `any` | `unknown`: pass the type, as in `new ApiSuccessResponse<User>(body)` |
| `serverError: any` | Removed: a 1.0 server never sends it. From an older server, it's `unknown` |
| The IIFE build for `<script>` tags | Removed. Load the ESM build from a CDN |

New:

- `isApiErrorResponse(body)` is true for every error body `@qnx/response` sends, whatever its status, and narrows it for `ApiErrorResponse`. Use it instead of a list of statuses such as 400 and 422, which misses the field errors of a 409 `ConflictError` and the messages of 403, 404 and 429.
- `getErrorCode()` returns `ApiErrorCode`, which lists the built-in codes, so editors suggest them, and still accepts your own.
- `ApiSuccessResponse<T, Extra>` and `ApiResponse<T, Extra>` type the fields added with `setAdditional`, and `getField('total')` reads them, for lists with paging.

## @qnx/pino (new)

A pino logger for Express that writes one entry per request and logs unexpected errors with their request. With `@qnx/response`, it replaces 0.x's `setCallback({ logger })`:

```ts
import express from 'express'
import { createLogger, logServerError, requestLogger } from '@qnx/pino'
import { setResponseOptions } from '@qnx/response'

export const logger = createLogger()
setResponseOptions({ onServerError: logServerError })

const app = express()
app.use(requestLogger(logger))
```

Install it with `npm install @qnx/pino pino`. See [its README](packages/pino/README.md) for request context and redaction.

## Upgrade checklist

1. Install `@qnx/response` and `@qnx/errors` 1.0 together, on Node.js 18 or later.
2. Fix what TypeScript reports, using the "Code that no longer works" tables.
3. Find the functions you pass to `asyncValidatorHandler` that return nothing. Middleware has to take `next` and call it, and a route that takes `res` has to respond.
4. Replace `setCallback` with `setResponseOptions({ onServerError })`, or with `@qnx/pino`'s `logServerError`.
5. Check clients that read `error`, `errorCode` or the status of error responses, and clients that relied on errors sent with status 200.
6. Upgrade `@qnx/client` in the frontend, and handle `getErrors()` returning `{}` and the optional `getMessage()`.
7. Delete the workarounds 1.0 replaces.
