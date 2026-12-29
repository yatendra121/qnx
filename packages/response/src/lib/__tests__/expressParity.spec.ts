import { EventEmitter } from 'node:events'
import { createReadStream, mkdtempSync, readFile, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream'
import express from 'express'
import express4 from 'express4'
import type { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import { afterAll, describe, expect, it } from 'vitest'
import { NotFoundError } from '@qnx/errors'
import { apiErrorHandler, apiHandler, notFoundHandler } from '@qnx/response'
import type { ExecuteFun } from '@qnx/response'

const dir = mkdtempSync(join(tmpdir(), 'qnx-parity-'))
const file = join(dir, 'report.txt')
writeFileSync(file, 'report body')
writeFileSync(join(dir, 'page.txt'), 'a page')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const missing = join(dir, 'missing')

/** Plain Express handlers. They respond themselves, at once or in a callback, and return nothing. */
const functions: Record<string, (req: Request, res: Response, next: NextFunction) => void> = {
    'res.json': (_req, res) => void res.status(201).json({ id: 1 }),
    'res.send': (_req, res) => void res.send('text'),
    'res.sendStatus': (_req, res) => void res.sendStatus(404),
    'res.end': (_req, res) => void res.status(202).end(),
    'res.redirect': (_req, res) => res.redirect('/login'),
    'res.sendFile': (_req, res) => res.sendFile(file),
    'res.sendFile of a missing file': (_req, res) => res.sendFile(missing),
    'res.sendFile with a callback': (_req, res, next) =>
        res.sendFile(missing, (error) => next(error)),
    'res.download': (_req, res) => res.download(file, 'copy.txt'),
    'res.render': (_req, res) => res.render('page'),
    'res.render of a missing view': (_req, res) => res.render('missing'),
    'res.format': (_req, res) => void res.format({ html: () => res.send('<p>1</p>') }),
    'res.format with an async callback': (_req, res) =>
        void res.format({ html: () => setImmediate(() => res.send('<p>1</p>')) }),
    'res.format without the requested type': (_req, res) =>
        void res.format({ json: () => res.json({ id: 1 }) }),
    'res.render with a callback': (_req, res) =>
        res.render('page', (_error: Error, html: string) => {
            setTimeout(() => res.send(html), 5)
        }),
    'res.write and res.end': (_req, res) => {
        res.write('first ')
        setTimeout(() => res.end('second'), 5)
    },
    'stream.pipe(res)': (_req, res) => void createReadStream(file).pipe(res.type('txt')),
    'stream.pipe(res) in an async function': async (_req, res) => {
        await new Promise((resolve) => setTimeout(resolve, 1))
        createReadStream(file).pipe(res.type('txt'))
    },
    'pipeline with a callback': (_req, res, next) =>
        void pipeline(createReadStream(file), res.type('txt'), (error) => error && next(error)),
    'a callback that responds': (_req, res, next) =>
        readFile(file, 'utf8', (error, text) => (error ? next(error) : res.json({ text }))),
    'a callback that passes on an error': (_req, _res, next) =>
        readFile(missing, (error) => next(error && new NotFoundError('No report.'))),
    'an event that responds': (_req, res) => {
        const job = new EventEmitter().once('done', () => res.json({ done: true }))
        setTimeout(() => job.emit('done'), 5)
    },
    'next()': (_req, _res, next) => next(),
    'next() in a callback': (_req, _res, next) => void setTimeout(() => next(), 5),
    'a thrown error': () => {
        throw new NotFoundError('No report.')
    },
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
])('a plain Express handler inside apiHandler, in %s', (_name, createApp) => {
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

    it.each(Object.entries(functions))('sends what it sends without it: %s', async (_, func) => {
        expect(await responses(apiHandler(func))).toEqual(await responses(func))
    })
})
