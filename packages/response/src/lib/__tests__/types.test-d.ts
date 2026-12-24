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

    it('accepts interfaces for params, query and body', () => {
        apiHandler((req: Request<UserParams, unknown, { name: string }, ListQuery>, res) => {
            expectTypeOf(req.params).toEqualTypeOf<UserParams>()
            expectTypeOf(req.query).toEqualTypeOf<ListQuery>()
            expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
            expectTypeOf(res).toEqualTypeOf<Response>()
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
        apiHandler({ body }, (req, res: Response<unknown, AuthLocals>) => {
            expectTypeOf(req.body).toEqualTypeOf<{ name: string }>()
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
                apiHandler({ body }, () => 1)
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
        // @ts-expect-error the schemas come first
        apiHandler((req: Request) => req, { body })
        // @ts-expect-error a function is needed next to the schemas
        apiHandler({ body })
        // @ts-expect-error schemas can be left out, not undefined
        apiHandler(undefined, () => 1)
    })
})

describe('context', () => {
    interface Auth {
        userId: string
    }
    /** What an app declares on Express's Request, as the README shows. */
    type WithAuth = Pick<Request, 'headers'> & { auth?: Auth }
    const getAuth = (req: WithAuth): Auth => req.auth ?? { userId: String(req.headers.id) }
    const params = z.object({ id: z.coerce.number() })

    it('comes from a function that takes the request, also a validated one', () => {
        apiHandler((req) => {
            expectTypeOf(getAuth(req)).toEqualTypeOf<Auth>()
        })
        apiHandler({ params }, (req) => {
            expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
            expectTypeOf(getAuth(req)).toEqualTypeOf<Auth>()
        })
    })

    it('lets an app write its own helper, as the 1.0 upgrade guide shows', () => {
        const handlerWithAuth = <Schemas extends RequestSchemas>(
            schemas: Schemas,
            func: (req: ValidatedRequest<Schemas>, ctx: Auth) => unknown
        ) => apiHandler(schemas, (req) => func(req, getAuth(req)))

        const show = handlerWithAuth({ params }, async (req, ctx) => {
            expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
            expectTypeOf(req.query).toEqualTypeOf<Request['query']>()
            expectTypeOf(ctx).toEqualTypeOf<Auth>()
        })
        expectTypeOf(show).toEqualTypeOf<AsyncHandler>()
    })
})
