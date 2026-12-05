import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ApiError, InvalidValueError, ServerError,
    UnauthenticatedUserError,
    ValidationError } from '@qnx/errors'
import { errorApiResponse, initializeApiResponse } from '@qnx/response'
import { z } from 'zod'
import { captureResponse, INVALID_STATUS_MESSAGE, isValidStatusCode, type CapturedResponse } from './real-response'
import { jsonResult, readOnlyTool, toolError } from './shared'

const responseTypes = ['success', 'validation-error', 'invalid-value', 'custom-error', 'unauthenticated', 'server-error'] as const

type ProducedBy = {
    functions: string[]
    example: string
    imports: string[]
}

const producedByMap: Record<(typeof responseTypes)[number], ProducedBy> = {
    success: {
        functions: ['initializeApiResponse', 'ApiResponse.getInstance'],
        example: `return initializeApiResponse().setData(data).setMessage('Saved successfully.')
// A different status, such as 201 for a create
return ApiResponse.getInstance().setStatusCode(201).setData(data)
// or return a raw value (auto-wrapped in { data: ... })
return { id: 1, name: 'Item' }`,
        imports: ['initializeApiResponse', 'ApiResponse']
    },
    'validation-error': {
        functions: ['throw ValidationError (recommended)', 'errorApiResponse (outside asyncValidatorHandler)'],
        example: `// ✅ Recommended — throw from anywhere inside asyncValidatorHandler
import { ValidationError } from '@qnx/errors'
const errors = { email: 'Email is required.', name: 'Name is required.' }
throw new ValidationError('Validation failed', { errors })

// Outside asyncValidatorHandler, in plain Express middleware (requires res)
return errorApiResponse(res, new ValidationError('Validation failed', { errors }))`,
        imports: ['ValidationError from @qnx/errors', 'errorApiResponse from @qnx/response']
    },
    'invalid-value': {
        functions: ['throw InvalidValueError'],
        example: `// ✅ Recommended — throw from anywhere inside asyncValidatorHandler
import { InvalidValueError } from '@qnx/errors'
throw new InvalidValueError('Email is required.', { key: 'email' })`,
        imports: ['InvalidValueError from @qnx/errors']
    },
    'custom-error': {
        functions: ['throw ApiError'],
        example: `// Throw from anywhere inside asyncValidatorHandler — responds with the given status code
import { ApiError } from '@qnx/errors'
throw new ApiError('Conflict detected.', { status: 409 })

// With field errors → { message: 'Conflict detected.', error: 'Conflict detected.', errorCode: 'conflict', errors: { email: [...] } }
throw new ApiError('Conflict detected.', {
    status: 409,
    errors: { email: ['Email already exists.'] }
})

// With a machine-readable code → { message, error, errorCode: 'rate_limited' }
throw new ApiError('Too many requests.', { status: 429, code: 'rate_limited' })

// Built-in classes for common statuses: NotFoundError, ForbiddenError, ConflictError, TooManyRequestsError
import { NotFoundError } from '@qnx/errors'
throw new NotFoundError('User not found.')

// Your own class: its name is the class name, no this.name needed
class PaymentRequiredError extends ApiError {
    constructor(message = 'Upgrade your plan.') { super(message, { status: 402, code: 'payment_required' }) }
}`,
        imports: ['ApiError from @qnx/errors']
    },
    unauthenticated: {
        functions: ['throw UnauthenticatedUserError (recommended)', 'errorApiResponse (outside asyncValidatorHandler)'],
        example: `// ✅ Recommended — throw from anywhere inside asyncValidatorHandler.
// The body is { message: 'Session expired', error: 'Session expired', errorCode: 'unauthenticated' }.
import { UnauthenticatedUserError } from '@qnx/errors'
throw new UnauthenticatedUserError('Session expired')

// Outside asyncValidatorHandler, in plain Express middleware (requires res).
return errorApiResponse(res, new UnauthenticatedUserError())`,
        imports: ['UnauthenticatedUserError from @qnx/errors',
            'errorApiResponse from @qnx/response'
        ]
    },
    'server-error': {
        functions: ['throw Error (unexpected errors)', 'throw ServerError (a message you choose)', 'errorApiResponse (outside asyncValidatorHandler)'],
        example: `// Any unexpected error thrown inside asyncValidatorHandler responds
// 500 { message: 'Something went wrong. Please try again.', error: '...', errorCode: 'server_error' }
// and is passed to onServerError. Log it, and convert database errors in one place:
setResponseOptions({ mapError: mapDatabaseError, onServerError: (error, req) => logger.error(error) })
// While developing, add serverError: { name, message, stack } to the body:
setResponseOptions({ exposeServerError: process.env.NODE_ENV === 'development' })

// A 500 with your own message. It is passed to onServerError too, like every 5xx;
// pass the original error as cause so the log has it
import { ServerError } from '@qnx/errors'
throw new ServerError('Payment could not be processed.', { cause: err })`,
        imports: ['ServerError from @qnx/errors']
    }
}

export function registerBuildApiResponseTool(server: McpServer) {
    server.registerTool(
        'build-api-response',
        {
            ...readOnlyTool('Preview an API response'),
            description: [
                'Run the real @qnx/response code and show the HTTP status code and exact response body it sends, plus the function that produces it and its imports.',
                'Field usage per type:',
                '  success          → data (optional), message (optional), statusCode (optional, default 200)',
                '  validation-error → errors (required)',
                '  invalid-value    → field (required), error (required)',
                '  custom-error     → error (required), statusCode (required), errors (optional)',
                '  unauthenticated  → error (optional, the message sent)',
                '  server-error     → error (optional)'
            ].join('\n'),
            inputSchema: {
                type: z.enum(responseTypes).describe(
                    'success | validation-error | invalid-value | custom-error | unauthenticated | server-error'
                ),
                data: z.unknown().optional().describe(
                    'success only — response payload, wrapped as { data: ... }'
                ),
                message: z.string().optional().describe(
                    'success only — human-readable success message'
                ),
                errors: z.record(z.string(), z.array(z.string())).optional().describe(
                    'validation-error (required) | custom-error (optional) — field errors map: { fieldName: ["error msg"] }'
                ),
                field: z.string().optional().describe(
                    'invalid-value only (required) — the name of the invalid field'
                ),
                error: z.string().optional().describe(
                    'invalid-value | custom-error | unauthenticated | server-error only — the error message'
                ),
                statusCode: z.number().optional().describe(
                    'custom-error (required) | success (optional) — the HTTP status code, e.g. 409 or 201'
                )
            }
        },
        async ({ type, data, message, errors, field, error, statusCode: customStatusCode }) => {
            const notes: string[] = []
            let response: CapturedResponse

            if (customStatusCode !== undefined && !isValidStatusCode(customStatusCode, type === 'success' ? 'success' : 'error')) {
                return toolError(`Error: statusCode ${customStatusCode} is not valid. ${INVALID_STATUS_MESSAGE}`)
            }

            if (type === 'success') {
                const apiResponse = initializeApiResponse()
                if (data !== undefined) apiResponse.setData(data)
                if (message !== undefined) apiResponse.setMessage(message)
                if (customStatusCode !== undefined) apiResponse.setStatusCode(customStatusCode)
                response = captureResponse((res) => apiResponse.send(res))
                if (data === undefined && message === undefined) {
                    notes.push('Returning nothing from a route sends 204 No Content, with no body, instead of this 200 {}.')
                }
            } else if (type === 'validation-error') {
                if (!errors) {
                    return toolError('Error: validation-error requires "errors", for example { "email": ["Email is required."] }.')
                }
                const validationError = new ValidationError('Validation failed', { errors })
                response = captureResponse((res) => errorApiResponse(res, validationError))
                notes.push('"message" and "error" are the first field\'s first message. The ValidationError message is only sent when there are no field errors.')
            } else if (type === 'invalid-value') {
                if (!field || !error) {
                    return toolError('Error: invalid-value requires "field" and "error".')
                }
                const invalidValueError = new InvalidValueError(error, { key: field })
                response = captureResponse((res) => errorApiResponse(res, invalidValueError))
            } else if (type === 'custom-error') {
                if (!error || customStatusCode === undefined) {
                    return toolError('Error: custom-error requires "error" and "statusCode".')
                }
                const apiError = new ApiError(error, { status: customStatusCode, errors })
                response = captureResponse((res) => errorApiResponse(res, apiError))
                notes.push(
                    'Without a code, "errorCode" comes from the status text. Pass { code: \'...\' } in the options to choose it.')
            } else if (type === 'unauthenticated') {
                const unauthenticated = new UnauthenticatedUserError(error ?? 'Unauthenticated')
                response = captureResponse((res) => errorApiResponse(res, unauthenticated))
                notes.push('The message you give UnauthenticatedUserError is sent. Use the same message for every login failure if clients must not tell them apart.')
            } else {
                const errorMessage = error ?? 'Internal server error'
                response = captureResponse((res) => errorApiResponse(res, new Error(errorMessage)))
                const withMessage = captureResponse((res) => errorApiResponse(res, new ServerError(errorMessage)))
                return jsonResult({
                    ...response,
                    notes: [
                        "An unexpected error's message never reaches the client: the body has the serverErrorMessage option. It is passed to onServerError, or console.error without one.",
                        'setResponseOptions({ exposeServerError: true }) adds serverError: { name, message, stack } to this body. Use it only while developing: the stack includes file paths.'
                    ],
                    withYourMessage: {
                        description: 'throw new ServerError(message, { cause: err }) sends the message you choose. It is passed to onServerError too, like every 5xx.',
                        ...withMessage
                    },
                    producedBy: producedByMap[type],
                    docs: 'get-response-docs { "pattern": "server-error" }'
                })
            }

            return jsonResult({
                ...response,
                ...(notes.length > 0 && { notes }),
                producedBy: producedByMap[type]
            })
        }
    )
}

