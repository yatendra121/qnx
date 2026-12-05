/**
 * This is not a production server yet!
 * This is only a minimal backend to get started.
 */

import { ApiError, InvalidValueError, UnauthenticatedUserError, ValidationError } from '@qnx/errors'
import type { FieldErrors } from '@qnx/errors'
import {
    apiErrorHandler,
    asyncValidatorHandler,
    errorApiResponse,
    initializeApiResponse,
    notFoundHandler,
    setResponseOptions,
    ApiResponse
} from '@qnx/response'
import { createLogger, logServerError, requestLogger } from '@qnx/pino'
import express from 'express'
import { z } from 'zod'
import * as zm from 'zod/mini'
import * as path from 'path'
import { decryptAuthToken, generateAuthToken } from '@qnx/crypto'

const logger = createLogger({ base: { service: 'app' } })
const app = express()

app.use('/assets', express.static(path.join(__dirname, 'assets'))) // before requestLogger: not logged
// Before the routes, so every request is logged and has a request id.
app.use(requestLogger(logger))
app.use(express.urlencoded({ extended: true }))
app.use(express.json())

setResponseOptions({
    // A development app: show unexpected errors in the response. The default hides them.
    exposeServerError: true,
    // Logs an unexpected error in its request's log entry.
    onServerError: logServerError
})

app.get(
    '/',
    asyncValidatorHandler(async () => {
        return { message: 'Server is running!' }
    })
)

app.get(
    '/object',
    asyncValidatorHandler(async () => {
        return { message: 'Welcome to app!' }
    })
)

app.get(
    '/string',
    asyncValidatorHandler(async () => {
        return 'this is string!'
    })
)

app.get(
    '/additional-data',
    asyncValidatorHandler(async () => {
        return ApiResponse.getInstance().setAdditional({ foo: 'additional', test: 'ok' })
    })
)

app.get(
    '/additional-data-with-data',
    asyncValidatorHandler(async () => {
        return ApiResponse.getInstance()
            .setData({ foo: 'bar' })
            .setAdditional({ test: 'ok' })
    })
)

app.get(
    '/invalid-value',
    asyncValidatorHandler(async (_req, res) => {
        // Sending an error without throwing, as code outside asyncValidatorHandler does.
        return errorApiResponse(res, new InvalidValueError('Foo is required.', { key: 'foo' }))
    })
)

app.get(
    '/invalid-api',
    asyncValidatorHandler(async (_req, res) => {
        const errors: FieldErrors = { foo: 'Foo is required.', bar: 'Bar is required.' }
        return errorApiResponse(res, new ValidationError('Foo is required.', { errors }))
    })
)

app.get(
    '/validation-error',
    asyncValidatorHandler(() => {
        const errors: Record<string, string[]> = {}
        ;(errors['foo'] ??= []).push('Foo is required.')
        ;(errors['bar'] ??= []).push('Bar is required.')

        // The message is sent only without field errors; here it's the first field error.
        throw new ValidationError('Validation failed', { errors })
    })
)

app.get(
    '/invalid-value-validation-error',
    asyncValidatorHandler(async () => {
        throw new InvalidValueError('Foo is required.', { key: 'foo' })
    })
)

app.get(
    '/double-send',
    asyncValidatorHandler(async (_req, res) => {
        // Intentionally missing `return` — the handler keeps running after the
        // response is sent and the headersSent guard must swallow the second send.
        errorApiResponse(res, new InvalidValueError('Foo is required.', { key: 'foo' }))
        return { message: 'should never be sent' }
    })
)

app.get(
    '/api-error',
    asyncValidatorHandler(async () => {
        throw new ApiError('Conflict detected.', { status: 409 })
    })
)

app.get(
    '/zod-foreign-error',
    asyncValidatorHandler(async () => {
        // Simulates a ZodError thrown by a different zod module instance
        // (e.g. zod v3 or a duplicated install), where instanceof would fail.
        const error = new Error('Email is required.')
        error.name = 'ZodError'
        Object.assign(error, { issues: [{ path: ['email'], message: 'Email is required.' }] })
        throw error
    })
)

app.post(
    '/zod-validation-error',
    asyncValidatorHandler(async (req) => {
        const UserSchema = z.object({
            name: z.string(),
            email: z.string()
        })

        const userData = UserSchema.parse(req.body)

        return initializeApiResponse().setData(userData).setMessage('User created successfully.')
    })
)

app.post(
    '/zod-validation-error/array',
    asyncValidatorHandler(async (req) => {
        const UserSchema = z.object({
            addresses: z.array(z.string()),
            posts: z.array(
                z.object({
                    title: z.string(),
                    tagUsers: z.array(z.string())
                })
            )
        })

        const userData = UserSchema.parse(req.body)

        return initializeApiResponse().setData(userData).setMessage('User created successfully.')
    })
)

app.post(
    '/zod-mini-validation-error',
    asyncValidatorHandler(async (req) => {
        // zod-mini errors carry name '$ZodError' instead of 'ZodError'
        const UserSchema = zm.object({
            email: zm.string()
        })

        const userData = UserSchema.parse(req.body)

        return initializeApiResponse().setData(userData).setMessage('User created successfully.')
    })
)

app.get(
    '/change-status-code',
    asyncValidatorHandler(async () => {
        return ApiResponse.getInstance().setStatusCode(400).setMessage('this is string!')
    })
)

app.get(
    '/unauthenticated',
    asyncValidatorHandler(async () => {
        return initializeApiResponse().setStatusCode(500)
    })
)

app.get(
    '/unauthenticated-error',
    asyncValidatorHandler(async () => {
        throw new UnauthenticatedUserError()
    })
)

app.get(
    '/generate-log',
    asyncValidatorHandler(async () => {
        throw new Error('Logger testing.')
    })
)
app.post(
    '/users',
    // Validates the body before the function runs; req.body is typed from the schema.
    asyncValidatorHandler(
        { body: z.object({ name: z.string(), email: z.email() }) },
        async (req) => {
            return initializeApiResponse()
                .setStatusCode(201)
                .setData(req.body)
                .setMessage('User created successfully.')
        }
    )
)

app.delete(
    '/users/:id',
    asyncValidatorHandler(async () => {
        // Returning nothing from a route sends 204 No Content.
    })
)

// Middleware mounted with use() continues to the routes below when it returns nothing.
const account = express.Router()
account.use(
    asyncValidatorHandler(async (req, res) => {
        if (req.get('authorization') !== 'Bearer test') throw new UnauthenticatedUserError()
        res.locals['user'] = 'test'
    })
)
account.get('/me', asyncValidatorHandler(async (_req, res) => ({ user: res.locals['user'] }))
)
app.use('/account', account)

app.get(
    '/generate-token',
    asyncValidatorHandler(async () => {
        return await generateAuthToken('12345')
    })
)

app.get(
    '/generate-token-value',
    asyncValidatorHandler(async () => {
        const data = await generateAuthToken('This is token value!')
        const val = await decryptAuthToken(data.token)
        return { data, val }
    })
)

app.use(notFoundHandler)
app.use(apiErrorHandler)

const port = process.env.PORT || 3333
const server = app.listen(port, () => {
    logger.info(`Listening at http://localhost:${port}/`)
})
server.on('error', (error) => logger.error({ err: error }, 'Server error'))

export default app
