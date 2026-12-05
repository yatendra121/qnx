import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { readOnlyTool, textResult } from './shared'

const topics = ['usage', 'request-logging', 'levels', 'output', 'logging-errors', 'configuration', 'patterns', 'all'] as const

export const loggerDocs: Record<Exclude<typeof topics[number], 'all'>, string> = {
    usage: `## Usage

**Installation**
\`\`\`bash
npm install @qnx/winston winston winston-daily-rotate-file
\`\`\`

**Anywhere in your code**
\`\`\`ts
import { logger } from '@qnx/winston'

logger.info('Order placed', { orderId: order.id })
logger.warn('Retrying connection', { retries: 3 })
logger.error('Payment failed', err, { orderId: order.id }) // the Error can go anywhere in the call
logger.debug('Cart loaded', { items: cart.items.length })
\`\`\`

**In an Express API with @qnx/response**, two lines log every request, and every unexpected error with its request:
\`\`\`ts
import express from 'express'
import { apiErrorHandler, notFoundHandler, setResponseOptions } from '@qnx/response'
import { logServerError, requestLogger } from '@qnx/winston'

setResponseOptions({ onServerError: logServerError })

const app = express()
app.use(requestLogger) // first, so every request is logged and has an id
app.use(express.json())
app.use('/users', usersRouter)
app.use(notFoundHandler)
app.use(apiErrorHandler)
\`\`\`

Handlers and services need no logging code for failed requests: a 4xx is written as a \`warn\` with its status, and a 500 as an \`error\` with its stack.

> The logger is shared by every module, and by the ESM and CommonJS builds. Importing it creates no files and adds no process listeners.
> It writes to the console: JSON lines when \`NODE_ENV\` is \`production\`, readable lines otherwise, and nothing when \`NODE_ENV\` is \`test\`. Log files are opt-in: see configuration.`,

    'request-logging': `## Request Logging

\`requestLogger\` is Express middleware. Register it before your routes and body parsers:

\`\`\`ts
app.use(requestLogger)
\`\`\`

For each request, it:

- **Gives it an id**: the \`X-Request-Id\` header the client or load balancer sent, if it's printable ASCII of up to 128 characters, otherwise a new UUID. The response gets it as its \`X-Request-Id\` header.
- **Adds \`requestId\`, \`method\` and \`path\` to every entry** logged while handling the request, including from services that never see \`req\` and from code after an \`await\`.
- **Writes one entry when the response ends**, such as \`GET /users/7 200 3ms\`, with \`status\` and \`durationMs\`: \`info\` below 400, \`warn\` for a 4xx or when the client disconnects first (with \`aborted: true\`), \`error\` for a 5xx.

The path is logged without its query string, which can hold tokens.

**Unexpected errors.** Pass \`logServerError\` to @qnx/response. With \`requestLogger\`, the error is written in the request's entry, so a failed request is one \`error\` entry with its status, duration, request id and stack:

\`\`\`ts
setResponseOptions({ onServerError: logServerError })
\`\`\`

\`logServerError(error, req?)\` works with any framework: call it from your own error handler.

**Add fields** once the request has them, for example after authentication. Every later entry of the request has them, including its final entry:

\`\`\`ts
import { asyncValidatorHandler } from '@qnx/response'
import { addLogContext } from '@qnx/winston'

// Mounted with app.use(), so returning nothing continues to the next handler.
app.use(
    asyncValidatorHandler(async (req) => {
        req.auth = await verifyToken(req.get('authorization'))
        addLogContext({ userId: req.auth.userId })
    })
)
\`\`\`

**Outside requests**, such as a queue job, \`withLogContext(fields, fn)\` gives the same context. \`getLogContext()\` returns the current fields, for example to pass the request id to another service:

\`\`\`ts
import { getLogContext, logger, withLogContext } from '@qnx/winston'

worker.on('job', (job) =>
    withLogContext({ jobId: job.id }, async () => {
        logger.info('Sending email') // has jobId
        await fetch(url, { headers: { 'X-Request-Id': String(getLogContext()?.requestId ?? '') } })
    })
)
\`\`\`

To leave health checks out of the log, register them before \`requestLogger\`.`,

    levels: `## Log Levels

From most to least severe. The logger writes its level and every level above it.

| Level | Method | When to use |
| --- | --- | --- |
| \`error\` | \`logger.error()\` | Failures that need attention |
| \`warn\` | \`logger.warn()\` | Recoverable issues or deprecations |
| \`info\` | \`logger.info()\` | General operational events |
| \`http\` | \`logger.http()\` | HTTP request/response logging |
| \`verbose\` | \`logger.verbose()\` | Detailed flow tracing |
| \`debug\` | \`logger.debug()\` | Development diagnostics |
| \`silly\` | \`logger.silly()\` | Extremely verbose noise |

**Active level**
- The \`LOG_LEVEL\` environment variable, such as \`LOG_LEVEL=warn\`, if it's set
- Otherwise \`info\` when \`NODE_ENV\` is \`production\`, and \`debug\` when it isn't
- \`configureLogger({ level: 'verbose' })\` overrides both

\`silly\` is written only when you set the level to \`silly\`. Entries below the level cost almost nothing, since their metadata isn't read, so \`logger.debug\` calls can stay in production code.`,

    output: `## Log Output Structure

Every entry has \`level\`, \`message\` and \`timestamp\`, its metadata, the context fields (such as \`requestId\`), and an Error under \`error\`.

### Console
- \`NODE_ENV=production\`: one JSON line per entry, with keys in alphabetical order, for a log collector such as CloudWatch, Datadog, Loki or \`docker logs\`
- Otherwise: readable lines, colored in a terminal, followed by the stack and its causes
- \`NODE_ENV=test\`: nothing, unless \`configureLogger({ console: true })\`

\`\`\`json
{"durationMs":3,"level":"info","message":"GET /users/7 200 3ms","method":"GET","path":"/users/7","requestId":"0625aa47-4392-468b-acd0-447bcbb63535","status":200,"timestamp":"2026-12-03T18:14:45.464Z"}
\`\`\`

A request that fails with a database error is one entry, with the error and its cause:

\`\`\`json
{"durationMs":4,"error":{"cause":{"code":"ECONNREFUSED","message":"connect ECONNREFUSED 127.0.0.1:5432","name":"Error","stack":"Error: connect ECONNREFUSED ..."},"message":"Failed query: insert into \\"orders\\"","name":"Error","stack":"Error: Failed query ..."},"level":"error","message":"POST /orders 500 4ms","method":"POST","path":"/orders","requestId":"2e7a76d9-ac00-40aa-9349-473a892cbb33","status":500,"timestamp":"2026-12-03T18:14:45.471Z"}
\`\`\`

\`\`\`text
23:44:45.529 warn GET /users/0 404 0ms { requestId: 'ec84dba5-…', method: 'GET', path: '/users/0', status: 404, durationMs: 0 }
23:44:45.530 error POST /orders 500 0ms { requestId: '93770d6e-…', method: 'POST', path: '/orders', status: 500, durationMs: 0 }
Error: Failed query: insert into "orders"
    at src/routes/orders.ts:21:19
Caused by: Error: connect ECONNREFUSED 127.0.0.1:5432
    { code: 'ECONNREFUSED' }
\`\`\`

### Files (opt-in)
With \`configureLogger({ file: true })\`, entries are also written as JSON lines, whatever the console format:

\`\`\`
logs/
├── 2026-12-02.log.gz   ← older days, compressed
└── 2026-12-03.log      ← today's file
\`\`\`

Rotation and retention: a day's file is continued in a new one at \`20m\`, and files are kept for \`14d\`. Change them with \`configureLogger({ file: { maxSize: '50m', maxFiles: '30d' } })\`.`,

    'logging-errors': `## Logging Errors

**Pass the Error anywhere in the call.** Every form writes its name, message, stack, own fields and \`cause\` chain under \`error\`:

\`\`\`ts
logger.error('Payment failed', err)                  // message: 'Payment failed'
logger.error('Payment failed', err, { orderId: 7 })  // with metadata, in either order
logger.error('Payment failed', { error: err, orderId: 7 })
logger.error(err)                                    // message: the error's message
promise.catch(logger.error)                          // works unbound too
\`\`\`

\`\`\`json
{"error":{"message":"card declined","name":"Error","stack":"Error: card declined\\n    at ..."},"level":"error","message":"Payment failed","orderId":7,"timestamp":"..."}
\`\`\`

An \`ApiError\` from @qnx/errors keeps its \`status\`, \`code\` and field \`errors\`, and the error a database library wrapped is kept as \`cause\`. The logged error is copied, never changed. Circular causes, errors from another realm and properties that throw when read are handled, so logging never throws because of the error.

**Request errors.** Don't log in each handler: with \`setResponseOptions({ onServerError: logServerError })\` and \`app.use(requestLogger)\`, every unexpected error is written once, in its request's entry. See request-logging.

**Uncaught exceptions** are left to Node by default, which prints them to stderr and exits. \`configureLogger({ handleExceptions: true })\` writes them, and unhandled rejections, as \`error\` entries with \`exception: true\`, then exits with code 1.`,

    configuration: `## Configuration

The defaults need no code:

| Setting | Development | \`NODE_ENV=production\` | \`NODE_ENV=test\` |
| --- | --- | --- | --- |
| Level | \`debug\` | \`info\` | \`debug\` |
| Console | Readable lines | JSON lines | Off |
| Files | None | None | None |

\`LOG_LEVEL\` changes the level in any environment.

**configureLogger** — call it once at startup. Only the options you pass change, and every module that imported \`logger\` uses them:

\`\`\`ts
import { configureLogger } from '@qnx/winston'

configureLogger({
    level: 'info',
    defaultMeta: { service: 'orders-api' }, // added to every entry
    file: true                              // also write daily files to ./logs
})
\`\`\`

| Option | Default | Description |
| --- | --- | --- |
| \`level\` | \`LOG_LEVEL\`, else \`info\` in production and \`debug\` otherwise | The least severe level written |
| \`format\` | \`json\` in production, \`pretty\` otherwise | How the console shows entries |
| \`console\` | \`true\`, except under \`NODE_ENV=test\` | Whether entries are written to stdout |
| \`file\` | \`false\` | \`true\`, or \`{ dir, maxSize, maxFiles }\` (defaults \`logs\`, \`20m\`, \`14d\`), to also write daily JSON files |
| \`defaultMeta\` | None | Fields added to every entry. \`null\` removes them |
| \`handleExceptions\` | \`false\` | Log uncaught exceptions and unhandled rejections, then exit with code 1 |

An option of the wrong type, such as \`level: 'loud'\`, throws a \`TypeError\` and changes nothing. Don't use winston's \`logger.configure\`: it removes the formats.

Use files on servers with a lasting disk. On containers and serverless hosts, log to the console and let the platform collect it.

**0.x file output** (files only, no console):
\`\`\`ts
configureLogger({ file: true, console: false })
\`\`\``,

    patterns: `## Common Patterns

### Express API with @qnx/response
\`\`\`ts
import { setResponseOptions } from '@qnx/response'
import { logServerError, requestLogger } from '@qnx/winston'

setResponseOptions({ onServerError: logServerError })
app.use(requestLogger)
\`\`\`

### Logging inside asyncValidatorHandler (@qnx/response)
Entries get the request's \`requestId\`, \`method\` and \`path\` without passing \`req\`:
\`\`\`ts
import { asyncValidatorHandler } from '@qnx/response'
import { logger } from '@qnx/winston'

router.post('/items', asyncValidatorHandler(async (req) => {
    const item = await createItem(req.body)
    logger.info('Item created', { id: item.id })
    return item
}))
\`\`\`

### A caught error you handle yourself
\`\`\`ts
import { logger } from '@qnx/winston'

try {
    await sendReceipt(order)
} catch (err) {
    logger.warn('Receipt not sent', err, { orderId: order.id })
}
\`\`\`

### Child logger per module
\`\`\`ts
const log = logger.child({ module: 'billing' })
log.error('Charge failed', err)
\`\`\`

### Background jobs
\`\`\`ts
import { logger, withLogContext } from '@qnx/winston'

queue.process((job) => withLogContext({ jobId: job.id }, () => handle(job)))
\`\`\``
}

export function registerLoggerDocsTool(server: McpServer) {
    server.registerTool(
        'get-file-logger-docs',
        {
            ...readOnlyTool('@qnx/winston docs'),
            description: 'Get documentation for @qnx/winston — a shared Winston logger with sensible defaults: JSON lines in production, readable lines in development, optional daily-rotating files, Errors written with their stack and cause, and request logging for Express (requestLogger, logServerError for @qnx/response). Pass "all" for the full reference.',
            inputSchema: {
                topic: z.enum(topics).describe(
                    'usage | request-logging | levels | output | logging-errors | configuration | patterns | all'
                )
            }
        },
        async ({ topic }) => textResult(
            topic === 'all'
                ? ['# `@qnx/winston` Reference\n', ...Object.values(loggerDocs)].join('\n\n---\n\n')
                : loggerDocs[topic]
        )
    )
}
