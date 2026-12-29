# Roadmap

Ideas for later releases. Nothing here is scheduled, and each idea can still change or be dropped.

## `createHandler` in `@qnx/response`

**Status:** drafted for a release after 1.0. The parameter order is still open.

`createHandler` makes an `apiHandler` whose function also gets a value from the request, such as the signed-in user. The value is a typed argument, so nothing has to be stored on `req`:

```ts
const handlerWithAuth = createHandler({ context: getAuth })

export const me = handlerWithAuth(async (_req, ctx) => findUser(ctx.userId))
```

The 1.0 betas 3 to 6 had a larger version. It was removed because it was a second handler API with its own parameter order. Adding it in a later 1.x release breaks nothing, but removing it after 1.0 would need a 2.0.

Until then, [call the function in the handler](packages/response/README.md#give-handlers-the-signed-in-user):

```ts
export const me = apiHandler(async (req) => findUser(getAuth(req).userId))
```

### Open question: the parameter order

| Function | For | Against |
| --- | --- | --- |
| `(req, ctx)` | Short, and the same as in the betas. | The second parameter is `ctx` here and `res` in `apiHandler`, so you have to know which of the two made the handler. |
| `(req, res, next, ctx)` | Keeps Express's order. | Every function has to name `res` and `next`, even if it uses neither. Returning nothing no longer sends a 204, because the function takes `res`. |

Suggestion: `(req, ctx)`, with `apiHandler` for handlers that need `res` or `next`.

### Tested version with `(req, ctx)`

This goes into `packages/response/src/lib/handler.ts` and adds 0.7 kB to the bundle. An app with 27 such handlers passed its tests with it, without any changes.

```ts
export interface ContextHandler<Context> {
    (func: (req: DefaultRequest, ctx: Context) => unknown): AsyncHandler
    <Schemas extends RequestSchemas>(
        schemas: Schemas,
        func: (req: ValidatedRequest<Schemas>, ctx: Context) => unknown
    ): AsyncHandler
}

export function createHandler<Context>(options: {
    context: (req: ExRequest) => Context
}): ContextHandler<Awaited<Context>> {
    return (schemasOrFunc: unknown, maybeFunc?: unknown) => {
        const { schemas, func } = readArguments(schemasOrFunc, maybeFunc)
        const run = func as (...args: unknown[]) => unknown
        return apiHandler(async (req) => {
            // First, so a 401 comes before validation errors.
            const ctx = await options.context(req)
            if (schemas) await validateRequest(req, schemas)
            return run(req, ctx)
        })
    }
}
```

### Before it is released

- Decide the parameter order.
- Fail when the app starts if `context` isn't a function. The tested version only fails on the first request.
- Add tests, and export `createHandler` and `ContextHandler`.
- Update the README and the MCP server's texts.
