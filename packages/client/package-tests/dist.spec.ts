import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as esmClient from '@qnx/client'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

type Client = typeof esmClient
const esm: Client = esmClient
// A variable, not a literal: Nx reads a literal require('@qnx/client') as a lazy-loaded dependency.
const packageName = '@qnx/client'
const cjs: Client = require(packageName)

describe('package.json', () => {
    const entry = packageJson.exports['.']

    it('points every entry at a file the build created', () => {
        for (const file of [
            entry.import.types,
            entry.import.default,
            entry.require.types,
            entry.require.default,
            packageJson.main,
            packageJson.module,
            packageJson.types
        ]) {
            expect(existsSync(join(root, file)), file).toBe(true)
        }
    })

    it('gives import and require their own declarations', () => {
        expect(entry.import).toEqual({ types: './dist/index.d.mts', default: './dist/client.mjs' })
        expect(entry.require).toEqual({ types: './dist/index.d.ts', default: './dist/client.cjs' })
        expect(packageJson.sideEffects).toBe(false)
        expect(packageJson.dependencies).toBeUndefined()
    })

    it('runs in a browser: no Node modules or globals in the builds', () => {
        for (const file of [entry.import.default, entry.require.default]) {
            const code = readFileSync(join(root, file), 'utf8')
            expect(code, file).not.toMatch(/\bfrom ['"]node:|require\(['"]node:|\bprocess\.|\bBuffer\b/)
        }
    })
})

describe.each([
    ['ESM', esm],
    ['CJS', cjs]
])('the %s build', (_format, client) => {
    it('exports the API', () => {
        expect(
            Object.keys(client)
                .filter((key) => key !== 'default')
                .sort()
        ).toEqual(['ApiErrorResponse', 'ApiResponse', 'ApiSuccessResponse', 'isApiErrorResponse'])
    })

    it('keeps the class names unminified', () => {
        expect(client.ApiResponse.name).toBe('ApiResponse')
        expect(client.ApiErrorResponse.name).toBe('ApiErrorResponse')
    })

    it('reads a success and an error', () => {
        expect(new client.ApiSuccessResponse({ data: 1 }).getData()).toBe(1)
        const error = new client.ApiErrorResponse({ errorCode: 'not_found', error: 'No.' })
        expect([error.getErrorCode(), error.getError(), error.getErrors()]).toEqual(['not_found', 'No.', {}])
        expect(client.isApiErrorResponse({ errorCode: 'not_found' })).toBe(true)
        expect(client.isApiErrorResponse({ data: 1 })).toBe(false)
        expect(new client.ApiSuccessResponse<number[], { total: number }>({ data: [1], total: 9 }).getField('total')).toBe(9)
    })
})
