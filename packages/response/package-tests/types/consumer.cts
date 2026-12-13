// A CommonJS consumer: `require` resolves the same declarations.
import express = require('express')
import errors = require('@qnx/errors')
import response = require('@qnx/response')
import { expectTypeOf } from 'vitest'

const app = express()
app.get(
  '/',
  response.apiHandler(async () => {
    throw new errors.ForbiddenError()
  })
)
// The deprecated name still compiles.
app.get(
  '/legacy',
  response.asyncValidatorHandler(async (req) => req.params)
)
export const handlerWithAuth = response.createHandler({
  context: (req) => ({ host: req.hostname })
})
app.get(
  '/host',
  handlerWithAuth((_req, ctx) => expectTypeOf(ctx).toEqualTypeOf<{ host: string }>())
)
app.use(response.apiErrorHandler)
expectTypeOf(new errors.TooManyRequestsError().status).toEqualTypeOf<429>()
expectTypeOf(response.initializeApiResponse<string>().setData('x')).toEqualTypeOf<
  response.ApiResponse<string>
>()
