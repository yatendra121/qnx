import { describe, expect, it } from 'vitest'
import { NotFoundError } from '@qnx/errors'
import { fieldKey, withoutStack } from '../fieldErrors'

describe('fieldKey', () => {
    it('joins a path with dots, and uses the root key for an empty path', () => {
        expect(fieldKey(['email'])).toBe('email')
        expect(fieldKey(['address', 'city'])).toBe('address.city')
        expect(fieldKey(['tags', 0])).toBe('tags.0')
        expect(fieldKey([0])).toBe('0')
        expect(fieldKey([{ key: 'count' }])).toBe('count')
        expect(fieldKey([Symbol('key')])).toBe('Symbol(key)')
        expect(fieldKey([], 'body')).toBe('body')
        expect(fieldKey(undefined, 'body')).toBe('body')
    })
})

describe('withoutStack', () => {
    it('creates the error with only its message line, and restores Error.stackTraceLimit', () => {
        const limit = Error.stackTraceLimit
        const error = withoutStack(() => new NotFoundError('Route not found.'))
        expect(error.stack).toBe('NotFoundError: Route not found.')
        expect(error.message).toBe('Route not found.')
        expect(Error.stackTraceLimit).toBe(limit)
    })

    it('restores Error.stackTraceLimit when creating the error throws', () => {
        const limit = Error.stackTraceLimit
        expect(() =>
            withoutStack(() => {
                throw new TypeError('bad')
            })
        ).toThrow('bad')
        expect(Error.stackTraceLimit).toBe(limit)
    })
})
