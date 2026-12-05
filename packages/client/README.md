# @qnx/client

`@qnx/client` gives you typed access to the JSON bodies an API built with [`@qnx/response`](https://github.com/yatendra121/qnx/tree/main/packages/response) sends: the data and message of a success, and the message, code and field errors of an error. Use it with any HTTP library: you fetch the body, it collects the fields.

> 🤖 MCP Server: `https://qnx-mcp-server.vercel.app/mcp/client`

---

## 📑 Table of Contents

- [Features](#-features)
- [Installation](#-installation)
- [Quick start](#-quick-start)
- [Usage](#-usage)
  - [A success](#a-success)
  - [An error](#an-error)
  - [When you don't know which](#when-you-dont-know-which)
  - [Is it an error body?](#is-it-an-error-body)
  - [Lists with paging](#lists-with-paging)
  - [With axios](#with-axios)
  - [Typing bodies](#typing-bodies)
- [Reference](#-reference)
- [Upgrading from 0.x](#-upgrading-from-0x)
- [MCP Server](#-mcp-server)
- [Contributing](#-contributing)
- [License](#-license)

## ✨ Features

| Feature | Description |
| ------- | ----------- |
| 🎯 **Typed data** | `getData()` returns the type you declare |
| 📝 **Form-ready field errors** | `getErrors()` is always an object, such as `{ email: ['Email is taken.'] }` |
| 🛡️ **Error body check** | `isApiErrorResponse(body)` tells a `@qnx/response` error body from anything else, whatever the status |
| 📄 **Typed extra fields** | `getField('total')` reads paging fields with the type you declare |
| 🔌 **Any HTTP library** | It reads a body you already have, so `fetch`, axios, Angular and ofetch all work |
| 🪶 **No dependencies** | It runs in browsers and Node.js 18+ |
| 🔗 **Matches the server** | Its types match what `@qnx/response` 1.0 sends, and a test checks they stay that way |

## 📦 Installation

```bash
# npm
npm install @qnx/client

# yarn
yarn add @qnx/client

# pnpm
pnpm install @qnx/client
```

## 🚀 Quick start

```ts
import { ApiErrorResponse, ApiSuccessResponse } from '@qnx/client'

type User = { id: number; name: string }

const res = await fetch('/api/users/7')
const body = await res.json()

if (res.ok) {
  const user = new ApiSuccessResponse<User>(body).getData()
  console.log(user.name)
} else {
  const error = new ApiErrorResponse(body)
  console.error(error.getErrorCode(), error.getError()) // 'not_found' 'No such user.'
}
```

## 🧩 Usage

### A success

```ts
const response = new ApiSuccessResponse<User>(body)

response.getData() // User
response.getMessage() // 'User created.', or undefined
```

`getData()` returns the type you declare. Nothing checks the body at runtime.

### An error

```ts
const error = new ApiErrorResponse(body)

error.getError() // 'Email is taken.', safe to show to the user
error.getErrorCode() // 'conflict', a stable string to switch on
error.getErrors() // { email: ['Email is taken.'] }, or {} when there are none
```

`getErrorCode()` returns an `ApiErrorCode`, so your editor suggests the built-in codes in a `switch`. Your own codes, such as `'email_taken'`, work too:

```ts
switch (error.getErrorCode()) {
  case 'validation_failed': form.setErrors(error.getErrors()); break
  case 'unauthenticated': redirectToLogin(); break
  case 'email_taken': showEmailHint(); break
  default: toast(error.getError())
}
```

Show field errors next to their inputs:

```ts
if (error.getErrorCode() === 'validation_failed') form.setErrors(error.getErrors())
else toast(error.getError())
```

### When you don't know which

`ApiResponse` has every getter. An error body always has an `errorCode`, and a success never does:

```ts
const response = new ApiResponse<User>(body)

if (response.getErrorCode()) toast(response.getError())
else show(response.getData()) // User | undefined
```

### Is it an error body?

`isApiErrorResponse(body)` is true when the body is an error that `@qnx/response` sent: an object with a string `errorCode`. Every error body has one, whatever its status, and a success never does. It narrows `unknown` to `ApiErrorResponseValue`, so you can pass the body straight to `ApiErrorResponse`.

Decide by the body, not by a list of statuses. A list such as 400 and 422 misses the field errors of a 409 `ConflictError` and the messages of 403, 404 and 429. The check also rejects a body that didn't come from your API, such as a proxy's HTML 502 page.

```ts
import { ApiErrorResponse, isApiErrorResponse } from '@qnx/client'

if (isApiErrorResponse(body)) {
  const error = new ApiErrorResponse(body)
  form.setErrors(error.getErrors()) // {} when there are none
  toast(error.getError())
} else {
  toast('Something went wrong. Please try again.') // not an API error, such as a proxy page
}
```

### Lists with paging

On the server, `data` is the list and paging fields are added with `setAdditional`:

```ts
// server
return initializeApiResponse().setData(rows).setAdditional({ total, page })
// sends { "data": [...], "total": 41, "page": 1 }
```

Declare those fields as the second type argument of `ApiSuccessResponse`, and `getField()` returns them typed:

```ts
const list = new ApiSuccessResponse<User[], { total: number; page: number }>(body)

list.getData() // User[]
list.getField('total') // number
list.getField('limit') // TypeScript error: not declared
```

Like `getData()`, nothing checks the fields at runtime. Without the second type argument, `getField()` returns `unknown`.

`ApiResponse` takes the same second type argument. There `getField()` also includes `undefined`, because an error body has no paging fields:

```ts
const response = new ApiResponse<User[], { total: number }>(body)

response.getField('total') // number | undefined
```

### With axios

axios throws for an error status. Its body is in `error.response.data`, and `isApiErrorResponse` checks it:

```ts
import axios from 'axios'
import { ApiErrorResponse, ApiSuccessResponse, isApiErrorResponse } from '@qnx/client'

try {
  const { data: body } = await axios.get('/api/users/7')
  show(new ApiSuccessResponse<User>(body).getData())
} catch (thrown) {
  const body: unknown = axios.isAxiosError(thrown) ? thrown.response?.data : undefined
  if (!isApiErrorResponse(body)) throw thrown // no response, a cancelled request, or not from the API
  toast(new ApiErrorResponse(body).getError())
}
```

### Typing bodies

The body types describe what `@qnx/response` sends, for example to type a body before you read it:

```ts
import type { ApiResponseValue } from '@qnx/client'

const body: ApiResponseValue<User> = await res.json()
```

## 📘 Reference

### `ApiSuccessResponse<T, Extra>`

`Extra` types the fields added with `setAdditional`, such as `{ total: number }`. It defaults to `Record<string, unknown>`.

| Method | Returns |
| ------ | ------- |
| `getData()` | `T` |
| `getMessage()` | `string \| undefined` |
| `getField(name)` | `Extra[name]`, such as `number` for `getField('total')` |

### `isApiErrorResponse(value)`

Returns `true`, and narrows `value` to `ApiErrorResponseValue`, when `value` is an object with a string `errorCode`. Otherwise `false`, including for `null`, strings and success bodies.

### `ApiErrorResponse`

| Method | Returns |
| ------ | ------- |
| `getError()` | `string \| undefined`: the message, safe to show |
| `getErrorCode()` | `ApiErrorCode`, such as `'validation_failed'`, `'not_found'` or `'server_error'` |
| `getErrors()` | `ApiResponseErrors`: `{}` when there are none |

### `ApiResponse<T, Extra>`

`getData()` (`T \| undefined`), `getMessage()`, `getError()`, `getErrorCode()` (`ApiErrorCode \| undefined`), `getErrors()` (`ApiResponseErrors`) and `getField(name)` (`Extra[name] \| undefined`).

### Types

| Type | Shape |
| ---- | ----- |
| `ApiResponseValue<T, Extra>` | Any body: `data`, `message`, `error`, `errorCode`, `errors`, `serverError` and your own fields typed by `Extra`, all optional |
| `ApiSuccessResponseValue<T, Extra>` | `{ data?: T; message?: string }` and your own fields, typed by `Extra` |
| `ApiErrorResponseValue` | `{ errorCode: string; message?; error?; errors?; serverError? }` |
| `ApiResponseErrors` | `Record<string, string[]>` |
| `ApiErrorCode` | The codes the `@qnx/errors` classes send, `'validation_failed'`, `'bad_request'`, `'unauthenticated'`, `'forbidden'`, `'not_found'`, `'conflict'`, `'too_many_requests'` and `'server_error'`, or any other string, such as your own `'email_taken'` |

`serverError` is only sent when the server turns on `exposeServerError`, for development.

## ⬆️ Upgrading from 0.x

The classes and types keep their names. What changed:

| 0.x | 1.0 |
| --- | --- |
| `getErrors()` returns `undefined` when there are none | It returns `{}` |
| `ApiSuccessResponse.getMessage()` is typed `string` | `string \| undefined`, as the server may leave it out |
| `ApiErrorResponse.getError()` is typed `string` | `string \| undefined` |
| `ApiErrorResponseValue` needs `errors` and `error` | It needs `errorCode`, which `@qnx/response` 1.0 always sends |
| `T` defaults to `any` | `unknown`: pass the type, as in `new ApiResponse<User>(body)` |
| `serverError: any` | Typed as `{ name?; message?; stack? }` |
| The IIFE build for `<script>` tags | Removed. Load the ESM build from a CDN, such as `https://cdn.jsdelivr.net/npm/@qnx/client/+esm` |

## 🤖 MCP Server

AI tools for this package are available via the [QNX MCP Server](https://qnx-mcp-server.vercel.app).

**Endpoint:** `https://qnx-mcp-server.vercel.app/mcp/client`

| Tool | Description |
| ---- | ----------- |
| `get-client-docs` | Documentation for ApiResponse, ApiSuccessResponse, ApiErrorResponse classes, TypeScript types, and usage patterns |
| `build-client-response` | Instantiate a response class with real values — see what each method returns |

**Supported clients:** Claude Desktop · Claude Code · Cursor · Windsurf · Cline · Continue.dev · Codex CLI · ChatGPT Desktop

### HTTP (Streamable HTTP)

```json
{
  "mcpServers": {
    "qnx-client": {
      "url": "https://qnx-mcp-server.vercel.app/mcp/client"
    }
  }
}
```

### stdio (via npx)

```json
{
  "mcpServers": {
    "qnx-client": {
      "command": "npx",
      "args": ["-y", "@qnx/mcp", "client"]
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
