import { AsyncLocalStorage } from 'node:async_hooks'

/** Fields added to every entry logged inside a context, such as `requestId` or `userId`. */
export type LogContext = Record<string, unknown>

/** @internal What `requestLogger` keeps for a request until its response ends. */
export interface PendingRequest {
    /** False once the request's summary entry is written. */
    open: boolean
    /** The first unexpected error, written with the request's summary entry. */
    error?: unknown
}

/** @internal */
export interface ContextStore {
    fields: LogContext
    request?: PendingRequest
}

/**
 * The storage behind the context. Kept on a global, so the ESM and CommonJS copies of this package
 * in one process share it: `requestLogger` from one copy and `logger` from the other still agree.
 */
export const storage: AsyncLocalStorage<ContextStore> = shared()

function shared(): AsyncLocalStorage<ContextStore> {
    const key = Symbol.for('@qnx/winston.context')
    const global = globalThis as Record<symbol, AsyncLocalStorage<ContextStore> | undefined>
    return (global[key] ??= new AsyncLocalStorage<ContextStore>())
}

/**
 * Runs `fn` with `fields` added to every entry it logs, including from code it calls and work it
 * starts, such as promises and timers. Use it for work outside a request, such as a queue job.
 * Inside another context, the fields are added to that context's fields.
 *
 * @returns What `fn` returns.
 */
export function withLogContext<T>(fields: LogContext, fn: () => T): T {
    const parent = storage.getStore()
    return storage.run({ fields: { ...parent?.fields, ...fields }, request: parent?.request }, fn)
}

/**
 * Adds fields to the current context, for example the user's id after authentication. Every
 * later entry of the request includes them, including its summary entry. Outside a context, such
 * as at startup, it does nothing.
 */
export function addLogContext(fields: LogContext): void {
    const store = storage.getStore()
    if (store) Object.assign(store.fields, fields)
}

/**
 * The fields of the current context, for example to pass the request id to another service.
 * Undefined outside a context.
 */
export function getLogContext(): Readonly<LogContext> | undefined {
    return storage.getStore()?.fields
}
