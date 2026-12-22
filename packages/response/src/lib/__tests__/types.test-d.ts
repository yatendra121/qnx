import type {
    ErrorRequestHandler,
    NextFunction,
    Request,
    RequestHandler,
    Response,
    Router
} from 'express'
import { describe, expectTypeOf, it } from 'vitest'
import { ApiError, ConflictError } from '@qnx/errors'
import { z } from 'zod'
import * as zm from 'zod/mini'
import {
    ApiResponse,
    apiErrorHandler,
    apiHandler,
    asyncValidatorHandler,
    createHandler,
    errorApiResponse,
    initializeApiResponse,
    notFoundHandler,
    setResponseOptions
} from '@qnx/response'
import type {
    ApiErrorBody,
    ApiResponseBody,
    ApiSuccessBody,
    StandardSchemaV1,
    AsyncHandler,
    ContextExecuteFun,
    ContextHandler,
    ErrorMapper,
    ExecuteFun,
    RequestSchemas,
    ResponseOptions,
    ServerErrorHandler,
    ValidatedRequest
} from '@qnx/response'

// Type-checked by vitest (typecheck in vite.config.ts) on every test run.
describe('public types', () => {
    it('accepts any caught value in errorApiResponse', () => {
        expectTypeOf(errorApiResponse).parameter(1).toEqualTypeOf<unknown>()
        expectTypeOf(errorApiResponse).parameter(0).toEqualTypeOf<Response>()
    })

    it('types setData by the class parameter', () => {
        expectTypeOf(initializeApiResponse().setData).parameter(0).toEqualTypeOf<unknown>()
        expectTypeOf(initializeApiResponse<{ id: number }>().setData)
            .parameter(0)
            .toEqualTypeOf<{ id: number }>()
        expectTypeOf(ApiResponse.getInstance<string>()).toEqualTypeOf<ApiResponse<string>>()
        expectTypeOf(new ApiResponse<{ id: number }>().setData({ id: 1 })).toEqualTypeOf<
            ApiResponse<{ id: number }>
        >()
        // @ts-expect-error the data must match the type parameter
        new ApiResponse<{ id: number }>().setData('not an object')
    })

    it('sends with send(res)', () => {
        expectTypeOf(initializeApiResponse().send).parameter(0).toEqualTypeOf<Response>()
        expectTypeOf<ApiResponse>().not.toHaveProperty('response')
    })

    it('returns an Express request handler', () => {
        expectTypeOf(apiHandler(async () => 1)).toExtend<RequestHandler>()
        expectTypeOf(apiHandler({ body: z.object({}) }, async () => 1)).toExtend<RequestHandler>()
        expectTypeOf(apiHandler(async () => 1)).toEqualTypeOf<AsyncHandler>()
        expectTypeOf(apiErrorHandler).toEqualTypeOf<ErrorRequestHandler>()
        expectTypeOf(notFoundHandler).toEqualTypeOf<RequestHandler>()
    })

    it('keeps the deprecated name with the same types', () => {
        expectTypeOf(asyncValidatorHandler).toEqualTypeOf<typeof apiHandler>()
        asyncValidatorHandler({ params: z.object({ id: z.coerce.number() }) }, async (req) => {
            expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
        })
    })

    it("types the validated request by the schemas' output", () => {
        const body = z.object({ name: z.string(), age: z.coerce.number().default(18) })
        const query = z.object({ page: z.coerce.number() })
        const params = z.object({ id: z.uuid() })

        apiHandler({ body, query, params }, async (req) => {
            expectTypeOf(req.body).toEqualTypeOf<{ name: string; age: number }>()
            expectTypeOf(req.query).toEqualTypeOf<{ page: number }>()
            expectTypeOf(req.params).toEqualTypeOf<{ id: string }>()
            // The rest of the request is unchanged.
            expectTypeOf(req.headers).toEqualTypeOf<Request['headers']>()
            // @ts-expect-error not in the schema
            void req.body.email
        })

        // Parts without a schema keep Express's types.
        apiHandler({ body }, async (req) => {
            expectTypeOf(req.query).toEqualTypeOf<Request['query']>()
            expectTypeOf(req.params).toEqualTypeOf<Record<string, string>>()
        })

        // zod/mini schemas work too.
        apiHandler({ body: zm.object({ email: zm.string() }) }, async (req) => {
            expectTypeOf(req.body).toEqualTypeOf<{ email: string }>()
        })
    })

    it('keeps a custom request type next to the schemas', () => {
        type AuthRequest = Request & { user: { id: string } }
        apiHandler<{ body: z.ZodObject<{ name: z.ZodString }> }, AuthRequest>(
            { body: z.object({ name: z.string() }) },
            async (req) => {
                expectTypeOf(req.user).toEqualTypeOf<{ id: string }>()
                expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
            }
        )
        expectTypeOf<ValidatedRequest<RequestSchemas>>().toHaveProperty('headers')
    })

    it('lets a validated request reach helpers typed with Request, when its params are strings', () => {
        const getTenant = (req: Request) => req.headers['x-tenant']
        apiHandler(
            { body: z.object({ name: z.string() }), params: z.object({ id: z.string() }) },
            async (req) => {
                getTenant(req)
            }
        )
    })

    it('rejects schemas for other parts of the request', () => {
        // @ts-expect-error only body, query and params are validated
        apiHandler({ headers: z.object({}) }, async () => 1)
        // @ts-expect-error a schema, not a plain object
        apiHandler({ body: { name: 'string' } }, async () => 1)
    })

    it('keeps the configuration functions', () => {
        expectTypeOf(setResponseOptions).parameter(0).toEqualTypeOf<ResponseOptions>()
        expectTypeOf<ResponseOptions>().toEqualTypeOf<{
            onServerError?: ServerErrorHandler | null
            mapError?: ErrorMapper | null
            serverErrorMessage?: string
        }>()
        expectTypeOf<ServerErrorHandler>().toEqualTypeOf<
            (error: Error, req: Request | undefined) => unknown
        >()
        expectTypeOf<ErrorMapper>().toEqualTypeOf<
            (error: unknown, req: Request | undefined) => ApiError | null | undefined
        >()
        // A callback written for the old one-parameter signature still fits.
        setResponseOptions({ onServerError: (error: Error) => void error })
        setResponseOptions({ onServerError: (error, req) => void [error, req?.headers] })
        // A mapper may return nothing for errors it doesn't know.
        setResponseOptions({
            mapError: (error) =>
                error === 'dupe' ? new ApiError('Already exists.', { status: 409 }) : undefined
        })
        setResponseOptions({
            mapError: () => undefined,
            serverErrorMessage: 'Something went wrong.'
        })
        // @ts-expect-error the mapper must return an ApiError
        setResponseOptions({ mapError: () => new Error('x') })
        // A logger method that returns something, such as winston's, still fits.
        const winstonLike = {
            error: (message: string, error: Error) => (void [message, error], winstonLike)
        }
        setResponseOptions({ onServerError: (error) => winstonLike.error('API Handler:', error) })
        setResponseOptions({ onServerError: async () => undefined })
        // @ts-expect-error the callback receives an Error, not a string
        setResponseOptions({ onServerError: (error: string) => void error })
        // Only the package sets these.
        expectTypeOf<ApiResponse>().not.toHaveProperty('setServerError')
        expectTypeOf<ApiResponse>().not.toHaveProperty('setError')
        // A handler doesn't have to be async.
        void apiHandler(() => ({ ok: true }))
        void apiHandler({ body: z.object({ a: z.string() }) }, (req) => req.body.a)
    })

    it('rejects standard fields in setAdditional at compile time', () => {
        initializeApiResponse().setAdditional({ total: 1, page: 2 })
        // A value typed as an interface, not only an object literal.
        interface Paging {
            page: number
        }
        initializeApiResponse().setAdditional({ page: 1 } as Paging)
        // @ts-expect-error an interface can't have a standard field either
        initializeApiResponse().setAdditional({ data: 1 } as { data: number } & Paging)
        // @ts-expect-error use setData
        initializeApiResponse().setAdditional({ data: 1 })
        // @ts-expect-error use setMessage
        initializeApiResponse().setAdditional({ page: 1, message: 'x' })
    })

    it('returns the Express response from send and errorApiResponse, without any', () => {
        expectTypeOf(initializeApiResponse().send).returns.toEqualTypeOf<Response>()
        expectTypeOf(errorApiResponse).returns.toEqualTypeOf<Response>()
    })

    it('lets mapError return null', () => {
        setResponseOptions({ mapError: (error) => (error ? new ConflictError() : null) })
    })

    it('types a schema without declared types as unknown', () => {
        const schema: StandardSchemaV1 = {
            '~standard': { version: 1, vendor: 'x', validate: (value) => ({ value }) }
        }
        apiHandler({ body: schema }, (req) => {
            expectTypeOf(req.body).toEqualTypeOf<unknown>()
        })
    })

    it("infers a schema's output after transforms, and through a generic helper", () => {
        const body = z.object({ price: z.string().transform(Number), note: z.string().optional() })
        apiHandler({ body }, (req) => {
            expectTypeOf(req.body).toEqualTypeOf<{ price: number; note?: string | undefined }>()
        })
        const audited = <Schemas extends RequestSchemas>(
            schemas: Schemas,
            func: (req: ValidatedRequest<Schemas>) => unknown
        ) => apiHandler(schemas, func)
        audited({ body }, (req) => {
            expectTypeOf(req.body.price).toEqualTypeOf<number>()
        })
    })

    it('exports the response body types for clients and tests', () => {
        expectTypeOf<ApiSuccessBody<{ id: number }>['data']>().toEqualTypeOf<
            { id: number } | undefined
        >()
        expectTypeOf<ApiErrorBody['errorCode']>().toEqualTypeOf<string>()
        expectTypeOf<ApiResponseBody<number>>().toEqualTypeOf<
            ApiSuccessBody<number> | ApiErrorBody
        >()
    })

    it('narrows a body by errorCode, as the README shows', () => {
        const body = {} as ApiResponseBody<{ id: number }>
        if (body.errorCode !== undefined) {
            expectTypeOf(body).toEqualTypeOf<ApiErrorBody>()
        } else {
            expectTypeOf(body.data).toEqualTypeOf<{ id: number } | undefined>()
            expectTypeOf(body.error).toEqualTypeOf<undefined>()
        }
        // The form that also narrows without strictNullChecks.
        const other = {} as ApiResponseBody<{ id: number }>
        if (!('errorCode' in other)) {
            expectTypeOf(other).toEqualTypeOf<ApiSuccessBody<{ id: number }>>()
        }
    })
})

// What compiles as a plain Express handler must compile inside apiHandler too.
describe('types from Express', () => {
    interface UserParams {
        id: string
    }
    interface ListQuery {
        page: string
    }
    interface AuthLocals {
        user: { id: string }
    }
    const body = z.object({ name: z.string() })
    const handlerWithTenant = createHandler({
        context: (req: Request<UserParams>) => ({ tenant: req.params.id })
    })

    it('accepts interfaces for params, query and body', () => {
        apiHandler((req: Request<UserParams, unknown, { name: string }, ListQuery>, res) => {
            expectTypeOf(req.params).toEqualTypeOf<UserParams>()
            expectTypeOf(req.query).toEqualTypeOf<ListQuery>()
            expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
            expectTypeOf(res).toEqualTypeOf<Response>()
        })
        handlerWithTenant((req: Request<UserParams>, ctx) => {
            expectTypeOf(req.params).toEqualTypeOf<UserParams>()
            expectTypeOf(ctx).toEqualTypeOf<{ tenant: string }>()
        })
        const schemas = { body }
        apiHandler(schemas, (req: ValidatedRequest<typeof schemas, Request<UserParams>>) => {
            expectTypeOf(req.params).toEqualTypeOf<UserParams>()
            expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
        })
    })

    it('types params as strings, unless the request is annotated', () => {
        const getIp = (req: Request) => req.ip
        apiHandler((req) => {
            expectTypeOf(req.params.id).toEqualTypeOf<string>()
            expectTypeOf(req.query).toEqualTypeOf<Request['query']>()
            getIp(req)
        })
        apiHandler({ body }, (req) => {
            expectTypeOf(req.params.id).toEqualTypeOf<string>()
            getIp(req)
        })
        handlerWithTenant((req) => {
            expectTypeOf(req.params.id).toEqualTypeOf<string>()
        })
        createHandler({
            context: (req) => {
                expectTypeOf(req.params.id).toEqualTypeOf<string>()
            }
        })
        // A wildcard in Express 5 is a list.
        apiHandler((req: Request<{ path: string[] }>) => {
            expectTypeOf(req.params.path).toEqualTypeOf<string[]>()
        })
        apiHandler((req: Request) => {
            expectTypeOf(req.params).toEqualTypeOf<Request['params']>()
        })
    })

    it('accepts a typed res.locals', () => {
        apiHandler((req, res: Response<unknown, AuthLocals>) => {
            expectTypeOf(req).toEqualTypeOf<Request<Record<string, string>>>()
            expectTypeOf(res.locals.user).toEqualTypeOf<{ id: string }>()
        })
        handlerWithTenant({ body }, (req, ctx, res: Response<unknown, AuthLocals>) => {
            expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
            expectTypeOf(ctx).toEqualTypeOf<{ tenant: string }>()
            expectTypeOf(res.locals.user).toEqualTypeOf<{ id: string }>()
        })
    })

    it('accepts a handler already typed for Express', () => {
        const show: RequestHandler<UserParams, unknown, unknown, ListQuery, AuthLocals> = (
            req,
            res
        ) => res.json([req.params.id, req.query.page, res.locals.user.id])
        apiHandler(show)
        const list: ExecuteFun = (req, res) => {
            expectTypeOf(req).toEqualTypeOf<Request<Record<string, string>>>()
            expectTypeOf(res).toEqualTypeOf<Response>()
        }
        apiHandler(list)
    })

    it("works after middleware that types the request, and keeps the route's other types", () => {
        const router = {} as Router
        const loadUser = {} as RequestHandler<UserParams, unknown, unknown, ListQuery>
        const addRoutes = () => {
            router.get(
                '/users/:id',
                loadUser,
                apiHandler(() => 1)
            )
            router.get(
                '/users/:id',
                loadUser,
                handlerWithTenant({ body }, () => 1)
            )
            router.get(
                '/users/:id',
                apiHandler((_req, _res, next) => next()),
                (req) => {
                    // Not string | string[], and not any.
                    expectTypeOf(req.params.id).toEqualTypeOf<string>()
                }
            )
        }
        expectTypeOf(addRoutes).toBeFunction()
    })

    it('keeps AsyncHandler assignable from and to a handler typed with Request', () => {
        const custom: AsyncHandler = async (_req: Request, _res: Response, next: NextFunction) =>
            next()
        expectTypeOf(custom).toExtend<RequestHandler>()
        expectTypeOf(custom).toExtend<RequestHandler<UserParams>>()
        expectTypeOf(custom).toBeCallableWith({} as Request, {} as Response, () => undefined)
    })

    it('rejects what is not a request or response', () => {
        // @ts-expect-error not a request
        apiHandler((req: string) => req)
        // @ts-expect-error not a response
        apiHandler((_req: Request, res: string) => res)
        // @ts-expect-error not a request
        createHandler({ context: (req: { nope: true }) => req })
    })
})

describe('createHandler types', () => {
    interface Auth {
        userId: string
        role: 'admin' | 'staff'
    }
    const getAuth = (req: Request): Auth => ({ userId: String(req.headers.id), role: 'admin' })
    const params = z.object({ id: z.coerce.number() })

    it("infers ctx from the context function's return type", () => {
        expectTypeOf(createHandler({ context: (req) => getAuth(req) })).toEqualTypeOf<
            ContextHandler<Auth>
        >()
        expectTypeOf(createHandler({ context: getAuth })).toEqualTypeOf<ContextHandler<Auth>>()
        expectTypeOf(createHandler({ context: async (req) => getAuth(req) })).toEqualTypeOf<
            ContextHandler<Auth>
        >()
        // Sometimes cached, sometimes loaded.
        const maybeAsync = (req: Request): Auth | Promise<Auth> => getAuth(req)
        expectTypeOf(createHandler({ context: maybeAsync })).toEqualTypeOf<ContextHandler<Auth>>()
        // Optional authentication: the function has to check.
        createHandler({ context: (req) => (req.headers.id ? getAuth(req) : null) })((_req, ctx) => {
            expectTypeOf(ctx).toEqualTypeOf<Auth | null>()
            // @ts-expect-error ctx may be null
            return ctx.userId
        })
        // ctx narrows on a discriminant, next to a validated request.
        const caller = createHandler({
            context: async (req) =>
                req.headers.id
                    ? { kind: 'user' as const, userId: 'x' }
                    : { kind: 'guest' as const, ip: req.ip }
        })
        caller({ params }, (req, ctx) => {
            expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
            if (ctx.kind === 'user') expectTypeOf(ctx.userId).toEqualTypeOf<string>()
            else expectTypeOf(ctx.ip).toEqualTypeOf<string | undefined>()
        })
        // An inline object, without a named type.
        createHandler({ context: () => ({ requestId: 'x', startedAt: new Date() }) })(
            (_req, ctx) => {
                expectTypeOf(ctx).toEqualTypeOf<{ requestId: string; startedAt: Date }>()
            }
        )
    })

    it("gives context Express's request, or the type it declares", () => {
        createHandler({
            context: (req) => {
                expectTypeOf(req).toEqualTypeOf<Request<Record<string, string>>>()
            }
        })
        type AuthRequest = Request & { auth: Auth }
        expectTypeOf(createHandler({ context: (req: AuthRequest) => req.auth })).toEqualTypeOf<
            ContextHandler<Auth>
        >()
        // A helper that needs only part of the request.
        const fromPart = (req: Pick<Request, 'headers'>) => ({ host: req.headers.host })
        expectTypeOf(createHandler({ context: fromPart })).toEqualTypeOf<
            ContextHandler<{ host: string | undefined }>
        >()
    })

    it('types every argument in both forms', () => {
        const handlerWithAuth = createHandler({ context: getAuth })

        const plain = handlerWithAuth((req, ctx, res, next) => {
            expectTypeOf(req).toEqualTypeOf<Request<Record<string, string>>>()
            expectTypeOf(ctx).toEqualTypeOf<Auth>()
            expectTypeOf(res).toEqualTypeOf<Response>()
            expectTypeOf(next).toEqualTypeOf<NextFunction>()
        })
        const validated = handlerWithAuth(
            { params, body: z.object({ name: z.string() }) },
            async (req, ctx, res, next) => {
                expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
                expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
                expectTypeOf(req.query).toEqualTypeOf<Request['query']>()
                expectTypeOf(ctx).toEqualTypeOf<Auth>()
                expectTypeOf(res).toEqualTypeOf<Response>()
                expectTypeOf(next).toEqualTypeOf<NextFunction>()
            }
        )
        expectTypeOf(plain).toEqualTypeOf<AsyncHandler>()
        expectTypeOf(validated).toEqualTypeOf<AsyncHandler>()
        expectTypeOf(plain).toExtend<RequestHandler>()
    })

    it('accepts a function written elsewhere', () => {
        const handlerWithAuth = createHandler({ context: getAuth })
        const show: ContextExecuteFun<ValidatedRequest<{ params: typeof params }>, Auth> = (
            req,
            ctx
        ) => [req.params.id, ctx.userId]
        handlerWithAuth({ params }, show)

        type TenantRequest = Request & { tenant: string }
        handlerWithAuth((req: TenantRequest, ctx) => [req.tenant, ctx.role])
        handlerWithAuth((req: Request<{ slug: string }>, ctx) => {
            expectTypeOf(req.params).toEqualTypeOf<{ slug: string }>()
            expectTypeOf(ctx).toEqualTypeOf<Auth>()
        })
    })

    it('rejects mistakes', () => {
        const handlerWithAuth = createHandler({ context: getAuth })
        // @ts-expect-error context is required
        createHandler({})
        // @ts-expect-error context is a function, not a value
        createHandler({ context: { userId: '1' } })
        // @ts-expect-error the second argument is ctx, not res
        handlerWithAuth((_req, res) => res.json({}))
        // @ts-expect-error not in the context
        handlerWithAuth((_req, ctx) => ctx.email)
        // @ts-expect-error ctx isn't a Response
        handlerWithAuth((_req: Request, res: Response) => res.end())
        // @ts-expect-error not the context's type
        handlerWithAuth((_req, ctx: { email: string }) => ctx.email)
        // @ts-expect-error a function is needed next to the schemas
        handlerWithAuth({ params })
        // @ts-expect-error the schemas come first
        handlerWithAuth((_req: Request, ctx: Auth) => ctx.userId, { params })
        // @ts-expect-error schemas can be left out, not undefined
        handlerWithAuth(undefined, () => 1)
        // @ts-expect-error only body, query and params are validated
        handlerWithAuth({ headers: params }, () => 1)
        // @ts-expect-error not in the schema
        handlerWithAuth({ params }, (req) => req.params.slug)
    })
})
