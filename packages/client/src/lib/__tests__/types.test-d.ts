import type { ApiResponseErrors as ServerFieldErrors } from '@qnx/errors'
import type { ApiErrorBody as ServerErrorBody, ApiResponseBody as ServerBody, ApiSuccessBody as ServerSuccessBody } from '@qnx/response'
import { ApiErrorResponse, ApiResponse, ApiSuccessResponse } from '@qnx/client'
import type { ApiErrorResponseValue, ApiResponseErrors, ApiResponseValue, ApiSuccessResponseValue } from '@qnx/client'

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
        expectTypeOf(new ApiResponse().getErrorCode()).toEqualTypeOf<string | undefined>()
    })

    it('reject bodies that are not a response', () => {
        // @ts-expect-error an error body has an errorCode
        new ApiErrorResponse({ error: 'x' })
        // @ts-expect-error field errors are lists
        new ApiResponse({ errors: { email: 'Bad.' } })
    })
})
