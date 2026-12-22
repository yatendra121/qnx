import type { Response as ExResponse } from 'express'
import { describe, expect, it, vi } from 'vitest'
import { ApiResponse, initializeApiResponse } from '@qnx/response'

function sendBody(apiResponse: ApiResponse) {
    const send = vi.fn()
    const res = { headersSent: false, status: () => ({ json: send }) } as unknown as ExResponse
    apiResponse.send(res)
    return send.mock.calls[0][0]
}

describe('ApiResponse', () => {
    it('rejects the fields it sets itself in setAdditional', () => {
        for (const key of ['data', 'message', 'error', 'errors', 'errorCode']) {
            expect(() => ApiResponse.getInstance().setAdditional({ [key]: 'x' })).toThrow(TypeError)
        }
        expect(() => ApiResponse.getInstance().setAdditional({ page: 1, data2: 'x' })).not.toThrow()
    })

    it('adds to the fields of earlier setAdditional calls', () => {
        const body = sendBody(
            ApiResponse.getInstance()
                .setAdditional({ page: 1, total: 40 })
                .setAdditional({ total: 41, traceId: 'xyz' })
        )

        expect(body).toEqual({ page: 1, total: 41, traceId: 'xyz' })
    })

    it('omits unset fields from the body', () => {
        expect(Object.keys(sendBody(ApiResponse.getInstance().setData(1)))).toEqual(['data'])
    })

    it('orders the body the same way whichever setter ran first', () => {
        const body = sendBody(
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

    it('puts data first, and additional fields last, in a success response', () => {
        const body = sendBody(
            ApiResponse.getInstance()
                .setAdditional({ total: 2 })
                .setMessage('Found.')
                .setData([1, 2])
        )
        expect(Object.keys(body)).toEqual(['data', 'message', 'total'])
    })

    it('orders a default errorCode like a set one', () => {
        const body = sendBody(ApiResponse.getInstance().setStatusCode(423).setMessage('Locked.'))
        expect(Object.keys(body)).toEqual(['message', 'error', 'errorCode'])
    })

    it('sends error, the same as message, only in error responses', () => {
        expect(sendBody(ApiResponse.getInstance().setMessage('Saved.'))).toEqual({
            message: 'Saved.'
        })
        expect(sendBody(ApiResponse.getInstance().setMessage('Gone.').setStatusCode(410))).toEqual({
            message: 'Gone.',
            error: 'Gone.',
            errorCode: 'gone'
        })
    })

    it('uses the first field error as the message when none is set', () => {
        expect(
            sendBody(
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

    it('sends the same shape as a thrown error: errorCode from the status text', () => {
        expect(
            sendBody(
                ApiResponse.getInstance()
                    .setMessage('Too many attempts. Please try again later.')
                    .setStatusCode(429)
            )
        ).toEqual({
            message: 'Too many attempts. Please try again later.',
            error: 'Too many attempts. Please try again later.',
            errorCode: 'too_many_requests'
        })
        expect(
            sendBody(ApiResponse.getInstance().setStatusCode(401).setErrorCode('token_expired'))
                .errorCode
        ).toBe('token_expired')
    })

    it('uses status 400 for field errors without a status code, and takes one message per field', () => {
        const send = vi.fn()
        const status = vi.fn(() => ({ json: send }))
        ApiResponse.getInstance()
            .setErrors({ email: 'Email is already registered.' })
            .send({ headersSent: false, status } as unknown as ExResponse)

        expect(status).toHaveBeenCalledWith(400)
        expect(send.mock.calls[0][0]).toEqual({
            message: 'Email is already registered.',
            error: 'Email is already registered.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is already registered.'] }
        })
    })

    it('uses status 200 by default, and the status code that was set', () => {
        const status = vi.fn(() => ({ json: vi.fn() }))
        const res = { headersSent: false, status } as unknown as ExResponse
        ApiResponse.getInstance().setData(1).send(res)
        ApiResponse.getInstance().setStatusCode(201).send(res)
        ApiResponse.getInstance().setErrors({ a: 'b' }).setStatusCode(422).send(res)
        expect(status.mock.calls).toEqual([[200], [201], [422]])
    })

    it.each([99, 100, 199, 600, 1001, 200.5, NaN])(
        'throws a RangeError for status code %s when it is set',
        (code) => {
            expect(() => ApiResponse.getInstance().setStatusCode(code)).toThrow(RangeError)
        }
    )

    it('keeps a field named "__proto__" in setErrors as a field', () => {
        const body = sendBody(
            ApiResponse.getInstance().setErrors(JSON.parse('{"__proto__": "Bad."}'))
        )
        expect(Object.keys(body.errors)).toEqual(['__proto__'])
    })

    it('keeps field errors that are already lists without copying them', () => {
        const errors = { email: ['Required.'] }
        expect(sendBody(ApiResponse.getInstance().setErrors(errors)).errors).toBe(errors)
    })

    it('uses the first field error as the message when an earlier field has none', () => {
        const errors = { email: [], name: ['Name is required.'] }

        expect(sendBody(ApiResponse.getInstance().setErrors(errors))).toEqual({
            message: 'Name is required.',
            error: 'Name is required.',
            errorCode: 'validation_failed',
            errors
        })
    })

    it('can be sent twice with the same body', () => {
        const response = ApiResponse.getInstance().setErrors({ a: 'b' }).setStatusCode(400)
        expect(sendBody(response)).toEqual(sendBody(response))
    })

    it('sends only what its methods set, not other properties of the builder', () => {
        class PagedResponse extends ApiResponse {
            requestId = 'internal'
            setPage(page: number) {
                return this.setAdditional({ page })
            }
        }

        expect(sendBody(new PagedResponse().setData([1]).setPage(2))).toEqual({
            data: [1],
            page: 2
        })
    })

    it('sends errorCode only on error responses, so clients can rely on it', () => {
        const success = ApiResponse.getInstance().setData(1).setErrorCode('ignored')
        expect(sendBody(success)).toEqual({ data: 1 })
        expect(sendBody(success.setStatusCode(422))).toMatchObject({ errorCode: 'ignored' })
    })

    it('gives a status without a status text a code all the same', () => {
        expect(sendBody(ApiResponse.getInstance().setStatusCode(418)).errorCode).toBe(
            'i_m_a_teapot'
        )
        expect(sendBody(ApiResponse.getInstance().setStatusCode(599)).errorCode).toBe('http_599')
    })

    it.each([199, 600, 200.5, Number.NaN, '200'])('rejects the status code %o', (status) => {
        expect(() => ApiResponse.getInstance().setStatusCode(status as number)).toThrow(RangeError)
    })

    it('does nothing when a response has already been sent', () => {
        const status = vi.fn()
        const res = { headersSent: true, status } as unknown as ExResponse
        expect(ApiResponse.getInstance().setData(1).send(res)).toBe(res)
        expect(status).not.toHaveBeenCalled()
    })

    it('sends field errors given as one message or a list per field', () => {
        expect(
            sendBody(ApiResponse.getInstance().setErrors({ email: 'Required.', tags: ['A', 'B'] }))
        ).toEqual({
            errors: { email: ['Required.'], tags: ['A', 'B'] },
            message: 'Required.',
            error: 'Required.',
            errorCode: 'validation_failed'
        })
    })

    it('uses the status text for field errors with another status, as a thrown error does', () => {
        expect(
            sendBody(
                ApiResponse.getInstance().setStatusCode(409).setErrors({ email: 'Already used.' })
            ).errorCode
        ).toBe('conflict')
    })

    it('keeps an empty data value: null, 0, false and empty string', () => {
        for (const data of [null, 0, false, '']) {
            expect(sendBody(ApiResponse.getInstance().setData(data))).toEqual({ data })
        }
    })

    it('returns a new builder from each initializeApiResponse call', () => {
        const first = initializeApiResponse().setData(1)
        expect(sendBody(initializeApiResponse())).toEqual({})
        expect(first).not.toBe(initializeApiResponse())
    })
})

describe('ApiResponse edge cases', () => {
    it('keeps a "__proto__" field from parsed JSON as a field, without changing a prototype', () => {
        const fields = JSON.parse('{"__proto__": {"polluted": true}, "page": 1}') as Record<
            string,
            unknown
        >
        const body = sendBody(ApiResponse.getInstance().setData('x').setAdditional(fields))

        expect(Object.getPrototypeOf(body)).toBe(Object.prototype)
        expect(JSON.stringify(body)).toBe('{"data":"x","__proto__":{"polluted":true},"page":1}')
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })

    it('treats empty field errors as none: 200 without errors or an error code', () => {
        const status = vi.fn()
        const json = vi.fn()
        status.mockReturnValue({ json })
        const res = { headersSent: false, status } as unknown as ExResponse

        ApiResponse.getInstance().setErrors({}).setData({ saved: true }).send(res)

        expect(status).toHaveBeenCalledWith(200)
        expect(json).toHaveBeenCalledWith({ data: { saved: true } })
    })

    it('sends empty field errors with an explicit error status as a plain error', () => {
        const body = sendBody(
            ApiResponse.getInstance().setErrors({}).setStatusCode(422).setMessage('Nope.')
        )

        expect(body).toEqual({
            message: 'Nope.',
            error: 'Nope.',
            errorCode: 'unprocessable_entity'
        })
    })
})
