import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureLogger, logger, withLogContext } from '@qnx/winston'
import { callTool, fencedBlocks } from './__tests__/contract-helpers'

const MESSAGE = Symbol.for('message')

/** Writes JSON lines to the console only, and collects them instead of printing them. */
function capture(level: 'debug' | 'info' = 'debug') {
    configureLogger({ level, format: 'json', console: true, file: false, defaultMeta: null, handleExceptions: false })
    const lines: string[] = []
    for (const output of logger.transports) {
        vi.spyOn(output, 'log').mockImplementation((info: Record<symbol, string>, next: () => void) => {
            lines.push(info[MESSAGE])
            next()
        })
    }
    return () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
}

const withoutTime = (entry: Record<string, unknown>) => {
    const { timestamp, error, ...rest } = entry
    expect(typeof timestamp).toBe('string')
    if (error === undefined) return rest
    const { stack, ...details } = error as Record<string, unknown>
    expect(typeof stack).toBe('string')
    return { ...rest, error: details }
}

describe('@qnx/winston previews match what the logger really writes (B2, B10)', () => {
    let entries: () => Record<string, unknown>[]
    beforeEach(() => {
        entries = capture()
    })
    afterAll(() => configureLogger({ console: false, level: 'debug' }))

    it.each([
        ['info', 'plain message', undefined],
        ['warn', 'with metadata', { userId: 1, zeta: { b: 1, a: 2 } }],
        ['http', 'http line', { url: '/x' }],
        ['debug', 'debug line', undefined],
        ['info', 'metadata message', { message: 'appended', userId: 2 }]
    ] as const)('%s: %s', async (level, message, metadata) => {
        const preview = (await callTool('build-file-log-entry', { level, message, ...(metadata && { metadata }) })).json()
        logger[level](message, metadata ?? {})
        const [real] = entries()
        expect(preview.written).toBe(true)
        expect(withoutTime(preview.entry)).toEqual(withoutTime(real))
        expect(Object.keys(preview.entry)).toEqual(Object.keys(real))
    })

    it.each([
        ['without metadata', undefined],
        ['with metadata', { orderId: 7 }]
    ] as const)('previews logging an Error %s, and the snippet writes it', async (_, metadata) => {
        const preview = (await callTool('build-file-log-entry', { level: 'error', message: 'Payment failed', errorMessage: 'card declined', ...(metadata && { metadata }) })).json()
        const call = /logger\.error\([^\n]+\)/.exec(preview.snippet)?.[0]
        expect(call).toBeDefined()
        new Function('logger', 'err', call as string)(logger, new Error('card declined'))
        const [real] = entries()
        expect(withoutTime(preview.entry)).toEqual(withoutTime(real))
        expect(Object.keys(preview.entry)).toEqual(Object.keys(real))
        expect((real.error as { stack: string }).stack).toContain('Error: card declined')
    })

    it('says which levels the defaults write, and previews nothing for silly', async () => {
        entries = capture('info')
        logger.debug('contract-debug')
        logger.silly('contract-silly')
        expect(entries()).toEqual([])

        const debug = (await callTool('build-file-log-entry', { level: 'debug', message: 'x' })).json()
        expect(debug.writtenIn).toEqual({ development: true, production: false })
        expect(debug.notes.join()).toContain('only in development')

        const silly = (await callTool('build-file-log-entry', { level: 'silly', message: 'x' })).json()
        expect(silly).toMatchObject({ written: false, entry: null, writtenIn: { development: false, production: false } })
        expect(silly.notes.join()).toContain('writes nothing')
    })

    it('the error forms the docs list all write the error', async () => {
        const docs = (await callTool('get-file-logger-docs', { topic: 'logging-errors' })).text
        const [forms] = fencedBlocks(docs, 'ts')
        const err = new Error('card declined')
        const promise = { catch: (handler: (error: unknown) => void) => handler(err) }
        for (const line of forms.split('\n').filter(Boolean)) {
            const code = line.replace(/\s*\/\/.*$/, '')
            new Function('logger', 'err', 'promise', code)(logger, err, promise)
        }
        const written = entries()
        expect(written).toHaveLength(forms.split('\n').filter(Boolean).length)
        for (const entry of written) {
            expect(entry.error).toMatchObject({ name: 'Error', message: 'card declined' })
        }
        const [sample] = fencedBlocks(docs, 'json')
        expect(Object.keys(JSON.parse(sample))).toEqual(Object.keys(written[2]))
    })

    it('context fields are added to the previewed shape', () => {
        withLogContext({ requestId: 'r1' }, () => logger.info('in a request'))
        expect(entries()[0]).toMatchObject({ requestId: 'r1', message: 'in a request' })
    })

    it('writes the log files the docs describe', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'qnx-winston-'))
        try {
            configureLogger({ console: false, file: { dir } })
            logger.info('contract-file')
            let lines: string[] = []
            for (let attempt = 0; attempt < 100 && lines.length === 0; attempt++) {
                await new Promise((done) => setTimeout(done, 20))
                const file = readdirSync(dir).find((name) => /^\d{4}-\d{2}-\d{2}\.log$/.test(name))
                // The file is written in the background, so only finished lines count.
                if (file) lines = readFileSync(join(dir, file), 'utf8').split('\n').slice(0, -1)
            }
            expect(JSON.parse(lines[0])).toMatchObject({ level: 'info', message: 'contract-file' })
        } finally {
            configureLogger({ file: false })
            rmSync(dir, { recursive: true, force: true })
        }
    })
})
