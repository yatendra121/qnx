# @qnx/response

Write Express handlers that return data and throw errors. `@qnx/response` validates the request, sends the JSON response, and turns every error into a consistent error response.

```ts
app.get('/users/:id', apiHandler({ params: userParams }, async (req) => {
  const user = await users.findById(req.params.id) // validated and typed
  if (!user) throw new NotFoundError('User not found.') // 404
  return user // 200 { "data": user }
}))
```

- No try/catch and no `res.json()` in your routes.
- `body`, `query` and `params` are validated and typed by your schemas.
- Every success and every error has the same shape.
- Unexpected errors never send their details to clients.

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Response format](#response-format)
- [Handlers](#handlers)
- [Validation](#validation)
- [Errors](#errors)
- [Options](#options)
- [Middleware and authentication](#middleware-and-authentication)
- [Limitations](#limitations)
- [API reference](#api-reference)
- [Upgrading from 0.x](#upgrading-from-0x)

## Installation

Version 1.0 is in beta, published under the `next` tag. Without `@next`, npm installs 0.8, which these docs don't cover.

```bash
npm install @qnx/response@next @qnx/errors@next express zod

# TypeScript projects
npm install -D @types/express
```

You need Node.js 18 or later and Express 4 or 5. The examples use zod, but validation works with any [Standard Schema](https://standardschema.dev) library, such as zod 3.24+, valibot or ArkType. Leave `zod` out if you don't need it.

Both `import` and `require` work. There is no default export.

## Quick start

A complete API in one file:

```ts
import express from 'express'
import { z } from 'zod'
import { ConflictError, NotFoundError } from '@qnx/errors'
import { apiErrorHandler, apiHandler, initializeApiResponse, notFoundHandler } from '@qnx/response'

// Stands in for your database
const users = new Map([[1, { id: 1, name: 'Ada', email: 'ada@example.com' }]])

const userParams = z.object({ id: z.coerce.number().int() })
const createUser = z.object({
  name: z.string().min(1, 'Name is required.'),
  email: z.email('Enter a valid email.')
})

const app = express()
app.use(express.json())

app.get('/users/:id', apiHandler({ params: userParams }, async (req) => {
  const user = users.get(req.params.id) // a number
  if (!user) throw new NotFoundError('User not found.')
  return user
}))

app.post('/users', apiHandler({ body: createUser }, async (req) => {
  const taken = [...users.values()].some((user) => user.email === req.body.email)
  if (taken) throw new ConflictError('This email is already registered.')
  const user = { id: users.size + 1, ...req.body }
  users.set(user.id, user)
  return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))

app.delete('/users/:id', apiHandler({ params: userParams }, async (req) => {
  users.delete(req.params.id) // returning nothing sends 204 No Content
}))

// After all routes, in this order
app.use(notFoundHandler) // 404 for unknown routes
app.use(apiErrorHandler) // errors from other middleware, such as malformed JSON

app.listen(3000)
```

| Request | Status | Response body |
| --- | --- | --- |
| `GET /users/1` | 200 | `{ "data": { "id": 1, "name": "Ada", "email": "ada@example.com" } }` |
| `POST /users` with a valid body | 201 | `{ "data": { "id": 2, ... }, "message": "User created." }` |
| `POST /users` with an invalid body | 400 | [Field errors](#validation) |
| `GET /users/99` | 404 | `{ "message": "User not found.", "error": "User not found.", "errorCode": "not_found" }` |
| `DELETE /users/1` | 204 | None |

## Response format

Fields that aren't set are left out.

| Field | Success | Error |
| --- | --- | --- |
| `data` | What you returned | |
| `message` | If you set one | The error's message, or the first field error |
| `error` | | The same as `message` |
| `errorCode` | | Always present, such as `not_found`. Use it to tell errors apart |
| `errors` | | Field errors: a list of messages per field |

The body types are exported, for a client or a test. Checking `errorCode` tells the two apart:

```ts
import type { ApiResponseBody } from '@qnx/response'

type User = { id: number; name: string }

async function loadUser(id: number) {
  const response = await fetch(`/users/${id}`)
  const body: ApiResponseBody<User> = await response.json()
  if (body.errorCode !== undefined) throw new Error(body.message) // ApiErrorBody
  return body.data // User | undefined
}
```

Without TypeScript's `strict` option, write `'errorCode' in body` instead: `undefined` checks don't narrow a type there.

In a frontend, [`@qnx/client`](https://github.com/yatendra121/qnx/tree/main/packages/client) reads these bodies with typed getters.

## Handlers

`apiHandler` takes a normal Express handler. What you return is sent, and what you throw becomes an error response. The rest is plain Express, and the function's parameters show what it does:

| Function | What it does |
| --- | --- |
| `(req) => ...` | Returns the response. Returning nothing sends `204 No Content` |
| `(req, res) => ...` | Can also respond itself, now or later. Returning nothing sends nothing |
| `(req, res, next) => ...` | Is [middleware](#write-middleware), and calls `next()` to continue |

```ts
app.get('/users', apiHandler(async () => users.all()))

app.post('/login', apiHandler({ body: credentials }, async (req, res) => {
  const session = await signIn(req.body)
  res.cookie('session', session.token, { httpOnly: true })
  return session.user // sent, with the cookie
}))

app.get('/old-page', apiHandler((req, res) => res.redirect('/new-page')))
```

A function with `res` has to respond or return a value on every path. Otherwise the request waits, as in plain Express. For an empty response, use `res.sendStatus(204)`.

| You return | Response |
| --- | --- |
| Any value, including `null` | `200 { "data": value }`, or the status set with `res.status()` |
| `initializeApiResponse()` | The status, message and fields you set on it |
| `res`, such as `return res.status(202).json(job)` | What you sent with it |

For a status, a message or extra fields such as paging, return `initializeApiResponse()`:

```ts
const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  search: z.string().optional()
})

app.get('/users', apiHandler({ query: listQuery }, async (req) => {
  const { rows, total } = await users.list(req.query)
  return initializeApiResponse().setData(rows).setAdditional({ page: req.query.page, total })
}))
```

```json
{ "data": [{ "id": 1, "name": "Ada" }], "page": 1, "total": 1 }
```

### Files and streams

`res.sendFile()`, `res.download()`, `res.render()` and `res.format()` work as in plain Express. To send a stream, wait for `pipeline`:

```ts
import { pipeline } from 'node:stream/promises'

app.get('/report', apiHandler((req, res) => {
  res.download('/data/report.pdf') // a missing file is a 404, from apiErrorHandler
}))

app.get('/export', apiHandler(async (req, res) => {
  res.type('text/csv')
  await pipeline(users.exportCsv(), res) // a readable stream
}))
```

If the stream fails, `pipeline` closes the response and the error goes to `onServerError`. Don't use `stream.pipe(res)`: there, an error in the stream, such as a missing file, stops the server.

A client that disconnects during the stream is an error for `pipeline` too, with the code `ERR_STREAM_PREMATURE_CLOSE`. Skip that code in `onServerError` if you don't want canceled downloads in your logs.

### Callbacks

A function can respond in a callback, as in plain Express. `apiHandler` doesn't see an error there, so pass it to `next`:

```ts
app.get('/reports', apiHandler((req, res, next) => {
  connection.query('SELECT * FROM reports', (error, rows) => {
    if (error) next(error)
    else res.json({ data: rows })
  })
}))
```

Don't return the call itself, as `(req, res) => connection.query(...)` does: what you return is sent.

## Validation

Pass schemas for `body`, `query` and `params` as the first argument. Each is optional. Your function runs only if they all pass, and receives the parsed values with their types, defaults and conversions:

```ts
const updateUser = z.object({
  name: z.string().min(1, 'Name is required.'),
  email: z.email('Enter a valid email.')
})

app.put('/users/:id', apiHandler({ params: userParams, body: updateUser }, async (req) => {
  return users.update(req.params.id, req.body)
}))
```

An invalid request gets a 400 with the errors of every field:

```json
{
  "message": "Name is required.",
  "error": "Name is required.",
  "errorCode": "validation_failed",
  "errors": {
    "name": ["Name is required."],
    "email": ["Enter a valid email."]
  }
}
```

- Nested fields have dotted keys, such as `address.city` or `tags.0`.
- An error about a whole part, such as a body that is a list instead of an object, has the key `body`, `query` or `params`.
- The parsed values replace `req.body` and `req.query` for later handlers too, and `req.params` for later handlers of the same route: Express sets the params again for each route. `z.object()` removes the fields it doesn't list, so in middleware that checks only some of them, use `z.looseObject()`.
- An error that a validation library throws in your own code, such as from `schema.parse()`, is a 500, because the data may not be the client's. See [Limitations](#limitations).

### Types without a schema

Without a `params` schema, every param is a `string`. To have TypeScript check the names too, annotate the request:

```ts
app.get('/teams/:slug', apiHandler(async (req: Request<{ slug: string }>) => {
  return teams.findBySlug(req.params.slug)
}))
```

A wildcard in Express 5, such as `/files/*path`, is a list. TypeScript can't see that from the route, so annotate it: `Request<{ path: string[] }>`.

Any type Express's `Request` and `Response` take works, such as an interface for the query, or `res: Response<unknown, AuthLocals>` for a typed `res.locals`. Nothing checks these types when a request comes in; only a schema does.

A helper that takes Express's `Request` doesn't accept a request whose schema turns `params` or `query` into other types, such as a number. Ask only for what the helper uses:

```ts
const getTenant = (req: Pick<Request, 'headers'>) => req.headers['x-tenant']
```

`Request` here is imported from `express`.

### Rules a schema can't check

Throw `InvalidValueError` for one field, or `ValidationError` for several. The response has the same format:

```ts
import { InvalidValueError, ValidationError } from '@qnx/errors'

throw new InvalidValueError('Current password is incorrect.', { key: 'currentPassword' })

throw new ValidationError('Validation failed', {
  errors: { startDate: 'Choose a later date.', seats: ['Only 2 seats are left.'] }
})
```

The response's `message` is the first field error, "Choose a later date." here. `ValidationError`'s own message is sent only when `errors` is empty.

When several checks can each find an error, collect them with [`ApiFieldErrors`](https://github.com/yatendra121/qnx/tree/main/packages/errors#apifielderrors), so the client gets them all at once:

```ts
import { ApiFieldErrors, ValidationError } from '@qnx/errors'

const errors = new ApiFieldErrors()
if (startDate < today) errors.addError('startDate', 'Choose a later date.')
if (seats > seatsLeft) errors.addError('seats', `Only ${seatsLeft} seats are left.`)
if (errors.hasErrors()) throw new ValidationError('Validation failed', { errors })
```

## Errors

Throw an error from [`@qnx/errors`](https://github.com/yatendra121/qnx/tree/main/packages/errors) anywhere in a handler, or in code it calls. Clients see its message, so write it for users.

| Class | Status | `errorCode` |
| --- | --- | --- |
| `BadRequestError` | 400 | `bad_request` |
| `ValidationError`, `InvalidValueError` | 400 | `validation_failed` |
| `UnauthenticatedUserError` | 401 | `unauthenticated` |
| `ForbiddenError` | 403 | `forbidden` |
| `NotFoundError` | 404 | `not_found` |
| `ConflictError` | 409 | `conflict` |
| `TooManyRequestsError` | 429 | `too_many_requests` |
| `ServerError` | 500 | `server_error` |

For any other status, throw `ApiError`, or extend it to reuse the error:

```ts
import { ApiError } from '@qnx/errors'

export class PaymentRequiredError extends ApiError {
  constructor(message = 'Upgrade your plan to continue.') {
    super(message, { status: 402, code: 'payment_required' })
  }
}
```

### How thrown errors become responses

| Error | Response |
| --- | --- |
| From `@qnx/errors`, or your own `ApiError` class | Its status, message, code and field errors |
| One that [`mapError`](#convert-errors-from-other-libraries) converts | That error's response |
| From Express or its middleware | Its own status: 400 for malformed JSON, 413 for a body that is too large, 404 for a missing file, 503 for a timeout |
| Anything else, such as an error from a database or a validation library | 500 `server_error` with a general message. The details go to [`onServerError`](#log-server-errors) |

An error thrown after the response was sent, or after `next()` was called, can't reach the client. It goes to `onServerError` instead.

## Options

Call `setResponseOptions` once, when the app starts. Only the options you pass are changed.

| Option | Default | Purpose |
| --- | --- | --- |
| `onServerError` | Logs with `console.error` | Receives each error sent as a 5xx, with its request |
| `mapError` | None | Converts errors that aren't an `ApiError`. It can't be async |
| `serverErrorMessage` | `Something went wrong. Please try again.` | The message of a 500 for an unexpected error |

Pass `null` to remove `onServerError` or `mapError`.

### Log server errors

```ts
import { setResponseOptions } from '@qnx/response'

setResponseOptions({
  onServerError: (error, req) => logger.error({ err: error, path: req?.originalUrl }, 'Request failed')
})
```

The client never gets the details of an unexpected error, so the log is where to find them. `onServerError` runs after the response is sent and can be async. A logger that fails doesn't affect the app.

### Convert errors from other libraries

Errors from other libraries, such as a database, multer or express-jwt, are a 500 by default, even with a `status` of their own. Turn the ones a client can fix into an `ApiError`, and return `undefined` for the rest:

```ts
import { ConflictError } from '@qnx/errors'
import { setResponseOptions } from '@qnx/response'

setResponseOptions({
  mapError: (error) => {
    // PostgreSQL: a unique value that already exists
    if (error instanceof Error && 'code' in error && error.code === '23505') {
      return new ConflictError('This record already exists.', { cause: error })
    }
    return undefined
  }
})
```

Some libraries, such as drizzle, wrap the database error: check `error.cause` too.

`mapError` receives every error that isn't an `ApiError`, so it can also change the 400 of malformed JSON.

## Middleware and authentication

### Give handlers the signed-in user

Find out who sent the request in a middleware, and read it with a function:

```ts
import { UnauthenticatedUserError } from '@qnx/errors'

export const authenticate = apiHandler(async (req, res, next) => {
  const session = await verifyToken(req.get('authorization'))
  if (!session) throw new UnauthenticatedUserError() // 401
  req.auth = session
  next()
})

export function getAuth(req: Pick<Request, 'auth'>) {
  if (!req.auth) throw new UnauthenticatedUserError() // the route has no `authenticate`
  return req.auth
}

app.get('/me', authenticate, apiHandler(async (req) => users.findById(getAuth(req).userId)))

app.put('/me', authenticate, apiHandler({ body: updateUser }, async (req) => {
  return users.update(getAuth(req).userId, req.body)
}))
```

`req.auth` is [declared on Express's `Request`](#type-fields-your-middleware-adds). `authenticate` runs before the validation, so a request that isn't signed in gets a 401 rather than field errors.

Anything else a handler needs can be a function too, such as `const team = await loadTeam(req)`. What it throws becomes the response.

### Write middleware

Take `next`, and call it to continue:

```ts
export const requireAdmin = apiHandler((req, res, next) => {
  if (getAuth(req).role !== 'admin') throw new ForbiddenError() // 403
  next()
})

app.delete('/users/:id', authenticate, requireAdmin, apiHandler({ params: userParams }, async (req) => {
  await users.remove(req.params.id)
}))
```

`apiHandler` never calls `next()` for you, so a request can't get past a check that hasn't finished. Name every parameter: `(...args) => check(...args)` counts as `(req)`, and sends a 204.

In middleware without `apiHandler`, pass errors to `next`, and `apiErrorHandler` sends them:

```ts
import type { RequestHandler } from 'express'

const requireApiKey: RequestHandler = (req, res, next) => {
  if (!req.get('x-api-key')) {
    next(new UnauthenticatedUserError('Send an API key.'))
    return
  }
  next()
}
```

### Type fields your middleware adds

Declare them once on Express's `Request`, and every handler sees them:

```ts
// src/types/express.d.ts
import 'express'

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; role: 'admin' | 'member' }
    }
  }
}
```

Or annotate the request of one handler: `apiHandler(async (req: TeamRequest) => ...)`. With schemas, use `ValidatedRequest<typeof schemas, TeamRequest>`.

## Limitations

### Errors from `schema.parse()`

`apiHandler` can tell that a request is invalid only from the schemas you pass to it. When your own code calls the validation library, as in `schema.parse(req.body)`, invalid data gets a 500. [Standard Schema](https://standardschema.dev) defines how a schema returns its errors, but not what `parse()` throws, and that is different in every library.

Pass the schema to `apiHandler` where you can. Where you can't yet, convert your library's error in `mapError`. With zod:

```ts
import { ApiFieldErrors, ValidationError } from '@qnx/errors'
import { setResponseOptions } from '@qnx/response'
import { ZodError } from 'zod'

setResponseOptions({
  mapError: (error) => {
    if (error instanceof ZodError) {
      const errors = new ApiFieldErrors()
      for (const { path, message } of error.issues) errors.addError(path.join('.'), message)
      return new ValidationError('Validation failed', { errors })
    }
    return undefined // any other error is handled as usual
  }
})
```

For another library, change the error class, the list and the field name:

| Library | Error class | List | Field name |
| --- | --- | --- | --- |
| zod | `ZodError` | `error.issues` | `path.join('.')` |
| valibot | `ValiError` | `error.issues` | `path?.map((item: { key: unknown }) => item.key).join('.') ?? ''` |
| yup, with `abortEarly: false` | `yup.ValidationError` | `error.inner` | `path?.match(/[^.[\]"]+/g)?.join('.') ?? ''` |

`mapError` can't tell whose data was invalid. With this, your own invalid data, such as a database row, is a 400 with its field names too, and isn't logged.

### Lookups inside a schema

Do database lookups in the handler, not in an async check of a schema. With Zod 4, `apiHandler` runs an async check such as `.refine(async ...)` twice, and if it throws, Node stops the server ([colinhacks/zod#6774](https://github.com/colinhacks/zod/issues/6774)).

## API reference

### Functions

| Export | Description |
| --- | --- |
| `apiHandler(fn)`, `apiHandler(schemas, fn)` | Wraps `fn(req, res, next)` as an Express handler. See [Handlers](#handlers) and [Validation](#validation) |
| `initializeApiResponse<T>()` | Returns a new `ApiResponse<T>` |
| `errorApiResponse(res, error)` | Sends the response for any error. For code that has `res` but can't throw or call `next(error)` |
| `notFoundHandler` | Middleware that sends a 404, "Route not found.". Register it after your routes |
| `apiErrorHandler` | Error middleware for errors outside `apiHandler`. Register it last |
| `setResponseOptions(options)` | Sets the [options](#options) for every response |
| `asyncValidatorHandler` | Deprecated: the old name of `apiHandler` |

Mistakes such as a schema that is `undefined`, a missing function or an option of the wrong type throw a `TypeError` when the app starts.

### `ApiResponse`

Create one with `initializeApiResponse()`; `new ApiResponse()` and `ApiResponse.getInstance()` do the same. Every method except `send` returns the builder. To send an error, throw one instead of setting `errors` and `errorCode` here: see [Errors](#errors).

| Method | Description |
| --- | --- |
| `setData(data)` | Sets `data` |
| `setMessage(message)` | Sets `message` |
| `setStatusCode(status)` | Sets the status, from 200 to 599. Defaults to the one set with `res.status()`, or 400 with field errors, or 200 |
| `setAdditional(fields)` | Adds top-level fields, such as `total`. It can't set the [standard fields](#response-format) |
| `setErrors(errors)` | Sets field errors: a message or a list of messages per field, or `ApiFieldErrors`. Anything else throws a `TypeError` |
| `setErrorCode(code)` | Sets `errorCode`, sent only from status 400. Defaults to `validation_failed` for a 400 with field errors, or one from the status, such as `too_many_requests` for 429 |
| `send(res)` | Sends the response. Not needed when you return the builder from a handler |

### Types

TypeScript infers these, so you rarely need to import one.

| Type | Description |
| --- | --- |
| `ApiResponseBody<T>`, `ApiSuccessBody<T>`, `ApiErrorBody` | Response bodies: either one, a success, an error |
| `AdditionalFields` | What `setAdditional` accepts |
| `ResponseOptions`, `ServerErrorHandler`, `ErrorMapper` | The options, `onServerError` and `mapError` |
| `RequestSchemas`, `ValidatedRequest<Schemas, Req>` | The schemas argument, and the request a function receives with those schemas |
| `StandardSchemaV1` | Any Standard Schema |
| `ExecuteFun<Req, Res>`, `AsyncHandler` | The function you pass to `apiHandler`, and the Express handler it returns |

## Upgrading from 0.x

Upgrade `@qnx/response` and `@qnx/errors` together. [Breaking changes in 1.0](https://github.com/yatendra121/qnx/blob/main/BREAKING_CHANGES.md) lists every change and its replacement. For what changed in each version, see the [release notes](https://github.com/yatendra121/qnx/releases).

## MCP server

AI coding tools can read these docs through the [QNX MCP server](https://github.com/yatendra121/qnx/tree/main/packages/mcp):

```json
{
  "mcpServers": {
    "qnx-response": {
      "command": "npx",
      "args": ["-y", "@qnx/mcp@next", "response"]
    }
  }
}
```

## Contributing

Pull requests are welcome. For a major change, please open an issue first.

## License

[MIT](https://github.com/yatendra121/qnx/blob/main/license) © [Yatendra Kushwaha](https://github.com/yatendra121)
