# @qnx/pino

A ready-to-use [pino](https://getpino.io) logger for Express APIs. One line per request, errors
with their stack and cause, a request id on every entry, and secrets redacted, with production
defaults and no setup beyond three lines.

It works on its own, and fits [`@qnx/response`](../response) and [`@qnx/errors`](../errors): an
unexpected error becomes one entry with the request it failed, and an `ApiError` is written with its
`status`, `code` and `cause`.

## Table of Contents

- [Features](#features)
- [Installation](#installation)
- [Quick start](#quick-start)
- [What it writes](#what-it-writes)
- [Logging errors](#logging-errors)
- [Request context](#request-context)
- [Redaction](#redaction)
- [Configuration](#configuration)
- [Outside a request](#outside-a-request)
- [Testing](#testing)
- [API reference](#api-reference)
- [Migrating from pino-http](#migrating-from-pino-http)
- [@qnx/pino or @qnx/winston](#qnxpino-or-qnxwinston)

## Features

- **Production defaults**: JSON lines to stdout, ISO timestamps and a level chosen from
  `NODE_ENV` or `LOG_LEVEL`. Readable colored lines in development, and silent in tests.
- **One entry per request**: `GET /orders/7 200 12ms`, at `info`, `warn` for a 4xx and `error` for a
  5xx, with a request id that is also sent back as `X-Request-Id`.
- **Errors in one place**: pass `logServerError` to `@qnx/response`, and a 500's error, stack and
  cause chain are written in that request's entry. No logging in handlers or error middleware.
- **Request context everywhere**: every entry logged while a request is handled has its
  `requestId`, `method` and `path`, even from services that never see `req`.
- **Safe by default**: passwords, tokens, secrets, API keys, authorization and cookies are written
  as `[Redacted]`. Headers, bodies and query strings aren't logged.
- **Just pino**: `createLogger` returns a plain pino `Logger`, so pino's API, options, transports
  and ecosystem work as documented.
- **ESM and CommonJS**, with TypeScript types. No dependency on `@qnx/response` or `@qnx/errors`.

## Installation

```bash
npm install @qnx/pino pino
npm install --save-dev pino-pretty
```

`pino-pretty` is optional. When it's installed, development output is readable lines instead of
JSON. Production doesn't need it.

## Quick start

Create the logger once, in its own module:

```ts
// src/logger.ts
import { createLogger } from '@qnx/pino'

export const logger = createLogger({ base: { service: 'orders-api' } })
```

Register the request logger before your routes, and hand unexpected errors to it:

```ts
// src/app.ts
import express from 'express'
import { apiErrorHandler, notFoundHandler, setResponseOptions } from '@qnx/response'
import { logServerError, requestLogger } from '@qnx/pino'
import { logger } from './logger'

setResponseOptions({ onServerError: logServerError })

const app = express()
app.get('/health', (req, res) => res.json({ ok: true })) // before requestLogger: not logged
app.use(requestLogger(logger))
app.use(express.json())
app.use('/api', routes)
app.use(notFoundHandler)
app.use(apiErrorHandler)
```

Log from anywhere with the same logger. The request is added for you:

```ts
// src/orders/orders.service.ts
import { logger } from '../logger'

export async function cancelOrder(id: number) {
  logger.info({ orderId: id }, 'Cancelling order')
  // ...
}
```

That's all the setup. Handlers throw `ApiError`s as usual, and nothing else logs errors.

## What it writes

In production (`NODE_ENV=production`), one JSON object per line:

```json
{"level":30,"time":"2026-12-03T18:29:47.370Z","service":"orders-api","requestId":"231be069-5df9-45e9-b9a1-27db223aeac5","method":"GET","path":"/orders/7","userId":42,"orderId":7,"msg":"Loading order"}
{"level":30,"time":"2026-12-03T18:29:47.372Z","service":"orders-api","requestId":"231be069-5df9-45e9-b9a1-27db223aeac5","method":"GET","path":"/orders/7","userId":42,"status":200,"durationMs":2,"msg":"GET /orders/7 200 2ms"}
{"level":40,"time":"2026-12-03T18:29:47.376Z","service":"orders-api","requestId":"0e83c8e5-fe71-4806-aee4-9c136eefd7b6","method":"GET","path":"/orders/0","userId":42,"status":404,"durationMs":1,"msg":"GET /orders/0 404 1ms"}
{"level":50,"time":"2026-12-03T18:29:47.377Z","service":"orders-api","requestId":"967ca5b2-0032-42f7-a377-cbeb73d2c7eb","method":"GET","path":"/orders/9","userId":42,"status":500,"durationMs":0,"err":{"type":"Error","message":"connect ECONNREFUSED 127.0.0.1:5432","stack":"Error: connect ECONNREFUSED 127.0.0.1:5432\n    at ...","cause":{"type":"Error","message":"socket closed","stack":"..."}},"msg":"GET /orders/9 500 0ms"}
```

In development, with `pino-pretty` installed:

```text
[18:29:47.370] INFO: Loading order {"service":"orders-api","requestId":"231be069-…","method":"GET","path":"/orders/7","userId":42,"orderId":7}
[18:29:47.372] INFO: GET /orders/7 200 2ms {"service":"orders-api","requestId":"231be069-…","status":200,"durationMs":2}
[18:29:47.377] ERROR: GET /orders/9 500 0ms {"service":"orders-api","requestId":"967ca5b2-…","status":500,"durationMs":0}
    err: {
      "type": "Error",
      "message": "connect ECONNREFUSED 127.0.0.1:5432",
      "stack":
          Error: connect ECONNREFUSED 127.0.0.1:5432
              at ...
```

The query string (`?token=…`) is never part of `path`.

## Logging errors

**Unexpected errors** are handled by `@qnx/response`: it sends the 500 and calls `onServerError`.
With `logServerError` there, the error is written in the request's entry, so a failed request is
one `error` entry with its status, duration, stack and `cause` chain. Don't log them again in
handlers or error middleware.

**Expected errors**, such as a `NotFoundError` or a `ValidationError`, are part of the API, not
failures: the request's entry is a `warn` with the status, and no stack is written.

**Errors you handle yourself** are logged with pino's usual forms. Both `err` and `error` keys are
serialized, with the message, stack, own fields and cause:

```ts
try {
  await sendReceipt(order)
} catch (err) {
  // The order still succeeds, so log it and carry on.
  logger.warn({ err, orderId: order.id }, 'Could not send the receipt')
}
```

An `ApiError` from `@qnx/errors` is written with its `status`, `code`, field `errors` and `cause`:

```json
"err":{"type":"ConflictError","message":"Order is locked.","stack":"...","name":"ConflictError","status":409,"code":"order_locked","cause":{"type":"Error","message":"lock timeout","stack":"..."}}
```

Pass the error as the first argument or under `err`. pino ignores an error passed after the message,
as in `logger.error('Failed', err)`.

## Request context

`requestLogger` starts a context for each request. Every entry logged while the request is handled
gets its fields, through promises, timers and other async work:

| Field       | Value                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| `requestId` | The client's `X-Request-Id` header if it's valid, otherwise a new UUID |
| `method`    | `GET`, `POST`, …                                                       |
| `path`      | The URL without its query string, such as `/orders/7`                  |

Add your own, for example after authentication. Later entries of the request, including its request
entry, have them:

```ts
import { addLogContext } from '@qnx/pino'

export const authenticate: RequestHandler = (req, res, next) => {
  const user = verifyToken(req)
  addLogContext({ userId: user.id, storeId: user.storeId })
  next()
}
```

An entry's own fields win over the context's.

## Redaction

The values of these keys are written as `[Redacted]`, at the top level and one level down (such as
`body.password`): `password`, `token`, `accessToken`, `refreshToken`, `secret`, `apiKey`,
`authorization` and `cookie`.

```ts
logger.info({ body: req.body }, 'Login attempt')
// {"body":{"email":"ann@example.com","password":"[Redacted]"},"msg":"Login attempt"}
```

pino's own [`redact`](https://getpino.io/#/docs/redaction) option replaces these paths:

```ts
createLogger({ redact: ['password', '*.password', 'customer.phone'] })
```

Redaction is a safety net. Logging a whole request body or user record is still best avoided.

## Configuration

`createLogger(options?, destination?)` takes every [pino option](https://getpino.io/#/docs/api?id=options).
Each one overrides the default:

| Option        | Default                                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `level`       | `LOG_LEVEL`; otherwise `silent` when `NODE_ENV=test`, `info` in production, `debug`                      |
| `timestamp`   | ISO time: `"time":"2026-12-03T18:29:47.370Z"`                                                            |
| `serializers` | `err` and `error` with stack and cause chain. Yours are added                                            |
| `mixin`       | The request context. Yours is added, and its fields win                                                  |
| `redact`      | The keys in [Redaction](#redaction)                                                                      |
| `pretty`      | `true` outside production and tests when `pino-pretty` is installed                                      |

`pretty` is ignored when you pass a `transport` or a `destination`. To send logs elsewhere, use
pino's transports:

```ts
createLogger({
  transport: {
    target: 'pino/file',
    options: { destination: '/var/log/orders-api.log', mkdir: true }
  }
})
```

## Outside a request

Queue jobs, cron tasks and scripts get the same context with `withLogContext`:

```ts
import { withLogContext } from '@qnx/pino'

queue.process('send-invoice', (job) =>
  withLogContext({ jobId: job.id, queue: 'send-invoice' }, () => sendInvoice(job.data))
)
```

pino buffers its output and flushes it when the process exits, so an entry written just before
`process.exit` isn't lost. To log crashes, add handlers next to your server's startup:

```ts
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection')
})
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception')
  process.exit(1)
})
```

## Testing

Under `NODE_ENV=test`, which Vitest and Jest set, the level defaults to `silent`. Set `LOG_LEVEL`
to see logs while debugging a test. To assert on entries, pass a destination:

```ts
const lines: string[] = []
const logger = createLogger({ level: 'debug' }, { write: (line) => void lines.push(line) })
```

## API reference

| Export                            | Description                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `createLogger(options?, dest?)`   | A pino `Logger` with the defaults above                                         |
| `requestLogger(logger)`           | Express middleware: request id, context and one entry per request               |
| `logServerError(error, req?)`     | An `onServerError` for `@qnx/response`. Writes the error in the request's entry |
| `withLogContext(fields, fn)`      | Runs `fn` with `fields` added to its entries. Returns what `fn` returns         |
| `addLogContext(fields)`           | Adds fields to the current context. Does nothing outside one                    |

Types: `Logger`, `LoggerOptions`, `LogContext`.

`logServerError` writes with the logger `requestLogger` was given. For an error outside a request it
uses the last logger `createLogger` made.

## Migrating from pino-http

`requestLogger` replaces `pino-http` and the code around it:

```diff
-import { pinoHttp } from 'pino-http'
+import { logServerError, requestLogger } from '@qnx/pino'

-setCallback({ logger: { serverError: (error) => logger.error({ err: error }, 'API server error') } })
+setResponseOptions({ onServerError: logServerError })

-app.use(pinoHttp({ logger, genReqId: ..., customLogLevel: ..., autoLogging: { ignore: ... } }))
-app.use((req, res, next) => { res.setHeader('X-Request-Id', String(req.id)); next() })
+app.use(requestLogger(logger)) // register health checks before it
```

- `req.log.info(...)` becomes `logger.info(...)`: the request's fields are added by the context.
- `req.id` becomes `res.getHeader('X-Request-Id')`.
- Error middleware and handler wrappers that log a 500 before rethrowing can drop the log line.
- pino-http's `req` and `res` objects, with their headers, aren't logged. Add what you need with
  `addLogContext`.

## @qnx/pino or @qnx/winston

Use `@qnx/pino` for new projects. It is faster, its output is the JSON most log platforms expect,
and redaction is on by default. `@qnx/winston` keeps working for projects that use it.

## Contributing

Contributions are welcome. See the [repository](https://github.com/yatendra121/qnx) for how to set
up the workspace and run the tests: `nx run-many -t lint typecheck test build test-package -p pino`.

## License

MIT
