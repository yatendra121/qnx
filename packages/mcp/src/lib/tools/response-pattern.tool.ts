import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { readOnlyTool, textResult } from './shared'

const patterns = [
    'install',
    'async-handler',
    'handler-return-values',
    'success',
    'validation-error',
    'invalid-value',
    'custom-error',
    'throw-validation',
    'zod-validation',
    'handler-context',
    'unauthenticated',
    'server-error',
    'resource-route',
    'api-reference',
    'all'
] as const

type Pattern = Exclude<(typeof patterns)[number], 'all'>

/** `notes` is markdown shown after the code block. */
const examples: Record<Pattern, { description: string; code: string; language?: string; notes?: string }> = {
    install: {
        description: 'Express 4 or 5 and @qnx/errors 1.x are peer dependencies; @types/express is an optional peer for TypeScript. Any Standard Schema library (zod 4, valibot, ArkType) works for validation; none is required.',
        language: 'bash',
        code: `npm install @qnx/response @qnx/errors express
npm install -D @types/express # TypeScript only`
    },
    'async-handler': {
        description: 'Wrap any Express route with asyncValidatorHandler. Return a value to respond, or throw to send an error. It catches @qnx/errors classes, ZodError and any other error, and sends the matching response. See handler-return-values for what each return does, zod-validation to validate the request before it runs, and server-error to log and convert unexpected errors.',
        code: `// BEFORE: callback-style with manual error handling
router.get('/users', (req, res) => {
    connection.query('SELECT * FROM users', (err, rows) => {
        if (err) return res.status(500).json({ error: err.message })
        res.json({ data: rows })
    })
})

router.post('/users', async (req, res) => {
    try {
        const user = await User.create(req.body)
        res.status(201).json({ data: user, message: 'Created.' })
    } catch (err) {
        res.status(500).json({ error: err.message })
    }
})

// AFTER: asyncValidatorHandler — return data, throw errors, no res.json() needed
import { asyncValidatorHandler, ApiResponse } from '@qnx/response'

router.get('/users', asyncValidatorHandler(async (req) => {
    const rows = await db.query('SELECT * FROM users')
    return rows // auto-wrapped as { data: rows }
}))

router.post('/users', asyncValidatorHandler(async (req) => {
    const user = await User.create(req.body)
    // The default status is 200, so a create has to ask for 201
    return ApiResponse.getInstance().setStatusCode(201).setData(user).setMessage('Created.')
    // errors thrown here are caught automatically — no try/catch needed
}))`
    },
    'handler-return-values': {
        description: `What asyncValidatorHandler does with the value your function returns:

| Your function | Result |
| --- | --- |
| Returns an \`ApiResponse\` | Sends it with its own status |
| Returns any other value, including \`null\`, \`0\` or \`''\` | 200 \`{ data: value }\` |
| Returns \`res\` (\`return res.status(202).send(...)\`) | Already sent, nothing more happens |
| Returns nothing, in a route (\`router.get\`, \`router.delete\`, ...) | **204 No Content** |
| Returns nothing, in middleware mounted with \`app.use()\` or \`router.use()\` | The next handler runs, as if it called \`next()\` |
| Calls \`next()\` | Nothing is sent: the next handler owns the response |

Express sets \`req.route\` only while a route runs, which is how the two "returns nothing" rows are told apart. Middleware placed in a route before its handler (\`router.get('/x', auth, handler)\`) is part of the route, so it must call \`next()\`.`,
        code: `import { asyncValidatorHandler, initializeApiResponse } from '@qnx/response'
import { UnauthenticatedUserError } from '@qnx/errors'

// 204 No Content
router.delete('/items/:id', asyncValidatorHandler(async (req) => {
    await Item.delete(req.params.id)
}))

// 200 { message: 'Deleted.' }
router.delete('/items/:id', asyncValidatorHandler(async (req) => {
    await Item.delete(req.params.id)
    return initializeApiResponse().setMessage('Deleted.')
}))

// Mounted with use(): returning nothing continues to the routes below
router.use(asyncValidatorHandler(async (req) => {
    const user = await loadUser(req)
    if (!user) throw new UnauthenticatedUserError()
    req.user = user
}))

// In a route, before its handler: call next()
router.get('/me', asyncValidatorHandler(async (req, _res, next) => {
    req.user = await loadUser(req)
    next()
}), showProfile)`
    },
    success: {
        description: 'Return a success response (HTTP 200). Raw return values are auto-wrapped in { data: ... }. Use initializeApiResponse() to include a message or control the shape.',
        code: `import { initializeApiResponse, ApiResponse } from '@qnx/response'

// Raw object → { data: { id: 1, name: 'Item' } }
return { id: 1, name: 'Item' }

// With message → { data: { id: 1 }, message: 'Created.' }
return initializeApiResponse().setData({ id: 1 }).setMessage('Created.')

// Message only → { message: 'Deleted.' }. Clients must not treat a missing "data" as a failure.
return initializeApiResponse().setMessage('Deleted.')

// Custom status code
return ApiResponse.getInstance().setStatusCode(201).setData(item)

// Additional fields → { data: { id: 1 }, meta: { total: 10 } }
return ApiResponse.getInstance()
    .setData({ id: 1 })
    .setAdditional({ meta: { total: 10 } })`
    },
    'validation-error': {
        description: 'Throw a multi-field validation error from inside asyncValidatorHandler. Status 400. Body: { message: firstMsg, error: firstMsg, errorCode: "validation_failed", errors: { field: [msg] } }. Throw ValidationError from anywhere in the call stack, not just route handlers. Its own message is only sent when there are no field errors. Each field takes one message or a list.',
        code: `import { ValidationError } from '@qnx/errors'

throw new ValidationError('Validation failed', {
    errors: { email: 'Email is required.', name: ['Too short.', 'Needs a capital letter.'] }
})
// → 400 { message: 'Email is required.', error: 'Email is required.', errorCode: 'validation_failed',
//         errors: { email: ['Email is required.'], name: ['Too short.', 'Needs a capital letter.'] } }

// Collecting errors from your own checks: a plain object
const errors: Record<string, string[]> = {}
if (!input.email) (errors.email ??= []).push('Email is required.')
if (Object.keys(errors).length > 0) throw new ValidationError('Validation failed', { errors })

// Outside asyncValidatorHandler (plain Express middleware), send it without throwing
import { errorApiResponse } from '@qnx/response'
return errorApiResponse(res, new ValidationError('Validation failed', { errors }))`
    },
    'invalid-value': {
        description: 'Throw a single-field validation error from inside asyncValidatorHandler. Status 400. Body: { message: msg, error: msg, errorCode: "validation_failed", errors: { field: [msg] } }. Throw InvalidValueError from anywhere in the call stack, not just route handlers.',
        code: `import { InvalidValueError } from '@qnx/errors'

throw new InvalidValueError('Email is required.', { key: 'email' })
// → 400 { message: 'Email is required.', error: 'Email is required.', errorCode: 'validation_failed', errors: { email: ['Email is required.'] } }`
    },
    'custom-error': {
        description: 'Throw an error with another HTTP status from inside asyncValidatorHandler. @qnx/errors has BadRequestError (400), NotFoundError (404), ForbiddenError (403), ConflictError (409) and TooManyRequestsError (429), each with a default message and errorCode. For any other status, ApiError responds with the given status and { message, error, errorCode }; errorCode is the code you pass, or one from the status text, such as "unprocessable_entity" for 422. Pass { errors } to also include field errors. Extend ApiError for your own classes: the class name becomes the error\'s name. The status must be an integer from 400 to 599, or the constructor throws a RangeError.',
        code: `import { ApiError, ConflictError, ForbiddenError, NotFoundError } from '@qnx/errors'
import type { ApiErrorOptions } from '@qnx/errors'

// Built in → 404 { message: 'User not found.', error: 'User not found.', errorCode: 'not_found' }
throw new NotFoundError('User not found.')
throw new ForbiddenError() // 403 'You do not have permission to do this.', errorCode 'forbidden'
throw new ConflictError('Email is taken.', { errors: { email: 'Email is taken.' } }) // 409

// Any status → 423 { message: 'Account locked.', error: 'Account locked.', errorCode: 'locked' }
throw new ApiError('Account locked.', { status: 423 })

// With field errors → 409 { message: 'Conflict detected.', error: 'Conflict detected.', errorCode: 'conflict', errors: { email: [...] } }
throw new ApiError('Conflict detected.', {
    status: 409,
    errors: { email: ['Email already exists.'] }
})

// With a code → 429 { message, error, errorCode: 'rate_limited' }
throw new ApiError('Too many requests.', { status: 429, code: 'rate_limited' })

// Your own class, no this.name needed
class PaymentRequiredError extends ApiError {
    constructor(message = 'Upgrade your plan to continue.', options: ApiErrorOptions = {}) {
        super(message, { ...options, status: 402, code: options.code ?? 'payment_required' })
    }
}
throw new PaymentRequiredError()`
    },
    'throw-validation': {
        description: 'Quick reference: which error class to throw for each case inside asyncValidatorHandler.',
        code: `import { InvalidValueError, ValidationError } from '@qnx/errors'

// ✅ Single field — use InvalidValueError
throw new InvalidValueError('Email is required.', { key: 'email' })
// → error.errors = { email: ['Email is required.'] }

// ✅ Multiple fields — use ValidationError with a plain object
throw new ValidationError('Validation failed', {
    errors: { email: 'Email is required.', name: 'Name is required.' }
})
// → error.errors = { email: ['Email is required.'], name: ['Name is required.'] }

// ✅ The request body, query or params — pass schemas instead: see zod-validation`
    },
    'zod-validation': {
        description: 'Pass schemas for body, query and params as the first argument of asyncValidatorHandler. They are checked before your function runs: an invalid request gets 400 { message: firstMsg, error: firstMsg, errors: { "field.path": [msg] } } with the errors of every part, and your function receives req.body, req.query and req.params as the schemas\' typed output, with defaults and coercions applied. Any Standard Schema works: zod 4, zod/mini, valibot, ArkType. A ZodError thrown inside the function, for example from schema.parse(), gets the same 400. Nested paths use dot notation. A failure on the whole value, such as a missing request body, uses the key "". Needs a JSON body parser such as express.json().',
        code: `import { z } from 'zod'
import { asyncValidatorHandler, initializeApiResponse } from '@qnx/response'

const createUser = z.object({
    name: z.string().min(2),
    email: z.email(),
    addresses: z.array(z.string()).default([])
})
const idParams = z.object({ id: z.coerce.number().int() })

router.post('/users', asyncValidatorHandler({ body: createUser }, async (req) => {
    const user = await User.create(req.body) // { name: string; email: string; addresses: string[] }
    return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))

router.get('/users/:id', asyncValidatorHandler({ params: idParams }, async (req) => {
    return User.findById(req.params.id) // req.params.id is a number
}))
// Nested errors use dot notation: 'addresses.1', 'posts.0.tagUsers.2'
// "expected object, received undefined" means req.body is empty: the client sent no
// Content-Type: application/json header, or express.json() isn't installed.`
    },
    'handler-context': {
        description: 'Stop repeating getAuth(req) in every handler. createHandler({ context }) returns a version of asyncValidatorHandler, used with or without schemas, whose functions receive what context returns as the second argument: (req, ctx, res, next). ctx is typed by what context returns, sync or async. The order is context, validation, function: an error context throws, such as UnauthenticatedUserError (401), is sent through the usual error handling without validating the request. context sees the raw, unvalidated request, and runs once each time a handler runs.',
        code: `import { UnauthenticatedUserError } from '@qnx/errors'
import { createHandler } from '@qnx/response'

export const authHandler = createHandler({
    context: async (req) => {
        const auth = await verifyToken(req.get('authorization'))
        if (!auth) throw new UnauthenticatedUserError()
        return auth
    }
})

router.get('/me', authHandler((req, ctx) => User.findById(ctx.userId)))

router.get('/orders/:id', authHandler({ params: idParams }, (req, ctx) => {
    return Order.find(ctx, req.params.id)
}))`
    },
    unauthenticated: {
        description: `Send an unauthenticated response. Status: 401. Throwing UnauthenticatedUserError sends { message, error, errorCode: "unauthenticated" } with the message you pass, or "Unauthenticated" without one.`,
        code: `import { errorApiResponse } from '@qnx/response'
import { UnauthenticatedUserError } from '@qnx/errors'

// ✅ Throw — asyncValidatorHandler catches UnauthenticatedUserError automatically.
// → 401 { message: 'Session expired.', error: 'Session expired.', errorCode: 'unauthenticated' }
throw new UnauthenticatedUserError('Session expired.')

// In plain Express middleware → 401 { message: 'Unauthenticated', error: 'Unauthenticated', errorCode: 'unauthenticated' }
return errorApiResponse(res, new UnauthenticatedUserError())`
    },
    'server-error': {
        description: `Any error that isn't an \`ApiError\`, a ZodError or a body-parser error is unexpected: it's sent as a 500 with only \`serverErrorMessage\` ("Something went wrong. Please try again."), and passed to \`onServerError\`. Its message and stack are sent as \`serverError\` only if you turn on \`exposeServerError\`, which is for development.

| You throw | Status | Body | \`onServerError\` called |
| --- | --- | --- | --- |
| \`new Error('...')\`, or any other unknown value | 500 | \`{ message, error, errorCode: 'server_error' }\`, plus \`serverError: { name, message, stack }\` with \`exposeServerError: true\` | Yes |
| An error \`mapError\` converts to a 4xx, such as a database unique violation | The \`ApiError\`'s status | The \`ApiError\`'s body | No |
| \`new ServerError('Safe text')\` | 500 | \`{ message: 'Safe text', error: 'Safe text', errorCode: 'server_error' }\` | Yes, like every 5xx |
| \`new ApiError('Safe text', { status: 503 })\` | 503 | \`{ message: 'Safe text', error: 'Safe text', errorCode: 'service_unavailable' }\` | Yes, like every 5xx |

Configure it once at startup with \`setResponseOptions\`. Handlers then need no try/catch: \`mapError\` converts errors from other libraries in one place, and \`onServerError\` logs the rest with the request. Without \`onServerError\`, unexpected errors are logged with \`console.error\`.`,
        code: `import { setResponseOptions } from '@qnx/response'
import { ApiError } from '@qnx/errors'
// Or from '@qnx/pino', with app.use(requestLogger(logger))
import { logServerError } from '@qnx/winston'

const uniqueMessages: Record<string, string> = {
    users_email_unique: 'An account with this email already exists.'
}

// Database errors become ApiErrors here, so services and handlers need no try/catch.
// drizzle and other ORMs wrap the driver's error in \`cause\`.
const mapDatabaseError = (error: unknown) => {
    const pg = ((error as { cause?: unknown })?.cause ?? error) as { code?: string; constraint_name?: string }
    if (pg?.code === '23505') {
        return new ApiError(uniqueMessages[pg.constraint_name ?? ''] ?? 'This record already exists.', { status: 409 })
    }
    return undefined // anything else stays a 500
}

setResponseOptions({
    exposeServerError: process.env.NODE_ENV === 'development', // stack traces only while developing
    serverErrorMessage: 'Something went wrong. Please try again.',
    mapError: mapDatabaseError,
    onServerError: logServerError // with app.use(requestLogger), logged in the request's entry
})`,
        notes: `Register \`notFoundHandler\` and \`apiErrorHandler\` after your routes. Unmatched routes get 404 { message: 'Route not found.', error, errorCode: 'not_found' }, and errors from body-parser (malformed JSON → 400, body too large → 413), plain middleware and \`next(error)\` get the same responses as in a handler:

\`\`\`ts
import { apiErrorHandler, notFoundHandler } from '@qnx/response'

app.use(express.json())
app.use('/api', routes)
app.use(notFoundHandler)
app.use(apiErrorHandler)
\`\`\``
    },
    'resource-route': {
        description: 'resourceRoute was removed in 1.0. Register each route with router.get/post/put/delete and asyncValidatorHandler, which can then validate the request with schemas. A delete that returns nothing now sends 204.',
        code: `// 0.x
resourceRoute(router, { findAll, findOne, create, update, remove })

// 1.0
import { asyncValidatorHandler } from '@qnx/response'

router.get('/', asyncValidatorHandler(findAll))
router.get('/:id', asyncValidatorHandler({ params: idParams }, findOne))
router.post('/', asyncValidatorHandler({ body: createItem }, create))
router.put('/:id', asyncValidatorHandler({ params: idParams, body: updateItem }, update))
router.delete('/:id', asyncValidatorHandler({ params: idParams }, remove))`
    },
    'api-reference': {
        description: `Everything \`@qnx/response\` exports.

| Export | Purpose |
| --- | --- |
| \`asyncValidatorHandler(fn)\`, \`asyncValidatorHandler({ body, query, params }, fn)\` | Wraps a route or middleware: see handler-return-values. With schemas, validates the request first and types \`req\`: see zod-validation |
| \`createHandler({ context })\` | Returns a version of \`asyncValidatorHandler\` whose functions receive \`(req, ctx, res, next)\`: see handler-context |
| \`initializeApiResponse()\` / \`ApiResponse.getInstance()\` | Starts a response |
| \`setResponseOptions({ exposeServerError, onServerError, mapError, serverErrorMessage })\` | \`exposeServerError: true\` adds \`serverError\` with the name, message and stack to 500s; it's \`false\` by default. \`onServerError(error, req)\` is called for unexpected errors (type \`ServerErrorHandler\`). \`mapError(error, req)\` turns other libraries' errors into an \`ApiError\` (type \`ErrorMapper\`), and \`serverErrorMessage\` sets the 500 message. See server-error |
| \`notFoundHandler\` | Express middleware that sends 404 \`{ message: 'Route not found.', error, errorCode: 'not_found' }\`: \`app.use(notFoundHandler)\` after your routes |
| \`apiErrorHandler\` | Express error middleware that sends errors the way the handler does: \`app.use(apiErrorHandler)\` after your routes |
| \`errorApiResponse(res, error)\` | Sends the response for any error, the way the handler does. Use it in plain Express code |

**Types:** \`RequestSchemas\` (\`{ body?, query?, params? }\`), \`ValidatedRequest<Schemas, Req>\` (the typed request), \`StandardSchemaV1\` (what a schema must implement), \`AsyncHandler\`, \`ExecuteFun\`, \`ContextHandler\` (what \`createHandler\` returns), \`ContextExecuteFun\`, \`ResponseOptions\`, \`ServerErrorHandler\`, \`ErrorMapper\`, \`ApiSuccessBody\`, \`ApiErrorBody\`, \`ApiResponseBody\` (for typing clients and tests), \`AdditionalFields\`.

**Removed in 1.0:** \`resourceRoute\`, \`invalidApiResponse\`, \`invalidValueApiResponse\`, \`throwInvalidValueApiResponse\`, \`unauthenticateApiResponse\`, \`serverErrorApiResponse\`, \`setCallback\`, \`errorFormatter\`, \`ApiResponseErrorsValue\`, \`.response(res)\` (now \`.send(res)\`), \`.setError()\` and \`.setServerError()\`.

**\`ApiResponse\` methods** (each returns the instance, except \`send\`)

| Method | Sets |
| --- | --- |
| \`setData(data)\` | \`data\` |
| \`setMessage(message)\` | \`message\` |
| \`setStatusCode(code)\` | The HTTP status, 200-599. 200 by default, or 400 with field errors. Throws a \`RangeError\` for any other value |
| \`setErrors(errors)\` | \`errors\`, one message or a list per field. Without a message, the first field error is the message |
| \`setErrorCode(code)\` | \`errorCode\`, sent only from status 400. Without one, a 400 with field errors gets \`validation_failed\`, and other error responses a code from the status text |
| \`setAdditional(fields)\` | Extra top-level fields; each call adds to the last. Throws a \`TypeError\` for \`data\`, \`message\`, \`error\`, \`errors\` or \`errorCode\` |
| \`send(res)\` | Sends it. Does nothing if a response was already sent. You don't need it when returning from \`asyncValidatorHandler\` |`,
        code: `import { ApiResponse } from '@qnx/response'

return ApiResponse.getInstance()
    .setStatusCode(202)
    .setData({ jobId: 'abc' })
    .setMessage('Queued.')
    .setAdditional({ meta: { position: 3 } })
// → 202 { data: { jobId: 'abc' }, message: 'Queued.', meta: { position: 3 } }`
    }
}

function render(pattern: Pattern) {
    const { description, code, language = 'typescript', notes } = examples[pattern]
    return `## ${pattern}\n\n${description}\n\n\`\`\`${language}\n${code}\n\`\`\`${notes ? `\n\n${notes}` : ''}`
}

export const responseDocs = Object.fromEntries(
    (Object.keys(examples) as Pattern[]).map((pattern) => [pattern, render(pattern)])
) as Record<Pattern, string>

export function registerResponsePatternTool(server: McpServer) {
    server.registerTool(
        'get-response-docs',
        {
            ...readOnlyTool('@qnx/response docs'),
            description: 'Get documentation for @qnx/response — Express handler utilities that standardize HTTP response shapes. asyncValidatorHandler auto-catches @qnx/errors and ZodErrors; initializeApiResponse controls the success response body. Read handler-return-values and server-error before shipping. Pass "all" for the full reference.',
            inputSchema: {
                pattern: z.enum(patterns).describe(patterns.join(' | '))
            }
        },
        async ({ pattern }) => textResult(
            pattern === 'all'
                ? ['# `@qnx/response` Reference\n', ...Object.values(responseDocs)].join('\n\n---\n\n')
                : responseDocs[pattern]
        )
    )
}
