import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pino, stdSerializers, stdTimeFunctions } from 'pino'
import type { DestinationStream, Logger, LoggerOptions as PinoOptions } from 'pino'
import { storage } from './context'

export type { Logger }

/** pino's options, plus `pretty`. */
export interface LoggerOptions extends PinoOptions {
    /**
     * Readable, colored lines with `pino-pretty` instead of JSON. Defaults to `true` outside
     * production and tests when `pino-pretty` is installed. Ignored with a `transport` or destination.
     */
    pretty?: boolean
}

/** Keys whose values are written as `[Redacted]`, at the top level and one level down. */
const secretKeys = ['password', 'token', 'accessToken', 'refreshToken', 'secret', 'apiKey', 'authorization', 'cookie']

/** The logger `logServerError` uses for an error outside a request: the last one `createLogger` made. */
export let appLogger: Logger | undefined

/**
 * Creates a pino logger with production defaults. Call it once and export the logger:
 * `export const logger = createLogger({ base: { service: 'api' } })`.
 *
 * Every pino option you pass replaces its default:
 *
 * - `level`: `LOG_LEVEL` (pino throws for one it doesn't know), otherwise `silent` under `NODE_ENV=test`, `info` in production and `debug` otherwise.
 * - `serializers`: `err` and `error` with their stack, own fields and `cause`. Yours are added.
 * - `redact`: passwords, tokens, secrets, API keys, authorization and cookies.
 * - `timestamp`: ISO time.
 * - `mixin`: the fields of the current request or `withLogContext`, such as `requestId`. Yours is added.
 *
 * @param destination - Where JSON lines are written, as pino's second argument. Defaults to stdout.
 */
export function createLogger(options: LoggerOptions = {}, destination?: DestinationStream): Logger {
    const { pretty, serializers, mixin, ...rest } = options
    const env = process.env.NODE_ENV
    const settings: PinoOptions = {
        level: process.env.LOG_LEVEL || (env === 'test' ? 'silent' : env === 'production' ? 'info' : 'debug'),
        timestamp: stdTimeFunctions.isoTime,
        redact: { paths: secretKeys.flatMap((key) => [key, `*.${key}`]), censor: '[Redacted]' },
        ...rest,
        // A new object, as pino adds the entry's fields to it. Your mixin's fields win.
        mixin: (entry, level, logger) => ({ ...storage.getStore()?.fields, ...mixin?.(entry, level, logger) }),
        serializers: { err: stdSerializers.errWithCause, error: stdSerializers.errWithCause, ...serializers }
    }
    if (!destination && !settings.transport && (pretty ?? (env !== 'production' && env !== 'test' && prettyPath() !== undefined))) {
        settings.transport = prettyTransport()
    }
    appLogger = destination ? pino(settings, destination) : pino(settings)
    return appLogger
}

/** pino-pretty's path, resolved from the app, where it's installed, rather than from this package. */
function prettyPath(): string | undefined {
    try {
        return createRequire(join(process.cwd(), 'index.js')).resolve('pino-pretty')
    } catch {
        return undefined
    }
}

function prettyTransport() {
    const target = prettyPath()
    if (!target) throw new Error('The pretty option needs pino-pretty: npm install --save-dev pino-pretty')
    return { target, options: { colorize: true, singleLine: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' } }
}
