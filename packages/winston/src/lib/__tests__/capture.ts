import { configureLogger, logger } from '@qnx/winston'
import type { LoggerOptions } from '@qnx/winston'
import { vi } from 'vitest'

const MESSAGE = Symbol.for('message')

/**
 * Configures the logger to write to the console only, and collects what it writes instead.
 * Every option not given is reset, since the logger is shared by every test in the file.
 */
export function capture(options: LoggerOptions = {}) {
    configureLogger({
        level: 'debug',
        format: 'json',
        console: true,
        file: false,
        defaultMeta: null,
        handleExceptions: false,
        ...options
    })
    const lines: string[] = []
    for (const output of logger.transports) {
        vi.spyOn(output, 'log').mockImplementation((info: Record<symbol, string>, next: () => void) => {
            lines.push(info[MESSAGE])
            next()
        })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed JSON, read by the assertions
    const entries = () => lines.map((line) => JSON.parse(line) as Record<string, any>)
    return { lines, entries, last: () => entries().at(-1) ?? {} }
}
