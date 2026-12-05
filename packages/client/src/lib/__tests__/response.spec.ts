import { ApiErrorResponse, ApiResponse, ApiSuccessResponse } from '@qnx/client'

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
