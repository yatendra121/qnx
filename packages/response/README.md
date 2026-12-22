# @qnx/response

`@qnx/response` turns async Express handlers into consistent JSON APIs. It validates the request, sends what you return, and turns what you throw into an error response.

> 🤖 MCP Server: `https://qnx-mcp-server.vercel.app/mcp/response`

```ts
router.post('/users', apiHandler({ body: createUser }, async (req) => {
  const user = await users.create(req.body) // validated and typed
  return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))

router.get('/users/:id', apiHandler({ params: userParams }, async (req) => {
  const user = await users.findById(req.params.id)
  if (!user) throw new NotFoundError('User not found.') // 404
  return user // 200 { "data": user }
}))
```

- 🚫 **No try/catch.** Anything thrown becomes an error response.
- ✅ **Validated, typed requests.** Pass zod, or any Standard Schema, for `body`, `query` and `params`.
- 📤 **No `res.json()`.** Return your data.
- 📦 **One response shape.** Successes have `data`, and errors have `message`, `error` and `errorCode`, in the same order every time.
- 🔒 **Safe by default.** An unexpected error never sends its message or stack trace to clients.
- 🧠 **TypeScript-first.** Request types come from your schemas.

---

## 📑 Table of Contents

- [Installation](#-installation)
- [Quick start](#-quick-start)
- [The response format](#-the-response-format)
- [Usage](#-usage)
  - [Success responses](#success-responses)
  - [Validate the request](#validate-the-request)
  - [Throw errors](#throw-errors)
  - [Field errors from your own checks](#field-errors-from-your-own-checks)
  - [Create your own errors](#create-your-own-errors)
  - [Global error handling](#global-error-handling)
  - [Map database and other library errors](#map-database-and-other-library-errors)
  - [Log unexpected errors](#log-unexpected-errors)
  - [Show unexpected errors while developing](#show-unexpected-errors-while-developing)
  - [Middleware](#middleware)
  - [Share a context between handlers](#share-a-context-between-handlers)
  - [Typed requests](#typed-requests)
  - [Read responses on the client](#read-responses-on-the-client)
- [How it works](#-how-it-works)
- [Migrating Existing Routes](#-migrating-existing-routes)
- [Upgrading to 1.0](#-upgrading-to-10)
- [API Reference](#-api-reference)
- [Performance](#-performance)
- [MCP Server](#-mcp-server)
- [Contributing](#-contributing)
- [License](#-license)

## 📦 Installation

```bash
npm install @qnx/response @qnx/errors express

# TypeScript projects
npm install -D @types/express
```

With yarn, pnpm or bun, use `yarn add`, `pnpm add` or `bun add`.

| Package | Version | Why |
| ------- | ------- | --- |
| `@qnx/errors` | `1.x` | The error classes you throw |
| `express` | `4.x` or `5.x` | |
| `@types/express` | `4.17` or `5.x` | TypeScript projects only |

Validation works with any [Standard Schema](https://standardschema.dev) library, such as zod 4, valibot or ArkType. None is required. The examples use zod:

```bash
npm install zod
```

### ESM and CommonJS

Both work on Node.js 18 or later: `import { apiHandler } from '@qnx/response'` or `const { apiHandler } = require('@qnx/response')`. Each build has its own type declarations, so TypeScript checks your imports against the build Node loads. Neither has a default export, so use named imports.

An app can load both builds, for example an ESM app with a CommonJS helper or dependency. They still act as one package: options set through either apply to both, and an `ApiResponse` built by one is sent as built by the other.

## 🚀 Quick start

A complete API in two files. Copy them, then replace `users` with your own data access.

**`src/routes/users.ts`**: each route returns data or throws an error.

```ts
import { Router } from 'express'
import { z } from 'zod'
import { apiHandler, initializeApiResponse } from '@qnx/response'
import { NotFoundError } from '@qnx/errors'
import { users } from '../services/users'

const createUser = z.object({
  name: z.string().min(1, 'Name is required.'),
  email: z.email('Enter a valid email.')
})
const userParams = z.object({ id: z.coerce.number().int().positive() })

export const usersRouter = Router()

usersRouter.get('/users/:id', apiHandler({ params: userParams }, async (req) => {
  const user = await users.findById(req.params.id) // req.params.id is a number
  if (!user) throw new NotFoundError('User not found.')
  return user
}))

usersRouter.post('/users', apiHandler({ body: createUser }, async (req) => {
  const user = await users.create(req.body) // req.body is { name: string; email: string }
  return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))

usersRouter.delete('/users/:id', apiHandler({ params: userParams }, async (req) => {
  await users.remove(req.params.id)
  // Returning nothing sends 204 No Content.
}))
```

**`src/app.ts`**: set up the app once.

```ts
import express from 'express'
import { apiErrorHandler, notFoundHandler, setResponseOptions } from '@qnx/response'
import { usersRouter } from './routes/users'

setResponseOptions({
  // Called for every 500. Use your own logger here.
  onServerError: (error, req) => console.error(`${req?.method} ${req?.originalUrl} failed:`, error),
  // Show the error in 500 responses while developing. Keep it off in production.
  exposeServerError: process.env.NODE_ENV === 'development'
})

const app = express()
app.use(express.json())
app.use('/api', usersRouter)
app.use(notFoundHandler) // 404 for unknown routes: after the routes
app.use(apiErrorHandler) // errors from body-parser and plain middleware: last

app.listen(3000)
```

What clients get:

```http
GET /api/users/1                                     → 200
{ "data": { "id": 1, "name": "Ada", "email": "ada@example.com" } }

POST /api/users { "name": "Grace", "email": "grace@example.com" }  → 201
{ "data": { "id": 2, "name": "Grace", "email": "grace@example.com" }, "message": "User created." }

POST /api/users { "name": "", "email": "nope" }      → 400
{
  "message": "Name is required.",
  "error": "Name is required.",
  "errorCode": "validation_failed",
  "errors": { "name": ["Name is required."], "email": ["Enter a valid email."] }
}

GET /api/users/99                                    → 404
{ "message": "User not found.", "error": "User not found.", "errorCode": "not_found" }

DELETE /api/users/2                                  → 204 (no body)

GET /api/nope                                        → 404
{ "message": "Route not found.", "error": "Route not found.", "errorCode": "not_found" }

POST /api/users {"name":                             → 400 (malformed JSON, from body-parser)
{ "message": "Unexpected end of JSON input", "error": "Unexpected end of JSON input", "errorCode": "bad_request" }

A database outage                                    → 500, and onServerError is called with the error
{ "message": "Something went wrong. Please try again.", "error": "Something went wrong. Please try again.", "errorCode": "server_error" }
```

## 📐 The response format

Every response is JSON with these fields, always in this order. Fields that aren't set are left out.

| Field | Success (2xx) | Error (4xx, 5xx) |
| ----- | ------------- | ---------------- |
| `data` | What you returned, or `.setData()` | Only if you set it |
| `message` | `.setMessage()` | The error's message, or the first field error |
| `error` | Never | The same as `message` |
| `errorCode` | Never | Always: a stable string to switch on, such as `not_found`. A 400 with field errors is `validation_failed`, however it was produced |
| `errors` | Never | Field errors, as a list of messages per field |
| Your fields | `.setAdditional()`, such as `page` and `total` | `.setAdditional()` |

Every thrown error has a `message`, so a client can show it and check `errorCode`, whatever produced the error. Only a response you build yourself with an error status and no message or field errors has no `message`.

## 💡 Usage

The examples use the same `users` routes as the [quick start](#-quick-start).

### Success responses

Return any value to send it as `200 { "data": value }`:

```ts
router.get('/users/:id', apiHandler({ params: userParams }, async (req) => {
  return users.findById(req.params.id)
}))
```

For a status, a message or extra fields, return a builder from `initializeApiResponse()`. Set headers on `res` as usual:

```ts
router.post('/users', apiHandler({ body: createUser }, async (req, res) => {
  const user = await users.create(req.body)
  res.location(`/api/users/${user.id}`)
  return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))
```

```json
{ "data": { "id": 2, "name": "Grace", "email": "grace@example.com" }, "message": "User created." }
```

For a list with paging, keep `data` the list itself and add the totals with `setAdditional`:

```ts
const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

router.get('/users', apiHandler({ query: listQuery }, async (req) => {
  const { rows, total } = await users.list(req.query)
  return initializeApiResponse()
    .setData(rows)
    .setAdditional({ page: req.query.page, limit: req.query.limit, total })
}))
```

```json
{ "data": [{ "id": 1, "name": "Ada", "email": "ada@example.com" }], "page": 1, "limit": 20, "total": 1 }
```

A status you set with `res.status(201)` also applies to the data you return, unless the builder sets its own with `.setStatusCode()`.

Return nothing from a route to send `204 No Content`, for example after a delete. See [the full list of return values](#what-the-handler-does-with-your-return-value).

### Validate the request

Pass schemas for `body`, `query` and `params` as the first argument. Your function runs only for a valid request, and gets the parsed values, typed, with defaults and coercions applied:

```ts
router.post('/users', apiHandler({ body: createUser }, async (req) => {
  return users.create(req.body) // { name: string; email: string }
}))
```

An invalid request gets a `400` with an error for each field, and your function isn't called:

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

- `message` is the first field error, so a client without a form can still show something useful.
- `params`, `query` and `body` are all checked, so the client gets every error at once.
- Nested fields have dotted keys, such as `address.city` or `tags.0`. An error about a whole part, such as a missing body, uses the part's name: `body`. Express 4's `express.json()` sets `req.body` to `{}` when there is no body, so there the client gets an error for each required field instead.
- Async refinements work, for example to check that an email isn't taken.
- A ZodError thrown inside your function, for example by `schema.parse()`, gets the same 400. That suits the client's input, not your own data: for a response from another service or a config file, use `safeParse` and throw a `ServerError`, or the client gets a 400 with your internal field names, and nothing is logged.
- A field that fails in two parts, such as `id` in both `params` and `query`, has both messages under one key. Use different names if the client must tell them apart.
- Validate `query` and `body` once per request. The parsed values replace the originals, so a second handler with the same schema, after `next()`, validates values that are already converted and can reject a valid request.
- A key other than `body`, `query` and `params`, or a schema that isn't a Standard Schema (such as zod before 3.24), throws a `TypeError` when the route is registered. So does a schema that is `undefined`, for example because of a circular import. For a schema you only need sometimes, leave the key out: `strict ? { body } : {}`.

### Throw errors

Throw an error from [`@qnx/errors`](https://github.com/yatendra121/qnx/tree/main/packages/errors) and the handler sends it. Each class has a status, a default message and an `errorCode`:

```ts
import { ConflictError, ForbiddenError, NotFoundError, UnauthenticatedUserError } from '@qnx/errors'

router.delete('/users/:id', apiHandler({ params: userParams }, async (req) => {
  if (!req.auth) throw new UnauthenticatedUserError() // req.auth is set by requireAuth: see Middleware
  if (req.params.id === req.auth.userId) throw new ForbiddenError('You cannot delete yourself.')
  const user = await users.findById(req.params.id)
  if (!user) throw new NotFoundError('User not found.')
  await users.remove(user.id)
}))
```

```json
{ "message": "You cannot delete yourself.", "error": "You cannot delete yourself.", "errorCode": "forbidden" }
```

| Class | Status | Default message | `errorCode` |
| ----- | ------ | --------------- | ----------- |
| `BadRequestError` | 400 | The request is invalid. | `bad_request` |
| `ValidationError`, `InvalidValueError` | 400 | Your message, or the first field error | `validation_failed` |
| `UnauthenticatedUserError` | 401 | Unauthenticated | `unauthenticated` |
| `ForbiddenError` | 403 | You do not have permission to do this. | `forbidden` |
| `NotFoundError` | 404 | Resource not found. | `not_found` |
| `ConflictError` | 409 | This conflicts with existing data. | `conflict` |
| `TooManyRequestsError` | 429 | Too many requests. Please try again later. | `too_many_requests` |
| `ServerError` | 500 | Something went wrong. Please try again. | `server_error` |

Every class takes `(message, { errors, code, cause })`, all optional except where noted in [`@qnx/errors`](https://github.com/yatendra121/qnx/tree/main/packages/errors#-error-class-reference). Pass `code` for another `errorCode`, `errors` to point at fields, and `cause` to keep the original error for your logs; `cause` is never sent:

```ts
throw new ConflictError('This email is already registered.', {
  errors: { email: 'This email is already registered.' }
})
```

```json
{
  "message": "This email is already registered.",
  "error": "This email is already registered.",
  "errorCode": "conflict",
  "errors": { "email": ["This email is already registered."] }
}
```

The client sees the message of every error from `@qnx/errors`, so write it for users. An error that isn't from `@qnx/errors`, such as a database error, is sent as a [500 without its message](#log-unexpected-errors).

### Field errors from your own checks

For a rule a schema can't express, such as checking a password against the database, throw `InvalidValueError` with the field's name as `key`:

```ts
import { InvalidValueError } from '@qnx/errors'

router.put('/me/password', apiHandler({ body: changePassword }, async (req) => {
  const ok = await users.checkPassword(req.auth!.userId, req.body.currentPassword)
  if (!ok) throw new InvalidValueError('Current password is incorrect.', { key: 'currentPassword' })
  await users.setPassword(req.auth!.userId, req.body.newPassword)
  return initializeApiResponse().setMessage('Password changed.')
}))
```

```json
{
  "message": "Current password is incorrect.",
  "error": "Current password is incorrect.",
  "errorCode": "validation_failed",
  "errors": { "currentPassword": ["Current password is incorrect."] }
}
```

For several fields, collect the messages and throw one `ValidationError`:

```ts
import { ValidationError, type ApiResponseErrors } from '@qnx/errors'

const errors: ApiResponseErrors = {}
if (!email) (errors.email ??= []).push('Email is required.')
if (password.length < 8) (errors.password ??= []).push('Use at least 8 characters.')
if (!/\d/.test(password)) (errors.password ??= []).push('Include a number.')
if (Object.keys(errors).length > 0) throw new ValidationError('Check the highlighted fields.', { errors })
```

```json
{
  "message": "Email is required.",
  "error": "Email is required.",
  "errorCode": "validation_failed",
  "errors": {
    "email": ["Email is required."],
    "password": ["Use at least 8 characters.", "Include a number."]
  }
}
```

A validation error's `message` is its first field error, the same as for schema errors. The message you pass to `ValidationError` is sent only when there are no field errors.

### Create your own errors

For a status without a class, throw `ApiError`. Without a `code`, `errorCode` comes from the status text:

```ts
import { ApiError } from '@qnx/errors'

throw new ApiError('This account is locked.', { status: 423 })
```

```json
{ "message": "This account is locked.", "error": "This account is locked.", "errorCode": "locked" }
```

For an error you throw in several places, extend `ApiError` once and keep it with your other errors. Take `message` and `options` like the built-in classes, so callers can still pass `errors` or `cause`:

```ts
// src/errors.ts
import { ApiError, type ApiErrorOptions } from '@qnx/errors'

export class PaymentRequiredError extends ApiError {
  constructor(message = 'Upgrade your plan to continue.', options: ApiErrorOptions = {}) {
    super(message, { ...options, status: 402, code: options.code ?? 'payment_required' })
  }
}
```

```ts
throw new PaymentRequiredError('Upgrade your plan to add more stores.')
```

```json
{ "message": "Upgrade your plan to add more stores.", "error": "Upgrade your plan to add more stores.", "errorCode": "payment_required" }
```

### Global error handling

`apiHandler` handles errors in its own routes. Two middlewares give everything else the same responses. Register them once, after your routes:

```ts
import { apiErrorHandler, notFoundHandler } from '@qnx/response'

app.use(express.json({ limit: '1mb' }))
app.use('/api', usersRouter)
app.use(notFoundHandler) // a route that doesn't exist: 404 "Route not found."
app.use(apiErrorHandler) // body-parser errors, next(error) and errors in plain middleware
```

| Where the error comes from | Without `apiErrorHandler` | With it |
| -------------------------- | ------------------------- | ------- |
| Malformed JSON, or a body over the limit | Express's HTML error page | `400 bad_request`, `413 payload_too_large` |
| A URL parameter that can't be decoded, such as `/users/%ZZ` | Express's HTML error page | `400 bad_request` |
| `next(new NotFoundError())` in plain middleware | Express's HTML error page | `404 not_found` |
| A plain middleware that throws | Express's HTML error page, with the stack in development | `500 server_error`, passed to `onServerError` |

Express runs error middleware in the order you register it, so put your own error middleware, if any, before `apiErrorHandler`.

In plain middleware, throw only from synchronous code, or call `next(error)`. Express 4 doesn't catch a rejected promise: an error thrown in plain `async` middleware is unhandled, and Node stops the process. Wrap async middleware in `apiHandler`, as in [Middleware](#middleware).

### Map database and other library errors

Errors from your database driver and other libraries aren't `ApiError`s, so they're sent as 500s. Instead of a try/catch around each query, turn the ones a client can fix into an `ApiError` in one place with `mapError`:

```ts
import { ConflictError } from '@qnx/errors'
import { setResponseOptions } from '@qnx/response'

setResponseOptions({
  mapError: (error) => {
    // A unique constraint, such as a second user with the same email (PostgreSQL code 23505).
    // drizzle and some other clients wrap the driver's error in `cause`.
    const pg = ((error as { cause?: unknown })?.cause ?? error) as { code?: string }
    if (pg?.code === '23505') {
      return new ConflictError('This record already exists.', { cause: error })
    }
    // Return nothing to leave any other error as a 500.
  }
})

// No try/catch: a duplicate email becomes a 409
router.post('/users', apiHandler({ body: createUser }, async (req) => {
  return users.create(req.body)
}))
```

- Some middleware's errors have no status either. `multer` (file uploads) reports a file that is too large as a `MulterError`, which would be a 500. Map it the same way. It reaches `mapError` through [`apiErrorHandler`](#global-error-handling):

  ```ts
  if (error instanceof multer.MulterError) {
    return error.code === 'LIMIT_FILE_SIZE'
      ? new ApiError('The file is too large.', { status: 413 })
      : new BadRequestError(error.message)
  }
  ```

- It's called only for errors that aren't already handled, so errors you throw from `@qnx/errors`, ZodErrors and body-parser errors never reach it.
- It gets the request as its second argument.
- Return `undefined` or `null` to leave the error as a 500. A value that isn't an `ApiError` is ignored the same way.
- If it throws, the original error is sent as a 500, and both errors go to `onServerError`.
- If it returns a 5xx error, such as a `ServerError` for a lost connection, the original error goes to `onServerError`.
- Pass `mapError: null` to remove it.

### Log unexpected errors

An unexpected error is sent as a 500 without its message, so connection strings and file paths can't leak:

```json
{ "message": "Something went wrong. Please try again.", "error": "Something went wrong. Please try again.", "errorCode": "server_error" }
```

Its details go to `onServerError`. Set it once at startup:

```ts
import { setResponseOptions } from '@qnx/response'

setResponseOptions({
  onServerError: (error, req) => logger.error({ err: error, requestId: req?.get('x-request-id') }, 'Request failed')
})
```

With [`@qnx/winston`](https://www.npmjs.com/package/@qnx/winston), pass its `logServerError`. With its `requestLogger`, each failed request is then one log entry with its request id, status, duration and stack:

```ts
import { logServerError, requestLogger } from '@qnx/winston'

setResponseOptions({ onServerError: logServerError })
app.use(requestLogger) // before your routes
```

- It's called for every error sent as a 5xx: unexpected errors, a thrown `ServerError` or other 5xx `ApiError`, and a 5xx that `mapError` returns, with the original error. It isn't called for a 5xx you build and return yourself with `.setStatusCode(503)`, which has no error to log, or for 4xx errors, except one that came [too late to send](#when-something-fails-after-the-response-has-started).
- `error` is always an `Error`, so `error.stack` is safe to read. A thrown string or plain object is wrapped in one, with the original as `cause`.
- `req` is the request that failed. It's `undefined` only for a response Express didn't create.
- Without `onServerError`, the error is logged with `console.error`.
- It runs after the response is sent and isn't awaited, so it can be `async`. If it throws or rejects, the process keeps running, and both the error and the logger's failure go to `console.error`.
- Pass `onServerError: null` to remove it.

### Show unexpected errors while developing

Turn on `exposeServerError` to also send an unexpected error's details in the response:

```ts
setResponseOptions({ exposeServerError: process.env.NODE_ENV === 'development' })
```

```json
{
  "message": "Something went wrong. Please try again.",
  "error": "Something went wrong. Please try again.",
  "errorCode": "server_error",
  "serverError": { "name": "Error", "message": "connect ECONNREFUSED 10.0.0.5:5432", "stack": "Error: connect ECONNREFUSED ..." }
}
```

Keep it off in production. Errors from `@qnx/errors` and zod aren't affected, because their messages are meant for clients.

All options, set with `setResponseOptions`. Only the options you pass change, and an option of the wrong type throws a `TypeError`:

| Option | Default | Effect |
| ------ | ------- | ------ |
| `onServerError` | `console.error` | Called with the error and request of each error sent as a 5xx. See [Log unexpected errors](#log-unexpected-errors) |
| `mapError` | none | Turns other libraries' errors into an `ApiError`. See [Map database and other library errors](#map-database-and-other-library-errors) |
| `exposeServerError` | `false` | Sends an unexpected error's `name`, `message` and `stack` as `serverError` |
| `serverErrorMessage` | `"Something went wrong. Please try again."` | The `message` and `error` of a 500 for an unexpected error |

### Middleware

Middleware mounted with `app.use()` or `router.use()` continues to the next handler when it returns nothing. Errors you throw are still sent for you:

```ts
import { UnauthenticatedUserError } from '@qnx/errors'

const authenticate = apiHandler(async (req) => {
  const auth = await verifyToken(req.get('authorization'))
  if (!auth) throw new UnauthenticatedUserError() // 401
  req.auth = auth
  // returning nothing continues to the routes below
})

router.use(authenticate)
router.get('/me', apiHandler(async (req) => users.find(req.auth!.userId)))
```

Middleware placed in a route, before its handler, is part of that route, so returning nothing there sends 204. Call `next()` instead, as in plain Express:

```ts
import { UnauthenticatedUserError } from '@qnx/errors'

export const requireAuth = apiHandler(async (req, res, next) => {
  const auth = await verifyToken(req.get('authorization'))
  if (!auth) throw new UnauthenticatedUserError() // 401
  req.auth = auth
  next()
})

router.delete('/users/:id', requireAuth, apiHandler({ params: userParams }, async (req) => {
  await users.remove(req.params.id)
}))
```

```json
{ "message": "Unauthenticated", "error": "Unauthenticated", "errorCode": "unauthenticated" }
```

Call `next()` before the function returns. Once it's called, nothing more is sent: the next handler owns the response. Calling `next()` works in `use()` middleware too.

### Share a context between handlers

When many handlers start with the same step, such as `const auth = getAuth(req)`, move it into a handler of your own with `createHandler`. Its `context` function runs first, and your function receives what it returns as `ctx`, the second argument:

```ts
// src/handlers.ts
import { UnauthenticatedUserError } from '@qnx/errors'
import { createHandler } from '@qnx/response'

export const handlerWithAuth = createHandler({
  context: async (req) => {
    const auth = await verifyToken(req.get('authorization'))
    if (!auth) throw new UnauthenticatedUserError() // 401
    return auth
  }
})
```

Use it like `apiHandler`, with or without schemas:

```ts
router.get('/me', handlerWithAuth((req, ctx) => users.findById(ctx.userId)))

router.get('/orders/:id', handlerWithAuth({ params: orderParams }, (req, ctx) => {
  return orders.find(ctx, req.params.id)
}))
```

- Your function receives `(req, ctx, res, next)`. `ctx` has the type `context` returns, without a type parameter, whether `context` is async or not.
- `context` runs before validation, so a request that isn't signed in gets a `401`, not a list of field errors. It sees the request as it arrived: `req.body`, `req.query` and `req.params` aren't validated yet.
- An error it throws is sent like one your function throws, including [`mapError`](#map-database-and-other-library-errors) and [`onServerError`](#log-unexpected-errors). Validation and your function don't run.
- It runs once for each handler that handles the request. If a request goes through two handlers from `createHandler`, such as a middleware and a route, it runs for each of them.
- Everything else, such as [return values](#what-the-handler-does-with-your-return-value) and [middleware](#middleware), works as in `apiHandler`.

Create one for each kind of context. They don't share anything:

```ts
export const handlerWithWebhook = createHandler({ context: (req) => verifySignature(req) })
```

A signature covers the body's bytes as they were sent, so `verifySignature` needs the raw body, not `req.body`. `express.json` can keep it: `express.json({ verify: (req, _res, buffer) => void Object.assign(req, { rawBody: buffer }) })`.

If `context` is missing or isn't a function, `createHandler` throws a `TypeError` when the app starts.

### Typed requests

With [schemas](#validate-the-request), `req.body`, `req.query` and `req.params` are typed for you.

For fields your middleware adds, such as `req.auth` above, declare them once on Express's `Request`. Every handler then sees them, and no route needs a type parameter:

```ts
// src/types/express.d.ts
import 'express'

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. */
      auth?: { userId: number; role: 'admin' | 'member' }
    }
  }
}
```

`auth` is optional because routes without `requireAuth` don't have it; after `requireAuth`, `req.auth!` is safe. Make sure your `tsconfig.json` includes the file.

If you'd rather not change Express's type, pass your own request type. It must extend `Request`, and with schemas it comes second:

```ts
import type { Request } from 'express'

interface AuthRequest extends Request {
  auth: { userId: number; role: 'admin' | 'member' }
}

router.get('/me', requireAuth, apiHandler<AuthRequest>(async (req) => users.findById(req.auth.userId)))
router.put('/me', requireAuth, apiHandler<{ body: typeof updateProfile }, AuthRequest>(
  { body: updateProfile },
  async (req) => users.update(req.auth.userId, req.body)
))
```

A helper typed `(req: Request)` doesn't accept a request whose schema converts `query` or `params`, for example to a number, because Express's own types only allow strings there. Ask for the part it uses instead:

```ts
const getTenant = (req: Pick<Request, 'headers'>) => req.headers['x-tenant']
```

Without a `params` schema, recent versions of `@types/express` 5 type `req.params.id` as `string | string[]`. A schema such as `z.object({ id: z.string() })` makes it a `string`.

A schema that doesn't declare its types (they're optional in Standard Schema) gives `unknown`, never `any`.

### Read responses on the client

The body types are exported for a frontend or a test. An error body always has `errorCode`, and a success body never does, so checking it narrows the type:

```ts
import type { ApiResponseBody } from '@qnx/response'

const body: ApiResponseBody<User> = await (await fetch('/api/users/1')).json()

if (body.errorCode !== undefined) {
  showError(body.message ?? 'Something went wrong.') // ApiErrorBody
  if (body.errors) showFieldErrors(body.errors) // { email: ['...'] }
} else {
  render(body.data) // ApiSuccessBody<User>: data is User | undefined
}
```

[`@qnx/client`](https://github.com/yatendra121/qnx/tree/main/packages/client) wraps these bodies with typed getters, such as `getData()` and `getErrors()`, which is `{}` when there are none, and runs in browsers without this package.

---

## ⚙️ How it works

### What the handler does with your return value

| You return | What happens |
| ---------- | ------------ |
| An `ApiResponse` (from `initializeApiResponse()`) | It's sent with its own status and fields |
| Any other value, including `null`, `0` and `''` | `200 { "data": value }`, or the status you set with `res.status()` |
| An `Error`, such as `return new NotFoundError()` or a caught error | The same as if you had thrown it. To send one as data on purpose, use `.setData(error)` |
| A stream | `500`, and `onServerError` is told to use `return stream.pipe(res)` |
| A fetch `Response`, a `Blob` or a web stream | `500`, because as JSON it would be `{}`. Return its content, such as `return response.json()` |
| `res` (for example `return res.status(202).send(...)`) | Nothing more is sent |
| `undefined`, or nothing at all, in a route (`router.get`, `router.post`, ...) | `204 No Content`, whatever `res.status()` was set to |
| `undefined`, or nothing at all, in middleware mounted with `app.use()` or `router.use()` | The next handler runs, as if you had called `next()` |
| Anything, after calling `next()` | Nothing is sent: the next matching route or middleware owns the response |
| Anything, after calling `res.sendFile()`, `res.download()` or `res.render()` | Nothing more is sent: Express sends the file or view when it's ready. A missing file is a `404`. If you pass a callback, you handle its error: what you return after the callback has run is sent |

The function doesn't have to be `async`; a plain function's return value is handled the same way.

Express sets `req.route` when a route runs, which is how the two cases are told apart. It stays set afterwards, so middleware that runs after a matching route called `next()` is treated as a route: returning nothing sends the 204. Call `next()` yourself in middleware mounted after such a route.

If you pass `next` to a callback that runs later, return a promise that waits for it; otherwise the 204 is sent first. The same goes for a response sent in a callback: `return stream.pipe(res)`, not just `stream.pipe(res)`.

If you await a stream with `await pipeline(stream, res)`, a client that disconnects early rejects it with `ERR_STREAM_PREMATURE_CLOSE`, which goes to `onServerError`. A source stream that fails can have the same code, so it isn't hidden for you; lower its log level in `onServerError` if it's noisy.

If a response has already been sent, later responses are ignored, so `ERR_HTTP_HEADERS_SENT` isn't raised. The first response wins.

#### When something fails after the response has started

| What happens | Result |
| ------------ | ------ |
| The function throws after `next()` | Nothing is sent, so the next handler's response isn't raced. The error goes to [`onServerError`](#log-unexpected-errors) |
| The function throws after sending a response | The client already has its response. The error, even a 4xx, goes to `onServerError` instead of being lost |
| The function throws after `res.write()`, part-way through a response | The connection is closed, so the client sees a failure instead of waiting, or reading a truncated body as complete. The error goes to `onServerError` |
| The returned data can't be serialized, such as a `BigInt` | `500`, like any unexpected error |

### How thrown errors become responses

Every error is handled the same way, whether it's thrown inside `apiHandler` or reaches [`apiErrorHandler`](#global-error-handling). The first matching row wins:

| Error | Status | `errorCode` |
| ----- | ------ | ----------- |
| `ValidationError`, `InvalidValueError` | 400 | `validation_failed`, with `errors` |
| A `ZodError`, even from a second copy of zod | 400 | `validation_failed`, with `errors` |
| Any other error from `@qnx/errors`, including your own `ApiError` subclasses | Its `status` | Its `code`, or the status text: 422 is `unprocessable_entity` |
| A 4xx error from Express or its middleware, such as body-parser's malformed JSON or body too large, or a malformed URL parameter (`/users/%ZZ`) | Its status (400, 413). An error not marked safe to show, such as a missing file from `res.sendFile()`, gets the status text as its message, such as `Not Found` | `bad_request`, `payload_too_large`, `not_found` |
| An error your [`mapError`](#map-database-and-other-library-errors) turns into an `ApiError` | That error's status | That error's `code` |
| Anything else | 500 | `server_error`, with `serverErrorMessage` as the message |

- The body is always in [the response format](#-the-response-format): `message`, `error`, `errorCode`, then `errors` when there are field errors.
- For validation errors, `message` is the first field error. For other errors with field errors, such as a `ConflictError`, it's the error's own message.
- Every 5xx calls [`onServerError`](#log-unexpected-errors).
- Headers set for the response the handler meant to send are removed from the error response: `Content-Type`, `Content-Disposition`, `Content-Encoding`, `Content-Language`, `Content-Range`, `ETag`, `Last-Modified` and `Expires`. A `Cache-Control` header becomes `no-store`, so a CDN doesn't cache the error. Other headers, such as CORS, `Retry-After` or a request id, are kept.
- Headers on a 4xx error from Express or its middleware (http-errors) are sent, such as `WWW-Authenticate` for a 401 or `Content-Range` for a 416.
- Anything thrown gets a JSON response, even an object without a prototype or one whose getters throw.
- If the error response can't be sent, for example because another middleware broke `res`, the error is passed to `next()`, so your Express error handler runs.

## 🔄 Migrating Existing Routes

### Callback-style DB query

```ts
// Before
router.get('/users', (req, res) => {
  connection.query('SELECT * FROM users', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message })
    res.json({ data: rows })
  })
})

// After: use the promise API of your client, or promisify the callback
router.get('/users', apiHandler(async () => {
  return db.query('SELECT * FROM users')
}))
```

### async/await with try/catch

```ts
// Before
router.post('/users', async (req, res) => {
  try {
    const user = await users.create(req.body)
    res.status(201).json({ data: user, message: 'User created.' })
  } catch (err) {
    res.status(500).json({ error: err.message }) // leaks the database's message
  }
})

// After: no try/catch. An unexpected error is a 500 without its message, and goes to onServerError
router.post('/users', apiHandler({ body: createUser }, async (req) => {
  const user = await users.create(req.body)
  return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))
```

### Promise chains (.then/.catch)

```ts
// Before
router.get('/users/:id', (req, res) => {
  users.findById(req.params.id)
    .then(user => {
      if (!user) return res.status(404).json({ error: 'Not found' })
      res.json({ data: user })
    })
    .catch(err => res.status(500).json({ error: err.message }))
})

// After
router.get('/users/:id', apiHandler({ params: userParams }, async (req) => {
  const user = await users.findById(req.params.id)
  if (!user) throw new NotFoundError('User not found.')
  return user
}))
```

### next(err) error forwarding

```ts
// Before
router.put('/users/:id', async (req, res, next) => {
  try {
    const updated = await users.update(req.params.id, req.body)
    res.json({ data: updated })
  } catch (err) {
    next(err)
  }
})

// After: the catch and next(err) aren't needed. Keep apiErrorHandler for errors from other middleware
router.put('/users/:id', apiHandler({ params: userParams, body: updateUser }, async (req) => {
  const updated = await users.update(req.params.id, req.body)
  return initializeApiResponse().setData(updated).setMessage('User updated.')
}))
```

---

## 🔁 Upgrading to 1.0

1.0 makes every error take `(message, options)`, removes the 0.x helpers, and sends 204 when a route returns nothing. `@qnx/response` 1.0 needs `@qnx/errors` 1.0, so upgrade both together. A `^0.x` range in your package.json never installs 1.0, so nothing changes until you edit it.

### 1. Install

```bash
npm install @qnx/response@^1.0.0 @qnx/errors@^1.0.0
```

### 2. Change the code that no longer works

TypeScript reports each of these. In JavaScript, the error classes throw a `TypeError` that shows the 1.0 form, and a removed function is `undefined` when called.

| 0.x | 1.0 |
| --- | --- |
| `new ApiError(message, 409)` | `new ApiError(message, { status: 409 })` |
| `new ApiError(message, 409, { errRes: { errors } })`, `new ValidationError(message, { errRes: { errors } })` | `new ApiError(message, { status: 409, errors })`, `new ValidationError(message, { errors })` |
| `super(message, 404)` in your own error classes | `super(message, { status: 404 })`, or import the built-in `NotFoundError`, `ForbiddenError`, `ConflictError` or `TooManyRequestsError` |
| `apiResponse.response(res)` | `apiResponse.send(res)` |
| `setCallback({ logger: { serverError } })` | `setResponseOptions({ onServerError: (error, req) => ... })` |
| `invalidValueApiResponse(res, key, message)`, `throwInvalidValueApiResponse(key, message)` | `throw new InvalidValueError(message, { key })` |
| `invalidApiResponse(res, errors)` | `throw new ValidationError('Validation failed', { errors })`, or `errorApiResponse(res, ...)` outside the handler |
| `unauthenticateApiResponse(res)` | `throw new UnauthenticatedUserError()`, or `errorApiResponse(res, new UnauthenticatedUserError())` outside the handler |
| `serverErrorApiResponse(res, error)` | `errorApiResponse(res, error)`, which also calls `mapError` and `onServerError` |
| `ApiResponseErrorsValue` | A plain object; see [Field errors from your own checks](#field-errors-from-your-own-checks) |
| `errorFormatter` (express-validator) | `formatWith(({ msg }) => [msg])` |
| `resourceRoute(router, controller)` | Register each route with `router.get(...)` and `apiHandler`, which can then take schemas |
| `.setError(message)` | `.setMessage(message)`. `error` is always the same as `message` on an error response |
| `.setServerError(error)` | `errorApiResponse(res, error)`, or throw it |
| `setErrorCodes(...)` from `@qnx/errors` | Removed; statuses are fixed. For a 422, throw `new ApiError(message, { status: 422, errors })` |
| `import response from '@qnx/response'` in an ESM project, which TypeScript allowed and Node rejected | Named imports |

### 3. Check behaviour that changed without an error

| 0.x | 1.0 | What to do |
| --- | --- | --- |
| A route that returned nothing continued to the next matching route, usually ending in a 404 | It sends `204 No Content` | Return the value to send. Middleware mounted with `app.use()` or `router.use()` still continues; middleware placed in a route before its handler must call `next()` |
| Unexpected errors sent `serverError` with the stack | Only `serverErrorMessage` is sent | Turn on `exposeServerError` while developing |
| `setErrorCodes({ ... : 200 })` sent every error with status 200 | Errors have their real status: 400, 401, 404, 500... | Update clients that only read the body to also accept these statuses. There is no option to send errors as 200 |
| A thrown `ServerError` wasn't passed to `onServerError` | Every 5xx is | Remove your own logging of `ServerError`s, or they're logged twice |
| `.setAdditional()` replaced the fields of an earlier call | It adds to them | |
| `.setErrors()` without `.setStatusCode()` sent 200 | It sends 400 | |
| Responses were sent with `res.send()` | They're sent with `res.json()`, and a 204 with `res.end()` | Give hand-written `res` fakes in unit tests `status`, `json` and `end`, or test through supertest |

### 4. Check what your clients read

Success bodies are unchanged, apart from the [field order](#-the-response-format). Error bodies gain fields:

| 0.x | 1.0 |
| --- | --- |
| Validation errors had `errors` and `error` (the first field error), without `message` | They also have `message`, the same first field error, and `errorCode: "validation_failed"` |
| Other errors with field errors, such as `new ApiError('Email taken.', { status: 409, errors })`, sent their first field error as `error` | `error` is always the same as `message`, here `Email taken.` |
| `UnauthenticatedUserError` always sent `Unauthenticated` | Its message is sent |
| Validation errors, unexpected 500s, body-parser errors and `ApiError`s without a `code` had no `errorCode` | Every error response has one: `validation_failed`, `server_error`, or one from the status text, such as `unprocessable_entity` for 422 |
| The default 500 message was "Internal Server Error" | "Something went wrong. Please try again.", the same as `ServerError`. Set `serverErrorMessage` to change it |
| `.setErrorCode()` on a success response sent `errorCode` | It is sent only from status 400, so `errorCode` always means an error |
| Error responses kept `Content-Type`, `Content-Disposition`, `ETag` and caching headers set by the handler | Those are removed, and `Cache-Control` becomes `no-store` |

### 5. Delete code you no longer need

| 0.x workaround | 1.0 |
| --- | --- |
| A wrapper around `asyncValidatorHandler` that hides unexpected errors or maps database errors | `setResponseOptions({ mapError, onServerError })`. Unexpected errors are hidden by default |
| Your own `NotFoundError`, `ForbiddenError`, `ConflictError`, `TooManyRequestsError` | Import them from `@qnx/errors`. Their `errorCode` is set by default |
| `schema.parse(req.body)` inside the handler | `apiHandler({ body: schema }, async (req) => ...)`. The old way still works |
| A route-not-found middleware calling `errorApiResponse` | `app.use(notFoundHandler)` |
| Your own error middleware for body-parser errors | `app.use(apiErrorHandler)` |
| The `zod` peer dependency | None: any Standard Schema library works |

### Other fixes

| 0.x | 1.0 |
| --- | --- |
| `.setAdditional({ data, message, ... })` filled a field you hadn't set | Throws a `TypeError`. Use `.setData()`, `.setMessage()` and the other methods |
| `.setStatusCode(1001)` failed when the response was sent | It throws a `RangeError` when called. Use 200-599 |
| `new ApiError(message, { status: 200 })` | Throws a `RangeError`: an `ApiError` status is from 400 to 599 |
| A function that called `next()` and then returned a value or threw also sent a response, racing the next handler | Nothing is sent after `next()`; a thrown error goes to `onServerError` |
| An error thrown after the response had started was dropped, and a half-sent response hung | It goes to `onServerError`, and an unfinished response is closed |
| A `mapError` or `onServerError` that threw was ignored silently | The mapper's error goes to `onServerError`; a failing logger's error and the original go to `console.error` |
| Invalid schemas and options failed on the first request | They throw a `TypeError` at startup |
| An app that loaded both the ESM and CommonJS builds had two sets of options, and a handler from one build sent an `ApiResponse` from the other as `{ data }` with a 200 | Options are shared, and the `ApiResponse` is sent as built |
| The order of fields in a body depended on which setter ran first | Always `data`, `message`, `error`, `errorCode`, `errors`, then your own fields |

See the [`@qnx/errors` migration table](https://github.com/yatendra121/qnx/tree/main/packages/errors#-migrating-from-0x) for the error class changes.

## 📘 API Reference

### `apiHandler(fn)` and `apiHandler(schemas, fn)`

Wraps an async route handler or middleware. Catches all thrown errors, formats responses, and removes the need for `res.json()` or try/catch.

```ts
apiHandler(async (req, res, next) => {
  // return data   → 200 { data }
  // return nothing → 204 in a route; next handler in app.use()/router.use()
  // throw an error → { message, error, errorCode, errors? } with its status
})

apiHandler({ body, query, params }, async (req) => {
  // runs only for a valid request; req.body, req.query and req.params are typed
})
```

Each schema is optional. A key other than `body`, `query` and `params`, or a value that is `undefined` or isn't a Standard Schema (such as zod before 3.24), throws a `TypeError` when the route is registered, instead of skipping validation or failing on every request. See [Validate the request](#validate-the-request), [what the handler does with your return value](#what-the-handler-does-with-your-return-value) and [how thrown errors become responses](#how-thrown-errors-become-responses).

`asyncValidatorHandler` is the old name of `apiHandler`. It's the same function, deprecated and kept so existing imports work.

### `createHandler({ context })`

Returns a handler that works like `apiHandler`, with the request's context as the second argument. See [Share a context between handlers](#share-a-context-between-handlers).

```ts
const handlerWithAuth = createHandler({ context: (req) => getAuth(req) })

handlerWithAuth((req, ctx, res, next) => ...)
handlerWithAuth({ body, query, params }, (req, ctx, res, next) => ...)
```

The order is `context`, validation, then your function. The types are exported too: `ContextHandler<Context>` is what `createHandler` returns, and `ContextExecuteFun<Req, Context>` is the function you pass to it.

### `setResponseOptions({ exposeServerError, onServerError, mapError, serverErrorMessage })`

Changes how errors are sent and logged. See [Show unexpected errors while developing](#show-unexpected-errors-while-developing), [Log unexpected errors](#log-unexpected-errors) and [Map database and other library errors](#map-database-and-other-library-errors). Only the options you pass are changed. An option of the wrong type, such as `onServerError: 'console'`, throws a `TypeError` and changes nothing.

### `notFoundHandler`

Express middleware that sends `404 { "message": "Route not found.", "error": "Route not found.", "errorCode": "not_found" }`. Register it after your routes and before `apiErrorHandler`. See [Global error handling](#global-error-handling).

### `apiErrorHandler`

Express error middleware that sends errors the same way `apiHandler` does. Register it after your routes with `app.use(apiErrorHandler)`. An error after the response has started goes to `onServerError`, and an unfinished response is closed. See [Global error handling](#global-error-handling).

### `initializeApiResponse()`

Creates a chainable response builder. Return the result from inside `apiHandler`. It's a shorthand for `ApiResponse.getInstance()` or `new ApiResponse()`. Pass a type to check what `setData` receives: `initializeApiResponse<User>().setData(user)`.

The body follows [the response format](#-the-response-format): fields you don't set are left out, and headers you set on `res` are kept. The status is the one you set with `.setStatusCode()`, or else with `res.status()`. Without either, it's 200, or 400 when there are field errors. A success status set with `res.status()` doesn't apply to field errors, so they aren't sent as a success by accident.

Outside `apiHandler`, send it yourself with `.send(res)`:

```ts
// 429 { "message": "Too many attempts.", "error": "Too many attempts.", "errorCode": "too_many_requests" }
initializeApiResponse().setStatusCode(429).setMessage('Too many attempts.').send(res)

// 400 { "message": "Email is already registered.", "error": "Email is already registered.", "errorCode": "validation_failed", "errors": { "email": ["Email is already registered."] } }
initializeApiResponse().setErrors({ email: 'Email is already registered.' }).send(res)
```

#### ✅ Success & Data

| Method                  | Description                          | Example                                        |
| ----------------------- | ------------------------------------ | ---------------------------------------------- |
| `.setData(data)`        | Sets the response data               | `.setData(user)`                               |
| `.setMessage(message)`  | Sets the message                     | `.setMessage('User created.')`                 |

#### ⚠️ Error Management

| Method                  | Description                          | Example                                        |
| ----------------------- | ------------------------------------ | ---------------------------------------------- |
| `.setErrors(errors)`    | Sets field errors: one message or a list per field. Sets the status to 400 unless you set one. An empty object counts as no field errors | `.setErrors({ email: 'Invalid format.' })`    |
| `.setErrorCode(code)`   | Sets the error code. Without it, a 400 with field errors gets `validation_failed`, and other error responses a code from the status text | `.setErrorCode('token_expired')`               |

#### 📦 Additional Meta

| Method                  | Description                          | Example                                        |
| ----------------------- | ------------------------------------ | ---------------------------------------------- |
| `.setStatusCode(code)`  | Sets the HTTP status code, an integer from 200 to 599; anything else throws a `RangeError` here. Defaults to the status set with `res.status()`, then 400 with field errors, then 200 | `.setStatusCode(201)`                          |
| `.setAdditional(data)`  | Adds top-level fields, such as pagination. Calling it again adds to the earlier fields. `data`, `message`, `error`, `errors` and `errorCode` throw a `TypeError`: use their own methods | `.setAdditional({ total: 42, page: 1 })`       |
| `.send(res)`            | Sends the response as JSON. You don't need it when returning from `apiHandler`. Does nothing if a response was already sent. The builder isn't changed, so it can be sent again | `.send(res)`                                   |

---

### Error Classes

Throw these inside `apiHandler` — the handler catches them and sends the formatted response automatically.

| Class | Use case |
| ----- | -------- |
| `BadRequestError(message?, options?)` | The request can't be used, but not because of one field — 400, `errorCode: "bad_request"` |
| `InvalidValueError(message, { key })` | Single field validation error — 400, `errorCode: "validation_failed"` |
| `ValidationError(message, { errors })` | Multiple field errors — 400, `errorCode: "validation_failed"` |
| `UnauthenticatedUserError(message?, options?)` | The user isn't signed in — responds `401 { message, error, errorCode: "unauthenticated" }` |
| `ForbiddenError(message?, options?)` | Signed in, but not allowed — 403, `errorCode: "forbidden"` |
| `NotFoundError(message?, options?)` | The resource doesn't exist — 404, `errorCode: "not_found"` |
| `ConflictError(message?, options?)` | Conflicts with existing data, such as a duplicate email — 409, `errorCode: "conflict"` |
| `TooManyRequestsError(message?, options?)` | Rate limited — 429, `errorCode: "too_many_requests"` |
| `ApiError(message, { status, ...options })` | Any other HTTP status — e.g. `throw new ApiError('This account is locked.', { status: 423 })` responds `423 { message, error, errorCode: "locked" }`. Extend it for your own errors |
| `ServerError(message?, options?)` | A 500 with a message that's safe to show — responds `500 { message, error, errorCode: "server_error" }`, with no stack trace, and is passed to `onServerError` |

`options` is `{ errors?, code?, cause? }` for every class.

All of these are imported from `@qnx/errors`. See [how thrown errors become responses](#how-thrown-errors-become-responses) for the exact bodies.

### `errorApiResponse(res, error)`

Sends the same response the handler would send for `error`, following [the same rules](#how-thrown-errors-become-responses), including `mapError` and `onServerError`. Use it only where throwing has no catcher, such as plain Express middleware. Inside `apiHandler`, throw instead. For an Express error handler, use [`apiErrorHandler`](#apierrorhandler).

```ts
import type { RequestHandler } from 'express'
import { errorApiResponse } from '@qnx/response'
import { ForbiddenError, UnauthenticatedUserError } from '@qnx/errors'


const requireRole = (role: 'admin' | 'member'): RequestHandler => (req, res, next) => {
  if (!req.auth) return errorApiResponse(res, new UnauthenticatedUserError())
  if (req.auth.role !== role) return errorApiResponse(res, new ForbiddenError())
  next()
}
```

---

## ⚡ Performance

The package adds well under a microsecond to a successful request: returning data or an `ApiResponse` costs about 0.5 µs, before Express writes it.

Most of the cost of an error response is the JavaScript engine collecting the error's stack trace, about 4 µs. That's worth paying for errors you throw, because the stack shows where they came from. For errors the package creates and answers itself, which nobody needs a stack for, it skips it:

- **Invalid requests:** your schemas run without stack traces. zod creates an error for every failed check, and its stack was most of the cost of rejecting a request. If a schema itself throws, such as a bug in a refinement, it runs again with stack traces so your logs get the full stack.
- **The `ValidationError` for an invalid request, and `notFoundHandler`'s 404:** created without a stack trace.

Run the benchmarks with `pnpm bench` in `packages/response` and `packages/errors`.

---

## 🤖 MCP Server

AI tools for this package are available via the [QNX MCP Server](https://qnx-mcp-server.vercel.app).

**Endpoint:** `https://qnx-mcp-server.vercel.app/mcp/response`

| Tool | Description |
| --- | --- |
| `get-response-docs` | Documentation for handler setup, success responses, validation errors, Zod, unauthenticated, and resource routes |
| `build-api-response` | Show HTTP status code, response body shape, and which @qnx/response function produces it |
| `transform-to-async-handler` | Before/after migration examples for callback, try/catch, promise chain, and next(err) patterns |

**Supported clients:** Claude Desktop · Claude Code · Cursor · Windsurf · Cline · Continue.dev · Codex CLI · ChatGPT Desktop

### HTTP (Streamable HTTP)

Connect directly to the hosted server — no installation required:

```json
{
  "mcpServers": {
    "qnx-response": {
      "url": "https://qnx-mcp-server.vercel.app/mcp/response"
    }
  }
}
```

### stdio (via npx)

Run the MCP server locally using `npx`. Use this if your client doesn't support HTTP transport or you prefer a local setup:

```json
{
  "mcpServers": {
    "qnx-response": {
      "command": "npx",
      "args": ["-y", "@qnx/mcp", "response"]
    }
  }
}
```

The `response` argument scopes the server to only load `@qnx/response` tools. Omit it to load all qnx tools.

## 🤝 Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.
Please make sure to update tests as appropriate.

## 📄 License

[MIT License](https://github.com/yatendra121/qnx/blob/main/LICENSE.md) © 2023-PRESENT [Yatendra Kushwaha](https://github.com/yatendra121)
