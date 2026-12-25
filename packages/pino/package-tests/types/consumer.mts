// An ESM consumer. Every line must compile against the published declarations.
import { expectTypeOf } from 'vitest'
import {
  addLogContext,
  createLogger,
  logServerError,
  requestLogger,
  withLogContext
} from '@qnx/pino'
import type { LogContext, Logger, LoggerOptions } from '@qnx/pino'
import type { IncomingMessage, ServerResponse } from 'node:http'
// As in Node, the ESM build has no default export.
// @ts-expect-error -- no default export
import pinoDefault from '@qnx/pino'
void pinoDefault

const options: LoggerOptions = {
  level: 'info',
  pretty: false,
  redact: ['card'],
  base: { service: 'api' }
}
const logger = createLogger(options)
expectTypeOf(logger).toEqualTypeOf<Logger>()
logger.error({ err: new Error('declined'), orderId: 1 }, 'Payment failed')
const middleware = requestLogger(logger)
expectTypeOf(middleware).parameters.toEqualTypeOf<
  [IncomingMessage & { originalUrl?: string }, ServerResponse, (error?: unknown) => void]
>()
expectTypeOf(logServerError).toEqualTypeOf<(error: unknown, req?: IncomingMessage) => void>()
expectTypeOf(withLogContext({ jobId: 1 }, () => 1)).toEqualTypeOf<number>()
const fields: LogContext = { userId: 1 }
addLogContext(fields)
