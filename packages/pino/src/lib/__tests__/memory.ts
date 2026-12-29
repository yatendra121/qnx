import { createLogger } from '@qnx/pino'
import type { LoggerOptions } from '@qnx/pino'

/** A logger that writes JSON lines to an array, at `debug` unless `options` says otherwise. */
export function memoryLogger(options: LoggerOptions = {}) {
    const lines: string[] = []
    const logger = createLogger(
        { level: 'debug', ...options },
        { write: (line: string) => void lines.push(line) }
    )
    return {
        logger,
        lines,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed JSON, read by the assertions
        entries: () => lines.map((line) => JSON.parse(line) as Record<string, any>)
    }
}
