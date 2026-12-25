import express from 'express'
import express4 from 'express4'
import type { Request } from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ForbiddenError, NotFoundError, UnauthenticatedUserError } from '@qnx/errors'
import { apiErrorHandler, apiHandler } from '@qnx/response'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// The way the README gives handlers the signed-in user: a middleware that identifies the user, and
// a plain function that handlers call. In an app, `auth` is declared on Express's Request.
interface Auth {
    userId: string
    role: 'admin' | 'staff'
}
type WithAuth = Pick<Request, 'headers'> & { auth?: Auth }

const authenticate = apiHandler(async (req: Request & WithAuth, _res, next) => {
    const [userId, role] = req.get('authorization')?.split(' ') ?? []
    // Overlapping requests finish in another order than they started.
    await sleep(Math.random() * 5)
    if (!userId) throw new UnauthenticatedUserError()
    req.auth = { userId, role: role === 'admin' ? 'admin' : 'staff' }
    next()
})

function getAuth(req: WithAuth) {
    if (!req.auth) throw new UnauthenticatedUserError()
    return req.auth
}

const requireAdmin = apiHandler((req, _res, next) => {
    if (getAuth(req).role !== 'admin') throw new ForbiddenError()
    next()
})

/** Other context is a function too, which can load what it needs. */
async function getTeam(req: Request<{ team: string }> & WithAuth) {
    const { userId } = getAuth(req)
    await sleep(1)
    if (req.params.team !== 'glass') throw new NotFoundError('Team not found.')
    return { name: 'Glass', member: userId }
}

describe.each([
    ['Express 5', express],
    ['Express 4', express4 as unknown as typeof express]
])('a handler that needs context, in %s', (_name, createApp) => {
    const removed = vi.fn()
    const app = createApp()
    app.use(express.json())
    app.get(
        '/me',
        authenticate,
        apiHandler((req) => getAuth(req))
    )
    app.get(
        '/without-middleware',
        apiHandler((req) => getAuth(req))
    )
    app.put(
        '/orders/:id',
        authenticate,
        apiHandler(
            {
                params: z.object({ id: z.coerce.number() }),
                body: z.object({ note: z.string().min(1, 'Note is required.') })
            },
            async (req) => ({ id: req.params.id, note: req.body.note, by: getAuth(req).userId })
        )
    )
    app.delete(
        '/orders/:id',
        authenticate,
        requireAdmin,
        apiHandler(async (req) => {
            removed(req.params.id)
        })
    )
    app.get('/teams/:team', authenticate, apiHandler(getTeam))
    app.use(apiErrorHandler)

    beforeEach(() => void removed.mockClear())
    const as = (user: string, call: request.Test) => call.set('authorization', user)

    it('reads the user that the middleware identified', async () => {
        const response = await as('ada', request(app).get('/me'))

        expect(response.status).toBe(200)
        expect(response.body).toEqual({ data: { userId: 'ada', role: 'staff' } })
    })

    it.each(['/me', '/without-middleware'])('sends 401 without one: %s', async (path) => {
        const response = await request(app).get(path)

        expect(response.status).toBe(401)
        expect(response.body.errorCode).toBe('unauthenticated')
    })

    it('has it next to the validated request, and checks the user before the request', async () => {
        const update = (id: string, note: string) =>
            request(app).put(`/orders/${id}`).send({ note })

        expect((await as('ada', update('7', 'Frame'))).body).toEqual({
            data: { id: 7, note: 'Frame', by: 'ada' }
        })
        const invalid = await as('ada', update('x', ''))
        expect(invalid.status).toBe(400)
        expect(Object.keys(invalid.body.errors)).toEqual(['id', 'note'])
        // Without a user, the client learns nothing about the schemas.
        const denied = await update('x', '')
        expect(denied.status).toBe(401)
        expect(denied.body.errors).toBeUndefined()
    })

    it('stops at a role check', async () => {
        expect((await as('bob', request(app).delete('/orders/7'))).status).toBe(403)
        expect(removed).not.toHaveBeenCalled()

        expect((await as('ada admin', request(app).delete('/orders/7'))).status).toBe(204)
        expect(removed).toHaveBeenCalledExactlyOnceWith('7')
    })

    it('loads other context, whose error becomes the response', async () => {
        const team = await as('ada', request(app).get('/teams/glass'))
        expect(team.body).toEqual({ data: { name: 'Glass', member: 'ada' } })

        const missing = await as('ada', request(app).get('/teams/wood'))
        expect([missing.status, missing.body.message]).toEqual([404, 'Team not found.'])
    })

    it('keeps the users of overlapping requests apart', async () => {
        const server = app.listen(0)
        const users = Array.from({ length: 40 }, (_value, index) => `user-${index}`)

        const responses = await Promise.all(
            users.map((user) => as(user, request(server).get('/me')))
        )
        server.close()

        expect(responses.map(({ body }) => body.data.userId)).toEqual(users)
    })
})
