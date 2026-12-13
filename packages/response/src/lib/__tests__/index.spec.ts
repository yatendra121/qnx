import { describe, expect, test } from 'vitest'
import * as response from '@qnx/response'

describe('public exports', () => {
    test('are exactly these, so a removal or addition is deliberate', () => {
        expect(Object.keys(response).sort()).toEqual([
            'ApiResponse',
            'apiErrorHandler',
            'apiHandler',
            'asyncValidatorHandler',
            'createHandler',
            'errorApiResponse',
            'initializeApiResponse',
            'notFoundHandler',
            'setResponseOptions'
        ])
    })
})
