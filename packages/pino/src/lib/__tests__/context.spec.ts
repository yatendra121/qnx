import { addLogContext, withLogContext } from '@qnx/pino'
import { memoryLogger } from './memory'

describe('context', () => {
    it('adds nothing outside a context, where addLogContext does nothing', () => {
        const { logger, entries } = memoryLogger()
        addLogContext({ ignored: true })
        logger.info('Startup')
        expect(entries()[0].ignored).toBeUndefined()
    })

    it('nests, adding fields to the parent context without changing it', () => {
        const { logger, entries } = memoryLogger()
        withLogContext({ jobId: 1 }, () => {
            withLogContext({ step: 'send' }, () => logger.info('Inner'))
            logger.info('Outer')
        })
        expect(entries()[0]).toMatchObject({ jobId: 1, step: 'send' })
        expect(entries()[1].step).toBeUndefined()
    })

    it('follows async work, and returns what the function returns', async () => {
        const { logger, entries } = memoryLogger()
        const result = await withLogContext({ jobId: 2 }, async () => {
            await new Promise((resolve) => setTimeout(resolve, 1))
            addLogContext({ attempt: 1 })
            await Promise.resolve()
            logger.info('Done')
            return 'ok'
        })
        expect(result).toBe('ok')
        expect(entries()[0]).toMatchObject({ jobId: 2, attempt: 1 })
    })
})
