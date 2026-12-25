import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as esmPino from '@qnx/pino'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

type QnxPino = typeof esmPino
const esm: QnxPino = esmPino
// A variable, not a literal: Nx reads a literal require('@qnx/pino') as a lazy-loaded dependency.
const packageName = '@qnx/pino'
const cjs: QnxPino = require(packageName)

function memory(copy: QnxPino) {
    const lines: string[] = []
    const logger = copy.createLogger(
        { level: 'debug' },
        { write: (line: string) => void lines.push(line) }
    )
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed JSON, read by the assertions
    return { logger, entries: () => lines.map((line) => JSON.parse(line) as Record<string, any>) }
}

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
        expect(entry.import).toEqual({ types: './dist/index.d.mts', default: './dist/pino.mjs' })
        expect(entry.require).toEqual({ types: './dist/index.d.ts', default: './dist/pino.cjs' })
    })

    it('keeps pino out of the bundle', () => {
        for (const file of [entry.import.default, entry.require.default]) {
            const code = readFileSync(join(root, file), 'utf8')
            expect(code).toMatch(/from "pino"|require\("pino"\)/)
            expect(code).not.toContain('function pino(')
        }
    })
})

describe('the ESM and CommonJS builds', () => {
    it('export the same names', () => {
        expect(Object.keys(cjs).sort()).toEqual(['addLogContext', 'createLogger', 'logServerError', 'requestLogger', 'withLogContext'])
        expect(Object.keys(esm).sort()).toEqual(Object.keys(cjs).sort())
    })

    it("merge a 500 into the request's entry on a plain node server", async () => {
        const { logger, entries } = memory(esm)
        const middleware = esm.requestLogger(logger)
        const server = createServer((req, res) => {
            middleware(req, res, () => {
                res.statusCode = 500
                res.end('{}')
                esm.logServerError(new Error('db down'), req)
            })
        })
        await new Promise<void>((resolve) => server.listen(0, resolve))
        const { port } = server.address() as AddressInfo
        await fetch(`http://localhost:${port}/orders?x=1`)
        await expect.poll(() => entries().length).toBe(1)
        server.close()
        expect(entries()[0]).toMatchObject({
            level: 50,
            method: 'GET',
            path: '/orders',
            status: 500,
            err: { message: 'db down', stack: expect.any(String) }
        })
    })
})
