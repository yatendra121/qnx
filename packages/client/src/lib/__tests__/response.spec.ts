import { ApiErrorResponse, ApiResponse, ApiSuccessResponse, isApiErrorResponse } from '@qnx/client'

describe('ApiResponse', () => {
    it('reads every field of a body', () => {
        const response = new ApiResponse({
            data: 1,
            message: 'Check the form.',
            error: 'Check the form.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is invalid.'] }
        })
        expect(response.getData()).toBe(1)
        expect(response.getMessage()).toBe('Check the form.')
        expect(response.getError()).toBe('Check the form.')
        expect(response.getErrorCode()).toBe('validation_failed')
        expect(response.getErrors()).toEqual({ email: ['Email is invalid.'] })
    })

    it('gives undefined for missing fields, and {} for missing field errors', () => {
        for (const response of [new ApiResponse(), new ApiResponse({})]) {
            expect(response.getData()).toBeUndefined()
            expect(response.getMessage()).toBeUndefined()
            expect(response.getError()).toBeUndefined()
            expect(response.getErrorCode()).toBeUndefined()
            expect(response.getErrors()).toEqual({})
        }
    })
})

describe('ApiSuccessResponse', () => {
    it('reads the data and message', () => {
        const response = new ApiSuccessResponse({ data: { id: 1 }, message: 'Found.', total: 31 })
        expect(response.getData()).toEqual({ id: 1 })
        expect(response.getMessage()).toBe('Found.')
    })

    it('gives undefined for a body without them', () => {
        const response = new ApiSuccessResponse({})
        expect(response.getData()).toBeUndefined()
        expect(response.getMessage()).toBeUndefined()
    })
})

describe('ApiErrorResponse', () => {
    it('reads the error, code and field errors', () => {
        const response = new ApiErrorResponse({
            message: 'Email is taken.',
            error: 'Email is taken.',
            errorCode: 'conflict',
            errors: { email: ['Email is taken.'] }
        })
        expect(response.getError()).toBe('Email is taken.')
        expect(response.getErrorCode()).toBe('conflict')
        expect(response.getErrors()).toEqual({ email: ['Email is taken.'] })
    })

    it('gives {} for an error without field errors', () => {
        expect(new ApiErrorResponse({ errorCode: 'not_found', error: 'Not found.' }).getErrors()).toEqual({})
    })
})

describe('isApiErrorResponse', () => {
    it('is true for a body with a string errorCode', () => {
        expect(isApiErrorResponse({ errorCode: 'not_found', message: 'No such user.' })).toBe(true)
        expect(isApiErrorResponse({ errorCode: '' })).toBe(true)
    })

    it.each([
        ['a success', { data: 1, message: 'Saved.' }],
        ['an errorCode that is not a string', { errorCode: 404 }],
        ['an HTML page', '<html>502 Bad Gateway</html>'],
        ['null', null],
        ['undefined', undefined],
        ['an array', []]
    ])('is false for %s', (_name, value) => {
        expect(isApiErrorResponse(value)).toBe(false)
    })
})

describe('ApiSuccessResponse.getField', () => {
    it('reads a field the server added', () => {
        const response = new ApiSuccessResponse<number[], { total: number; page: number }>({ data: [1], total: 9, page: 2 })
        expect(response.getField('total')).toBe(9)
        expect(response.getField('page')).toBe(2)
    })

    it('is undefined for a field the body does not have', () => {
        expect(new ApiSuccessResponse({ data: 1 }).getField('total')).toBeUndefined()
    })
})

describe('ApiResponse.getField', () => {
    it('reads a field the server added', () => {
        const response = new ApiResponse<number[], { total: number }>({ data: [1], total: 9 })
        expect(response.getField('total')).toBe(9)
    })

    it('is undefined for an error body, or without a body', () => {
        expect(new ApiResponse<number[], { total: number }>({ errorCode: 'not_found' }).getField('total')).toBeUndefined()
        expect(new ApiResponse<number[], { total: number }>().getField('total')).toBeUndefined()
    })
})
