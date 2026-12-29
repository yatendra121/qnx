# @qnx/errors

`@qnx/errors` gives you an error class for each common HTTP failure (400, 401, 403, 404, 409, 429, 500), each with a status, field errors and a code a client can rely on.

> 🤖 MCP Server: `https://qnx-mcp-server.vercel.app/mcp/errors`

---

## 📑 Table of Contents

- [Features](#-features)
- [Installation](#-installation)
- [Quick start](#-quick-start)
- [Usage](#-usage)
  - [InvalidValueError](#invalidvalueerror)
  - [ValidationError](#validationerror)
  - [FieldErrorCollection](#fielderrorcollection)
  - [BadRequestError](#badrequesterror)
  - [UnauthenticatedUserError](#unauthenticatedusererror)
  - [ForbiddenError, NotFoundError, ConflictError, TooManyRequestsError](#forbiddenerror-notfounderror-conflicterror-toomanyrequestserror)
  - [ServerError](#servererror)
  - [ApiError](#apierror)
  - [Custom error classes](#custom-error-classes)
  - [Handling errors](#handling-errors)
  - [Using with @qnx/response](#using-with-qnxresponse)
  - [Using with plain Express](#using-with-plain-express)
- [Error Class Reference](#-error-class-reference)
- [Migrating from 0.x](#-migrating-from-0x)
- [MCP Server](#-mcp-server)
- [Contributing](#-contributing)
- [License](#-license)

## ✨ Features

| Feature | Description |
| ------- | ----------- |
| 🎯 **Typed errors** | Each scenario has its own class — no guessing what went wrong |
| 📦 **Consistent API** | Every constructor takes `(message, options)`, and every error has `status`, `errors` and `code` |
| 📝 **Collects field errors** | [`FieldErrorCollection`](#fielderrorcollection) gathers the errors of several checks, so the client gets them all at once |
| 🔗 **Keeps the cause** | Pass the original error as `cause` for your logs; it is never sent to clients |
| 🔗 **Works with `@qnx/response`** | [Optional](#using-with-qnxresponse): it turns these errors into HTTP responses for you |

## 📦 Installation

```bash
npm install @qnx/errors

# yarn
yarn add @qnx/errors

# pnpm
pnpm add @qnx/errors
```

The package has no dependencies. It works with ESM (`import { NotFoundError } from '@qnx/errors'`) and CommonJS (`require('@qnx/errors')`) on Node.js 18 or later, with type declarations for each. Neither build has a default export, so use named imports.

---

## 🚀 Quick start

Throw an error where you find the problem, usually in a service or route. The error carries everything a response needs: the status, a message the client can show, a `code` to switch on, and field errors.

```ts
import { ConflictError, NotFoundError } from '@qnx/errors'

export async function createUser(input: { name: string; email: string }) {
  if (await db.users.exists({ email: input.email })) {
    throw new ConflictError('This email is already registered.', {
      errors: { email: 'This email is already registered.' }
    })
  }
  return db.users.insert(input)
}

export async function getUser(id: number) {
  const user = await db.users.find(id)
  if (!user) throw new NotFoundError('User not found.')
  return user
}
```

Then turn the errors into responses in one place:

- With [`@qnx/response`](#using-with-qnxresponse), routes need no try/catch, and every error response has the same shape.
- [With plain Express](#using-with-plain-express), write one error handler that reads `status`, `message`, `code` and `errors`.

---

## 💡 Usage

Every constructor takes the message first and an options object second. Every class accepts the same options, `{ errors?, code?, cause? }`, and every error has the same three properties.

Field errors take one message or a list per field, and are always read back as lists: `{ errors: { email: 'Taken.' } }` gives `error.errors` `{ email: ['Taken.'] }`.

| Property | Type | Description |
| -------- | ---- | ----------- |
| `status` | `number` | The HTTP status |
| `errors` | `ApiResponseErrors \| undefined` | Field errors, such as `{ email: ['Email is required.'] }`. `undefined` when there are none, never `{}` |
| `code` | `string \| undefined` | A machine-readable code for clients, sent as `errorCode` by `@qnx/response` |

### `InvalidValueError`

Use when a single field is invalid, for a check a schema can't do, such as a password compared with the database. Pass the field name as `key`, and the message becomes that field's error.

```ts
import { InvalidValueError } from '@qnx/errors'

if (!(await users.checkPassword(userId, currentPassword))) {
  throw new InvalidValueError('Current password is incorrect.', { key: 'currentPassword' })
}

const error = new InvalidValueError('Current password is incorrect.', { key: 'currentPassword' })
error.status // 400
error.code   // 'validation_failed'
error.errors // { currentPassword: ['Current password is incorrect.'] }
```

---

### `ValidationError`

Use when multiple fields fail validation. Pass the field errors as `errors`. To collect them one check at a time, use a [`FieldErrorCollection`](#fielderrorcollection). In the response, `message` is the first field error; the error's own message is sent only when `errors` is empty.

```ts
import { ValidationError } from '@qnx/errors'

const error = new ValidationError('Validation failed', {
  errors: {
    email: 'Email is required.',
    password: ['Use at least 8 characters.', 'Include a number.']
  }
})

error.status // 400
error.errors // { email: [...], password: [...] }
```

Each field needs one message or a list of messages. TypeScript reports any other structure, such as `{ address: { city: 'Required.' } }` or `{ email: [{ message: 'Bad.' }] }`. In JavaScript, or for an `any` value such as another API's errors, creating the error throws a `TypeError`, so clients always get the same structure. A field that is `undefined`, `null` or an empty list is left out, and a message that repeats on a field is kept once.

---

### `FieldErrorCollection`

Collects field errors one check at a time, so the client gets all of them in one response. Pass it as `errors` to any error class:

```ts
import { FieldErrorCollection, ValidationError } from '@qnx/errors'

const errors = new FieldErrorCollection()
if (!email) errors.addError('email', 'Email is required.')
if (password.length < 8) errors.addError('password', 'Use at least 8 characters.')
if (!/\d/.test(password)) errors.addError('password', 'Include a number.')

// Ask the database only about an email that can be valid.
if (!errors.hasErrors('email') && (await users.exists({ email }))) {
  errors.addError('email', 'Email is taken.')
}

if (errors.hasErrors()) throw new ValidationError('Validation failed', { errors })
```

| Method | Description |
| ------ | ----------- |
| `addError(field, message)` | Adds a message to a field. One the field already has isn't added again |
| `addErrors(errors)` | Adds the errors of several fields, such as `{ email: 'Required.', name: ['Too short.'] }`, or of another collection |
| `hasErrors(field?)` | Whether there are errors, or errors for one field |
| `clear()` | Removes all errors |
| `toJSON()` | The errors as a plain object, such as `{ email: ['Email is required.'] }`. `JSON.stringify` and `res.json` use it too |

`addError`, `addErrors` and `clear` return the collection, so you can chain them. Any field name works, also one that comes from the request.

The collection holds only the messages of each field. The status, `code` and `cause` belong to the error you throw, and the error keeps its own copy of the messages, so clearing the collection later doesn't change it.

When you know the errors at once, a plain object is simpler: `{ errors: { email: 'Email is taken.' } }`.

---

### `BadRequestError`

Use when the request is invalid in a way that isn't about one field, such as a body that can't be read. For field errors, use `InvalidValueError` or `ValidationError`.

```ts
import { BadRequestError } from '@qnx/errors'

throw new BadRequestError('The request body could not be read.')

new BadRequestError().status  // 400
new BadRequestError().code    // 'bad_request'
new BadRequestError().message // 'The request is invalid.'
```

---

### `UnauthenticatedUserError`

Use when a request is missing authentication or the token is invalid. The message defaults to `'Unauthenticated'`, and `code` to `'unauthenticated'`.

```ts
import { UnauthenticatedUserError } from '@qnx/errors'

const error = new UnauthenticatedUserError('Session expired.')

error.status // 401
error.code   // 'unauthenticated'

new UnauthenticatedUserError().message // 'Unauthenticated'
new UnauthenticatedUserError('Token expired.', { code: 'token_expired' }).code // 'token_expired'
```

---

### `ForbiddenError`, `NotFoundError`, `ConflictError`, `TooManyRequestsError`

The common HTTP errors. Each has a default message and a `code`, so `new NotFoundError()` is enough:

```ts
import { ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError } from '@qnx/errors'

if (!user) throw new NotFoundError('User not found.')
if (user.id === currentUser.id) throw new ForbiddenError('You cannot delete yourself.')
throw new ConflictError('This email is already registered.', { errors: { email: 'This email is already registered.' } })
throw new TooManyRequestsError()

new NotFoundError().status // 404
new NotFoundError().code   // 'not_found'
```

| Class | Status | Default message | `code` |
| ----- | ------ | --------------- | ------ |
| `ForbiddenError` | 403 | You do not have permission to do this. | `forbidden` |
| `NotFoundError` | 404 | Resource not found. | `not_found` |
| `ConflictError` | 409 | This conflicts with existing data. | `conflict` |
| `TooManyRequestsError` | 429 | Too many requests. Please try again later. | `too_many_requests` |

They take `(message?, { errors?, code?, cause? })`.

Every built-in class sets a default `code`, so clients can always switch on `errorCode`: `BadRequestError` uses `bad_request`, `ValidationError` and `InvalidValueError` use `validation_failed`, `UnauthenticatedUserError` uses `unauthenticated`, and `ServerError` uses `server_error`.

---

### `ServerError`

Use for failures that the user cannot fix, such as a third-party API being unreachable, with a message that is safe to show. The message defaults to `'Something went wrong. Please try again.'`, and `code` to `'server_error'`. `@qnx/response` still reports it to your `onServerError` logger, like any 500.

```ts
import { ServerError } from '@qnx/errors'

const error = new ServerError('Report generation failed.', { cause: providerError })

error.status // 500
error.cause  // providerError, for your logs
```

---

### `ApiError`

The base class. Use it when none of the above fit and you need another status. `status` is required and must be an error status, an integer from 400 to 599; anything else throws a `RangeError` where you create the error, instead of failing later when the response is sent. `errors`, `code` and `cause` are optional.

```ts
import { ApiError } from '@qnx/errors'

const error = new ApiError('Payment declined.', {
  status: 402,
  errors: { card: ['Insufficient funds.'] }
})

error.status // 402
error.errors // { card: ['Insufficient funds.'] }

new ApiError('This account is locked.', { status: 423, code: 'account_locked' }).code // 'account_locked'
```

---

### Custom error classes

For an error you throw in several places, extend `ApiError` once. Keep your classes in one file, and take `message` and `options` like the built-in classes, so callers can still change the message or pass `errors` and `cause`:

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

new PaymentRequiredError().status // 402
new PaymentRequiredError().code   // 'payment_required'
new PaymentRequiredError().name   // 'PaymentRequiredError'
new PaymentRequiredError() instanceof ApiError // true
```

The class name becomes `name`, so you don't need to set it.

A bundler that minifies class names changes this name too, so set `this.name` yourself if you need it in minified code.

---

### Handling errors

The classes are ordinary `Error` subclasses, so you can check them with `instanceof`. Check the most specific class first, because they all extend `ApiError`.

`instanceof` also matches an error created by another copy of this package, for example when an app loads both its ESM and CJS builds, so `@qnx/response` never mistakes your `NotFoundError` for an unexpected 500.

```ts
import { ApiError, ValidationError } from '@qnx/errors'

try {
  await saveUser(input)
} catch (err) {
  if (err instanceof ValidationError) {
    console.error('Invalid fields:', err.errors)
  } else if (err instanceof ApiError) {
    console.error(`Failed with ${err.status}: ${err.message}`)
  } else {
    throw err
  }
}
```

---

### Using with `@qnx/response`

[`@qnx/response`](https://github.com/yatendra121/qnx/tree/main/packages/response) sends these errors for you. Throw them inside `apiHandler`, and register its two middlewares once:

```ts
import express from 'express'
import { apiErrorHandler, apiHandler, notFoundHandler } from '@qnx/response'
import { getUser } from './services/users'

const app = express()
app.use(express.json())

app.get('/users/:id', apiHandler(async (req) => {
  return getUser(Number(req.params.id)) // NotFoundError → 404, no try/catch
}))

app.use(notFoundHandler)
app.use(apiErrorHandler)
```

```json
{ "message": "User not found.", "error": "User not found.", "errorCode": "not_found" }
```

Field errors are sent as `errors`, and `code` as `errorCode`:

```json
{
  "message": "This email is already registered.",
  "error": "This email is already registered.",
  "errorCode": "conflict",
  "errors": { "email": ["This email is already registered."] }
}
```

See [how thrown errors become responses](https://github.com/yatendra121/qnx/tree/main/packages/response#how-thrown-errors-become-responses) for every class.

### Using with plain Express

Without `@qnx/response`, write one error middleware and register it after your routes. Send the error's fields for an `ApiError`, the message of Express's own 4xx errors, and a generic 500 for anything else, so a database message never reaches the client:

```ts
import type { ErrorRequestHandler } from 'express'
import { ApiError } from '@qnx/errors'

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err)
  if (err instanceof ApiError) {
    return res.status(err.status).json({ message: err.message, errorCode: err.code, errors: err.errors })
  }
  // Express's own 4xx errors, such as malformed JSON. `expose` says that the message is safe to show.
  if (err.expose) return res.status(err.status).json({ message: err.message, errorCode: 'bad_request' })
  console.error(err) // your logger
  res.status(500).json({ message: 'Something went wrong. Please try again.', errorCode: 'server_error' })
}

app.get('/users/:id', async (req, res) => {
  res.json({ data: await getUser(Number(req.params.id)) })
})

app.use(errorHandler)
```

```json
{ "message": "User not found.", "errorCode": "not_found" }
```

Express 5 passes an error thrown in an `async` route to the error middleware. Express 4 doesn't: the rejected promise is unhandled, and Node stops the process. On Express 4, pass the error on yourself, or use `@qnx/response`, which does it for you:

```ts
// Express 4
app.get('/users/:id', async (req, res, next) => {
  try {
    res.json({ data: await getUser(Number(req.params.id)) })
  } catch (err) {
    next(err)
  }
})
```

---

## 📘 Error Class Reference

| Class | Constructor | Status | Use When |
| ----- | ----------- | ------ | -------- |
| `BadRequestError` | `(message?, options?)` | 400 | The request is invalid, but not one field |
| `InvalidValueError` | `(message, { key, code?, cause? })` | 400 | A single field is invalid |
| `ValidationError` | `(message, { errors, code?, cause? })` | 400 | Multiple fields fail validation |
| `UnauthenticatedUserError` | `(message?, options?)` | 401 | Auth token missing or invalid |
| `ForbiddenError` | `(message?, options?)` | 403 | Signed in, but not allowed |
| `NotFoundError` | `(message?, options?)` | 404 | The resource doesn't exist |
| `ConflictError` | `(message?, options?)` | 409 | Conflicts with existing data, such as a duplicate email |
| `TooManyRequestsError` | `(message?, options?)` | 429 | Rate limited |
| `ServerError` | `(message?, options?)` | 500 | Internal failure the user can't fix |
| `ApiError` | `(message, { status, errors?, code?, cause? })` | `status` | Any other status, and the base for your own classes |

`options` is `{ errors?, code?, cause? }`. The statuses are fixed; for another status, use `ApiError` or your own subclass.

### Inheritance

Every class extends `ApiError`, so `err instanceof ApiError` matches all of them:

```text
Error
└── ApiError
    ├── BadRequestError
    ├── ValidationError
    │   └── InvalidValueError
    ├── UnauthenticatedUserError
    ├── ForbiddenError
    ├── NotFoundError
    ├── ConflictError
    ├── TooManyRequestsError
    └── ServerError
```

### Properties available on all classes

| Property | Type | Description |
| -------- | ---- | ----------- |
| `.message` | `string` | The error message (from `Error`) |
| `.name` | `string` | The class name, such as `'ValidationError'`. This package's classes set it as a string, so it survives minification. Your own subclasses get their class name |
| `.stack` | `string \| undefined` | The stack trace (from `Error`) |
| `.status` | `number` | The HTTP status, from 400 to 599 |
| `.errors` | `ApiResponseErrors \| undefined` | Field errors, always a list per field. `undefined` when there are none |
| `.code` | `string \| undefined` | Sent as `errorCode` |
| `.cause` | `unknown` | The `cause` option. Like `Error`'s own, it exists only when given |

- `JSON.stringify(error)` and `res.json(error)` send `{ name, message, status, code, errors }`, through `toJSON()`. The `stack` and `cause` are left out, so they never reach a client; log them separately. Your own subclass's fields are left out too: to send one, override `toJSON()` and return `{ ...super.toJSON(), retryAfter: this.retryAfter }`.
- Logs and stack traces show the class name, such as `NotFoundError: Resource not found.`. The package isn't minified, so your bundler decides whether class names are kept.

### Types

```ts
import type { ApiErrorJSON, ApiErrorOptions, ApiResponseErrors, FieldErrors } from '@qnx/errors'

// Field errors as you pass them: one message or a list per field
type FieldErrors = Record<string, string | string[]>

// Field errors as they are read back and sent: always a list per field
type ApiResponseErrors = Record<string, string[]>

// The options every error class shares. ApiError also takes `status`.
interface ApiErrorOptions {
  errors?: FieldErrors | FieldErrorCollection
  code?: string // sent as `errorCode`
  cause?: unknown // kept for logs, never sent
}

// What toJSON() returns
interface ApiErrorJSON {
  name: string
  message: string
  status: number
  code?: string
  errors?: ApiResponseErrors
}
```

Each class with a fixed status has it as a literal type, and `instanceof` narrows to the class, your own subclasses included:

```ts
if (err instanceof NotFoundError) err.status // type 404
if (err instanceof ApiError) err.status      // type number
```

---

## 🔄 Migrating from 0.x

1.0.0 makes every constructor take `(message, options)`, gives every error the same `status`, `errors` and `code` properties, and fixes each class's status.

| 0.x | 1.0.0 |
| --- | ----- |
| `new ApiError(message, 404)` | `new ApiError(message, { status: 404 })` |
| `new ApiError(message, 409, { errRes: { errors } })` | `new ApiError(message, { status: 409, errors })` |
| `new ValidationError(message, { errRes: { errors } })` | `new ValidationError(message, { errors })` |
| `super(message, 404)` in your own classes | `super(message, { status: 404 })` |
| `error.getCode()`, `error.errorCode` | `error.status` |
| `error.getErrorResponse()?.errors`, `error.errorResponse` | `error.errors` |
| `ApiResponseErrorsValue.getInstance()` | `new FieldErrorCollection()`, with the same `addError(key, message)` and `hasErrors()`. See [FieldErrorCollection](#fielderrorcollection) |
| `.setError(key, message)` on it, which replaced every error | `.clear().addError(key, message)` |
| `.getErrors()` and `{ errRes: errors.getErrorResponse() }` | `.toJSON()` and `{ errors }` |
| `setErrorCodes({ VALIDATION_ERROR_CODE: 422 })` | Removed: statuses are fixed. For a 422, extend `ApiError`: `super(message, { status: 422, errors })`. Requests that fail an `apiHandler` schema always get a 400 |
| `errorCodes`, the `ErrorCodes` type | Removed |
| `new ServerError(message)` | Unchanged, and the message is now optional |
| The `ErrorResponse` type | `{ errors?: ApiResponseErrors }`, or use `ApiResponseErrors` directly |
| `this.name = 'PaymentRequiredError'` in your own classes | Not needed: the class name is used |
| `new ApiError(message, 400)` for a request that can't be read | `new BadRequestError(message)` |
| `new ApiError(message, 200)` or another status below 400 | Throws a `RangeError`: an `ApiError` status is from 400 to 599 |
| Field errors of any structure were sent as they were | Creating the error throws a `TypeError` unless each field has a message or a list of messages. A field that is `undefined`, `null` or an empty list is left out, and a repeated message is kept once |
| `JSON.stringify(error)` gave `{ errorCode, errorResponse, name }` and the fields of your own classes | It gives `{ name, message, status, code, errors }`. To add a field, override `toJSON()` |
| Your own `NotFoundError`, `ForbiddenError`, `ConflictError` or `TooManyRequestsError` | Import them from this package. They set `code`, so responses also have `errorCode` |
| TypeScript allowed `import errors from '@qnx/errors'` in ESM projects, which failed in Node | The ESM build has its own declarations, so TypeScript reports it. Use named imports |

TypeScript reports these, except where the error is `any`, as `err` is in an Express error middleware. Search your code for `getCode`, `getErrorResponse`, `errorResponse` and `errorCode` there: `err.errorCode` is now `undefined`, without an error.

In JavaScript, where nothing checks the types, the 0.x constructor forms throw a `TypeError` that shows the 1.0 form: a status number as the second argument, missing options, and `errRes`. Without it, `errRes` would drop the field errors silently.

If you used `setErrorCodes` to send errors with status 200, clients now get the real status (400, 401, 500...). There is no option to keep 200, so update clients that only read the body before upgrading.

`InvalidValueError`, `UnauthenticatedUserError` and `ServerError` keep their constructors, with optional `{ errors, code, cause }` added (`InvalidValueError` builds `errors` from `key`).

---

## 🤖 MCP Server

AI tools for this package are available via the [QNX MCP Server](https://qnx-mcp-server.vercel.app).

**Endpoint:** `https://qnx-mcp-server.vercel.app/mcp/errors`

| Tool | Description |
| ---- | ----------- |
| `get-error-class-docs` | Constructor signature, methods, examples, and when to use each error class |
| `build-api-error` | Instantiate an error class with real values — preview its status, errors, code and HTTP response |

**Supported clients:** Claude Desktop · Claude Code · Cursor · Windsurf · Cline · Continue.dev · Codex CLI · ChatGPT Desktop

### HTTP (Streamable HTTP)

```json
{
  "mcpServers": {
    "qnx-errors": {
      "url": "https://qnx-mcp-server.vercel.app/mcp/errors"
    }
  }
}
```

### stdio (via npx)

```json
{
  "mcpServers": {
    "qnx-errors": {
      "command": "npx",
      "args": ["-y", "@qnx/mcp", "errors"]
    }
  }
}
```

---

## 🤝 Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.
Please make sure to update tests as appropriate.

## 📄 License

[MIT License](https://github.com/yatendra121/qnx/blob/main/LICENSE.md) © 2023-PRESENT [Yatendra Kushwaha](https://github.com/yatendra121)
