import { describe, expect, it } from 'vitest'
import { fieldKey } from '../fieldKey'

describe('fieldKey', () => {
    it('joins a path with dots, and uses the root key for an empty path', () => {
        expect(fieldKey(['email'], 'body')).toBe('email')
        expect(fieldKey(['address', 'city'], 'body')).toBe('address.city')
        expect(fieldKey(['tags', 0], 'body')).toBe('tags.0')
        expect(fieldKey([0], 'body')).toBe('0')
        expect(fieldKey([{ key: 'count' }], 'body')).toBe('count')
        expect(fieldKey([Symbol('key')], 'body')).toBe('Symbol(key)')
        expect(fieldKey([], 'body')).toBe('body')
        expect(fieldKey(undefined, 'body')).toBe('body')
    })
})
