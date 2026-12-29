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
        description: 'Wrap any Express route with apiHandler. Return a value to respond, or throw to send an error. It catches every error and sends the matching response: an @qnx/errors class sends its own status, and an unexpected error a 500. See handler-return-values for what each return does, zod-validation to validate the request before it runs, and server-error to log and convert unexpected errors.',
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

// AFTER: apiHandler — return data, throw errors, no res.json() needed
import { apiHandler, initializeApiResponse } from '@qnx/response'

router.get('/users', apiHandler(async (req) => {
    const rows = await db.query('SELECT * FROM users')
    return rows // auto-wrapped as { data: rows }
}))

router.post('/users', apiHandler(async (req) => {
    const user = await User.create(req.body)
    // The default status is 200, so a create has to ask for 201
    return initializeApiResponse().setStatusCode(201).setData(user).setMessage('Created.')
    // errors thrown here are caught automatically — no try/catch needed
}))`
    },
    'handler-return-values': {
        description: `What you return is sent, and what you throw becomes an error response. The rest is plain Express, and the function's parameters show what it does:

| Your function | When it returns nothing |
| --- | --- |
| \`(req) => ...\` | **204 No Content** is sent, in a route and in \`app.use()\` |
| \`(req, res) => ...\` | Nothing is sent: it responds itself with \`res\`, now or later in a callback |
| \`(req, res, next) => ...\` | Nothing is sent: it is middleware, and calls \`next()\` to continue, or responds |

| It returns | Result |
| --- | --- |
| An \`ApiResponse\` | Sent with its own status |
| Any other value, including \`null\`, \`0\` or \`''\` | 200 \`{ data: value }\`, or the status set with \`res.status()\` |
| \`res\` (\`return res.status(202).json(...)\`) | Already sent, nothing more happens |

\`apiHandler\` never calls \`next()\` by itself, and once the function has called it, the next handler owns the response. Name every parameter: a function such as \`(...args) => check(...args)\` counts as \`(req)\`.`,
        code: `import { apiHandler, initializeApiResponse } from '@qnx/response'
import { UnauthenticatedUserError } from '@qnx/errors'

// 204 No Content
router.delete('/items/:id', apiHandler(async (req) => {
    await Item.delete(req.params.id)
}))

// 200 { message: 'Deleted.' }
router.delete('/items/:id', apiHandler(async (req) => {
    await Item.delete(req.params.id)
    return initializeApiResponse().setMessage('Deleted.')
}))

// 200 { data: user }, with a cookie
router.post('/login', apiHandler(async (req, res) => {
    const session = await signIn(req.body)
    res.cookie('session', session.token, { httpOnly: true })
    return session.user
}))

// Middleware takes next, and calls it to continue: in app.use(), router.use() and before a route's handler
router.use(apiHandler(async (req, _res, next) => {
    const user = await loadUser(req)
    if (!user) throw new UnauthenticatedUserError()
    req.user = user
    next()
}))`
    },
    success: {
        description: 'Return a success response (HTTP 200). Raw return values are auto-wrapped in { data: ... }. Use initializeApiResponse() to include a message or control the shape.',
        code: `import { initializeApiResponse } from '@qnx/response'

// Raw object → { data: { id: 1, name: 'Item' } }
return { id: 1, name: 'Item' }

// With message → { data: { id: 1 }, message: 'Created.' }
return initializeApiResponse().setData({ id: 1 }).setMessage('Created.')

// Message only → { message: 'Deleted.' }. Clients must not treat a missing "data" as a failure.
return initializeApiResponse().setMessage('Deleted.')

// Custom status code
return initializeApiResponse().setStatusCode(201).setData(item)

// Additional fields → { data: { id: 1 }, meta: { total: 10 } }
return initializeApiResponse()
    .setData({ id: 1 })
    .setAdditional({ meta: { total: 10 } })`
    },
    'validation-error': {
        description: 'Throw a multi-field validation error from inside apiHandler. Status 400. Body: { message: firstMsg, error: firstMsg, errorCode: "validation_failed", errors: { field: [msg] } }. Throw ValidationError from anywhere in the call stack, not just route handlers. Its own message is only sent when there are no field errors. Each field takes one message or a list.',
        code: `import { ApiFieldErrors, ValidationError } from '@qnx/errors'

throw new ValidationError('Validation failed', {
    errors: { email: 'Email is required.', name: ['Too short.', 'Needs a capital letter.'] }
})
// → 400 { message: 'Email is required.', error: 'Email is required.', errorCode: 'validation_failed',
//         errors: { email: ['Email is required.'], name: ['Too short.', 'Needs a capital letter.'] } }

// Collecting errors from your own checks
const errors = new ApiFieldErrors()
if (!input.email) errors.addError('email', 'Email is required.')
if (errors.hasErrors()) throw new ValidationError('Validation failed', { errors })

// Outside apiHandler (plain Express middleware), send it without throwing
import { errorApiResponse } from '@qnx/response'
return errorApiResponse(res, new ValidationError('Validation failed', { errors }))`
    },
    'invalid-value': {
        description: 'Throw a single-field validation error from inside apiHandler. Status 400. Body: { message: msg, error: msg, errorCode: "validation_failed", errors: { field: [msg] } }. Throw InvalidValueError from anywhere in the call stack, not just route handlers.',
        code: `import { InvalidValueError } from '@qnx/errors'

throw new InvalidValueError('Email is required.', { key: 'email' })
// → 400 { message: 'Email is required.', error: 'Email is required.', errorCode: 'validation_failed', errors: { email: ['Email is required.'] } }`
    },
    'custom-error': {
        description: 'Throw an error with another HTTP status from inside apiHandler. @qnx/errors has BadRequestError (400), NotFoundError (404), ForbiddenError (403), ConflictError (409) and TooManyRequestsError (429), each with a default message and errorCode. For any other status, ApiError responds with the given status and { message, error, errorCode }; errorCode is the code you pass, or one from the status, such as "unprocessable_entity" for 422. Pass { errors } to also include field errors. Extend ApiError for your own classes: the class name becomes the error\'s name. The status must be an integer from 400 to 599, or the constructor throws a RangeError.',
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
        description: 'Quick reference: which error class to throw for each case inside apiHandler.',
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
        description: 'Pass schemas for body, query and params as the first argument of apiHandler. They are checked before your function runs: an invalid request gets 400 { message: firstMsg, error: firstMsg, errors: { "field.path": [msg] } } with the errors of every part, and your function receives req.body, req.query and req.params as the schemas\' typed output, with defaults and coercions applied. Any Standard Schema works: zod 4, zod/mini, valibot, ArkType. An error that a validation library throws inside the function, such as from schema.parse(), is a 500: pass the schema to apiHandler instead. Where that is not possible yet, convert it in mapError (see server-error): check for the library\'s error class, add each of its errors to an ApiFieldErrors, and return a ValidationError with them. Nested paths use dot notation. A failure on a whole part, such as a missing request body, uses the key "body", "query" or "params". Needs a JSON body parser such as express.json().',
        code: `import { z } from 'zod'
import { apiHandler, initializeApiResponse } from '@qnx/response'

const createUser = z.object({
    name: z.string().min(2),
    email: z.email(),
    addresses: z.array(z.string()).default([])
})
const idParams = z.object({ id: z.coerce.number().int() })

router.post('/users', apiHandler({ body: createUser }, async (req) => {
    const user = await User.create(req.body) // { name: string; email: string; addresses: string[] }
    return initializeApiResponse().setStatusCode(201).setData(user).setMessage('User created.')
}))

router.get('/users/:id', apiHandler({ params: idParams }, async (req) => {
    return User.findById(req.params.id) // req.params.id is a number
}))
// Nested errors use dot notation: 'addresses.1', 'posts.0.tagUsers.2'
// "expected object, received undefined" means req.body is empty: the client sent no
// Content-Type: application/json header, or express.json() isn't installed.`
    },
    'handler-context': {
        description: "Give handlers the signed-in user, or any other context. A middleware finds out who sent the request, and a function such as getAuth(req) reads it in the handler. The middleware runs before the route's validation, so a request that isn't signed in gets a 401, not field errors. getAuth throws as well, so a route without the middleware answers 401 instead of running without a user. Load other context with a function too, such as const team = await loadTeam(req): what it throws becomes the response. createHandler, which 1.0.0-beta.3 to beta.6 had for this, was removed.",
        code: `import { UnauthenticatedUserError } from '@qnx/errors'
import { apiHandler } from '@qnx/response'
import type { Request } from 'express'

declare global {
    namespace Express {
        interface Request {
            auth?: { userId: string }
        }
    }
}

export const authenticate = apiHandler(async (req, _res, next) => {
    const auth = await verifyToken(req.get('authorization'))
    if (!auth) throw new UnauthenticatedUserError()
    req.auth = auth
    next()
})

export function getAuth(req: Pick<Request, 'auth'>) {
    if (!req.auth) throw new UnauthenticatedUserError()
    return req.auth
}

router.use(authenticate)

router.get('/me', apiHandler(async (req) => User.findById(getAuth(req).userId)))

router.get('/orders/:id', apiHandler({ params: idParams }, async (req) => {
    return Order.find(getAuth(req), req.params.id)
}))`
    },
    unauthenticated: {
        description: `Send an unauthenticated response. Status: 401. Throwing UnauthenticatedUserError sends { message, error, errorCode: "unauthenticated" } with the message you pass, or "Unauthenticated" without one.`,
        code: `import { errorApiResponse } from '@qnx/response'
import { UnauthenticatedUserError } from '@qnx/errors'

// ✅ Throw — apiHandler catches UnauthenticatedUserError automatically.
// → 401 { message: 'Session expired.', error: 'Session expired.', errorCode: 'unauthenticated' }
throw new UnauthenticatedUserError('Session expired.')

// In plain Express middleware → 401 { message: 'Unauthenticated', error: 'Unauthenticated', errorCode: 'unauthenticated' }
return errorApiResponse(res, new UnauthenticatedUserError())`
    },
    'server-error': {
        description: `Any error that isn't an \`ApiError\` or one from Express's own middleware, such as body-parser, is unexpected: it's sent as a 500 with only \`serverErrorMessage\` ("Something went wrong. Please try again."), and passed to \`onServerError\`. Its message and stack trace are never sent to the client, not even in development: read them in the server log.

| You throw | Status | Body | \`onServerError\` called |
| --- | --- | --- | --- |
| \`new Error('...')\`, a validation library's error from \`schema.parse()\`, or any other unknown value | 500 | \`{ message, error, errorCode: 'server_error' }\` | Yes |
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
        description: 'resourceRoute was removed in 1.0. Register each route with router.get/post/put/delete and apiHandler, which can then validate the request with schemas. A delete function that takes only req and returns nothing now sends 204.',
        code: `// 0.x
resourceRoute(router, { findAll, findOne, create, update, remove })

// 1.0
import { apiHandler } from '@qnx/response'

router.get('/', apiHandler(findAll))
router.get('/:id', apiHandler({ params: idParams }, findOne))
router.post('/', apiHandler({ body: createItem }, create))
router.put('/:id', apiHandler({ params: idParams, body: updateItem }, update))
router.delete('/:id', apiHandler({ params: idParams }, remove))`
    },
    'api-reference': {
        description: `Everything \`@qnx/response\` exports.

| Export | Purpose |
| --- | --- |
| \`apiHandler(fn)\`, \`apiHandler({ body, query, params }, fn)\` | Wraps a route or middleware: see handler-return-values. With schemas, validates the request first and types \`req\`: see zod-validation |
| \`asyncValidatorHandler\` | The old name of \`apiHandler\`: the same function, deprecated. Versions before 1.0.0-beta.4 have only this name |
| \`initializeApiResponse()\` | Starts a response. \`new ApiResponse()\` and \`ApiResponse.getInstance()\` do the same |
| \`setResponseOptions({ onServerError, mapError, serverErrorMessage })\` | \`onServerError(error, req)\` is called for unexpected errors (type \`ServerErrorHandler\`). \`mapError(error, req)\` turns other libraries' errors into an \`ApiError\` (type \`ErrorMapper\`), and \`serverErrorMessage\` sets the 500 message. See server-error |
| \`notFoundHandler\` | Express middleware that sends 404 \`{ message: 'Route not found.', error, errorCode: 'not_found' }\`: \`app.use(notFoundHandler)\` after your routes |
| \`apiErrorHandler\` | Express error middleware that sends errors the way the handler does: \`app.use(apiErrorHandler)\` after your routes |
| \`errorApiResponse(res, error)\` | Sends the response for any error, the way the handler does. Use it in plain Express code |

**Types:** \`RequestSchemas\` (\`{ body?, query?, params? }\`), \`ValidatedRequest<Schemas, Req>\` (the typed request), \`StandardSchemaV1\` (what a schema must implement), \`AsyncHandler\`, \`ExecuteFun\`, \`ResponseOptions\`, \`ServerErrorHandler\`, \`ErrorMapper\`, \`ApiSuccessBody\`, \`ApiErrorBody\`, \`ApiResponseBody\` (for typing clients and tests), \`AdditionalFields\`.

**Removed in 1.0:** \`resourceRoute\`, \`invalidApiResponse\`, \`invalidValueApiResponse\`, \`throwInvalidValueApiResponse\`, \`unauthenticateApiResponse\`, \`serverErrorApiResponse\`, \`setCallback\`, \`errorFormatter\`, \`ApiResponseErrorsValue\` (now \`ApiFieldErrors\` in \`@qnx/errors\`), \`.response(res)\` (now \`.send(res)\`), \`.setError()\`, \`.setServerError()\`, and \`createHandler\`, which only the betas had (see handler-context).

**\`ApiResponse\` methods** (each returns the instance, except \`send\`)

| Method | Sets |
| --- | --- |
| \`setData(data)\` | \`data\` |
| \`setMessage(message)\` | \`message\` |
| \`setStatusCode(code)\` | The HTTP status, 200-599. Without it, the status set with \`res.status()\`, or 400 with field errors, or 200. Throws a \`RangeError\` for any other value |
| \`setErrors(errors)\` | \`errors\`, one message or a list per field, or \`ApiFieldErrors\`. Without a message, the first field error is the message |
| \`setErrorCode(code)\` | \`errorCode\`, sent only from status 400. Without one, a 400 with field errors gets \`validation_failed\`, and other error responses a code from the status |
| \`setAdditional(fields)\` | Extra top-level fields; each call adds to the last. Throws a \`TypeError\` for \`data\`, \`message\`, \`error\`, \`errors\` or \`errorCode\` |
| \`send(res)\` | Sends it. Does nothing if a response was already sent. You don't need it when returning from \`apiHandler\` |`,
        code: `import { initializeApiResponse } from '@qnx/response'

return initializeApiResponse()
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
            description: 'Get documentation for @qnx/response — Express handler utilities that standardize HTTP response shapes. apiHandler validates requests with schemas and turns thrown errors into responses; initializeApiResponse controls the success response body. Read handler-return-values and server-error before shipping. Pass "all" for the full reference.',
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
