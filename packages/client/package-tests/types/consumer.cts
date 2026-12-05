// A CommonJS consumer: `require` resolves the same declarations.
import client = require('@qnx/client')
import { expectTypeOf } from 'vitest'

expectTypeOf(new client.ApiSuccessResponse<number>({}).getData()).toEqualTypeOf<number>()
expectTypeOf(new client.ApiErrorResponse({ errorCode: 'x' }).getErrorCode()).toBeString()
