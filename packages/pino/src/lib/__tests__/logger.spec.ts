import { ApiError, ValidationError } from '@qnx/errors'
import { createLogger, withLogContext } from '@qnx/pino'
import { memoryLogger } from './memory'

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('createLogger defaults', () => {
    it('is silent under NODE_ENV=test, so test runs stay quiet', () => {
        vi.stubEnv('NODE_ENV', 'test')
        vi.stubEnv('LOG_LEVEL', '')
        expect(createLogger({}, { write: () => undefined }).level).toBe('silent')
    })

    it('logs info in production and debug elsewhere', () => {
        vi.stubEnv('LOG_LEVEL', '')
        vi.stubEnv('NODE_ENV', 'production')
        expect(createLogger({}, { write: () => undefined }).level).toBe('info')
        vi.stubEnv('NODE_ENV', 'development')
        expect(createLogger({ pretty: false }).level).toBe('debug')
    })

    it('takes the level from LOG_LEVEL, and fails at startup for one pino does not know', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('LOG_LEVEL', 'warn')
        expect(createLogger({}, { write: () => undefined }).level).toBe('warn')
        vi.stubEnv('LOG_LEVEL', 'verbose')
        expect(() => createLogger({}, { write: () => undefined })).toThrow(/verbose/)
    })

    it('lets the level option override the environment', () => {
        vi.stubEnv('LOG_LEVEL', 'warn')
        expect(createLogger({ level: 'trace' }, { write: () => undefined }).level).toBe('trace')
    })

    it('writes an ISO timestamp and keeps pino options such as base', () => {
        const { logger, entries } = memoryLogger({ base: { service: 'api' } })
        logger.info('Started')
        expect(entries()[0]).toEqual({
            level: 30,
            time: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
            service: 'api',
            msg: 'Started'
        })
    })
})

describe('errors', () => {
    const failure = () =>
        new ApiError('Order is locked.', {
            status: 409,
            code: 'order_locked',
            cause: new Error('lock timeout')
        })

    it('writes an ApiError with its stack, status, code and cause', () => {
        const { logger, entries } = memoryLogger()
        logger.error({ err: failure() }, 'Could not update order')
        const [entry] = entries()
        expect(entry.msg).toBe('Could not update order')
        expect(entry.err).toMatchObject({
            type: 'ApiError',
            name: 'ApiError',
            message: 'Order is locked.',
            status: 409,
            code: 'order_locked',
            stack: expect.stringContaining('Order is locked.'),
            cause: { type: 'Error', message: 'lock timeout', stack: expect.any(String) }
        })
    })

    it('writes an Error passed alone with its message as the entry message', () => {
        const { logger, entries } = memoryLogger()
        logger.error(failure())
        expect(entries()[0]).toMatchObject({ msg: 'Order is locked.', err: { status: 409 } })
    })

    it('serializes an Error under error as well as err', () => {
        const { logger, entries } = memoryLogger()
        logger.warn(
            { error: new ValidationError('Invalid.', { errors: { email: 'Required.' } }) },
            'Rejected'
        )
        expect(entries()[0].error).toMatchObject({
            type: 'ValidationError',
            message: 'Invalid.',
            status: 400,
            errors: { email: ['Required.'] },
            stack: expect.any(String)
        })
    })

    it('keeps serializers passed in the options', () => {
        const { logger, entries } = memoryLogger({
            serializers: { user: (user: { id: number }) => ({ id: user.id }) }
        })
        logger.info({ user: { id: 1, email: 'a@b.c' }, err: new Error('x') }, 'Seen')
        expect(entries()[0]).toMatchObject({ user: { id: 1 }, err: { message: 'x' } })
        expect(entries()[0].user.email).toBeUndefined()
    })
})

describe('redaction', () => {
    it('redacts credentials at the top level and one level down', () => {
        const { logger, entries } = memoryLogger()
        logger.info({ password: 'p', body: { email: 'a@b.c', refreshToken: 't' }, headers: { authorization: 'Bearer x', accept: '*/*' } }, 'Login')
        expect(entries()[0]).toMatchObject({
            password: '[Redacted]',
            body: { email: 'a@b.c', refreshToken: '[Redacted]' },
            headers: { authorization: '[Redacted]', accept: '*/*' }
        })
    })

    it("never changes the caller's objects", () => {
        const { logger } = memoryLogger()
        const body = { email: 'a@b.c', password: 'p' }
        logger.info({ body }, 'Login')
        expect(body).toEqual({ email: 'a@b.c', password: 'p' })
    })

    it("replaces the defaults with pino's redact option", () => {
        const { logger, entries } = memoryLogger({ redact: ['customer.phone'] })
        logger.info({ customer: { phone: '555', name: 'Ann' } }, 'Paid')
        expect(entries()[0].customer).toEqual({ phone: '[Redacted]', name: 'Ann' })
    })
})

describe('context', () => {
    it('adds the context to entries, from the logger and its children', () => {
        const { logger, entries } = memoryLogger()
        withLogContext({ jobId: 'j1' }, () => {
            logger.info('Job started')
            logger.child({ module: 'mailer' }).info('Sent')
        })
        logger.info('Outside')
        expect(entries().map(({ msg, jobId, module }) => ({ msg, jobId, module }))).toEqual([
            { msg: 'Job started', jobId: 'j1', module: undefined },
            { msg: 'Sent', jobId: 'j1', module: 'mailer' },
            { msg: 'Outside', jobId: undefined, module: undefined }
        ])
    })

    it("lets an entry's own fields win, without changing the context", () => {
        const { logger, entries } = memoryLogger()
        withLogContext({ jobId: 'j1' }, () => {
            logger.info({ jobId: 'override', extra: 1 }, 'First')
            logger.info('Second')
        })
        expect(entries()[0]).toMatchObject({ jobId: 'override', extra: 1 })
        expect(entries()[1].jobId).toBe('j1')
        expect(entries()[1].extra).toBeUndefined()
    })

    it("adds the mixin option's fields to the context's, and they win", () => {
        const { logger, entries } = memoryLogger({
            mixin: () => ({ jobId: 'mixin', region: 'eu' })
        })
        withLogContext({ jobId: 'j1', attempt: 2 }, () => logger.info('Run'))
        expect(entries()[0]).toMatchObject({ jobId: 'mixin', region: 'eu', attempt: 2 })
    })
})

/** The stream a logger writes to. A transport's runs in a worker thread. */
function streamOf(logger: unknown): { worker?: unknown; end(): void } {
    const key = Object.getOwnPropertySymbols(logger).find(
        (symbol) => symbol.description === 'pino.stream'
    )
    return (logger as Record<symbol, { worker?: unknown; end(): void }>)[key as symbol]
}

describe('pretty', () => {
    it('is used outside production and test when pino-pretty is installed', () => {
        vi.stubEnv('NODE_ENV', 'development')
        const stream = streamOf(createLogger())
        expect(stream.worker).toBeDefined()
        stream.end()
    })

    it('is not used in production, with a destination, or when turned off', () => {
        vi.stubEnv('NODE_ENV', 'production')
        expect(streamOf(createLogger()).worker).toBeUndefined()
        vi.stubEnv('NODE_ENV', 'development')
        expect(streamOf(createLogger({ pretty: false })).worker).toBeUndefined()
        expect(
            streamOf(createLogger({ pretty: true }, { write: () => undefined })).worker
        ).toBeUndefined()
    })
})
