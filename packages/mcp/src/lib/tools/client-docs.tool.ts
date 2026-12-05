import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { readOnlyTool, textResult } from './shared'

const topics = ['install', 'handling-responses', 'other-libraries', 'errors', 'types', 'upgrading', 'all'] as const

export const clientDocs: Record<Exclude<(typeof topics)[number], 'all'>, string> = {
    install: `## Install

\`\`\`bash
npm install @qnx/client
\`\`\`

It has no dependencies and runs in browsers and Node.js. It gives typed access to a body you already have: \`ApiSuccessResponse\`, \`ApiErrorResponse\` and \`ApiResponse\`, plus the body types. It doesn't make requests: use fetch, axios or any other library.`,

    'handling-responses': `## Handling Real Responses

Decide success from the status, then read the body with the class for it. \`instanceof\` tells the two apart:

\`\`\`ts
import { ApiErrorResponse, ApiSuccessResponse } from '@qnx/client'

async function apiRequest<T>(path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    // Without this, express.json() leaves req.body empty and validation fails
    headers: { 'Content-Type': 'application/json', ...init?.headers }
  })
  // A 204 has no body
  const body = res.status === 204 ? {} : await res.json()
  return res.ok ? new ApiSuccessResponse<T>(body) : new ApiErrorResponse(body)
}

async function loadUser(id: number) {
  const result = await apiRequest<{ id: number; name: string }>(\`/api/users/\${id}\`)
  if (result instanceof ApiErrorResponse) {
    console.error(result.getErrorCode(), result.getError())
    return undefined
  }
  return result.getData()
}
\`\`\`

\`fetch\` rejects when there's no connection, and \`res.json()\` throws for a body that isn't JSON, such as a proxy's HTML error page. Catch those where you call \`apiRequest\`.

What \`@qnx/response\` 1.0 really sends, and what you get:

| Server | Response | Read with |
| --- | --- | --- |
| \`return user\` | 200 \`{ data }\` | \`getData()\`: user, \`getMessage()\`: undefined |
| \`.setData(user).setMessage('Created.').setStatusCode(201)\` | 201 \`{ data, message }\` | \`getData()\`, \`getMessage()\`: 'Created.' |
| Message only, such as a delete | 200 \`{ message }\` | \`getData()\`: undefined, \`getMessage()\` |
| Returns nothing | 204, no body | Nothing to read |
| \`ValidationError\` or a failed request schema | 400 \`{ message, error, errorCode, errors }\` | \`getErrorCode()\`: 'validation_failed', \`getErrors()\` per field |
| \`UnauthenticatedUserError\` | 401 | \`getErrorCode()\`: 'unauthenticated' |
| \`NotFoundError\` or \`notFoundHandler\` | 404 | \`getErrorCode()\`: 'not_found' |
| \`ApiError\` with \`code\` | any 4xx/5xx | \`getErrorCode()\`: that code |
| An unexpected \`Error\` | 500 with \`serverErrorMessage\` | \`getErrorCode()\`: 'server_error', \`getError()\`: the safe message |

\`getError()\` is safe to show. \`serverError\`, sent only with \`exposeServerError\`, is for debugging: never show it.`,

    'other-libraries': `## axios, Angular, ofetch

These libraries parse the body and throw for an error status. Pass the body to the class:

\`\`\`ts
import axios from 'axios'
import { ApiErrorResponse, ApiSuccessResponse } from '@qnx/client'

async function createUser(input: { email: string; name: string }) {
  try {
    const { data: body } = await axios.post('/api/users', input)
    return new ApiSuccessResponse<{ id: number }>(body).getData()
  } catch (thrown) {
    // No response, such as a network error: nothing to read
    if (!axios.isAxiosError(thrown) || !thrown.response) throw thrown
    const error = new ApiErrorResponse(thrown.response.data)
    if (error.getErrorCode() === 'validation_failed') return error.getErrors()
    throw thrown
  }
}
\`\`\`

The error body is in Angular's \`HttpErrorResponse.error\` and in ofetch's \`FetchError.data\` (Nuxt's \`$fetch\`).

**Decide by the body, not the status.** \`isApiErrorResponse(body)\` is true for every error body \`@qnx/response\` sends, whatever its status, and false for a success or a body from something else, such as a proxy's HTML page. A status list such as 400 and 422 misses the field errors of a 409 \`ConflictError\` and the messages of 403, 404 and 429:

\`\`\`ts
import axios from 'axios'
import { ApiErrorResponse, isApiErrorResponse } from '@qnx/client'

declare function setErrors(errors: Record<string, string[]>): void
declare function toast(message: string): void

async function save(input: { email: string }) {
  try {
    await axios.post('/api/users', input)
  } catch (thrown) {
    const body: unknown = axios.isAxiosError(thrown) ? thrown.response?.data : undefined
    if (!isApiErrorResponse(body)) throw thrown // no response, cancelled, or not from the API
    const error = new ApiErrorResponse(body)
    setErrors(error.getErrors())
    toast(error.getError() ?? 'Something went wrong.')
  }
}
\`\`\`

**Lists with paging.** The server sends \`{ data: [...], total, page }\` with \`setAdditional\`. Declare those fields as the second type argument:

\`\`\`ts
import { ApiSuccessResponse } from '@qnx/client'

type User = { id: number }
declare const body: { data: User[]; total: number; page: number }

const list = new ApiSuccessResponse<User[], { total: number; page: number }>(body)
const users = list.getData() // User[]
const total = list.getField('total') // number
\`\`\`

\`ApiResponse<T, Extra>\` has the same \`getField()\`, returning \`Extra[name] | undefined\`, as an error body has no paging fields.`,

    errors: `## \`ApiErrorResponse\`

| Method | Returns |
| --- | --- |
| \`getError()\` | The message, safe to show, or undefined |
| \`getErrorCode()\` | The \`errorCode\`, such as \`'validation_failed'\`, \`'not_found'\` or \`'server_error'\` |
| \`getErrors()\` | Field errors, \`{ email: ['Email is taken.'] }\`. Always an object: \`{}\` when there are none |

**Form field errors**
\`\`\`ts
import { ApiErrorResponse } from '@qnx/client'

declare const body: { errorCode: string }
declare function setErrors(errors: Record<string, string[]>): void

const error = new ApiErrorResponse(body)
if (error.getErrorCode() === 'validation_failed') setErrors(error.getErrors())
const emailMessage = error.getErrors().email?.[0]
\`\`\`

\`ApiResponse\` has the same getters plus \`getData()\` and \`getMessage()\`, for a body that may be either. An error body always has an \`errorCode\`, and a success never does. \`isApiErrorResponse(body)\` checks exactly that, and narrows an \`unknown\` body to \`ApiErrorResponseValue\`.`,

    types: `## TypeScript Types

The bodies \`@qnx/response\` sends. A type test keeps them in line with the server's types.

\`\`\`ts
import { ApiResponse } from '@qnx/client'
import type { ApiResponseValue } from '@qnx/client'

type User = { id: number }
declare const body: ApiResponseValue<User>
const user = new ApiResponse(body).getData() // User | undefined
\`\`\`

| Type | Description |
| --- | --- |
| \`ApiResponseValue<T, Extra>\` | Any body: \`data\`, \`message\`, \`error\`, \`errorCode\`, \`errors\`, \`serverError\`, all optional, plus \`setAdditional\` fields typed by \`Extra\` |
| \`ApiSuccessResponseValue<T, Extra>\` | \`{ data?, message? }\` plus \`setAdditional\` fields, typed by \`Extra\` |
| \`ApiErrorResponseValue\` | \`{ errorCode, message?, error?, errors?, serverError? }\` |
| \`ApiResponseErrors\` | \`Record<string, string[]>\` |
| \`ApiErrorCode\` | What \`getErrorCode()\` returns: \`'validation_failed'\`, \`'bad_request'\`, \`'unauthenticated'\`, \`'forbidden'\`, \`'not_found'\`, \`'conflict'\`, \`'too_many_requests'\`, \`'server_error'\`, or your own code |`,

    upgrading: `## Upgrading from 0.x

The classes and types keep their names. What changed:

| 0.x | 1.0 |
| --- | --- |
| \`getErrors()\` is undefined without field errors | It returns \`{}\` |
| \`ApiSuccessResponse.getMessage()\` and \`ApiErrorResponse.getError()\` typed \`string\` | \`string \\| undefined\` |
| \`ApiErrorResponseValue\` needs \`errors\` and \`error\` | It needs \`errorCode\`, which every 1.0 error body has |
| \`T\` defaults to \`any\` | \`unknown\`: pass the type, as in \`new ApiResponse<User>(body)\` |
| \`serverError: any\` | Typed \`{ name?, message?, stack? }\` |
| \`if (res.getError())\` to detect a failure | Check \`res.ok\` or \`getErrorCode()\`: an error sent without a message has no \`error\` |
| The IIFE build | Removed: load the ESM build from a CDN |`
}

export function registerClientDocsTool(server: McpServer) {
    server.registerTool(
        'get-client-docs',
        {
            ...readOnlyTool('@qnx/client docs'),
            description: 'Get documentation for @qnx/client, which gives typed access to @qnx/response API bodies in a frontend: ApiSuccessResponse (getData, getMessage), ApiErrorResponse (getError, getErrorCode, getErrors) and ApiResponse (all of them), with any HTTP library. Read handling-responses first. Pass "all" for the full reference.',
            inputSchema: {
                topic: z.enum(topics).describe(
                    'install | handling-responses | other-libraries | errors | types | upgrading | all'
                )
            }
        },
        async ({ topic }) => textResult(
            topic === 'all'
                ? ['# `@qnx/client` Reference\n', ...Object.values(clientDocs)].join('\n\n---\n\n')
                : clientDocs[topic]
        )
    )
}
