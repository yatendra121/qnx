import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { quote } from './quote'
import { jsonResult, readOnlyTool } from './shared'

// Ordered by severity. A logger writes its level and every level before it.
const logLevels = ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'] as const
type LogLevel = typeof logLevels[number]

/** The default level of @qnx/winston, when LOG_LEVEL isn't set. */
const defaultLevels = { development: 'debug', production: 'info' } as const

const levelDescriptions: Record<LogLevel, string> = {
    error: 'Failures that need attention',
    warn: 'Recoverable issues or deprecations',
    info: 'General operational events',
    http: 'HTTP request/response logging',
    verbose: 'Detailed flow tracing',
    debug: 'Development diagnostics',
    silly: 'Extremely verbose noise'
}

const STACK_PREVIEW = '    at <your stack frames>'

/** Winston's JSON format writes keys in sorted order, at every depth. */
function sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortKeys)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
        Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, nested]) => [key, sortKeys(nested)])
    )
}

const writes = (threshold: LogLevel, level: LogLevel) => logLevels.indexOf(level) <= logLevels.indexOf(threshold)

/**
 * Builds the JSON line @qnx/winston writes, without calling it: configuring the real logger here
 * would change the server's own. winston.contract.spec.ts checks this against its real output.
 */
function buildEntry(level: string, message: string, metadata: Record<string, unknown> = {}, errorMessage?: string) {
    const { message: extra, ...fields } = metadata
    const entry: Record<string, unknown> = { ...fields, level, message, timestamp: new Date().toISOString() }
    // As winston does, a metadata `message` is added to the entry's message.
    if (typeof extra === 'string' && extra) entry.message = `${message} ${extra}`
    if (errorMessage !== undefined) {
        entry.error = { name: 'Error', message: errorMessage, stack: `Error: ${errorMessage}\n${STACK_PREVIEW}` }
    }
    return sortKeys(entry)
}

function buildCall(level: string, message: string, metadata: Record<string, unknown> = {}, errorMessage?: string) {
    const args = [quote(message)]
    if (errorMessage !== undefined) args.push('err')
    if (Object.keys(metadata).length > 0) args.push(JSON.stringify(metadata))
    return `logger.${level}(${args.join(', ')})`
}

export function registerBuildLogEntryTool(server: McpServer) {
    server.registerTool(
        'build-file-log-entry',
        {
            ...readOnlyTool('Preview a log entry'),
            description: [
                'Preview the JSON line a @qnx/winston logger call writes, in production on the console or in a log file, and get the call.',
                'Pass errorMessage to preview logging a caught Error: it is written under "error" with its name, message and stack, wherever it is passed in the call.',
                '',
                'Says whether the level is written by default: debug and above in development, info and above in production. LOG_LEVEL or configureLogger({ level }) change that.'
            ].join('\n'),
            inputSchema: {
                level: z.enum(logLevels).describe(
                    'error | warn | info | http | verbose | debug | silly'
                ),
                message: z.string().describe('The log message'),
                metadata: z.record(z.string(), z.unknown()).optional().describe(
                    'Optional structured metadata to attach (e.g. { userId: 1 })'
                ),
                errorMessage: z.string().optional().describe(
                    'The message of a caught Error you are logging, to preview how it is written'
                )
            }
        },
        async ({ level, message, metadata, errorMessage }) => {
            const writtenIn = {
                development: writes(defaultLevels.development, level),
                production: writes(defaultLevels.production, level)
            }
            const notes: string[] = []

            if (!writtenIn.development) {
                notes.push(`${level} is below the default level in every environment, so this call writes nothing unless you set LOG_LEVEL=${level} or configureLogger({ level: '${level}' }).`)
            } else if (!writtenIn.production) {
                notes.push(`${level} is below the production default (info), so this entry is written only in development unless you set LOG_LEVEL.`)
            }
            if (errorMessage !== undefined && level !== 'error' && level !== 'warn') {
                notes.push('Errors are usually logged at error, or at warn when they are handled.')
            }
            if (errorMessage !== undefined && level === 'error') {
                notes.push('In an Express route, you don\'t need to log an error you rethrow: with setResponseOptions({ onServerError: logServerError }) and app.use(requestLogger), @qnx/winston writes it with its request.')
            }

            const body = buildCall(level, message, metadata, errorMessage)
            const call = errorMessage === undefined ? body : `try {\n    await riskyOperation()\n} catch (err) {\n    ${body}\n}`

            return jsonResult({
                level,
                description: levelDescriptions[level],
                written: writtenIn.development,
                writtenIn,
                entry: writtenIn.development ? buildEntry(level, message, metadata, errorMessage) : null,
                snippet: `import { logger } from '@qnx/winston'\n\n${call}`,
                ...(notes.length > 0 && { notes })
            })
        }
    )
}
