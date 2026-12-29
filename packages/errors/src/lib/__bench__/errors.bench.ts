import { test } from 'vitest'
import { ApiError, InvalidValueError, UnauthenticatedUserError, ValidationError } from '../../index'

// Run with `pnpm bench` in packages/errors.

// Creating an error is mostly the cost of capturing its stack, so `new Error` is the baseline.
test('construct an error', async ({ bench }) => {
    await bench.compare(
        bench('new Error (baseline)', () => {
            new Error('Conflict detected.')
        }),
        bench('new ApiError', () => {
            new ApiError('Conflict detected.', { status: 409 })
        }),
        bench('new ValidationError', () => {
            new ValidationError('Validation failed', { errors: { email: ['Email is required.'] } })
        }),
        bench('new InvalidValueError', () => {
            new InvalidValueError('Email is required.', { key: 'email' })
        }),
        bench('new UnauthenticatedUserError', () => {
            new UnauthenticatedUserError()
        })
    )
})

test('field errors', async ({ bench }) => {
    const lists = {
        email: ['Email is required.'],
        name: ['Too short.'],
        age: ['Must be a number.']
    }
    const strings = { email: 'Email is required.', name: 'Too short.', age: 'Must be a number.' }
    await bench.compare(
        bench('ValidationError, lists', () => {
            new ValidationError('Validation failed', { errors: lists })
        }),
        bench('ValidationError, strings', () => {
            new ValidationError('Validation failed', { errors: strings })
        })
    )
})
