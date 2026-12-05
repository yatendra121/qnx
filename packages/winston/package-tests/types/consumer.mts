// An ESM consumer. Every line must compile against the published declarations.
import { expectTypeOf } from 'vitest'
import {
  addLogContext,
  configureLogger,
  getLogContext,
  logger,
  logServerError,
  requestLogger,
  withLogContext
} from '@qnx/winston'
import type { FileOptions, LogContext, LogLevel, Logger, LoggerOptions, SerializedError } from '@qnx/winston'
import type { IncomingMessage, ServerResponse } from 'node:http'
// As in Node, the ESM build has no default export.
// @ts-expect-error -- no default export
import winstonDefault from '@qnx/winston'
void winstonDefault

expectTypeOf(logger).toEqualTypeOf<Logger>()
logger.error('Payment failed', new Error('declined'), { orderId: 1 })
configureLogger({ level: 'info', format: 'json', file: { dir: 'logs' } satisfies FileOptions })
expectTypeOf<LoggerOptions['level']>().toEqualTypeOf<LogLevel | undefined>()
expectTypeOf(requestLogger).parameters.toEqualTypeOf<
  [IncomingMessage & { originalUrl?: string }, ServerResponse, (error?: unknown) => void]
>()
expectTypeOf(logServerError).toEqualTypeOf<(error: unknown, req?: IncomingMessage) => void>()
expectTypeOf(withLogContext({ jobId: 1 }, () => 1)).toEqualTypeOf<number>()
addLogContext({ userId: 1 })
expectTypeOf(getLogContext()).toEqualTypeOf<Readonly<LogContext> | undefined>()
expectTypeOf<SerializedError['stack']>().toEqualTypeOf<string | undefined>()
