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

### With axios

axios throws for an error status. Its body is in `error.response.data`:

```ts
try {
  const { data: body } = await axios.get('/api/users/7')
  show(new ApiSuccessResponse<User>(body).getData())
} catch (thrown) {
  if (!axios.isAxiosError(thrown) || !thrown.response) throw thrown // no response, such as a network error
  toast(new ApiErrorResponse(thrown.response.data).getError())
}
```

### Typing bodies

The body types describe what `@qnx/response` sends, for example to type a body before you read it:

```ts
import type { ApiResponseValue } from '@qnx/client'

const body: ApiResponseValue<User> = await res.json()
```

## 📘 Reference

### `ApiSuccessResponse<T>`

| Method | Returns |
| ------ | ------- |
| `getData()` | `T` |
| `getMessage()` | `string \| undefined` |

### `ApiErrorResponse`

| Method | Returns |
| ------ | ------- |
| `getError()` | `string \| undefined`: the message, safe to show |
| `getErrorCode()` | `string`, such as `'validation_failed'`, `'not_found'` or `'server_error'` |
| `getErrors()` | `ApiResponseErrors`: `{}` when there are none |

### `ApiResponse<T>`

`getData()` (`T \| undefined`), `getMessage()`, `getError()`, `getErrorCode()` (`string \| undefined`) and `getErrors()` (`ApiResponseErrors`).

### Types

| Type | Shape |
| ---- | ----- |
| `ApiResponseValue<T>` | Any body: `data`, `message`, `error`, `errorCode`, `errors`, `serverError` and your own fields, all optional |
| `ApiSuccessResponseValue<T>` | `{ data?: T; message?: string }` and your own fields |
| `ApiErrorResponseValue` | `{ errorCode: string; message?; error?; errors?; serverError? }` |
| `ApiResponseErrors` | `Record<string, string[]>` |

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
