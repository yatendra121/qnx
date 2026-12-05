import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express from 'express'
import { NotFoundError } from '@qnx/errors'
import { apiErrorHandler, asyncValidatorHandler, notFoundHandler, setResponseOptions } from '@qnx/response'
import { addLogContext, getLogContext, logger, logServerError, requestLogger } from '@qnx/winston'
import { capture } from './capture'

let server: Server
let base: string
let output: ReturnType<typeof capture>

/** Runs the request, and waits for its summary entry, which is written when the response ends. */
async function request(path: string, init?: RequestInit) {
    const before = output.lines.length
    const response = await fetch(base + path, init)
    const body = await response.text()
    for (let attempt = 0; attempt < 50; attempt++) {
        if (output.entries().slice(before).some((entry) => entry.status !== undefined)) break
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
    return { response, body, entries: output.entries().slice(before) }
}

beforeAll(async () => {
    setResponseOptions({ onServerError: logServerError })
    const app = express()
    app.use(requestLogger)
    app.use(express.json())
    app.use((req, _res, next) => {
        if (req.get('authorization')) addLogContext({ userId: 42 })
        next()
    })
    app.get(
        '/users/:id',
        asyncValidatorHandler(async (req) => {
            logger.info('Loading user')
            if (req.params.id === '0') throw new NotFoundError('No such user.')
            await new Promise((resolve) => setTimeout(resolve, 1))
            logger.debug('Loaded user', { context: getLogContext() })
            return { id: req.params.id }
        })
    )
    app.get(
        '/fail',
        asyncValidatorHandler(async () => {
            throw new Error('db down', { cause: new Error('ECONNREFUSED') })
        })
    )
    app.get('/hang', (_req, res) => {
        res.write('partial')
    })
    app.use(notFoundHandler)
    app.use(apiErrorHandler)
    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
    setResponseOptions({ onServerError: null })
    server.close()
})

beforeEach(() => {
    output = capture()
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('requestLogger', () => {
    it('writes one entry per request, and adds the request to entries logged while handling it', async () => {
        const { response, entries } = await request('/users/7?token=secret')
        const requestId = response.headers.get('x-request-id')
        expect(requestId).toMatch(/^[0-9a-f-]{36}$/)
        const context = { requestId, method: 'GET', path: '/users/7' }
        expect(entries).toEqual([
            expect.objectContaining({ level: 'info', message: 'Loading user', ...context }),
            expect.objectContaining({ level: 'debug', message: 'Loaded user', context, ...context }),
            expect.objectContaining({
                level: 'info',
                message: expect.stringMatching(/^GET \/users\/7 200 \d+ms$/),
                status: 200,
                durationMs: expect.any(Number),
                ...context
            })
        ])
        expect(JSON.stringify(entries)).not.toContain('secret')
    })

    it("keeps the client's request id, if it's valid", async () => {
        const kept = await request('/users/7', { headers: { 'x-request-id': 'trace-123' } })
        expect(kept.response.headers.get('x-request-id')).toBe('trace-123')
        expect(kept.entries.at(-1)).toMatchObject({ requestId: 'trace-123' })

        const replaced = await request('/users/7', { headers: { 'x-request-id': 'a b\tc' } })
        expect(replaced.response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    })

    it('includes fields added with addLogContext, such as the user', async () => {
        const { entries } = await request('/users/7', { headers: { authorization: 'Bearer x' } })
        expect(entries.every((entry) => entry.userId === 42)).toBe(true)
    })

    it('writes a 4xx as a warning, without a stack', async () => {
        const { entries } = await request('/users/0')
        expect(entries.at(-1)).toMatchObject({ level: 'warn', status: 404, message: expect.stringMatching(/^GET \/users\/0 404/) })
        expect(entries.at(-1)).not.toHaveProperty('error')

        const unmatched = await request('/nowhere')
        expect(unmatched.entries.at(-1)).toMatchObject({ level: 'warn', status: 404 })

        const malformed = await request('/users/7', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })
        expect(malformed.entries.at(-1)).toMatchObject({ level: 'warn', status: 400 })
    })

    it("writes a 500 as one entry with the error's stack and cause", async () => {
        const { entries, body } = await request('/fail')
        expect(JSON.parse(body)).toMatchObject({ errorCode: 'server_error' })
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({
            level: 'error',
            status: 500,
            path: '/fail',
            error: { message: 'db down', stack: expect.stringContaining('Error: db down'), cause: { message: 'ECONNREFUSED' } }
        })
    })

    it('writes a response the client abandoned as a warning', async () => {
        const controller = new AbortController()
        const before = output.lines.length
        const response = await fetch(`${base}/hang`, { signal: controller.signal })
        expect(response.status).toBe(200)
        controller.abort()
        let entry: Record<string, unknown> | undefined
        for (let attempt = 0; attempt < 100 && !entry; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 5))
            entry = output.entries().slice(before).find((item) => item.status !== undefined)
        }
        expect(entry).toMatchObject({ level: 'warn', status: 200, aborted: true, path: '/hang' })
    })
})

describe('logServerError', () => {
    it('writes at once, with the method and path, without requestLogger', () => {
        const req = { method: 'POST', originalUrl: '/orders?x=1', url: '/orders?x=1', headers: { 'x-request-id': 'abc' } }
        logServerError(new Error('db down'), req as never)
        expect(output.last()).toMatchObject({
            level: 'error',
            message: 'POST /orders failed',
            requestId: 'abc',
            method: 'POST',
            path: '/orders',
            error: { message: 'db down' }
        })
    })

    it('writes at once, without a request', () => {
        logServerError(new Error('startup'))
        expect(output.last()).toMatchObject({ level: 'error', message: 'Unexpected error', error: { message: 'startup' } })
    })
})
