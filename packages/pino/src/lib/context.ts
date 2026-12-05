import { AsyncLocalStorage } from 'node:async_hooks'
import type { Logger } from 'pino'

/** Fields added to every entry logged inside a context, such as `requestId` or `userId`. */
export type LogContext = Record<string, unknown>

/** @internal A context: its fields and, inside a request, what `requestLogger` needs. */
export interface ContextStore {
    fields: LogContext
    request?: { logger: Logger; ended: boolean; error?: unknown }
}

/** @internal */
export const storage = new AsyncLocalStorage<ContextStore>()

/**
 * Runs `fn` with `fields` added to every entry it logs, including from code it calls. Use it
 * for work outside a request, such as a queue job. Returns what `fn` returns.
 */
export function withLogContext<T>(fields: LogContext, fn: () => T): T {
    const parent = storage.getStore()
    return storage.run({ ...parent, fields: { ...parent?.fields, ...fields } }, fn)
}

/**
 * Adds fields to the current context, for example the user's id after authentication. Later
 * entries of the request, including its request entry, have them. Does nothing outside a context.
 */
export function addLogContext(fields: LogContext): void {
    const store = storage.getStore()
    if (store) Object.assign(store.fields, fields)
}
