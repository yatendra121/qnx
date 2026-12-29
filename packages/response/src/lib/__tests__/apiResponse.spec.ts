import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { FieldErrorCollection } from '@qnx/errors'
import { ApiResponse, initializeApiResponse } from '@qnx/response'

/** The response a client receives when an Express route sends the builder. */
function send(apiResponse: ApiResponse) {
    const app = express()
    app.get('/', (_req, res) => void apiResponse.send(res))
    return request(app).get('/')
}

const sendBody = async (apiResponse: ApiResponse) => (await send(apiResponse)).body

describe('ApiResponse', () => {
    it('rejects the fields it sets itself in setAdditional', () => {
        for (const key of ['data', 'message', 'error', 'errors', 'errorCode']) {
            expect(() => ApiResponse.getInstance().setAdditional({ [key]: 'x' })).toThrow(TypeError)
        }
        expect(() => ApiResponse.getInstance().setAdditional({ page: 1, data2: 'x' })).not.toThrow()
    })

    it('adds to the fields of earlier setAdditional calls', async () => {
        const body = await sendBody(
            ApiResponse.getInstance()
                .setAdditional({ page: 1, total: 40 })
                .setAdditional({ total: 41, traceId: 'xyz' })
        )

        expect(body).toEqual({ page: 1, total: 41, traceId: 'xyz' })
    })

    it('omits unset fields from the body', async () => {
        expect(Object.keys(await sendBody(ApiResponse.getInstance().setData(1)))).toEqual(['data'])
    })

    it('orders the body the same way whichever setter ran first', async () => {
        const body = await sendBody(
            ApiResponse.getInstance()
                .setAdditional({ traceId: 'xyz' })
                .setErrorCode('invalid')
                .setErrors({ email: ['Email is required.'] })
                .setStatusCode(400)
                .setMessage('Check the form.')
        )

        expect(Object.keys(body)).toEqual(['message', 'error', 'errorCode', 'errors', 'traceId'])
        expect(body.message).toBe('Check the form.')
        expect(body.error).toBe('Check the form.')
    })

    it('puts data first, and additional fields last, in a success response', async () => {
        const body = await sendBody(
            ApiResponse.getInstance()
                .setAdditional({ total: 2 })
                .setMessage('Found.')
                .setData([1, 2])
        )
        expect(Object.keys(body)).toEqual(['data', 'message', 'total'])
    })

    it('orders a default errorCode like a set one', async () => {
        const body = await sendBody(
            ApiResponse.getInstance().setStatusCode(423).setMessage('Locked.')
        )
        expect(Object.keys(body)).toEqual(['message', 'error', 'errorCode'])
    })

    it('sends error, the same as message, only in error responses', async () => {
        expect(await sendBody(ApiResponse.getInstance().setMessage('Saved.'))).toEqual({
            message: 'Saved.'
        })
        expect(
            await sendBody(ApiResponse.getInstance().setMessage('Gone.').setStatusCode(410))
        ).toEqual({
            message: 'Gone.',
            error: 'Gone.',
            errorCode: 'gone'
        })
    })

    it('uses the first field error as the message when none is set', async () => {
        expect(
            await sendBody(
                ApiResponse.getInstance()
                    .setErrors({ email: ['Email is required.'] })
                    .setStatusCode(400)
            )
        ).toEqual({
            message: 'Email is required.',
            error: 'Email is required.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is required.'] }
        })
    })

    it('sends the same shape as a thrown error: errorCode from the status text', async () => {
        expect(
            await sendBody(
                ApiResponse.getInstance()
                    .setMessage('Too many attempts. Please try again later.')
                    .setStatusCode(429)
            )
        ).toEqual({
            message: 'Too many attempts. Please try again later.',
            error: 'Too many attempts. Please try again later.',
            errorCode: 'too_many_requests'
        })
        const expired = ApiResponse.getInstance().setStatusCode(401).setErrorCode('token_expired')
        expect((await sendBody(expired)).errorCode).toBe('token_expired')
    })

    it('uses status 400 for field errors without a status code, and takes one message per field', async () => {
        const { status, body } = await send(
            ApiResponse.getInstance().setErrors({ email: 'Email is already registered.' })
        )

        expect(status).toBe(400)
        expect(body).toEqual({
            message: 'Email is already registered.',
            error: 'Email is already registered.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is already registered.'] }
        })
    })

    it('uses status 200 by default, and the status code that was set', async () => {
        expect((await send(ApiResponse.getInstance().setData(1))).status).toBe(200)
        expect((await send(ApiResponse.getInstance().setStatusCode(201))).status).toBe(201)
        const invalid = ApiResponse.getInstance().setErrors({ a: 'b' }).setStatusCode(422)
        expect((await send(invalid)).status).toBe(422)
    })

    it.each([99, 199, 600, 1001, 200.5, NaN, '200'])(
        'throws a RangeError for status code %o when it is set',
        (code) => {
            expect(() => ApiResponse.getInstance().setStatusCode(code as number)).toThrow(
                RangeError
            )
        }
    )

    it('keeps a field named "__proto__" in setErrors as a field', async () => {
        const body = await sendBody(
            ApiResponse.getInstance().setErrors(JSON.parse('{"__proto__": "Bad."}'))
        )
        expect(Object.keys(body.errors)).toEqual(['__proto__'])
    })

    it.each([
        ['a nested object', { address: { city: 'Required.' } }],
        ['objects in the list', { email: [{ message: 'Bad.' }] }],
        ['nothing', undefined],
        ['a list without field names', ['Bad.']]
    ])('throws a TypeError for %s in setErrors, when it is set', (_, wrong) => {
        expect(() => ApiResponse.getInstance().setErrors(wrong as never)).toThrow(TypeError)
    })

    it.each([[[]], [null]])('leaves out a field whose errors are %j', async (none) => {
        const errors = { email: none as string[], name: ['Name is required.'] }

        expect(await sendBody(ApiResponse.getInstance().setErrors(errors))).toStrictEqual({
            message: 'Name is required.',
            error: 'Name is required.',
            errorCode: 'validation_failed',
            errors: { name: ['Name is required.'] }
        })
    })

    it('takes a FieldErrorCollection in setErrors, as it is at that moment', async () => {
        const errors = new FieldErrorCollection().addError('email', 'Email is taken.')
        const response = ApiResponse.getInstance().setErrors(errors)
        errors.addError('name', 'Added later.')

        const { status, body } = await send(response)

        expect(status).toBe(400)
        expect(body).toEqual({
            message: 'Email is taken.',
            error: 'Email is taken.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is taken.'] }
        })
    })

    it('sends no field errors after setErrors with an empty collection', async () => {
        const response = ApiResponse.getInstance()
            .setErrors({ email: 'Email is taken.' })
            .setErrors(new FieldErrorCollection())
            .setMessage('Saved.')

        const { status, body } = await send(response)

        expect(status).toBe(200)
        expect(body).toEqual({ message: 'Saved.' })
    })

    it('can be sent twice with the same body', async () => {
        const response = ApiResponse.getInstance().setErrors({ a: 'b' }).setStatusCode(400)
        expect(await sendBody(response)).toEqual(await sendBody(response))
    })

    it('sends only what its methods set, not other properties of the builder', async () => {
        class PagedResponse extends ApiResponse {
            requestId = 'internal'
            setPage(page: number) {
                return this.setAdditional({ page })
            }
        }

        expect(await sendBody(new PagedResponse().setData([1]).setPage(2))).toEqual({
            data: [1],
            page: 2
        })
    })

    it('sends errorCode only on error responses, so clients can rely on it', async () => {
        const success = ApiResponse.getInstance().setData(1).setErrorCode('ignored')
        expect(await sendBody(success)).toEqual({ data: 1 })
        expect(await sendBody(success.setStatusCode(422))).toMatchObject({ errorCode: 'ignored' })
    })

    it('gives a status without a status text a code all the same', async () => {
        const teapot = await sendBody(ApiResponse.getInstance().setStatusCode(418))
        expect(teapot.errorCode).toBe('i_m_a_teapot')
        const unknown = await sendBody(ApiResponse.getInstance().setStatusCode(599))
        expect(unknown.errorCode).toBe('http_599')
    })

    it('does nothing when a response has already been sent', async () => {
        let returnedRes = false
        const app = express()
        app.get('/', (_req, res) => {
            res.json({ first: true })
            returnedRes = ApiResponse.getInstance().setData(1).send(res) === res
        })

        const response = await request(app).get('/')

        expect([response.status, response.body]).toEqual([200, { first: true }])
        expect(returnedRes).toBe(true)
    })

    it('sends field errors given as one message or a list per field', async () => {
        expect(
            await sendBody(
                ApiResponse.getInstance().setErrors({ email: 'Required.', tags: ['A', 'B'] })
            )
        ).toEqual({
            errors: { email: ['Required.'], tags: ['A', 'B'] },
            message: 'Required.',
            error: 'Required.',
            errorCode: 'validation_failed'
        })
    })

    it('uses the status text for field errors with another status, as a thrown error does', async () => {
        const body = await sendBody(
            ApiResponse.getInstance().setStatusCode(409).setErrors({ email: 'Already used.' })
        )
        expect(body.errorCode).toBe('conflict')
    })

    it('keeps an empty data value: null, 0, false and empty string', async () => {
        for (const data of [null, 0, false, '']) {
            expect(await sendBody(ApiResponse.getInstance().setData(data))).toEqual({ data })
        }
    })

    it('returns a new builder from each initializeApiResponse call', async () => {
        const first = initializeApiResponse().setData(1)
        expect(await sendBody(initializeApiResponse())).toEqual({})
        expect(first).not.toBe(initializeApiResponse())
    })
})

describe('ApiResponse edge cases', () => {
    it('keeps a "__proto__" field from parsed JSON as a field, without changing a prototype', async () => {
        const fields = JSON.parse('{"__proto__": {"polluted": true}, "page": 1}') as Record<
            string,
            unknown
        >
        const { text } = await send(ApiResponse.getInstance().setData('x').setAdditional(fields))

        expect(text).toBe('{"data":"x","__proto__":{"polluted":true},"page":1}')
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })

    // As from a loop that found no errors, or from one validator per field that each found none.
    it.each<Record<string, string[]>>([{}, { email: [], name: [] }])(
        'treats %j as no field errors: 200 without errors or an error code',
        async (errors) => {
            const { status, body } = await send(
                ApiResponse.getInstance().setErrors(errors).setData({ saved: true })
            )

            expect(status).toBe(200)
            expect(body).toEqual({ data: { saved: true } })
        }
    )

    it('sends empty field errors with an explicit error status as a plain error', async () => {
        const body = await sendBody(
            ApiResponse.getInstance().setErrors({}).setStatusCode(422).setMessage('Nope.')
        )

        expect(body).toEqual({
            message: 'Nope.',
            error: 'Nope.',
            errorCode: 'unprocessable_entity'
        })
    })
})
