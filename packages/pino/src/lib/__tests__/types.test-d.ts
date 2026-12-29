import type { RequestHandler } from 'express'
import type { ServerErrorHandler } from '@qnx/response'
import { createLogger, logServerError, requestLogger } from '@qnx/pino'
import type { Logger, LoggerOptions } from '@qnx/pino'
import type { Logger as PinoLogger } from 'pino'

describe('types', () => {
    it('returns a plain pino logger', () => {
        expectTypeOf(createLogger()).toEqualTypeOf<Logger>()
        expectTypeOf<Logger>().toEqualTypeOf<PinoLogger>()
    })

    it('accepts pino options and pretty', () => {
        expectTypeOf<{ level: 'info'; pretty: true; redact: string[] }>().toExtend<LoggerOptions>()
        // @ts-expect-error -- not a pino option
        createLogger({ colour: true })
    })

    it('fits Express and @qnx/response', () => {
        expectTypeOf(requestLogger(createLogger())).toExtend<RequestHandler>()
        expectTypeOf(logServerError).toExtend<ServerErrorHandler>()
    })
})
