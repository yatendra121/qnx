# @qnx/winston

`@qnx/winston` is a ready-to-use [winston](https://www.npmjs.com/package/winston) logger for Node APIs. Import `logger` and log: it writes readable lines while you develop and JSON lines in production, keeps every Error's message, stack and cause, and adds the request id to everything logged during a request. With [`@qnx/response`](https://www.npmjs.com/package/@qnx/response), each request is one log entry, including the stack of a 500.

> 🤖 MCP Server: `https://qnx-mcp-server.vercel.app/mcp/winston`

---

## 📑 Table of Contents

- [Features](#-features)
- [Installation](#-installation)
- [Quick start](#-quick-start)
- [What it writes](#-what-it-writes)
- [Usage](#-usage)
  - [Logging errors](#logging-errors)
  - [Request logging](#request-logging)
  - [Context outside requests](#context-outside-requests)
  - [Configuration](#configuration)
  - [Log files](#log-files)
  - [Uncaught exceptions](#uncaught-exceptions)
  - [Child loggers](#child-loggers)
- [API Reference](#-api-reference)
- [Migrating from 0.x](#-migrating-from-0x)
- [MCP Server](#-mcp-server)
- [Contributing](#-contributing)
- [License](#-license)

---

## ✨ Features

- ✅ **No setup:** import `logger` and log. Importing it creates no files and changes nothing in the process.
- 🧯 **Errors are never lost:** `logger.error('message', err)`, `logger.error(err)` and `{ error: err }` all write the error's message, stack, own fields (such as an `ApiError`'s `status` and `code`) and `cause` chain.
- 🔗 **Request context:** `requestLogger` gives each request an id, adds it to every entry logged while handling the request, even in services that never see `req`, and writes one entry per request with its status and duration.
- 🧩 **Works with `@qnx/response`:** `setResponseOptions({ onServerError: logServerError })` puts a 500's stack in its request's entry.
- 🏭 **Production defaults:** JSON lines on stdout for your log collector, `info` and above, and the level can be changed with `LOG_LEVEL` without a deploy.
- 📁 **Optional daily files**, rotated, compressed and deleted after 14 days.
- 🟦 Fully typed, for ESM and CommonJS.

---

## 📦 Installation

```bash
# npm
npm install @qnx/winston winston winston-daily-rotate-file

# yarn
yarn add @qnx/winston winston winston-daily-rotate-file

# pnpm
pnpm add @qnx/winston winston winston-daily-rotate-file
```

`winston` and `winston-daily-rotate-file` are peer dependencies. Node 18 or later is required.

---

## 🚀 Quick start

Anywhere in your code:

```ts
import { logger } from '@qnx/winston'

logger.info('Order placed', { orderId: order.id })
logger.error('Payment failed', err, { orderId: order.id })
```

In an Express API, add two lines to your app setup:

```ts
import express from 'express'
import { apiErrorHandler, notFoundHandler, setResponseOptions } from '@qnx/response'
import { logServerError, requestLogger } from '@qnx/winston'

// Unexpected errors are logged with their request, instead of with console.error.
setResponseOptions({ onServerError: logServerError })

const app = express()
app.use(requestLogger) // first, so every request is logged and has an id
app.use(express.json())
app.use('/users', usersRouter)
app.use(notFoundHandler)
app.use(apiErrorHandler)
```

Your handlers and services need no logging code for failed requests: a 4xx is logged as a warning with its status, and a 500 as an error with its stack.

---

## 📝 What it writes

With `NODE_ENV=production`, each entry is one JSON line, ready for a log collector such as CloudWatch, Datadog, Loki or `docker logs`. For `GET /users/7` with a handler that logs `Loading user`:

```json
{"level":"info","message":"Loading user","method":"GET","path":"/users/7","requestId":"0625aa47-4392-468b-acd0-447bcbb63535","timestamp":"2026-12-03T18:14:45.461Z"}
{"durationMs":3,"level":"info","message":"GET /users/7 200 3ms","method":"GET","path":"/users/7","requestId":"0625aa47-4392-468b-acd0-447bcbb63535","status":200,"timestamp":"2026-12-03T18:14:45.464Z"}
```

A request that fails with a database error is one entry, with the error and its cause (stacks shortened here):

```json
{"durationMs":4,"error":{"cause":{"code":"ECONNREFUSED","message":"connect ECONNREFUSED 127.0.0.1:5432","name":"Error","stack":"Error: connect ECONNREFUSED 127.0.0.1:5432\n    at ..."},"message":"Failed query: insert into \"orders\"","name":"Error","stack":"Error: Failed query: insert into \"orders\"\n    at ..."},"level":"error","message":"POST /orders 500 4ms","method":"POST","path":"/orders","requestId":"2e7a76d9-ac00-40aa-9349-473a892cbb33","status":500,"timestamp":"2026-12-03T18:14:45.471Z"}
```

Otherwise, entries are readable lines, followed by the stack and its causes:

```text
23:44:45.528 info GET /users/7 200 1ms { requestId: '75a044aa-…', method: 'GET', path: '/users/7', status: 200, durationMs: 1 }
23:44:45.529 warn GET /users/0 404 0ms { requestId: 'ec84dba5-…', method: 'GET', path: '/users/0', status: 404, durationMs: 0 }
23:44:45.530 error POST /orders 500 0ms { requestId: '93770d6e-…', method: 'POST', path: '/orders', status: 500, durationMs: 0 }
Error: Failed query: insert into "orders"
    at src/routes/orders.ts:21:19
    ...
Caused by: Error: connect ECONNREFUSED 127.0.0.1:5432
    at src/db.ts:12:9
    ...
    { code: 'ECONNREFUSED' }
```

---

## 💡 Usage

### Logging errors

Pass the error anywhere in the call. Each form writes the error's name, message, stack, own fields and `cause` chain under `error`:

```ts
logger.error('Payment failed', err)                    // message: 'Payment failed'
logger.error('Payment failed', err, { orderId: 7 })    // with metadata, in either order
logger.error('Payment failed', { error: err, orderId: 7 })
logger.error(err)                                      // message: the error's message
promise.catch(logger.error)                            // works unbound too
```

An `ApiError` from `@qnx/errors` keeps its `status`, `code` and field `errors`, and the error a database library wrapped is kept as `cause`:

```json
{"error":{"code":"conflict","errors":{"email":["Taken."]},"message":"Taken.","name":"ConflictError","stack":"ConflictError: Taken.\n    at ...","status":409},"level":"warn","message":"Signup refused","timestamp":"..."}
```

The logged error is copied, never changed. Circular causes, errors from another realm and properties that throw when read are handled, so logging never throws because of the error.

### Request logging

`requestLogger` is Express middleware. Register it before your routes and body parsers:

```ts
app.use(requestLogger)
```

For each request, it:

- **Gives it an id.** It keeps the `X-Request-Id` header the client or your load balancer sent, if it's printable ASCII of up to 128 characters, and otherwise creates a UUID. The response has it as its `X-Request-Id` header, so a user can quote it in a bug report.
- **Adds `requestId`, `method` and `path` to every entry** logged while handling the request, including from services and repositories that never see `req`, and from code that runs after an `await`.
- **Writes one entry when the response ends**, such as `GET /users/7 200 3ms`, with `status` and `durationMs`. It's `info` below 400, `warn` for a 4xx or when the client disconnects before the response ends (with `aborted: true`), and `error` for a 5xx.

The path is logged without its query string, which can hold tokens such as password-reset links.

Add fields once the request has them, for example after authentication. Every later entry of the request has them, including its final entry:

```ts
import { asyncValidatorHandler } from '@qnx/response'
import { addLogContext } from '@qnx/winston'

// Mounted with app.use(), so returning nothing continues to the next handler.
app.use(
    asyncValidatorHandler(async (req) => {
        req.auth = await verifyToken(req.get('authorization'))
        addLogContext({ userId: req.auth.userId })
    })
)
```

To leave health checks out of the log, register them before `requestLogger`:

```ts
app.get('/health', (_req, res) => res.send('ok'))
app.use(requestLogger)
```

#### With `@qnx/response`

`@qnx/response` sends a 500 for an unexpected error and passes the error to its `onServerError` option. Pass `logServerError`:

```ts
setResponseOptions({ onServerError: logServerError })
```

With `requestLogger`, the error is written in the request's entry, so a failed request is one `error` entry with its status, duration, request id and stack. Without `requestLogger`, it's written at once with the request's method and path. Errors sent as a 4xx, such as a thrown `NotFoundError`, aren't errors of your server: their request's entry is a `warn` without a stack.

`logServerError(error, req?)` works with any framework. Call it from your own error handler.

### Context outside requests

Queue jobs, cron tasks and scripts get the same context with `withLogContext`:

```ts
import { withLogContext, logger } from '@qnx/winston'

worker.on('job', (job) =>
    withLogContext({ jobId: job.id, queue: 'emails' }, async () => {
        logger.info('Sending email') // has jobId and queue
        await sendEmail(job.data)    // so has everything it logs
    })
)
```

It returns what the function returns. `getLogContext()` returns the current fields, for example to send the request id to another service:

```ts
await fetch(url, { headers: { 'X-Request-Id': String(getLogContext()?.requestId ?? '') } })
```

An entry's own fields win over the context's.

### Configuration

The defaults need no code:

| Setting | Development | `NODE_ENV=production` | `NODE_ENV=test` |
| ------- | ----------- | --------------------- | --------------- |
| Level | `debug` | `info` | `debug` |
| Console | Readable lines, colored in a terminal | JSON lines | Off, so test output isn't filled with logs |
| Files | None | None | None |

Vitest and Jest set `NODE_ENV=test`. To see logs while debugging a test, call `configureLogger({ console: true })`.

The `LOG_LEVEL` environment variable, such as `LOG_LEVEL=warn`, changes the level in any environment.

To change them, call `configureLogger` once at startup. Every module that imported `logger` uses the new settings:

```ts
import { configureLogger } from '@qnx/winston'

configureLogger({
    level: 'info',
    defaultMeta: { service: 'orders-api' }, // added to every entry
    file: true                              // also write daily files to ./logs
})
```

| Option | Default | Description |
| ------ | ------- | ----------- |
| `level` | `LOG_LEVEL`, else `info` in production and `debug` otherwise | The least severe level written. Levels, from most severe: `error`, `warn`, `info`, `http`, `verbose`, `debug`, `silly` |
| `format` | `json` in production, `pretty` otherwise | How the console shows entries |
| `console` | `true`, except under `NODE_ENV=test` | Whether entries are written to stdout |
| `file` | `false` | `true` or [`FileOptions`](#log-files) to also write daily files |
| `defaultMeta` | None | Fields added to every entry. `null` removes them |
| `handleExceptions` | `false` | See [Uncaught exceptions](#uncaught-exceptions) |

Only the options you pass are changed. An option of the wrong type, such as `level: 'loud'`, throws a `TypeError` and changes nothing.

Entries below the level cost almost nothing: their metadata isn't read, so leave `logger.debug` calls in place.

### Log files

```ts
configureLogger({ file: true })
configureLogger({ file: { dir: '/var/log/orders-api', maxSize: '50m', maxFiles: '30d' } })
```

| `FileOptions` | Default | Description |
| ------------- | ------- | ----------- |
| `dir` | `logs` | The directory, created when missing. A relative path is relative to the working directory |
| `maxSize` | `20m` | A day's file is continued in a new file at this size |
| `maxFiles` | `14d` | How long files are kept, such as `30d`, or how many, such as `10` |

Each day's file, such as `logs/2026-12-03.log`, holds JSON lines whatever the console format. Older files are compressed. Use files on servers with a lasting disk. On containers and serverless hosts, log to the console and let the platform collect it.

### Uncaught exceptions

By default, the logger leaves them to Node, which prints them to stderr and exits. To have them in your log, with their stack, set `handleExceptions`:

```ts
configureLogger({ handleExceptions: true })
```

Uncaught exceptions and unhandled promise rejections are then written as `error` entries with `exception: true`, and the process exits with code 1 once they're written, since its state can't be trusted after one. Let your process manager restart it.

### Child loggers

`logger.child(fields)` returns a logger that adds `fields` to its entries, and logs errors and context the same way:

```ts
const log = logger.child({ module: 'billing' })
log.error('Charge failed', err)
```

---

## 📘 API Reference

### `logger`

A winston `Logger`, shared by every module and by the ESM and CommonJS builds. Its methods are `error`, `warn`, `info`, `http`, `verbose`, `debug` and `silly`, each taking a message, metadata objects and an Error in any order. `logger.log(level, message, ...)` and `logger.log({ level, message, ...fields })` work too. Configure it with `configureLogger`, not winston's `logger.configure`, which would remove its formats.

### `configureLogger(options)`

Changes the options in [Configuration](#configuration). Call it at startup.

### `requestLogger`

Express middleware: `app.use(requestLogger)`. See [Request logging](#request-logging). Its types only need Node's `IncomingMessage` and `ServerResponse`, so it also works with a plain `http.createServer`.

### `logServerError(error, req?)`

Logs an unexpected error with its request. Made for `setResponseOptions({ onServerError: logServerError })`. See [With @qnx/response](#with-qnxresponse).

### `withLogContext(fields, fn)`, `addLogContext(fields)`, `getLogContext()`

Run code with fields added to its entries, add fields to the current context, and read them. See [Context outside requests](#context-outside-requests). Outside a context, `addLogContext` does nothing and `getLogContext` returns `undefined`.

### Types

| Type | Description |
| ---- | ----------- |
| `Logger` | winston's logger type |
| `LoggerOptions`, `FileOptions` | The options of `configureLogger` |
| `LogLevel` | `'error' \| 'warn' \| 'info' \| 'http' \| 'verbose' \| 'debug' \| 'silly'` |
| `LogContext` | `Record<string, unknown>`: the fields of a context |
| `SerializedError` | How an error is written: `name`, `message`, `stack`, `cause` and the error's own fields |

---

## 🔄 Migrating from 0.x

1.0 writes to the console instead of files by default, and logs errors in full. Each 0.x behavior and what replaces it:

| 0.x | 1.0 |
| --- | --- |
| Importing the logger created `./logs`, and threw on a read-only filesystem | Importing creates nothing. Files are opt-in: `configureLogger({ file: true })` writes to the same `logs/YYYY-MM-DD.log` files |
| Nothing was written to the console | JSON lines in production, readable lines otherwise. `configureLogger({ console: false })` turns this off |
| The level was always `debug`, also in production | `info` in production and `debug` otherwise, or `LOG_LEVEL` |
| `logger.error('msg', { error: err })` wrote `"error": {}` | It writes the error's message, stack and cause |
| `logger.error(err)` wrote no message and no stack | It writes both |
| `logger.error('msg', err)` wrote `"message": "msg <err.message>"` and the stack at the top level | `"message": "msg"`, with the error under `error`. Update log queries that read the top-level `stack` |
| Uncaught exceptions were logged and the process kept running | Left to Node by default. `handleExceptions: true` logs them, then exits |
| `setCallback({ logger: { serverError: (e) => logger.error('API Handler:', e) } })` | `setResponseOptions({ onServerError: logServerError })` |
| The `winston()` function | Removed: it only returned `'winston'` |
| The IIFE build (`unpkg`, `jsdelivr`) | Removed: the logger only runs in Node |

To keep 0.x's file output:

```ts
configureLogger({ file: true, console: false })
```

---

## 🤖 MCP Server

AI tools for this package are available via the [QNX MCP Server](https://qnx-mcp-server.vercel.app).

**Endpoint:** `https://qnx-mcp-server.vercel.app/mcp/winston`

| Tool | Description |
| ---- | ----------- |
| `get-file-logger-docs` | Documentation for usage, log levels, file output format, configuration, and patterns |
| `build-file-log-entry` | Preview the JSON log entry written to file for a given level, message, and metadata |

**Supported clients:** Claude Desktop · Claude Code · Cursor · Windsurf · Cline · Continue.dev · Codex CLI · ChatGPT Desktop

### HTTP (Streamable HTTP)

```json
{
  "mcpServers": {
    "qnx-winston": {
      "url": "https://qnx-mcp-server.vercel.app/mcp/winston"
    }
  }
}
```

### stdio (via npx)

```json
{
  "mcpServers": {
    "qnx-winston": {
      "command": "npx",
      "args": ["-y", "@qnx/mcp", "winston"]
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
