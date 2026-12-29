// A CommonJS consumer: `require` resolves the same declarations.
import errors = require('@qnx/errors')
import { expectTypeOf } from 'vitest'

expectTypeOf(new errors.ForbiddenError().status).toEqualTypeOf<403>()
expectTypeOf(new errors.ApiError('x', { status: 418 })).toExtend<Error>()
const collected = new errors.FieldErrorCollection().addError('email', 'Required.')
expectTypeOf(new errors.ValidationError('x', { errors: collected }).status).toEqualTypeOf<400>()
