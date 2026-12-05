import { EventEmitter } from 'node:events'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express from 'express'
import { NotFoundError } from '@qnx/errors'
import {
    apiErrorHandler,
    asyncValidatorHandler,
    notFoundHandler,
    setResponseOptions
} from '@qnx/response'
import { addLogContext, logServerError, requestLogger, withLogContext } from '@qnx/pino'
import { memoryLogger } from './memory'

let server: Server
let base: string
let output: ReturnType<typeof memoryLogger>

/** Runs the request, and waits for its request entry, which is written when the response ends. */
async function request(path: string, init?: RequestInit) {
    const before = output.lines.length
    const response = await fetch(base + path, init)
    const body = await response.text()
    for (let attempt = 0; attempt < 50; attempt++) {
        if (
            output
                .entries()
                .slice(before)
                .some((entry) => entry.status !== undefined)
        )
            break
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
    return { response, body, entries: output.entries().slice(before) }
}

beforeAll(async () => {
    output = memoryLogger()
    // One logger for the whole app, as a consumer has; tests read only the lines they caused.
    const { logger } = output
    setResponseOptions({ onServerError: logServerError })
    const app = express()
    // Registered before requestLogger, so it isn't logged.
    app.get('/health', (_req, res) => {
        res.json({ ok: true })
    })
    app.use(requestLogger(logger))
    app.use(express.json())
    app.use((req, _res, next) => {
        if (req.get('authorization')) addLogContext({ userId: 42 })
        next()
    })
    app.get(
        '/orders/:id',
        asyncValidatorHandler(async (req) => {
            logger.info('Loading order')
            if (req.params.id === '0') throw new NotFoundError('No such order.')
            await new Promise((resolve) => setTimeout(resolve, 1))
            logger.debug('Loaded order')
            return { id: req.params.id }
        })
    )
    app.post(
        '/login',
        asyncValidatorHandler(async (req) => {
            logger.info({ body: req.body }, 'Login attempt')
            return { ok: true }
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

describe('requestLogger', () => {
    it('writes one entry per request, and adds the request to entries logged while handling it', async () => {
        const { response, entries } = await request('/orders/7?token=secret')
        const requestId = response.headers.get('x-request-id')
        expect(requestId).toMatch(/^[0-9a-f-]{36}$/)
        const context = { requestId, method: 'GET', path: '/orders/7' }
        expect(entries).toEqual([
            expect.objectContaining({ level: 30, msg: 'Loading order', ...context }),
            expect.objectContaining({ level: 20, msg: 'Loaded order', ...context }),
            expect.objectContaining({
                level: 30,
                msg: expect.stringMatching(/^GET \/orders\/7 200 \d+ms$/),
                ...context,
                status: 200,
                durationMs: expect.any(Number)
            })
        ])
        expect(JSON.stringify(entries)).not.toContain('secret')
    })

    it("keeps the client's request id when it's valid, and replaces it otherwise", async () => {
        const kept = await request('/orders/1', { headers: { 'x-request-id': 'abc-123' } })
        expect(kept.response.headers.get('x-request-id')).toBe('abc-123')
        expect(kept.entries.at(-1)?.requestId).toBe('abc-123')

        const replaced = await request('/orders/1', { headers: { 'x-request-id': 'has space' } })
        expect(replaced.response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    })

    it('includes fields added with addLogContext, in the request entry too', async () => {
        const { entries } = await request('/orders/1', { headers: { authorization: 'Bearer t' } })
        expect(entries.every((entry) => entry.userId === 42)).toBe(true)
        expect(JSON.stringify(entries)).not.toContain('Bearer')
    })

    it('writes a 4xx as warn, including unmatched routes and malformed bodies', async () => {
        const notFound = await request('/orders/0')
        expect(notFound.entries.at(-1)).toMatchObject({ level: 40, status: 404 })
        expect(notFound.entries.at(-1)?.err).toBeUndefined()

        expect((await request('/nowhere')).entries.at(-1)).toMatchObject({ level: 40, status: 404 })
        const malformed = await request('/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{'
        })
        expect(malformed.entries.at(-1)).toMatchObject({ level: 40, status: 400 })
    })

    it('redacts credentials a handler logs', async () => {
        const { entries } = await request('/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'a@b.c', password: 'hunter2' })
        })
        expect(entries[0]).toMatchObject({ body: { email: 'a@b.c', password: '[Redacted]' } })
        expect(JSON.stringify(entries)).not.toContain('hunter2')
    })

    it('writes a 500 as one error entry with the stack and cause', async () => {
        const { response, body, entries } = await request('/fail')
        expect(response.status).toBe(500)
        expect(body).not.toContain('db down')
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({
            level: 50,
            msg: expect.stringMatching(/^GET \/fail 500 \d+ms$/),
            status: 500,
            err: {
                message: 'db down',
                stack: expect.stringContaining('db down'),
                cause: { message: 'ECONNREFUSED' }
            }
        })
    })

    it('writes no entry for routes registered before it', async () => {
        expect((await request('/health')).entries).toEqual([])
    })

    it('writes a response the client abandoned as warn', async () => {
        const controller = new AbortController()
        const before = output.lines.length
        const response = await fetch(`${base}/hang`, { signal: controller.signal })
        expect(response.status).toBe(200)
        controller.abort()
        await vi.waitFor(() => expect(output.entries().slice(before)).toHaveLength(1))
        expect(output.entries().at(-1)).toMatchObject({ level: 40, status: 200, aborted: true })
    })
})

describe('logServerError', () => {
    it("writes at once, with the request's context and logger, once its entry is written", () => {
        const { logger, entries } = memoryLogger()
        const req = Object.assign(new EventEmitter(), {
            method: 'POST',
            url: '/jobs?token=t',
            headers: {}
        })
        const res = Object.assign(new EventEmitter(), {
            statusCode: 200,
            headersSent: false,
            writableFinished: true,
            setHeader: () => undefined
        })
        requestLogger(logger)(req as never, res as never, () => undefined)
        res.emit('finish')
        memoryLogger() // a later logger, which the request's error must not go to
        logServerError(new Error('late'), req as never)
        expect(entries().at(-1)).toMatchObject({
            level: 50,
            msg: 'POST /jobs failed',
            requestId: expect.any(String),
            method: 'POST',
            path: '/jobs',
            err: { message: 'late' }
        })
    })

    it('writes an error without a request with the last logger createLogger made', () => {
        const { entries } = memoryLogger()
        logServerError(new Error('boom'))
        expect(entries()).toEqual([
            expect.objectContaining({
                level: 50,
                msg: 'Unexpected error',
                err: expect.objectContaining({ message: 'boom' })
            })
        ])
    })

    it("writes an error in a withLogContext job with the job's fields", () => {
        const { entries } = memoryLogger()
        withLogContext({ jobId: 'j1' }, () => logServerError(new Error('job failed')))
        expect(entries()).toEqual([
            expect.objectContaining({
                level: 50,
                msg: 'Unexpected error',
                jobId: 'j1',
                err: expect.objectContaining({ message: 'job failed' })
            })
        ])
    })
})
