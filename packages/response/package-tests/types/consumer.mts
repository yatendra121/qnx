// An ESM consumer. Every line must compile against the published declarations.
import express from 'express'
import type { Request, RequestHandler, Response } from 'express'
import { expectTypeOf } from 'vitest'
import { z } from 'zod'
import {
  ApiError,
  ConflictError,
  FieldErrorCollection,
  NotFoundError,
  UnauthenticatedUserError
} from '@qnx/errors'
import type { ApiErrorJSON, FieldErrors } from '@qnx/errors'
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
  AdditionalFields,
  ApiErrorBody,
  ApiResponseBody,
  ApiSuccessBody,
  AsyncHandler,
  ErrorMapper,
  RequestSchemas,
  ResponseOptions,
  ServerErrorHandler,
  StandardSchemaV1,
  ValidatedRequest
} from '@qnx/response'
// As in Node, the ESM build has no default export.
// @ts-expect-error -- no default export
import responseDefault from '@qnx/response'
void responseDefault

const app = express()
app.use(notFoundHandler)
app.use(apiErrorHandler)

// Schemas type the validated request.
const handler = apiHandler(
  {
    body: z.object({ email: z.email(), age: z.coerce.number() }),
    params: z.object({ id: z.uuid() })
  },
  async (req, res) => {
    expectTypeOf(req.body).toEqualTypeOf<{ email: string; age: number }>()
    expectTypeOf(req.params).toEqualTypeOf<{ id: string }>()
    expectTypeOf(req.query).toEqualTypeOf<Request['query']>()
    expectTypeOf(res).toEqualTypeOf<Response>()
    return initializeApiResponse<{ id: string }>().setData({ id: req.params.id })
  }
)
expectTypeOf(handler).toEqualTypeOf<AsyncHandler>()
app.post('/users/:id', handler)

// The deprecated name is the same function, with the same types.
expectTypeOf(asyncValidatorHandler).toEqualTypeOf<typeof apiHandler>()
asyncValidatorHandler({ params: z.object({ id: z.coerce.number() }) }, async (req) => {
  expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
})

// Without schemas, the request is Express's.
app.get(
  '/',
  apiHandler(async (req) => {
    expectTypeOf(req).toEqualTypeOf<Request<Record<string, string>>>()
    throw new NotFoundError()
  })
)

// Types a plain Express handler can use, such as interfaces, also after middleware that has them.
interface TeamParams {
  slug: string
}
declare const loadTeam: RequestHandler<TeamParams>
app.get(
  '/teams/:slug',
  loadTeam,
  apiHandler((req: Request<TeamParams>, res: Response<unknown, { team: string }>) => {
    expectTypeOf(req.params).toEqualTypeOf<TeamParams>()
    expectTypeOf(res.locals.team).toEqualTypeOf<string>()
  })
)

// The signed-in user, as the README shows: declared on Express's Request, set by a middleware, and
// read by a function that accepts any request, also a validated one.
interface Auth {
  userId: string
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's types are extended this way
  namespace Express {
    interface Request {
      auth?: Auth
    }
  }
}
const authenticate = apiHandler(async (req, res, next) => {
  const userId = req.get('x-user')
  if (!userId) throw new UnauthenticatedUserError()
  req.auth = { userId }
  next()
})
function getAuth(req: Pick<Request, 'auth'>): Auth {
  if (!req.auth) throw new UnauthenticatedUserError()
  return req.auth
}
app.get(
  '/me',
  authenticate,
  apiHandler((req) => getAuth(req).userId)
)
app.get(
  '/orders/:id',
  authenticate,
  apiHandler({ params: z.object({ id: z.coerce.number() }) }, async (req) => {
    expectTypeOf(req.params).toEqualTypeOf<{ id: number }>()
    expectTypeOf(getAuth(req)).toEqualTypeOf<Auth>()
  })
)

// An app's own helper, as the upgrade guide shows for code that used createHandler.
export const handlerWithAuth = <Schemas extends RequestSchemas>(
  schemas: Schemas,
  func: (req: ValidatedRequest<Schemas>, ctx: Auth) => unknown
) => apiHandler(schemas, (req) => func(req, getAuth(req)))
app.get(
  '/invoices/:id',
  authenticate,
  handlerWithAuth({ params: z.object({ id: z.uuid() }) }, (req, ctx) => {
    expectTypeOf(req.params).toEqualTypeOf<{ id: string }>()
    expectTypeOf(ctx).toEqualTypeOf<Auth>()
  })
)

// The builder is typed and chainable.
const built = ApiResponse.getInstance<number[]>()
  .setData([1])
  .setMessage('ok')
  .setStatusCode(200)
  .setAdditional({ page: 1 })
expectTypeOf(built).toEqualTypeOf<ApiResponse<number[]>>()
// @ts-expect-error data must match the type parameter
ApiResponse.getInstance<number[]>().setData('nope')
interface Paging {
  page: number
  total: number
}
const paging: Paging = { page: 1, total: 2 }
initializeApiResponse().setAdditional(paging)
// @ts-expect-error standard fields can't be set as additional fields
initializeApiResponse().setAdditional({ message: 'x' })
expectTypeOf<{ page: number }>().toExtend<AdditionalFields>()

// Errors from @qnx/errors keep their literal status and options.
const conflict = new ConflictError('Taken.', { errors: { email: 'Taken.' }, cause: new Error() })
expectTypeOf(conflict.status).toEqualTypeOf<409>()
expectTypeOf(conflict.toJSON()).toEqualTypeOf<ApiErrorJSON>()
expectTypeOf<{ email: string }>().toExtend<FieldErrors>()
// Both packages' declarations mean the same FieldErrorCollection class.
const collected = new FieldErrorCollection().addError('email', 'Taken.')
initializeApiResponse()
  .setErrors(collected)
  .setErrors({ email: 'Taken.', name: ['Too short.'] })
new ConflictError('Taken.', { errors: collected })
// @ts-expect-error field errors are strings
initializeApiResponse().setErrors({ email: { message: 'Taken.' } })
// Undefined means not given, also with exactOptionalPropertyTypes.
new ConflictError(undefined, { code: process.env.CODE, errors: undefined, cause: undefined })
// @ts-expect-error ApiError needs a status
new ApiError('x', {})

// Options.
const mapError: ErrorMapper = (error) =>
  error instanceof Error ? new ApiError('Busy.', { status: 503 }) : null
const onServerError: ServerErrorHandler = (error, req) => {
  expectTypeOf(error).toEqualTypeOf<Error>()
  expectTypeOf(req).toEqualTypeOf<Request | undefined>()
}
const options: ResponseOptions = { mapError, onServerError }
setResponseOptions(options)
// Undefined means unchanged, also with exactOptionalPropertyTypes.
setResponseOptions({
  onServerError: process.env.LOG ? onServerError : undefined,
  mapError: undefined,
  serverErrorMessage: process.env.MESSAGE
})
// @ts-expect-error serverErrorMessage is a string
setResponseOptions({ serverErrorMessage: 1 })

// errorApiResponse and the body types.
declare const res: Response
expectTypeOf(errorApiResponse(res, new Error())).toEqualTypeOf<Response>()
// The README's client example: errorCode tells the bodies apart.
declare const body: ApiResponseBody<{ id: string }>
if (body.errorCode !== undefined) {
  expectTypeOf(body).toEqualTypeOf<ApiErrorBody>()
  expectTypeOf(body.errorCode).toEqualTypeOf<string>()
} else {
  expectTypeOf(body).toEqualTypeOf<ApiSuccessBody<{ id: string }>>()
  expectTypeOf(body.data).toEqualTypeOf<{ id: string } | undefined>()
}

// The schema types are exported for writing helpers.
type UserSchemas = { body: StandardSchemaV1<unknown, { name: string }> }
expectTypeOf<UserSchemas>().toExtend<RequestSchemas>()
expectTypeOf<ValidatedRequest<UserSchemas>['body']>().toEqualTypeOf<{ name: string }>()
