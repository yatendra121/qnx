import { addLogContext, getLogContext, logger, withLogContext } from '@qnx/winston'
import { capture } from './capture'

afterEach(() => {
    vi.restoreAllMocks()
})

describe('withLogContext', () => {
    it('adds its fields to entries logged inside it, including after awaits and in timers', async () => {
        const { entries } = capture()
        await withLogContext({ jobId: 'j1' }, async () => {
            logger.info('start')
            await Promise.resolve()
            await new Promise<void>((resolve) =>
                setTimeout(() => {
                    logger.info('timer')
                    resolve()
                }, 1)
            )
        })
        logger.info('outside')
        expect(entries().map((entry) => [entry.message, entry.jobId])).toEqual([
            ['start', 'j1'],
            ['timer', 'j1'],
            ['outside', undefined]
        ])
    })

    it('returns what the function returns', async () => {
        expect(withLogContext({}, () => 1)).toBe(1)
        await expect(withLogContext({}, async () => 2)).resolves.toBe(2)
    })

    it("adds a nested context's fields to its parent's, without changing the parent", () => {
        withLogContext({ jobId: 'j1', step: 'a' }, () => {
            withLogContext({ step: 'b' }, () => {
                addLogContext({ attempt: 2 })
                expect(getLogContext()).toEqual({ jobId: 'j1', step: 'b', attempt: 2 })
            })
            expect(getLogContext()).toEqual({ jobId: 'j1', step: 'a' })
        })
    })

    it("lets an entry's own fields win over the context's", () => {
        const { last } = capture()
        withLogContext({ userId: 1 }, () => logger.info('x', { userId: 2 }))
        expect(last().userId).toBe(2)
    })
})

describe('addLogContext and getLogContext', () => {
    it('do nothing outside a context', () => {
        addLogContext({ userId: 1 })
        expect(getLogContext()).toBeUndefined()
    })
})
