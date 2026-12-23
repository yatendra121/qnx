import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import express4 from 'express4'
import type { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import { afterAll, describe, expect, it } from 'vitest'
import { apiErrorHandler, apiHandler, notFoundHandler } from '@qnx/response'
import type { ExecuteFun } from '@qnx/response'

const dir = mkdtempSync(join(tmpdir(), 'qnx-parity-'))
const file = join(dir, 'report.txt')
writeFileSync(file, 'report body')
writeFileSync(join(dir, 'page.txt'), 'a page')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Functions that respond with Express's own methods and return nothing, as plain handlers do. */
const functions: Record<string, (req: Request, res: Response, next: NextFunction) => void> = {
    'res.json': (_req, res) => void res.status(201).json({ id: 1 }),
    'res.send': (_req, res) => void res.send('text'),
    'res.sendStatus': (_req, res) => void res.sendStatus(404),
    'res.end': (_req, res) => void res.status(202).end(),
    'res.redirect': (_req, res) => res.redirect('/login'),
    'res.sendFile': (_req, res) => res.sendFile(file),
    'res.sendFile of a missing file': (_req, res) => res.sendFile(join(dir, 'missing')),
    'res.sendFile with a callback': (_req, res, next) =>
        res.sendFile(join(dir, 'missing'), (error) => next(error)),
    'res.download': (_req, res) => res.download(file, 'copy.txt'),
    'res.render': (_req, res) => res.render('page'),
    'res.render of a missing view': (_req, res) => res.render('missing'),
    'res.format': (_req, res) => void res.format({ html: () => res.send('<p>1</p>') }),
    'res.format with an async callback': (_req, res) =>
        void res.format({ html: () => setImmediate(() => res.send('<p>1</p>')) }),
    'res.format without the requested type': (_req, res) =>
        void res.format({ json: () => res.json({ id: 1 }) }),
    // The old name of res.sendFile, which only Express 4 still has.
    'res.sendfile': (_req, res) => {
        const old = res as Response & { sendfile?: (path: string) => void }
        if (old.sendfile) old.sendfile(file)
        else res.end()
    }
}

describe.each([
    ['Express 5', express],
    ['Express 4', express4 as unknown as typeof express]
])('a function that responds itself, in %s', (_name, createApp) => {
    /** The response of the function as the last route, and the last middleware, of a router. */
    async function responses(handler: ExecuteFun) {
        const app = createApp()
        app.engine('txt', (_path, _options, callback) => callback(null, 'a page'))
        app.set('views', dir)
        app.set('view engine', 'txt')
        // The last one: Express passes on its errors, such as the 406 of res.format, a moment later.
        app.use('/route', createApp.Router().get('/', handler as never))
        app.use('/middleware', createApp.Router().use(handler as never))
        app.use(notFoundHandler)
        app.use(apiErrorHandler)

        return Promise.all(
            ['/route', '/middleware'].map(async (path) => {
                const response = await request(app).get(path).set('Accept', 'text/html')
                const headers = { ...response.headers, date: undefined }
                return { status: response.status, headers, text: response.text }
            })
        )
    }

    it.each(Object.entries(functions))('sends what plain Express sends: %s', async (_, func) => {
        expect(await responses(apiHandler(func))).toEqual(await responses(func))
    })
})
