import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { McpServerConfig } from '../server'
import { readOnlyTool, textResult } from './shared'
// The repo's BREAKING_CHANGES.md, bundled at build time, so the guide and the file never differ.
// It is a document at the repo root, not another project's code, which this rule guards.
// eslint-disable-next-line @nx/enforce-module-boundaries
import breakingChanges from '../../../../../BREAKING_CHANGES.md?raw'

export interface Guide {
    packages: (keyof McpServerConfig)[]
    text: string
}

/** Every fenced TypeScript block here is executed against the real packages by tools.contract.spec.ts. */
export const guides: Record<string, Guide> = {
    'crud-api': {
        packages: ['response', 'errors'],
        text: `# Build a CRUD API

Uses \`@qnx/response\` and \`@qnx/errors\`. Install with:

\`\`\`bash
npm install @qnx/response @qnx/errors express zod@4
\`\`\`

\`\`\`ts
import express from 'express'
import { z } from 'zod'
import { apiErrorHandler, asyncValidatorHandler, initializeApiResponse, notFoundHandler } from '@qnx/response'
import { NotFoundError } from '@qnx/errors'

const app = express()
app.use(express.json()) // without this, req.body is empty and validation fails

const itemBody = z.object({ name: z.string().min(1) })
const itemParams = z.object({ id: z.coerce.number().int() })
const items = new Map([[1, { id: 1, name: 'First' }]]) // replace with your database

const findItem = (id: number) => {
    const item = items.get(id)
    if (!item) throw new NotFoundError('Item not found.')
    return item
}

const router = express.Router()
router.get('/', asyncValidatorHandler(async () => [...items.values()]))
router.get('/:id', asyncValidatorHandler({ params: itemParams }, async (req) => findItem(req.params.id)))
router.post('/', asyncValidatorHandler({ body: itemBody }, async (req) => {
    const item = { id: items.size + 1, ...req.body }
    items.set(item.id, item)
    return initializeApiResponse().setStatusCode(201).setData(item).setMessage('Created.')
}))
router.put('/:id', asyncValidatorHandler({ params: itemParams, body: itemBody }, async (req) => {
    const item = { ...findItem(req.params.id), ...req.body }
    items.set(item.id, item)
    return initializeApiResponse().setData(item).setMessage('Updated.')
}))
router.delete('/:id', asyncValidatorHandler({ params: itemParams }, async (req) => {
    items.delete(findItem(req.params.id).id)
    // Returning nothing sends 204 No Content
}))
app.use('/items', router)

app.use(notFoundHandler) // unknown routes get a JSON 404
app.use(apiErrorHandler) // malformed JSON and next(err) get a JSON error
\`\`\`

| Request | Response |
| --- | --- |
| \`GET /items\` | 200 \`{ data: [...] }\` |
| \`GET /items/99\` | 404 \`{ message: 'Item not found.', error, errorCode: 'not_found' }\` |
| \`POST /items\` with a valid body | 201 \`{ data, message }\` |
| \`POST /items\` with \`{ name: '' }\` | 400 \`{ message, error, errorCode: 'validation_failed', errors: { name: [...] } }\` |
| \`DELETE /items/1\` | 204, no body |

Before production, see the production-checklist guide.`
    },
    'server-and-client': {
        packages: ['response', 'errors', 'client'],
        text: `# Connect a Frontend to the API

Uses \`@qnx/client\` to read what \`@qnx/response\` sends. Install with \`npm install @qnx/client\`.

**Read the body with the class for it.** The status says whether the request succeeded; \`ApiSuccessResponse\` and \`ApiErrorResponse\` give typed access to the body.

\`\`\`ts
import { ApiErrorResponse, ApiSuccessResponse } from '@qnx/client'

export async function apiRequest<T>(path: string, init?: RequestInit) {
    const res = await fetch(path, {
        ...init,
        // Without this, express.json() leaves req.body empty and validation fails
        headers: { 'Content-Type': 'application/json', ...init?.headers }
    })
    // A 204 has no body
    const body = res.status === 204 ? {} : await res.json()
    return res.ok ? new ApiSuccessResponse<T>(body) : new ApiErrorResponse(body)
}
\`\`\`

**Using it**: an error has \`getErrorCode()\`, \`getError()\` (always safe to show) and \`getErrors()\` (\`{}\` when there are none).

\`\`\`text
const result = await apiRequest<User>('/api/users', { method: 'POST', body: JSON.stringify(form) })
if (result instanceof ApiErrorResponse) {
    if (result.getErrorCode() === 'unauthenticated') redirectToLogin()
    else if (result.getErrorCode() === 'validation_failed') showFieldErrors(result.getErrors())
    else showToast(result.getError())
} else {
    showToast(result.getMessage())
}
\`\`\`

\`fetch\` rejects when the server can't be reached, and \`res.json()\` throws for a body that isn't JSON, such as a proxy's HTML error page: catch those around the call.

With axios, Angular or ofetch, pass the body they give you to the same classes: get-client-docs with topic other-libraries.

If the server turns on \`exposeServerError\`, an unexpected 500 also holds \`serverError\` with a stack trace. Use it to debug, never show it.`
    },
    'auth-session': {
        packages: ['crypto', 'response', 'errors'],
        text: `# Add Login, Sessions and Logout

Uses \`@qnx/crypto\` for tokens. First generate your keys: see get-crypto-docs with topic setup.

**Auth tokens never expire on their own**, because they have no \`exp\` claim. The session record below is what ends a session, so it's required rather than optional.

\`\`\`ts
import express from 'express'
import { decryptAuthToken, generateAuthToken } from '@qnx/crypto'
import { UnauthenticatedUserError } from '@qnx/errors'
import { asyncValidatorHandler, initializeApiResponse } from '@qnx/response'

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

// Replace with a database table keyed by jti
const sessions = new Map<string, { userId: string; expiresAt: number }>()

async function requireSession(req: express.Request) {
    const token = req.headers.authorization?.replace(/^Bearer /, '')
    if (!token) throw new UnauthenticatedUserError('Missing token')

    // decryptAuthToken throws for a changed token, or one made with different keys
    const payload = await decryptAuthToken(token).catch(() => {
        throw new UnauthenticatedUserError('Invalid token')
    })

    const jti = payload.jti as string
    const session = sessions.get(jti)
    if (!session || session.expiresAt < Date.now()) {
        sessions.delete(jti)
        throw new UnauthenticatedUserError('Session expired')
    }
    return { jti, userId: session.userId }
}

const router = express.Router()

router.post('/login', asyncValidatorHandler(async (req) => {
    // Replace with your own password check. Throw UnauthenticatedUserError if it fails.
    const user = await checkCredentials(req.body)

    const { token, dbToken } = await generateAuthToken(String(user.id))
    sessions.set(dbToken, { userId: String(user.id), expiresAt: Date.now() + SESSION_TTL_MS })
    return initializeApiResponse().setData({ token }).setMessage('Logged in.')
}))

router.get('/me', asyncValidatorHandler(async (req) => {
    const { userId } = await requireSession(req)
    return { userId }
}))

router.post('/logout', asyncValidatorHandler(async (req) => {
    const { jti } = await requireSession(req)
    sessions.delete(jti)
    return initializeApiResponse().setMessage('Logged out.')
}))
\`\`\`

Every failure above responds 401 with \`{ message, error, errorCode: 'unauthenticated' }\`, where \`message\` is the one you pass, such as 'Session expired'. Clients can show it, and check \`errorCode\` to send the user to sign in. For login itself, use one message for a wrong email and a wrong password, so the response doesn't reveal which accounts exist.

Storing the token in an \`httpOnly\` cookie rather than in JavaScript protects it from cross-site scripting. If you do, read it from the cookie in \`requireSession\` and add CSRF protection.`
    },
    'production-checklist': {
        packages: ['response', 'errors', 'client', 'crypto', 'winston', 'log'],
        text: `# Production Checklist

What the happy-path docs don't show. Each item is a real behaviour of the packages.

## \`@qnx/response\` and \`@qnx/errors\`

- [ ] **Keep \`exposeServerError\` off in production.** It's off by default; if you turn it on for development, tie it to the environment, because it sends the message and stack trace of unexpected errors: get-response-docs with pattern server-error.
- [ ] **Log your errors.** \`onServerError(error, req)\` only sees unexpected errors. Log the original yourself before throwing \`ServerError\` or \`ApiError\`.
- [ ] **Convert database errors in one place.** Use the \`mapError\` option instead of a try/catch around each query, for example to send 409 for a unique violation.
- [ ] **Register \`notFoundHandler\` and \`apiErrorHandler\` after your routes,** so unmatched routes get a JSON 404, malformed JSON gets 400 and oversized bodies 413 instead of 500.
- [ ] **Return a body where the client expects one.** A route that returns nothing answers 204 No Content, and middleware mounted with \`app.use()\` continues to the next handler: get-response-docs with pattern handler-return-values.
- [ ] **Set non-200 statuses.** A create responds 200 unless you call \`setStatusCode(201)\`.
- [ ] **Don't rely on the \`ValidationError\` message** to reach the client. The first field error is sent instead. \`UnauthenticatedUserError\` messages are sent, so keep them safe to show.

## \`@qnx/client\`

- [ ] **Decide success from the status** (\`res.ok\`), then read the body with \`ApiSuccessResponse\` or \`ApiErrorResponse\`: get-client-docs with topic handling-responses.
- [ ] **Send \`Content-Type: application/json\`** on requests with a JSON body.

## \`@qnx/crypto\`

- [ ] **Enforce session lifetime yourself.** Auth tokens have no \`exp\` claim: get-guide with topic auth-session.
- [ ] **Keep private keys out of git,** and use separate keys per environment.
- [ ] **Set \`expirationTime\`** on every \`jwtSign\` call. Without it, the token never expires.
- [ ] **Use a long enough HMAC secret:** at least 32 bytes for HS256. jose accepts shorter ones.
- [ ] **Check PEM line breaks** on your host: get-crypto-docs with topic setup.

## \`@qnx/winston\`

- [ ] **Log requests and unexpected errors once:** \`app.use(requestLogger)\` before your routes and \`setResponseOptions({ onServerError: logServerError })\`. Don't log and rethrow in handlers: get-file-logger-docs with topic request-logging.
- [ ] **Set \`NODE_ENV=production\`,** so the console writes JSON lines at level \`info\`. \`LOG_LEVEL\` changes the level.
- [ ] **Choose console or files.** On containers and serverless hosts, keep the console and let the platform collect it. Turn on \`configureLogger({ file: true })\` only on servers with a lasting, writable disk.
- [ ] **Don't log secrets.** Metadata is written as it is, so avoid logging whole request bodies with passwords or tokens. Paths are logged without their query string.
- [ ] **Decide about uncaught exceptions.** By default Node prints them and exits. \`configureLogger({ handleExceptions: true })\` logs them first, then exits with code 1.

## \`@qnx/log\`

- [ ] **Use it for development and scripts.** It only writes to the console, so use \`@qnx/winston\` for lasting records.`
    },
    'upgrade-to-1.0': {
        packages: ['response', 'errors', 'client'],
        // Links to other files in the repo point to the packages' npm pages instead.
        text: breakingChanges.replace(
            /\]\(packages\/([a-z-]+)\/README\.md[^)]*\)/g,
            '](https://www.npmjs.com/package/@qnx/$1)'
        )
    }
}

function guidesFor(config: McpServerConfig) {
    return Object.entries(guides)
        .filter(([, { packages }]) => packages.some((name) => config[name]))
        .map(([topic]) => topic)
}

export function registerGuideTool(server: McpServer, config: McpServerConfig) {
    const topics = guidesFor(config)
    if (topics.length === 0) return

    server.registerTool(
        'get-guide',
        {
            ...readOnlyTool('End-to-end guides'),
            description: 'Get an end-to-end guide that shows how the @qnx/* packages work together, with tested code. Use it when building a feature rather than looking up one function. crud-api: an API with validation and errors. server-and-client: a frontend reading those responses. auth-session: login, sessions and logout. production-checklist: what to check before shipping. upgrade-to-1.0: every breaking change from 0.x to 1.0 and how to upgrade.',
            inputSchema: {
                topic: z.enum(topics as [string, ...string[]]).describe(topics.join(' | '))
            }
        },
        async ({ topic }) => textResult(guides[topic].text)
    )
}
