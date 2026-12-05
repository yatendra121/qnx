import type { ApiResponseErrors as ServerFieldErrors } from '@qnx/errors'
import type { ApiErrorBody as ServerErrorBody, ApiResponseBody as ServerBody, ApiSuccessBody as ServerSuccessBody } from '@qnx/response'
import { ApiErrorResponse, ApiResponse, ApiSuccessResponse, isApiErrorResponse } from '@qnx/client'
import type { ApiErrorCode, ApiErrorResponseValue, ApiResponseErrors, ApiResponseValue, ApiSuccessResponseValue } from '@qnx/client'

import { builtInErrorCodes } from './builtInErrorCodes'

type User = { id: number }

describe('the body types match what @qnx/response sends', () => {
    it('accepts every server body', () => {
        expectTypeOf<ApiResponseErrors>().toEqualTypeOf<ServerFieldErrors>()
        expectTypeOf<ServerSuccessBody<User>>().toExtend<ApiSuccessResponseValue<User>>()
        expectTypeOf<ServerErrorBody>().toExtend<ApiErrorResponseValue>()
        expectTypeOf<ServerBody<User>>().toExtend<ApiResponseValue<User>>()
    })

    it('describes only what the server sends', () => {
        expectTypeOf<ApiErrorResponseValue>().toExtend<ServerErrorBody>()
    })
})

describe('getters', () => {
    it('type the data from the type argument, or from the body', () => {
        expectTypeOf(new ApiResponse<User>().getData()).toEqualTypeOf<User | undefined>()
        expectTypeOf(new ApiSuccessResponse<User>({}).getData()).toEqualTypeOf<User>()
        expectTypeOf(new ApiSuccessResponse({ data: 1 }).getData()).toEqualTypeOf<number>()
        expectTypeOf(new ApiResponse().getData()).toBeUnknown()
    })

    it('always give field errors', () => {
        expectTypeOf(new ApiResponse().getErrors()).toEqualTypeOf<ApiResponseErrors>()
        expectTypeOf(new ApiErrorResponse({ errorCode: 'x' }).getErrors()).toEqualTypeOf<ApiResponseErrors>()
    })

    it('give an error response its code', () => {
        expectTypeOf(new ApiErrorResponse({ errorCode: 'x' }).getErrorCode()).toBeString()
        expectTypeOf(new ApiResponse().getErrorCode()).toEqualTypeOf<ApiErrorCode | undefined>()
        expectTypeOf(new ApiErrorResponse({ errorCode: 'x' }).getErrorCode()).toEqualTypeOf<ApiErrorCode>()
    })

    it('reject bodies that are not a response', () => {
        // @ts-expect-error an error body has an errorCode
        new ApiErrorResponse({ error: 'x' })
        // @ts-expect-error field errors are lists
        new ApiResponse({ errors: { email: 'Bad.' } })
    })
})

describe('fields the server adds', () => {
    type Page = { total: number; page: number }

    it('are typed by Extra', () => {
        const response = new ApiSuccessResponse<User[], Page>({ data: [], total: 1, page: 1 })
        expectTypeOf(response.getData()).toEqualTypeOf<User[]>()
        expectTypeOf(response.getField('total')).toEqualTypeOf<number>()
        // @ts-expect-error not declared in Extra
        response.getField('limit')
    })

    it('must be in the body when declared', () => {
        // @ts-expect-error total is missing
        new ApiSuccessResponse<User[], Page>({ data: [], page: 1 })
    })

    it('are unknown without Extra', () => {
        expectTypeOf(new ApiSuccessResponse<User>({}).getField('total')).toBeUnknown()
        // Extra is not inferred from the body, so any field can be read.
        expectTypeOf(new ApiSuccessResponse({ data: 1 }).getField('total')).toBeUnknown()
        expectTypeOf(new ApiSuccessResponse({ data: 1 }).getData()).toEqualTypeOf<number>()
    })

    it('are optional on ApiResponse, as an error body has none', () => {
        const response = new ApiResponse<User[], Page>({ data: [], total: 1, page: 1 })
        expectTypeOf(response.getField('total')).toEqualTypeOf<number | undefined>()
        expectTypeOf(new ApiResponse<User[], Page>({ errorCode: 'not_found' }).getField('page')).toEqualTypeOf<number | undefined>()
        expectTypeOf(new ApiResponse<User[], Page>().getField('total')).toEqualTypeOf<number | undefined>()
        // @ts-expect-error not declared in Extra
        response.getField('limit')
        // @ts-expect-error total is a number
        new ApiResponse<User[], Page>({ total: 'many' })
        expectTypeOf(new ApiResponse({ data: 1 }).getField('total')).toBeUnknown()
    })

    it('match a server body made with setAdditional', () => {
        expectTypeOf<ServerBody<User[]>>().toExtend<ApiResponseValue<User[], Page>>()
        expectTypeOf<ServerSuccessBody<User[]> & Page>().toExtend<ApiSuccessResponseValue<User[], Page>>()
    })
})

describe('isApiErrorResponse', () => {
    it('narrows an unknown body', () => {
        const body: unknown = {}
        if (isApiErrorResponse(body)) {
            expectTypeOf(body).toEqualTypeOf<ApiErrorResponseValue>()
            expectTypeOf(new ApiErrorResponse(body).getErrorCode()).toBeString()
        }
    })
})

describe('ApiErrorCode', () => {
    it('lists the built-in codes and still accepts custom ones', () => {
        expectTypeOf<'not_found'>().toExtend<ApiErrorCode>()
        expectTypeOf<'email_taken'>().toExtend<ApiErrorCode>()
        expectTypeOf<ApiErrorCode>().toExtend<string>()
        // The union is kept, not collapsed into plain string, so editors can suggest the codes.
        expectTypeOf<ApiErrorCode>().not.toEqualTypeOf<string>()
    })

    it('lists exactly the codes @qnx/errors sends', () => {
        // The literal codes, without the `string & {}` that allows custom ones.
        type BuiltInCode = ApiErrorCode extends infer Code ? (Code extends string ? (string extends Code ? never : Code) : never) : never
        expectTypeOf<BuiltInCode>().toEqualTypeOf<(typeof builtInErrorCodes)[number]>()
    })
})
