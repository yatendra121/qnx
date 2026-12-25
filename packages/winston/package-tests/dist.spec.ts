import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as esmWinston from '@qnx/winston'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

type Winston = typeof esmWinston
const esm: Winston = esmWinston
// A variable, not a literal: Nx reads a literal require('@qnx/winston') as a lazy-loaded dependency.
const packageName = '@qnx/winston'
const cjs: Winston = require(packageName)

const MESSAGE = Symbol.for('message')

/** Collects what the shared logger writes, after configuring it through `copy`. */
function capture(copy: Winston) {
    copy.configureLogger({ console: true, format: 'json', level: 'debug', file: false })
    const lines: string[] = []
    for (const output of copy.logger.transports) {
        vi.spyOn(output, 'log').mockImplementation((info: Record<symbol, string>, next: () => void) => {
            lines.push(info[MESSAGE])
            next()
        })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed JSON, read by the assertions
    return () => lines.map((line) => JSON.parse(line) as Record<string, any>)
}

afterEach(() => {
    vi.restoreAllMocks()
})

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
        expect(entry.import).toEqual({ types: './dist/index.d.mts', default: './dist/winston.mjs' })
        expect(entry.require).toEqual({ types: './dist/index.d.ts', default: './dist/winston.cjs' })
    })
})

describe('the ESM and CommonJS builds', () => {
    it('export the same functions', () => {
        const names = ['addLogContext', 'configureLogger', 'getLogContext', 'logServerError', 'logger', 'requestLogger', 'withLogContext']
        expect(Object.keys(esm).sort()).toEqual(names)
        expect(Object.keys(cjs).sort()).toEqual(names)
    })

    it('share one logger, its options and the context, when both are loaded', () => {
        expect(cjs.logger).toBe(esm.logger)
        // Options set through one copy are kept when the other changes some.
        esm.configureLogger({ defaultMeta: { service: 'api' } })
        const entries = capture(cjs)
        expect(esm.logger.defaultMeta).toEqual({ service: 'api' })
        expect(esm.logger.level).toBe('debug')
        cjs.withLogContext({ jobId: 'j1' }, () => esm.logger.warn('from ESM', new Error('kept')))
        expect(entries().at(-1)).toMatchObject({ jobId: 'j1', service: 'api', error: { message: 'kept' } })
        esm.configureLogger({ defaultMeta: null })
    })

    it("merge a 500's error into the request's entry across copies, on a plain Node server", async () => {
        const entries = capture(esm)
        const server = createServer((req, res) =>
            cjs.requestLogger(req, res, () => {
                res.statusCode = 500
                res.end()
                esm.logServerError(new Error('db down'), req)
            })
        )
        await new Promise<void>((resolve) => server.listen(0, resolve))
        const response = await fetch(`http://localhost:${(server.address() as AddressInfo).port}/orders?id=1`)
        await vi.waitFor(() => expect(entries()).toHaveLength(1))
        server.close()
        expect(entries()[0]).toMatchObject({
            level: 'error',
            requestId: response.headers.get('x-request-id'),
            path: '/orders',
            status: 500,
            error: { message: 'db down' }
        })
    })
})

describe('importing', () => {
    it('creates no files or directories', () => {
        expect(existsSync(join(process.cwd(), 'logs'))).toBe(false)
    })
})
