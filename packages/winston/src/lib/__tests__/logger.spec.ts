import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { ConflictError } from '@qnx/errors'
import { configureLogger, logger } from '@qnx/winston'
import { capture } from './capture'

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

describe('errors', () => {
    const error = new Error('db down')

    it.each([
        ["logger.error('message', err)", () => logger.error('Payment failed', error), 'Payment failed'],
        ["logger.error('message', { error: err })", () => logger.error('Payment failed', { error }), 'Payment failed'],
        ['logger.error(err)', () => logger.error(error), 'db down']
    ])('writes the message and stack for %s', (_, log, message) => {
        const { last } = capture()
        log()
        expect(last()).toMatchObject({
            level: 'error',
            message,
            error: { name: 'Error', message: 'db down', stack: error.stack }
        })
    })

    it('keeps metadata passed before or after the error', () => {
        const { entries } = capture()
        logger.error('Payment failed', error, { orderId: 7 })
        logger.error('Payment failed', { orderId: 8 }, error)
        expect(entries().map((entry) => [entry.orderId, entry.error.message])).toEqual([
            [7, 'db down'],
            [8, 'db down']
        ])
    })

    it('logs with the shared logger when the method is called unbound', async () => {
        const { last } = capture()
        await Promise.reject(new Error('unbound')).catch(logger.error)
        expect(last()).toMatchObject({ level: 'error', message: 'unbound', error: { message: 'unbound' } })
    })

    it("writes an ApiError's status, code and field errors", () => {
        const { last } = capture()
        logger.warn('Signup refused', new ConflictError('Taken.', { errors: { email: 'Taken.' } }))
        expect(last().error).toMatchObject({
            name: 'ConflictError',
            message: 'Taken.',
            status: 409,
            code: 'conflict',
            errors: { email: ['Taken.'] }
        })
    })

    it('follows the cause chain, which drizzle and other libraries use to wrap driver errors', () => {
        const { last } = capture()
        const driver = Object.assign(new Error('duplicate key'), { code: '23505' })
        logger.error('Query failed', new Error('Failed query', { cause: driver }))
        expect(last().error.cause).toMatchObject({ message: 'duplicate key', code: '23505', stack: driver.stack })
    })

    it('survives a circular cause, a throwing getter and an error from another realm', () => {
        const { entries } = capture()
        const circular = new Error('loop')
        Object.assign(circular, { cause: circular })
        const hostile = new Error('hostile')
        Object.defineProperty(hostile, 'detail', {
            enumerable: true,
            get() {
                throw new Error('no')
            }
        })
        const foreign = runInNewContext('new TypeError("other realm")') as unknown
        logger.error('a', circular)
        logger.error('b', hostile)
        logger.error('c', foreign)
        const [a, b, c] = entries()
        expect(a.error.cause).toBe('[Circular]')
        expect(b.error).toMatchObject({ message: 'hostile' })
        expect(b.error).not.toHaveProperty('detail')
        expect(c.error).toMatchObject({ name: 'TypeError', message: 'other realm' })
    })

    it("lists an AggregateError's errors", () => {
        const { last } = capture()
        logger.error('All failed', new AggregateError([new Error('one'), 'two'], 'All failed'))
        expect(last().error.errors).toMatchObject([{ message: 'one' }, 'two'])
    })

    it("doesn't change the error it logs", () => {
        capture()
        const original = new Error('kept')
        logger.error(original)
        expect(Object.keys(original)).toEqual([])
    })
})

describe('entries', () => {
    it('writes metadata, a timestamp and the level as JSON', () => {
        const { last } = capture()
        logger.info('Order placed', { orderId: 1, items: [{ sku: 'a' }] })
        expect(last()).toEqual({
            level: 'info',
            message: 'Order placed',
            orderId: 1,
            items: [{ sku: 'a' }],
            timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT/)
        })
    })

    it('accepts an object as the message, and the entry form of log()', () => {
        const { entries } = capture()
        logger.info({ message: 'object form', a: 1 })
        logger.log({ level: 'warn', message: 'entry form', b: 2 })
        logger.log('info', 'level form', { c: 3 })
        expect(entries()).toMatchObject([
            { level: 'info', message: 'object form', a: 1 },
            { level: 'warn', message: 'entry form', b: 2 },
            { level: 'info', message: 'level form', c: 3 }
        ])
    })

    it("adds a metadata message to the entry's message, as winston does", () => {
        const { last } = capture()
        logger.info('Email', { message: 'queued', to: 'a@example.com' })
        expect(last()).toMatchObject({ message: 'Email queued', to: 'a@example.com' })
    })

    it('adds defaultMeta to every entry, and child metadata to the child', () => {
        const { entries } = capture({ defaultMeta: { service: 'api' } })
        logger.info('a')
        logger.child({ module: 'billing' }).error('b', new Error('x'))
        expect(entries()).toMatchObject([
            { service: 'api', message: 'a' },
            { service: 'api', module: 'billing', message: 'b', error: { message: 'x' } }
        ])
    })

    it("skips levels below the configured one without building the entry", () => {
        const { lines } = capture({ level: 'warn' })
        const metadata = { get expensive() { throw new Error('read') } }
        logger.info('skipped', metadata)
        logger.debug('skipped')
        logger.warn('written')
        expect(lines).toHaveLength(1)
    })

    it('writes nothing, and warns about nothing, with no output', () => {
        const warn = vi.spyOn(console, 'error')
        configureLogger({ console: false, file: false })
        logger.error('nowhere')
        expect(logger.silent).toBe(true)
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('entries written directly', () => {
    it('serializes Errors in an entry passed to write(), as winston does for its own entries', () => {
        const { last } = capture()
        logger.write({ level: 'error', message: 'raw', error: new Error('kept') })
        expect(last().error).toMatchObject({ message: 'kept', stack: expect.any(String) })
    })

    it('turns any message into a string', () => {
        const { entries } = capture()
        ;(logger.info as unknown as () => void)()
        logger.info(42 as never)
        logger.info(null as never)
        expect(entries().map((entry) => entry.message)).toEqual(['', '42', ''])
    })

    it('logs an uncaught exception with its stack, then exits with code 1, with handleExceptions', async () => {
        const { last } = capture({ handleExceptions: true })
        const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
        const handler = logger.exceptions as unknown as { _uncaughtException(error: Error): void }
        handler._uncaughtException(new Error('boom'))
        // Winston exits once its outputs finish writing, which the captured ones never start.
        for (const output of logger.transports) output.emit('finish')
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
        expect(last()).toMatchObject({ level: 'error', exception: true, error: { message: 'boom', stack: expect.any(String) } })
        capture({ handleExceptions: false })
    })
})

describe('pretty format', () => {
    it('writes one readable line, then the stack and its causes', () => {
        const { lines } = capture({ format: 'pretty' })
        const cause = Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' })
        logger.error('Query failed', new Error('db down', { cause }), { orderId: 7 })
        const [first, ...rest] = lines[0].split('\n')
        expect(first).toMatch(/^\d\d:\d\d:\d\d\.\d{3} error Query failed \{ orderId: 7 \}$/)
        const text = rest.join('\n')
        expect(text).toContain('Error: db down\n    at ')
        expect(text).toContain('Caused by: Error: ECONNREFUSED')
        expect(text).toContain("{ code: 'ECONNREFUSED' }")
    })
})

describe('defaults', () => {
    it.each([
        [{}, 'debug', 'pretty'],
        [{ NODE_ENV: 'production' }, 'info', 'json'],
        [{ NODE_ENV: 'production', LOG_LEVEL: 'warn' }, 'warn', 'json'],
        [{ LOG_LEVEL: 'loud' }, 'debug', 'pretty'],
        [{ NODE_ENV: 'test' }, 'debug', 'pretty']
    ])('with %o: level %s, %s console', (env, level, format) => {
        vi.stubEnv('NODE_ENV', '')
        vi.stubEnv('LOG_LEVEL', '')
        for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
        configureLogger({ level: undefined, format: undefined })
        expect(logger.level).toBe(level)
        const { lines } = capture({ level: undefined, format: undefined })
        logger.warn('x')
        expect(lines[0].startsWith('{')).toBe(format === 'json')
    })

    it('writes nothing under NODE_ENV=test, unless the console is turned on', () => {
        vi.stubEnv('NODE_ENV', 'test')
        configureLogger({ console: undefined, file: false })
        expect(logger.silent).toBe(true)
        configureLogger({ console: true })
        expect(logger.silent).toBe(false)
    })

    it("doesn't handle uncaught exceptions unless asked", () => {
        capture()
        expect(process.listeners('uncaughtException')).not.toContain(
            (logger.exceptions as unknown as { catcher: unknown }).catcher
        )
        capture({ handleExceptions: true })
        const catcher = (logger.exceptions as unknown as { catcher: () => void }).catcher
        expect(process.listeners('uncaughtException')).toContain(catcher)
        capture({ handleExceptions: false })
        expect(process.listeners('uncaughtException')).not.toContain(catcher)
    })
})

describe('files', () => {
    it('writes JSON lines to a file per day, creating the directory', async () => {
        const dir = join(mkdtempSync(join(tmpdir(), 'qnx-winston-')), 'nested', 'logs')
        configureLogger({ console: false, file: { dir }, level: 'info', defaultMeta: null })
        logger.error('to file', new Error('kept'))
        let content = ''
        for (let attempt = 0; attempt < 100 && !content.includes('to file'); attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 20))
            const file = readdirSync(dir).find((name) => name.endsWith('.log'))
            if (file) content = readFileSync(join(dir, file), 'utf8')
        }
        expect(JSON.parse(content.trim().split('\n').at(-1) ?? '')).toMatchObject({
            message: 'to file',
            error: { message: 'kept' }
        })
        configureLogger({ file: false, console: true })
    })
})

describe('configureLogger', () => {
    it.each([
        [{ level: 'loud' }, 'The level option must be one of error, warn, info, http, verbose, debug, silly'],
        [{ format: 'xml' }, "The format option must be 'json' or 'pretty'"],
        [{ console: 'yes' }, 'The console option must be a boolean'],
        [{ file: 'logs' }, 'The file option must be a boolean or an object'],
        [{ defaultMeta: 'api' }, 'The defaultMeta option must be an object or null'],
        [{ handleExceptions: 1 }, 'The handleExceptions option must be a boolean']
    ])('throws a TypeError for %o, and changes nothing', (options, message) => {
        capture({ level: 'warn' })
        expect(() => configureLogger(options as never)).toThrow(TypeError)
        expect(() => configureLogger(options as never)).toThrow(message)
        expect(logger.level).toBe('warn')
    })

    it('changes only the options it is given', () => {
        capture({ level: 'warn', defaultMeta: { service: 'api' } })
        configureLogger({ level: 'error' })
        expect(logger.level).toBe('error')
        expect(logger.defaultMeta).toEqual({ service: 'api' })
    })
})
