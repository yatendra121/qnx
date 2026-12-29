## 1.0.0-beta.9 (2026-12-29)

### 🩹 Fixes

- @qnx/errors: the new class ApiFieldErrors collects the field errors of several checks, so a client gets them all in one response. Pass it as errors to any error class, or to setErrors(). Creating an error now checks its field errors: a TypeError unless each field has a message or a list of messages, empty fields are left out, and a repeated message is kept once. Breaking: without a code of its own, a 401 sends unauthenticated instead of unauthorized, and a 500 sends server_error instead of internal_server_error. @qnx/response: Breaking: a ZodError thrown by your own code, such as by schema.parse(req.body), is a 500 instead of a 400, like the error of any other validation library. Pass the schema to apiHandler, or convert the error in mapError, as the new Limitations section of the README shows for zod, valibot and yup. It needs @qnx/errors 1.0.0-beta.9, so update both together. @qnx/mcp: npx @qnx/mcp@next installs again. The guide to every change is BREAKING_CHANGES.md ([fff5c7b](https://github.com/yatendra121/qnx/commit/fff5c7b))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.8 (2026-12-25)

### 🩹 Fixes

- @qnx/response: the README now says that validated params reach only the later handlers of the same route, because Express sets req.params again for each route. The parsed body and query reach every later handler, as before. No code changes since 1.0.0-beta.7 ([2ea51eb](https://github.com/yatendra121/qnx/commit/2ea51eb))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.7 (2026-12-24)

### 🩹 Fixes

- @qnx/response: a function's parameters now decide what apiHandler does, as in plain Express. (req) returns the response, and returning nothing sends a 204. (req, res) can also respond itself, now or later in a callback. (req, res, next) is middleware and has to call next(). Security: middleware mounted with use() no longer continues by itself, which let requests past a login check that decided in a callback. Breaking: use() middleware must call next(), a function that takes res must respond or return a value, and createHandler is removed with its types ContextHandler and ContextExecuteFun (read the user with a function such as getAuth(req) instead). The exposeServerError option is removed too, here and from the @qnx/client types: the details of an unexpected error are only in the server log. mapError also receives ZodErrors and Express's own errors, and an ApiResponse subclass's own properties are no longer sent (use setAdditional). Fixes: errors from Express's middleware keep their 5xx status, such as a 503 for a timeout, late errors reach onServerError, and leftover stream headers no longer break an error response. Every handler that compiles in plain Express also compiles in apiHandler, and each of req.params is a string without a schema. The guide to every change is BREAKING_CHANGES.md ([709d4d6](https://github.com/yatendra121/qnx/commit/709d4d6))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.6 (2026-12-22)

### 🩹 Fixes

- @qnx/response: fix two crashes of the whole process, from a handler that returned a stream of a missing file and from an async mapError that rejected. Middleware mounted with use() after a route that called next() now continues the chain instead of answering 204. A returned Error gets the same response as a thrown one, a returned stream, fetch Response or Blob is a 500 instead of a 200 with its internal state, and a URL parameter that can't be decoded is a 400 instead of a 500. Returned data uses the status set with res.status(), and 4xx http-errors keep their headers, such as WWW-Authenticate. setAdditional accepts values typed as an interface. The README is rewritten ([8595866](https://github.com/yatendra121/qnx/commit/8595866))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.5 (2026-12-21)

### 🩹 Fixes

- @qnx/response: res.sendFile, res.download and res.render now work in apiHandler and createHandler handlers, which sent an empty 204 before the file or view. A 4xx error from Express that isn't safe to show, such as a missing file, now gets its own status with the status text as the message instead of a 500, and no longer reaches mapError ([7568349](https://github.com/yatendra121/qnx/commit/7568349))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.4 (2026-12-13)

### 🩹 Fixes

- @qnx/response: asyncValidatorHandler is now called apiHandler. The old name still works as a deprecated alias of the same function. Errors thrown at startup for a mistake now say apiHandler. @qnx/mcp: docs and examples use apiHandler, and review-code and diagnose-error recognise both names ([998032e](https://github.com/yatendra121/qnx/commit/998032e))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.3 (2026-12-13)

### 🩹 Fixes

- @qnx/response: add createHandler({ context }), a version of asyncValidatorHandler whose functions also receive a typed context, such as the signed-in user, as (req, ctx, res, next). asyncValidatorHandler and createHandler now throw at startup for schemas that are undefined or passed after the function, such as { body: undefined }, which skipped validation in earlier betas ([b3d33ab](https://github.com/yatendra121/qnx/commit/b3d33ab))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.2 (2026-12-05)

### 🩹 Fixes

- @qnx/client: add isApiErrorResponse(body) to recognise every @qnx/response error body whatever its status, typed setAdditional fields with getField() on ApiSuccessResponse and ApiResponse, and the ApiErrorCode type for getErrorCode(). Docs: a New in 1.0 section in BREAKING_CHANGES.md, and which version the hosted MCP server covers ([8c56dd5](https://github.com/yatendra121/qnx/commit/8c56dd5))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.1 (2026-12-05)

### 🩹 Fixes

- Add BREAKING_CHANGES.md, a guide to every change from 0.8.19 to 1.0, and serve it from the MCP server as the get-guide topic upgrade-to-1.0 ([03f2165](https://github.com/yatendra121/qnx/commit/03f2165))

### ❤️ Thank You

- yatendra121

## 1.0.0-beta.0 (2026-12-05)

### ⚠️  Breaking Changes

- 1.0.0 beta: redesigned @qnx/response and @qnx/errors (typed request validation with Standard Schema, built-in error classes, mapError and onServerError, errorCode on every error response), new @qnx/pino logger, simplified @qnx/client typed response getters. Breaking changes: see the upgrade tables in each package README. ([b8a4667](https://github.com/yatendra121/qnx/commit/b8a4667))

### ❤️ Thank You

- yatendra121

## 0.8.19 (2026-11-29)

### 🩹 Fixes

- feat(crypto): add `npx @qnx/crypto generate-keys`, which asks for the algorithms and files and creates the auth token keys as .env lines and a public JWKS, and generateAuthKeys() to do the same in code. generateAuthToken and decryptAuthToken read the optional JWT_ALG and JWE_ALG (default ES256 and ECDH-ES+A128KW) ([6a36ad1](https://github.com/yatendra121/qnx/commit/6a36ad1))

### ❤️ Thank You

- yatendra121

## 0.8.18 (2026-11-24)

### 🩹 Fixes

- fix(response, errors): add setResponseOptions({ onServerError }) to log unexpected errors with a plain function, stop a failing logger or an invalid status code from crashing the process, fix addError for keys such as "constructor", and add setResponseOptions({ exposeServerError }) to hide unexpected errors from clients ([59539dc](https://github.com/yatendra121/qnx/commit/59539dc))

### ❤️ Thank You

- yatendra121

## 0.8.17 (2026-11-05)

### 🩹 Fixes

- fix @qnx/response failing to import with @qnx/errors older than 0.8.15, correct its peer range to >=0.8.8, and remove the node engines added to crypto and log in 0.8.15 ([563fd64](https://github.com/yatendra121/qnx/commit/563fd64))
- fix the @qnx/mcp server's parallel call failures and inaccurate tool output, and add tools for diagnosing errors, searching docs, reviewing code, guides and package discovery ([9f8500a](https://github.com/yatendra121/qnx/commit/9f8500a))

### ❤️ Thank You

- yatendra121

## 0.8.15 (2026-11-04)

### 🩹 Fixes

- update dependencies, keep additional data in ApiResponse and widen chalk and uuid peer ranges ([7d7ee24](https://github.com/yatendra121/qnx/commit/7d7ee24))
- fix(log): print stack trace and cause chain for errors, accept any value, and restore the 'warning' type alias ([84e613a](https://github.com/yatendra121/qnx/commit/84e613a))
- refactor(errors): move ApiResponseErrorsValue to @qnx/errors and keep a deprecated re-export in @qnx/response ([ec83ace](https://github.com/yatendra121/qnx/commit/ec83ace))
- fix(errors): keep earlier messages when ApiResponseErrorsValue.addError is called twice for a field ([2ecdb4b](https://github.com/yatendra121/qnx/commit/2ecdb4b))
- fix handler chain control and thrown value handling in response, jwt expiry of 0 in crypto, isFunction and sub-array size in core-helpers, restore warning type in log, correct package exports and mcp tool output ([7e41569](https://github.com/yatendra121/qnx/commit/7e41569))
- limit mcp http sessions, add optional bearer auth to the mcp http server and publish only the dependencies its bundles import ([762914e](https://github.com/yatendra121/qnx/commit/762914e))

### ❤️ Thank You

- yatendra121

## 0.8.10 (2026-10-29)

### 🩹 Fixes

- chore: republish packages (0.8.9 failed to publish to npm); includes the 0.8.9 log and errors fixes ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.9 (2026-10-29)

### 🩹 Fixes

- fix(log): prevent consoleLog crash on empty or unknown type and add six color-coded levels; fix(errors): set name on all error classes and trim constructor frames from stack traces ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.8 (2026-06-13)

### 🩹 Fixes

- fix(response): error-handling hardening (double-send guard, ApiError status codes, zod-mini/core detection), hasErrors(), deprecate invalidValueApiResponse/throwInvalidValueApiResponse; docs(mcp): tool guidance updates ([9557577](https://github.com/yatendra121/qnx/commit/9557577))

### ❤️ Thank You

- yatendra121

## 0.8.7 (2026-05-21)

### 🩹 Fixes

- chore: revert npmrc auth change ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.6 (2026-05-20)

### 🩹 Fixes

- chore: update deps, pnpm v11, fix ci ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.5 (2026-05-20)

### 🩹 Fixes

- fix(message): remove stale dev deps causing build failure ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.4 (2026-05-20)

### 🩹 Fixes

- fix(mcp): descriptive 400 errors, transform-handler tool, improved docs ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.3 (2026-05-19)

### 🩹 Fixes

- chore: release patch ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.2 (2026-04-03)

### 🩹 Fixes

- chore: update deps ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.1 (2026-04-03)

### 🩹 Fixes

- chore: update version ([](https://github.com/yatendra121/qnx/commit/))

## 0.8.0 (2026-04-03)

### 🚀 Features

- chore: update deps ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.13 (2026-01-13)

### 🩹 Fixes

- release 0.7.14 ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.12 (2025-10-23)

### 🩹 Fixes

- fix publish issue ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.11 (2025-10-23)

### 🩹 Fixes

- update deps ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.10 (2025-07-11)

### 🩹 Fixes

- chore: release 0.7.10 ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.9 (2025-06-15)

### 🩹 Fixes

- chore: release v0.6.9 ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.8 (2025-06-07)

### 🩹 Fixes

- chore: release 0.7.8 ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.7 (2025-04-24)

### 🩹 Fixes

- release v0.7.7 ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.6 (2025-04-24)

### 🩹 Fixes

- release v0.7.6 ([](https://github.com/yatendra121/qnx/commit/))

## 0.7.5 (2025-04-01)

### 🩹 Fixes

- chore: release 0.7.5 ([](https://github.com/yatendra121/qnx/commit/))

# 1.0.0 (2025-02-06)

### 🚀 Features

- ⚠️  release v0.7.1 ([](https://github.com/yatendra121/qnx/commit/))

### ⚠️  Breaking Changes

- ⚠️  release v0.7.1 ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.28 (2025-01-07)

### 🩹 Fixes

- chore: release 0.6.28 ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.27 (2024-12-02)

### 🩹 Fixes

- feat(workspace): update deps ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.6 (2024-10-15)

### 🩹 Fixes

- fix version conflict ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.5 (2024-10-11)


### 🩹 Fixes

- chore: v0.6.25 ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.4 (2024-10-11)


### 🩹 Fixes

- chore: v0.6.24 ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.3 (2024-09-29)


### 🩹 Fixes

- release v0.6.24 ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.2 (2024-09-29)


### 🩹 Fixes

- chore: release 0.6.22 ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.22 (2024-09-29)

### 🩹 Fixes

- (fix): update dependencies ([](https://github.com/yatendra121/qnx/commit/))

## 0.6.1 (2024-09-17)

### 🩹 Fixes

- (fix): update dependencies ([](https://github.com/yatendra121/qnx/commit/))

# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

### [0.0.7](https://github.com/yatendra121/qnx/compare/v0.0.6...v0.0.7) (2023-12-20)

### Features

- **docs:** Changing in docs ([78bd9ec](https://github.com/yatendra121/qnx/commit/78bd9eccc33f305af5c0d85a545c791cb8d80ff5))

### [0.0.6](https://github.com/yatendra121/qnx/compare/v0.0.5...v0.0.6) (2023-12-20)

# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.
