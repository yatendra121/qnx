// An ESM consumer. Every line must compile against the published declarations.
import { expectTypeOf } from 'vitest'
import {
  ApiError,
  BadRequestError,
  ConflictError,
  FieldErrorCollection,
  ForbiddenError,
  InvalidValueError,
  NotFoundError,
  ServerError,
  TooManyRequestsError,
  UnauthenticatedUserError,
  ValidationError
} from '@qnx/errors'
import type { ApiErrorJSON, ApiErrorOptions, ApiResponseErrors, FieldErrors } from '@qnx/errors'
// The ESM build has no default export, so its declarations must not offer one: Node fails with
// "does not provide an export named 'default'".
// @ts-expect-error -- no default export
import errorsDefault from '@qnx/errors'
void errorsDefault

// Each fixed-status class has its literal status.
expectTypeOf(new BadRequestError().status).toEqualTypeOf<400>()
expectTypeOf(new ValidationError('x', { errors: {} }).status).toEqualTypeOf<400>()
expectTypeOf(new InvalidValueError('x', { key: 'k' }).status).toEqualTypeOf<400>()
expectTypeOf(new UnauthenticatedUserError().status).toEqualTypeOf<401>()
expectTypeOf(new ForbiddenError().status).toEqualTypeOf<403>()
expectTypeOf(new NotFoundError().status).toEqualTypeOf<404>()
expectTypeOf(new ConflictError().status).toEqualTypeOf<409>()
expectTypeOf(new TooManyRequestsError().status).toEqualTypeOf<429>()
expectTypeOf(new ServerError().status).toEqualTypeOf<500>()
expectTypeOf(new ApiError('x', { status: 402 }).status).toEqualTypeOf<number>()

// Fields and options.
const error = new ConflictError('Taken.', { errors: { email: 'Taken.' }, code: 'taken', cause: 1 })
expectTypeOf(error.errors).toEqualTypeOf<ApiResponseErrors | undefined>()
expectTypeOf(error.code).toEqualTypeOf<string | undefined>()
expectTypeOf(error.cause).toEqualTypeOf<unknown>()
expectTypeOf(error.toJSON()).toEqualTypeOf<ApiErrorJSON>()
expectTypeOf<{ errors: FieldErrors; code: string }>().toExtend<ApiErrorOptions>()
expectTypeOf(error).toExtend<Error>()

// Collecting field errors. A list per field from a validator can be added as it is.
const errors = new FieldErrorCollection().addError('email', 'Required.')
declare const found: { email?: string[]; name?: string[] }
errors.addErrors(found).addErrors({ name: 'Required.' }).addErrors(new FieldErrorCollection())
expectTypeOf(errors.toJSON()).toEqualTypeOf<ApiResponseErrors>()
if (errors.hasErrors() || errors.hasErrors('email')) new ValidationError('x', { errors })
new ConflictError('x', { errors: errors.clear() })
expectTypeOf<{ errors: FieldErrorCollection }>().toExtend<ApiErrorOptions>()

// Narrowing a caught value.
declare const caught: unknown
if (caught instanceof ApiError) expectTypeOf(caught.status).toEqualTypeOf<number>()
if (caught instanceof NotFoundError) expectTypeOf(caught.status).toEqualTypeOf<404>()

// Mistakes are compile errors.
// @ts-expect-error ApiError needs a status
new ApiError('x', {})
// @ts-expect-error ValidationError needs errors
new ValidationError('x', {})
// @ts-expect-error InvalidValueError takes a key, not errors
new InvalidValueError('x', { errors: {} })
// @ts-expect-error a fixed-status class takes no status
new NotFoundError('x', { status: 410 })
// @ts-expect-error field errors are strings
new ConflictError('x', { errors: { email: 1 } })
// @ts-expect-error addError takes one message; addErrors takes lists
errors.addError('email', ['Required.'])

// A consumer's own subclass.
class PaymentRequiredError extends ApiError {
  declare readonly status: 402
  constructor(message = 'Payment required.') {
    super(message, { status: 402, code: 'payment_required' })
  }
}
expectTypeOf(new PaymentRequiredError().status).toEqualTypeOf<402>()
