import express from 'express'
import type { Request } from 'express'
import { setResponseOptions } from '@qnx/response'
import type { ServerErrorHandler } from '@qnx/response'
import {
    addLogContext,
    configureLogger,
    getLogContext,
    logger,
    logServerError,
    requestLogger,
    withLogContext
} from '@qnx/winston'
import type { LogContext, LogLevel, Logger, LoggerOptions } from '@qnx/winston'

describe('types', () => {
    it('plugs into Express and @qnx/response without wrappers', () => {
        const app = express()
        app.use(requestLogger)
        app.get('/', requestLogger, (_req, res) => res.end())
        setResponseOptions({ onServerError: logServerError })
        expectTypeOf(logServerError).toExtend<ServerErrorHandler>()
        expectTypeOf<Request>().toExtend<Parameters<typeof requestLogger>[0]>()
    })

    it('types the logger as a winston Logger', () => {
        expectTypeOf(logger).toEqualTypeOf<Logger>()
        logger.error('Payment failed', new Error('declined'), { orderId: 1 })
        logger.error(new Error('declined'))
        logger.info('Order placed', { orderId: 1 })
        expectTypeOf(logger.child({ module: 'billing' })).toEqualTypeOf<Logger>()
    })

    it('types the options and context', () => {
        configureLogger({ level: 'warn', format: 'json', file: { dir: 'logs', maxFiles: '30d' } })
        configureLogger({ defaultMeta: null, console: false, handleExceptions: true, file: true })
        // @ts-expect-error -- not a level
        configureLogger({ level: 'loud' })
        // @ts-expect-error -- not a format
        configureLogger({ format: 'xml' })
        expectTypeOf<LoggerOptions['level']>().toEqualTypeOf<LogLevel | undefined>()
        expectTypeOf(withLogContext({ jobId: 1 }, () => 1)).toEqualTypeOf<number>()
        expectTypeOf(withLogContext({}, async () => 'x')).toEqualTypeOf<Promise<string>>()
        expectTypeOf(addLogContext).parameter(0).toEqualTypeOf<LogContext>()
        expectTypeOf(getLogContext()).toEqualTypeOf<Readonly<LogContext> | undefined>()
    })
})
