import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { formats, requirePackage, tick } from './load'
import type { Packages } from './load'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/** The runtime exports the README documents. Types aren't values, so they aren't listed. */
const publicNames = [
    'ApiResponse',
    'apiErrorHandler',
    'apiHandler',
    'asyncValidatorHandler',
    'errorApiResponse',
    'initializeApiResponse',
    'notFoundHandler',
    'setResponseOptions'
]

describe('package.json', () => {
    const entry = packageJson.exports['.']

    it('points every entry at a file the build created', () => {
        for (const file of [
            entry.import.types,
            entry.import.default,
            entry.require.types,
            entry.require.default,
            packageJson.main,
            packageJson.module,
            packageJson.types
        ]) {
            expect(existsSync(join(root, file)), file).toBe(true)
        }
    })

    it('gives import and require their own declarations, listed first', () => {
        // .d.mts for ESM: TypeScript reads a .d.ts in a package without "type": "module" as
        // CommonJS, and would allow imports that only the CommonJS build supports.
        expect(entry.import).toEqual({
            types: './dist/types/index.d.mts',
            default: './dist/response.mjs'
        })
        expect(entry.require).toEqual({
            types: './dist/types/index.d.ts',
            default: './dist/response.cjs'
        })
        expect(packageJson.exports['./package.json']).toBe('./package.json')
    })

    it('imports each ESM declaration file by its .mjs path', () => {
        const types = join(root, 'dist/types')
        const files = readdirSync(types, { recursive: true, encoding: 'utf8' })
        const esm = files.filter((file) => file.endsWith('.d.mts'))
        expect(esm.length).toBe(files.filter((file) => file.endsWith('.d.ts')).length)
        for (const file of esm) {
            const code = readFileSync(join(types, file), 'utf8')
            for (const [, specifier] of code.matchAll(/from '(\.[^']*)'/g)) {
                expect(specifier, file).toMatch(/\.mjs$/)
            }
        }
    })

    it('asks for the Express types as an optional peer, since the declarations use them', () => {
        expect(packageJson.peerDependencies['@types/express']).toBeDefined()
        expect(packageJson.peerDependenciesMeta['@types/express']).toEqual({ optional: true })
    })
})

describe.each(formats)('the %s build', (_format, load) => {
    it('exports exactly the public API', async () => {
        const { response } = await load()
        expect(
            Object.keys(response)
                .filter((key) => key !== 'default')
                .sort()
        ).toEqual(publicNames)
    })
})

describe.each(formats)('the deprecated asyncValidatorHandler in the %s build', (_format, load) => {
    it('is apiHandler', async () => {
        const { response } = await load()
        expect(response.asyncValidatorHandler).toBe(response.apiHandler)
    })
})

describe('the bundles', () => {
    it.each(['dist/response.mjs', 'dist/response.cjs'])(
        '%s imports @qnx/errors and express instead of bundling a copy',
        (file) => {
            const code = readFileSync(join(root, file), 'utf8')
            expect(code).toMatch(/["']@qnx\/errors["']/)
            expect(code).not.toMatch(/class ApiError\b/)
            expect(code).not.toMatch(/node_modules\/express/)
        }
    )

    it('keeps class names readable in logs', () => {
        expect(requirePackage('@qnx/response').ApiResponse.name).toBe('ApiResponse')
    })
})

describe('an app that loads @qnx/errors twice (ESM and CJS)', () => {
    it('still sends an error from the other copy with its own status, not as a 500', async () => {
        const [[, loadEsm], [, loadCjs]] = formats
        const { response } = await loadEsm()
        const { errors: cjsErrors } = await loadCjs()
        const app = express()
        app.get(
            '/',
            response.apiHandler(async () => {
                throw new cjsErrors.InvalidValueError('Email is invalid.', { key: 'email' })
            })
        )

        const res = await request(app).get('/')

        expect(res.status).toBe(400)
        expect(res.body).toEqual({
            message: 'Email is invalid.',
            error: 'Email is invalid.',
            errorCode: 'validation_failed',
            errors: { email: ['Email is invalid.'] }
        })
    })

    it("takes the other copy's FieldErrorCollection in setErrors", async () => {
        const [[, loadEsm], [, loadCjs]] = formats
        const { response } = await loadEsm()
        const { errors: cjsErrors } = await loadCjs()
        const errors = new cjsErrors.FieldErrorCollection().addError('email', 'Email is invalid.')
        const app = express()
        app.get(
            '/',
            response.apiHandler(async () => response.initializeApiResponse().setErrors(errors))
        )

        const res = await request(app).get('/')

        expect(res.status).toBe(400)
        expect(res.body.errors).toEqual({ email: ['Email is invalid.'] })
    })
})

describe('an app that loads @qnx/response twice (ESM and CJS)', () => {
    // An ESM app whose CommonJS helper or dependency requires the package gets both builds.
    const appWith = (path: string, handler: express.RequestHandler, esm: Packages['response']) => {
        const app = express()
        app.get(path, handler)
        app.use(esm.apiErrorHandler)
        return app
    }

    it('sends a builder from the other copy as built', async () => {
        const [[, loadEsm], [, loadCjs]] = formats
        const { response: esm } = await loadEsm()
        const { response: cjs } = await loadCjs()
        const built = () => cjs.initializeApiResponse().setStatusCode(201).setMessage('Created.')
        expect(built()).toBeInstanceOf(esm.ApiResponse)

        const app = appWith(
            '/',
            esm.apiHandler(async () => built()),
            esm
        )
        const res = await request(app).get('/')

        expect(res.status).toBe(201)
        expect(res.body).toEqual({ message: 'Created.' })
    })

    it('keeps the usual instanceof for a subclass', async () => {
        const [[, loadEsm], [, loadCjs]] = formats
        const { response: esm } = await loadEsm()
        const { response: cjs } = await loadCjs()
        class Paged extends esm.ApiResponse {}
        expect(new Paged()).toBeInstanceOf(Paged)
        expect(new Paged()).toBeInstanceOf(esm.ApiResponse)
        expect(cjs.initializeApiResponse()).not.toBeInstanceOf(Paged)
    })

    it('shares options, so errors in handlers of either copy reach the same onServerError', async () => {
        const [[, loadEsm], [, loadCjs]] = formats
        const { response: esm } = await loadEsm()
        const { response: cjs } = await loadCjs()
        const onServerError = vi.fn()
        esm.setResponseOptions({ onServerError, serverErrorMessage: 'Down for a moment.' })
        try {
            const app = appWith(
                '/',
                cjs.apiHandler(async () => {
                    throw new Error('connection lost')
                }),
                esm
            )
            const res = await request(app).get('/')
            await tick()

            expect(res.body.message).toBe('Down for a moment.')
            expect(onServerError).toHaveBeenCalledTimes(1)
            expect(onServerError.mock.calls[0][0].message).toBe('connection lost')
        } finally {
            cjs.setResponseOptions({
                onServerError: null,
                serverErrorMessage: 'Something went wrong. Please try again.'
            })
        }
    })
})
