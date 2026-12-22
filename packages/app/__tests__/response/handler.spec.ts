import request from 'supertest'
import { apiHandler } from '@qnx/response'
import { ApiErrorResponse, ApiSuccessResponse } from '@qnx/client'
import app from '../../src/main'

const required = (field: string) => ({
    message: `${field} is required.`,
    error: `${field} is required.`,
    errorCode: 'validation_failed',
    errors: { [field.toLowerCase()]: [`${field} is required.`] }
})

describe('Response Integration Testing', function () {
    it('Success Object', async function () {
        const response = await request(app).get('/object').set('Accept', 'application/json')
        expect(response.status).toEqual(200)
        expect({ message: 'Welcome to app!' }).toEqual(response.body.data)
    })

    it('Success String', async function () {
        const response = await request(app).get('/string').set('Accept', 'application/json')
        expect(response.status).toEqual(200)
        expect('this is string!').toEqual(response.body.data)
    })

    it('Success Additional data without main data', async function () {
        const response = await request(app)
            .get('/additional-data')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(200)
        expect({ foo: 'additional', test: 'ok' }).toEqual(response.body)
    })

    it('Success Additional data with main data', async function () {
        const response = await request(app)
            .get('/additional-data-with-data')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(200)
        expect({ data: { foo: 'bar' }, test: 'ok' }).toEqual(response.body)
    })

    it('errorApiResponse with one field', async function () {
        const response = await request(app).get('/invalid-value').set('Accept', 'application/json')
        expect(response.status).toEqual(400)
        expect(response.body).toEqual(required('Foo'))
    })

    it('errorApiResponse with several fields', async function () {
        const response = await request(app).get('/invalid-api').set('Accept', 'application/json')
        expect(response.status).toEqual(400)
        expect('Foo is required.').toEqual(response.body.error)
        expect(response.body).toEqual({
            message: 'Foo is required.',
            error: 'Foo is required.',
            errorCode: 'validation_failed',
            errors: {
                foo: ['Foo is required.'],
                bar: ['Bar is required.']
            }
        })
    })

    it('ValidationErrorResponse', async function () {
        const response = await request(app)
            .get('/validation-error')
            .set('Accept', 'application/json')

        expect(response.status).toEqual(400)
        expect(response.body).toEqual({
            message: 'Foo is required.',
            error: 'Foo is required.',
            errorCode: 'validation_failed',
            errors: {
                foo: ['Foo is required.'],
                bar: ['Bar is required.']
            }
        })
    })

    it('InvalidValueValidationErrorResponse', async function () {
        const response = await request(app)
            .get('/invalid-value-validation-error')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)
        expect(response.body).toEqual(required('Foo'))
    })

    it('doubleSendGuard', async function () {
        const response = await request(app).get('/double-send').set('Accept', 'application/json')
        expect(response.status).toEqual(400)
        expect(response.body).toEqual(required('Foo'))
    })

    it('customApiErrorStatusCode', async function () {
        const response = await request(app).get('/api-error').set('Accept', 'application/json')
        expect(response.status).toEqual(409)
        expect('Conflict detected.').toEqual(response.body.message)
    })

    it('foreignZodErrorTreatedAsValidationError', async function () {
        const response = await request(app)
            .get('/zod-foreign-error')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)
        expect(response.body).toEqual(required('Email'))
    })

    it('ValidationErrorResponse With some fields', async function () {
        const response = await request(app)
            .post('/zod-validation-error')
            .send({ name: 'Foo' })
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)

        expect('Invalid input: expected string, received undefined').toEqual(response.body.error)
        expect({
            errors: { email: ['Invalid input: expected string, received undefined'] },
            error: 'Invalid input: expected string, received undefined',
            message: 'Invalid input: expected string, received undefined',
            errorCode: 'validation_failed'
        }).toEqual(response.body)
    })

    it('ValidationErrorResponse With a field', async function () {
        const response = await request(app)
            .post('/zod-validation-error')
            .send({ name: 'test' })
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)

        expect('Invalid input: expected string, received undefined').toEqual(response.body.error)
        expect({
            errors: { email: ['Invalid input: expected string, received undefined'] },
            error: 'Invalid input: expected string, received undefined',
            message: 'Invalid input: expected string, received undefined',
            errorCode: 'validation_failed'
        }).toEqual(response.body)
    })

    it('ValidationErrorResponse With All fields', async function () {
        const response = await request(app)
            .post('/zod-validation-error')
            .send({ name: 'Foo', email: 'foo@abc.com' })
            .set('Accept', 'application/json')
        expect(response.status).toEqual(200)

        expect('User created successfully.').toEqual(response.body.message)
        expect({
            data: { name: 'Foo', email: 'foo@abc.com' },
            message: 'User created successfully.'
        }).toEqual(response.body)
    })

    it('ValidationErrorResponse without values using Zod for Array', async function () {
        const response = await request(app)
            .post('/zod-validation-error/array')
            .send({})
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)

        expect({
            errors: {
                addresses: ['Invalid input: expected array, received undefined'],
                posts: ['Invalid input: expected array, received undefined']
            },
            error: 'Invalid input: expected array, received undefined',
            message: 'Invalid input: expected array, received undefined',
            errorCode: 'validation_failed'
        }).toEqual(response.body)
    })
    it('ValidationErrorResponse with values using Zod for Array', async function () {
        const response = await request(app)
            .post('/zod-validation-error/array')
            .send({
                addresses: ['foo', 5],
                posts: [
                    {
                        title: 'foo',
                        tagUsers: ['foo', 'bar', 1]
                    }
                ]
            })
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)

        expect({
            errors: {
                'addresses.1': ['Invalid input: expected string, received number'],
                'posts.0.tagUsers.2': ['Invalid input: expected string, received number']
            },
            error: 'Invalid input: expected string, received number',
            message: 'Invalid input: expected string, received number',
            errorCode: 'validation_failed'
        }).toEqual(response.body)
    })

    it('ValidationErrorResponse using zod-mini', async function () {
        const response = await request(app)
            .post('/zod-mini-validation-error')
            .send({})
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)

        expect({
            errors: { email: ['Invalid input: expected string, received undefined'] },
            error: 'Invalid input: expected string, received undefined',
            message: 'Invalid input: expected string, received undefined',
            errorCode: 'validation_failed'
        }).toEqual(response.body)
    })

    it('Unauthenticated', async function () {
        const response = await request(app)
            .get('/unauthenticated')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(500)
    })

    it('ChangeStatusCode', async function () {
        const response = await request(app)
            .get('/change-status-code')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(400)
        expect('this is string!').toEqual(response.body.message)
    })

    it('generateErrorLog', async function () {
        const response = await request(app).get('/generate-log').set('Accept', 'application/json')
        expect(response.status).toEqual(500)

        // The details are logged, not sent.
        expect(response.body.errorCode).toEqual('server_error')
        expect(response.text).not.toContain('Logger testing.')
    })

    it('checkInvalidFunctionValue', function () {
        // Fails when the route is registered, not on every request.
        // @ts-expect-error - intentionally passing undefined
        expect(() => apiHandler(undefined)).toThrow('apiHandler needs a function to run for each request.')
    })

    it('checkGenerateToken', async function () {
        const response = await request(app).get('/generate-token').set('Accept', 'application/json')
        expect(response.status).toEqual(200)
    })

    it('checkGenerateTokenValue', async function () {
        const response = await request(app)
            .get('/generate-token-value')
            .set('Accept', 'application/json')
        expect(response.status).toEqual(200)
        expect(response.body.data.val.sub).toEqual('This is token value!')
    })
})

describe('Response Integration Testing for 1.0 features', function () {
    it('unauthenticated error', async function () {
        const response = await request(app).get('/unauthenticated-error')
        expect(response.status).toEqual(401)
        expect(response.body).toEqual({
            message: 'Unauthenticated',
            error: 'Unauthenticated',
            errorCode: 'unauthenticated'
        })
    })

    it('validates the body with a schema', async function () {
        const invalid = await request(app).post('/users').send({ name: 'Ada', email: 'nope' })
        expect(invalid.status).toEqual(400)
        expect(invalid.body.errorCode).toEqual('validation_failed')
        expect(Object.keys(invalid.body.errors)).toEqual(['email'])

        const created = await request(app)
            .post('/users')
            .send({ name: 'Ada', email: 'ada@example.com' })

        expect(created.status).toEqual(201)
        expect(created.body).toEqual({
            data: { name: 'Ada', email: 'ada@example.com' },
            message: 'User created successfully.'
        })
    })

    it('sends 204 when a route returns nothing', async function () {
        const response = await request(app)
            .delete('/users/1')

        expect(response.status).toEqual(204)
        expect(response.text).toEqual('')
    })

    it('continues after use() middleware that returns nothing', async function () {
        const allowed = await request(app).get('/account/me').set('Authorization', 'Bearer test')
        expect(allowed.status).toEqual(200)
        expect(allowed.body).toEqual({ data: { user: 'test' } })

        const denied = await request(app).get('/account/me')
        expect(denied.status).toEqual(401)
    })

    it('sends JSON for an unknown route and for malformed JSON', async function () {
        const unknown = await request(app)
            .get('/nope')
        expect(unknown.status).toEqual(404)

        expect(unknown.body.errorCode).toEqual('not_found')

        const malformed = await request(app).post('/users').set('Content-Type', 'application/json')
            .send('{"name":')
        expect(malformed.status).toEqual(400)

        expect(malformed.body.errorCode).toBeDefined()
    })
})

describe('Reading responses with @qnx/client', function () {
    it('reads the data of a success', async function () {
        const response = await request(app).get('/additional-data-with-data')
        expect(new ApiSuccessResponse<{ foo: string }>(response.body).getData()).toEqual({ foo: 'bar' })
    })

    it('reads the code, message and field errors of an error', async function () {
        const error = new ApiErrorResponse((await request(app).get('/validation-error')).body)
        expect(error.getErrorCode()).toEqual('validation_failed')
        expect(error.getError()).toEqual('Foo is required.')
        expect(error.getErrors()).toEqual({ foo: ['Foo is required.'], bar: ['Bar is required.'] })
    })

    it('reads an error without field errors', async function () {
        const unauthenticated = new ApiErrorResponse((await request(app).get('/unauthenticated-error')).body)
        expect([unauthenticated.getErrorCode(), unauthenticated.getErrors()]).toEqual(['unauthenticated', {}])
        expect(new ApiErrorResponse((await request(app).get('/nope')).body).getErrorCode()).toEqual('not_found')
    })
})
