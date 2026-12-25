import { inspect } from 'node:util'
import { createLogger, format, transports } from 'winston'
import type { Logger, transport as Transport } from 'winston'
import DailyRotateFile from 'winston-daily-rotate-file'
import { storage } from './context'
import { isError, serializeIfError } from './serializeError'
import type { SerializedError } from './serializeError'

export type { Logger }

/** The levels, from most to least severe. A logger writes its level and every level above it. */
export const logLevels = ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'] as const

export type LogLevel = (typeof logLevels)[number]

/** Where and how `configureLogger` writes. */
export interface LoggerOptions {
    /**
     * The least severe level written. Defaults to the `LOG_LEVEL` environment variable, otherwise
     * `info` when `NODE_ENV` is `production` and `debug` when it isn't.
     */
    level?: LogLevel
    /**
     * How the console shows entries: `json`, one JSON object per line for a log collector, or
     * `pretty`, readable lines with stack traces for a terminal. Defaults to `json` when
     * `NODE_ENV` is `production` and `pretty` when it isn't.
     */
    format?: 'json' | 'pretty'
    /**
     * Whether entries are written to stdout. Defaults to `true`, except when `NODE_ENV` is `test`,
     * as test runners such as Vitest and Jest set it, so test output isn't filled with logs.
     */
    console?: boolean
    /**
     * Also writes entries as JSON lines to a file per day. `true` uses the defaults of
     * `FileOptions`. Defaults to `false`.
     */
    file?: boolean | FileOptions
    /** Fields added to every entry, such as `{ service: 'api' }`. Pass `null` to remove them. */
    defaultMeta?: Record<string, unknown> | null
    /**
     * Logs uncaught exceptions and unhandled promise rejections, then exits with code 1.
     * Defaults to `false`, which leaves them to Node: it prints them to stderr and exits.
     */
    handleExceptions?: boolean
}

/** The files `file: true` writes. */
export interface FileOptions {
    /** The directory, created when it's missing. Defaults to `logs`, in the working directory. */
    dir?: string
    /** The size at which a day's file is continued in a new one, such as `20m`. Defaults to `20m`. */
    maxSize?: string
    /** How long files are kept, such as `14d`, or how many, such as `10`. Defaults to `14d`. */
    maxFiles?: string
}

/**
 * Where the logger keeps the options passed so far, so the ESM and CommonJS copies of this package
 * share them along with the logger. Missing options take their default.
 */
const OPTIONS = Symbol.for('@qnx/winston.options')

/**
 * Changes where and how `logger` writes. Call it once at startup. Only the options you pass are
 * changed, and every module that imported `logger` uses the new settings.
 *
 * @throws TypeError for an option of the wrong type. No option is changed then.
 */
export function configureLogger(options: LoggerOptions): void {
    validate(options)
    const shared = logger as Logger & { [OPTIONS]?: LoggerOptions }
    shared[OPTIONS] = { ...shared[OPTIONS], ...options }
    apply(logger, shared[OPTIONS])
}

function sharedLogger(): Logger {
    // One logger per process, even when both the ESM and the CommonJS build of this package are
    // loaded, so configureLogger affects every module.
    const key = Symbol.for('@qnx/winston.logger')
    const global = globalThis as Record<symbol, Logger | undefined>
    let instance = global[key]
    if (!instance) {
        instance = createLogger()
        acceptErrorsAnywhere(instance)
        apply(instance, {})
        global[key] = instance
    }
    return instance
}

function apply(target: Logger, options: LoggerOptions) {
    const production = process.env.NODE_ENV === 'production'
    const envLevel = process.env.LOG_LEVEL
    const level =
        options.level ??
        (isLogLevel(envLevel) ? envLevel : undefined) ??
        (production ? 'info' : 'debug')
    const consoleFormat = options.format ?? (production ? 'json' : 'pretty')

    // Set on each output, not passed as exceptionHandlers: winston then writes those outputs'
    // crash entries twice, once without their format.
    const handleExceptions = options.handleExceptions ?? false
    const crashes = { handleExceptions, handleRejections: handleExceptions }
    const outputs: Transport[] = []
    if (options.console ?? process.env.NODE_ENV !== 'test') {
        outputs.push(
            new transports.Console({
                ...crashes,
                format: consoleFormat === 'json' ? jsonLine() : prettyLine(process.stdout.isTTY)
            })
        )
    }
    if (options.file) {
        const file = options.file === true ? {} : options.file
        outputs.push(
            new DailyRotateFile({
                ...crashes,
                dirname: file.dir ?? 'logs',
                filename: '%DATE%.log',
                datePattern: 'YYYY-MM-DD',
                zippedArchive: true,
                maxSize: file.maxSize ?? '20m',
                maxFiles: file.maxFiles ?? '14d',
                format: jsonLine()
            })
        )
    }

    const replaced = target.transports.slice()
    target.configure({
        level,
        // Entries are built by the methods acceptErrorsAnywhere installs. The outputs format them.
        format: format((info) => info)(),
        defaultMeta: options.defaultMeta ?? undefined,
        transports: outputs,
        // Without an output, winston warns on every entry.
        silent: outputs.length === 0,
        // With handleExceptions, exit after logging an uncaught exception, as Node would.
        exitOnError: true
    })
    // A replaced file output would otherwise keep its file open.
    for (const output of replaced) output.close?.()
}

/**
 * Replaces the logging methods, so an Error is written with its message and stack wherever it's
 * passed, and entries get the fields of the current context. Winston writes an Error nested in
 * metadata, such as `{ error: err }`, as `{}`, and an Error passed alone without its message.
 */
function acceptErrorsAnywhere(target: Logger) {
    // Winston's own log({ level, message, ...fields }), which adds defaultMeta and writes the entry.
    const winstonLog = target.log as unknown as (this: Logger, ...args: unknown[]) => Logger
    const mutable = target as unknown as Record<string, unknown>

    mutable.log = function log(this: Logger, levelOrEntry: unknown, ...args: unknown[]) {
        if (typeof levelOrEntry === 'string') return write(this, levelOrEntry, args)
        if (levelOrEntry && typeof levelOrEntry === 'object' && !isError(levelOrEntry)) {
            // logger.log({ level, message, ...fields })
            const { level, message, ...fields } = levelOrEntry as Record<string, unknown>
            return write(this, String(level), [message, fields])
        }
        return winstonLog.call(this, levelOrEntry, ...args)
    }
    for (const level of logLevels) {
        mutable[level] = function (this: unknown, ...args: unknown[]) {
            // Called unbound, as in promise.catch(logger.error), it logs with the shared logger.
            const self = isLogger(this) ? this : target
            return write(self, level, args)
        }
    }

    function write(self: Logger, level: string, [message, ...rest]: unknown[]): Logger {
        if (!self.isLevelEnabled(level)) return self
        const entry: Record<string, unknown> = {}
        let text = message
        let error: unknown
        if (isError(message)) {
            // logger.error(err)
            error = message
            text = readMessage(message)
        } else if (message !== null && typeof message === 'object') {
            // logger.info({ message, ...fields })
            const { message: objectMessage, ...fields } = message as Record<string, unknown>
            text = objectMessage
            rest.unshift(fields)
        }
        for (const meta of rest) {
            if (isError(meta)) {
                // logger.error('message', err): the first Error is the entry's error.
                error ??= meta
            } else if (meta !== null && typeof meta === 'object') {
                for (const [key, value] of Object.entries(meta)) {
                    // As winston does, a metadata message is added to the entry's message.
                    if (key === 'message' && typeof value === 'string' && value) {
                        text = `${stringify(text)} ${value}`
                    } else if (key !== 'message') {
                        entry[key] = serializeIfError(value)
                    }
                }
            }
        }
        if (error !== undefined) entry.error = serializeIfError(error)
        const context = storage.getStore()?.fields
        if (context) {
            for (const key in context) if (!(key in entry)) entry[key] = context[key]
        }
        entry.level = level
        entry.message = stringify(text)
        return winstonLog.call(self, entry)
    }
}

function isLogger(value: unknown): value is Logger {
    return typeof (value as Logger | undefined)?.isLevelEnabled === 'function'
}

function readMessage(error: Error): unknown {
    try {
        return error.message
    } catch {
        return ''
    }
}

function stringify(text: unknown): string {
    if (typeof text === 'string') return text
    if (text === undefined || text === null) return ''
    try {
        return String(text)
    } catch {
        return inspect(text)
    }
}

/** Serializes Errors an entry may still hold, as in winston's uncaught-exception entries. */
const serializeErrors = format((info) => {
    for (const key of Object.keys(info)) {
        const value = info[key]
        if (isError(value)) info[key] = serializeIfError(value)
    }
    return info
})

function jsonLine() {
    return format.combine(serializeErrors(), format.timestamp(), format.json())
}

function prettyLine(colors: boolean | undefined) {
    return format.combine(
        serializeErrors(),
        format.timestamp({ format: 'HH:mm:ss.SSS' }),
        ...(colors ? [format.colorize()] : []),
        format.printf((info) => {
            const { level, message, timestamp, error } = info
            // String keys only: winston keeps its own data under symbols.
            const fields: Record<string, unknown> = {}
            for (const key of Object.keys(info)) {
                if (key !== 'level' && key !== 'message' && key !== 'timestamp' && key !== 'error') {
                    fields[key] = info[key]
                }
            }
            let line = `${String(timestamp)} ${level} ${stringify(message)}`
            if (Object.keys(fields).length > 0) line += ` ${describe(fields, colors)}`
            if (error !== undefined) line += `\n${describeError(error, colors)}`
            return line
        })
    )
}

function describe(value: unknown, colors: boolean | undefined) {
    return inspect(value, { breakLength: Infinity, depth: 4, colors: colors ?? false })
}

function describeError(error: unknown, colors: boolean | undefined, depth = 0): string {
    if (error === null || typeof error !== 'object' || depth > 10) return describe(error, colors)
    const { name, message, stack, cause, ...fields } = error as SerializedError
    let text = typeof stack === 'string' ? stack : `${name}: ${message}`
    if (Object.keys(fields).length > 0) text += `\n    ${describe(fields, colors)}`
    if (cause !== undefined) text += `\nCaused by: ${describeError(cause, colors, depth + 1)}`
    return text
}

function isLogLevel(value: unknown): value is LogLevel {
    return (logLevels as readonly unknown[]).includes(value)
}

function validate(options: LoggerOptions) {
    if (options === null || typeof options !== 'object') {
        throw new TypeError('configureLogger needs an options object.')
    }
    const check = (name: keyof LoggerOptions, expected: string, valid: (value: unknown) => boolean) => {
        const value: unknown = options[name]
        if (value !== undefined && !valid(value)) {
            throw new TypeError(`The ${name} option must be ${expected}, not ${inspect(value)}.`)
        }
    }
    const isObject = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value)
    check('level', `one of ${logLevels.join(', ')}`, isLogLevel)
    check('format', "'json' or 'pretty'", (value) => value === 'json' || value === 'pretty')
    check('console', 'a boolean', (value) => typeof value === 'boolean')
    check('file', 'a boolean or an object', (value) => typeof value === 'boolean' || isObject(value))
    check('defaultMeta', 'an object or null', (value) => value === null || isObject(value))
    check('handleExceptions', 'a boolean', (value) => typeof value === 'boolean')
}

// Last, so the formats above exist when it's created.
export const logger: Logger = sharedLogger()
