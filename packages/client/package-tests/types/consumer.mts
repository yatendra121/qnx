// An ESM consumer in a browser project: DOM types, no Node types. Every line must compile against
// the published declarations.
import { expectTypeOf } from 'vitest'
import { ApiErrorResponse, ApiResponse, ApiSuccessResponse } from '@qnx/client'
import type { ApiErrorResponseValue, ApiResponseErrors, ApiResponseValue, ApiSuccessResponseValue } from '@qnx/client'
// The ESM build has no default export, so its declarations must not offer one.
// @ts-expect-error -- no default export
import clientDefault from '@qnx/client'
void clientDefault

type User = { id: number }
const body: ApiResponseValue<User> = await (await fetch('/api/users/1')).json()
expectTypeOf(new ApiResponse(body).getData()).toEqualTypeOf<User | undefined>()
expectTypeOf(new ApiSuccessResponse<User>({} as ApiSuccessResponseValue<User>).getData()).toEqualTypeOf<User>()
expectTypeOf(new ApiErrorResponse({} as ApiErrorResponseValue).getErrors()).toEqualTypeOf<ApiResponseErrors>()
