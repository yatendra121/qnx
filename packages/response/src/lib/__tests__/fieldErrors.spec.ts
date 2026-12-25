import { describe, expect, it } from 'vitest'
import { fieldKey } from '../fieldErrors'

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
