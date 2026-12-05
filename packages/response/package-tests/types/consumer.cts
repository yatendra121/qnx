// A CommonJS consumer: `require` resolves the same declarations.
import express = require('express')
import errors = require('@qnx/errors')
import response = require('@qnx/response')
import { expectTypeOf } from 'vitest'

const app = express()
app.get(
  '/',
  response.asyncValidatorHandler(async () => {
    throw new errors.ForbiddenError()
  })
)
app.use(response.apiErrorHandler)
expectTypeOf(new errors.TooManyRequestsError().status).toEqualTypeOf<429>()
expectTypeOf(response.initializeApiResponse<string>().setData('x')).toEqualTypeOf<
  response.ApiResponse<string>
>()
