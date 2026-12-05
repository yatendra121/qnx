import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express'
import { describe, expectTypeOf, it } from 'vitest'
import { ApiError, ConflictError } from '@qnx/errors'
import { z } from 'zod'
import * as zm from 'zod/mini'
import {
    ApiResponse,
    apiErrorHandler,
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
        expectTypeOf(asyncValidatorHandler(async () => 1)).toExtend<RequestHandler>()
        expectTypeOf(
            asyncValidatorHandler({ body: z.object({}) }, async () => 1)
        ).toExtend<RequestHandler>()
        expectTypeOf(asyncValidatorHandler(async () => 1)).toEqualTypeOf<AsyncHandler>()
        expectTypeOf(apiErrorHandler).toEqualTypeOf<ErrorRequestHandler>()
        expectTypeOf(notFoundHandler).toEqualTypeOf<RequestHandler>()
    })

    it("types the validated request by the schemas' output", () => {
        const body = z.object({ name: z.string(), age: z.coerce.number().default(18) })
        const query = z.object({ page: z.coerce.number() })
        const params = z.object({ id: z.uuid() })

        asyncValidatorHandler({ body, query, params }, async (req) => {
            expectTypeOf(req.body).toEqualTypeOf<{ name: string; age: number }>()
            expectTypeOf(req.query).toEqualTypeOf<{ page: number }>()
            expectTypeOf(req.params).toEqualTypeOf<{ id: string }>()
            // The rest of the request is unchanged.
            expectTypeOf(req.headers).toEqualTypeOf<Request['headers']>()
            // @ts-expect-error not in the schema
            void req.body.email
        })

        // Parts without a schema keep Express's types.
        asyncValidatorHandler({ body }, async (req) => {
            expectTypeOf(req.query).toEqualTypeOf<Request['query']>()
            expectTypeOf(req.params).toEqualTypeOf<Request['params']>()
        })

        // zod/mini schemas work too.
        asyncValidatorHandler({ body: zm.object({ email: zm.string() }) }, async (req) => {
            expectTypeOf(req.body).toEqualTypeOf<{ email: string }>()
        })
    })

    it('keeps a custom request type next to the schemas', () => {
        type AuthRequest = Request & { user: { id: string } }
        asyncValidatorHandler<{ body: z.ZodObject<{ name: z.ZodString }> }, AuthRequest>(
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
        asyncValidatorHandler(
            { body: z.object({ name: z.string() }), params: z.object({ id: z.string() }) },
            async (req) => {
                getTenant(req)
            }
        )
    })

    it('rejects schemas for other parts of the request', () => {
        // @ts-expect-error only body, query and params are validated
        asyncValidatorHandler({ headers: z.object({}) }, async () => 1)
        // @ts-expect-error a schema, not a plain object
        asyncValidatorHandler({ body: { name: 'string' } }, async () => 1)
    })

    it('keeps the configuration functions', () => {
        expectTypeOf(setResponseOptions).parameter(0).toEqualTypeOf<ResponseOptions>()
        expectTypeOf<ResponseOptions>().toEqualTypeOf<{
            exposeServerError?: boolean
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
        void asyncValidatorHandler(() => ({ ok: true }))
        void asyncValidatorHandler({ body: z.object({ a: z.string() }) }, (req) => req.body.a)
    })

    it('rejects standard fields in setAdditional at compile time', () => {
        initializeApiResponse().setAdditional({ total: 1, page: 2 })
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
        asyncValidatorHandler({ body: schema }, (req) => {
            expectTypeOf(req.body).toEqualTypeOf<unknown>()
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
    })
})
