import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as esmErrors from '@qnx/errors'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

type Errors = typeof esmErrors
const esm: Errors = esmErrors
// A variable, not a literal: Nx reads a literal require('@qnx/errors') as a lazy-loaded dependency.
const packageName = '@qnx/errors'
const cjs: Errors = require(packageName)

const classNames = [
    'ApiError',
    'BadRequestError',
    'ConflictError',
    'ForbiddenError',
    'InvalidValueError',
    'NotFoundError',
    'ServerError',
    'TooManyRequestsError',
    'UnauthenticatedUserError',
    'ValidationError'
] as const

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
        // CommonJS, and would allow `import errors from '@qnx/errors'`, which fails in Node.
        expect(entry.import).toEqual({ types: './dist/index.d.mts', default: './dist/errors.mjs' })
        expect(entry.require).toEqual({ types: './dist/index.d.ts', default: './dist/errors.cjs' })
        expect(packageJson.exports['./package.json']).toBe('./package.json')
    })

    it('has the same declarations for both builds', () => {
        const read = (file: string) => readFileSync(join(root, file), 'utf8')
        expect(read(entry.import.types)).toBe(read(entry.require.types))
    })
})

describe.each([
    ['ESM', esm],
    ['CJS', cjs]
])('the %s build', (_format, errors) => {
    it('exports exactly the error classes and FieldErrorCollection', () => {
        expect(
            Object.keys(errors)
                .filter((key) => key !== 'default')
                .sort()
        ).toEqual([...classNames, 'FieldErrorCollection'].sort())
    })

    it.each(classNames)('keeps the name %s, unminified, on the class and its errors', (name) => {
        const ErrorClass = errors[name]
        expect(ErrorClass.name).toBe(name)
        const error =
            name === 'ApiError'
                ? new errors.ApiError('x', { status: 418 })
                : name === 'ValidationError'
                  ? new errors.ValidationError('x', { errors: {} })
                  : name === 'InvalidValueError'
                    ? new errors.InvalidValueError('x', { key: 'k' })
                    : new (ErrorClass as typeof errors.NotFoundError)()
        expect(error.name).toBe(name)
        expect(String(error.stack)).toMatch(new RegExp(`^${name}: `))
    })

    it('points the stack at the code that created the error, not at the package', () => {
        const stack = String(new errors.NotFoundError().stack)
        const firstFrame = stack.split('\n')[1]
        expect(firstFrame).toContain('dist.spec.ts')
        expect(stack).not.toMatch(/errors\.(mjs|cjs)/)
    })

    it('serializes only the fields a client may see', () => {
        const error = new errors.ConflictError('Taken.', {
            errors: { email: 'Taken.' },
            cause: new Error('duplicate key')
        })
        expect(JSON.parse(JSON.stringify(error))).toEqual({
            name: 'ConflictError',
            message: 'Taken.',
            status: 409,
            code: 'conflict',
            errors: { email: ['Taken.'] }
        })
    })
})

describe('an app that loads the package twice (ESM and CJS)', () => {
    it.each([
        ['an ESM error', 'the CJS classes', esm, cjs],
        ['a CJS error', 'the ESM classes', cjs, esm]
    ])('matches %s with %s', (_from, _to, from, to) => {
        const invalid = new from.InvalidValueError('Bad.', { key: 'email' })
        expect(invalid).toBeInstanceOf(to.InvalidValueError)
        expect(invalid).toBeInstanceOf(to.ValidationError)
        expect(invalid).toBeInstanceOf(to.ApiError)
        expect(invalid).not.toBeInstanceOf(to.NotFoundError)
        expect(new from.NotFoundError()).not.toBeInstanceOf(to.ValidationError)
    })

    it.each([
        ['an ESM collection', 'the CJS build', esm, cjs],
        ['a CJS collection', 'the ESM build', cjs, esm]
    ])('takes %s in %s', (_from, _to, from, to) => {
        const errors = new from.FieldErrorCollection().addError('email', 'Required.')
        expect(new to.ValidationError('x', { errors }).errors).toEqual({ email: ['Required.'] })
        expect(new to.FieldErrorCollection().addErrors(errors).hasErrors('email')).toBe(true)
    })

    it("matches a consumer's subclass of the other copy's ApiError", () => {
        class PaymentRequiredError extends cjs.ApiError {
            constructor() {
                super('Payment required.', { status: 402 })
            }
        }
        const error = new PaymentRequiredError()
        expect(error).toBeInstanceOf(esm.ApiError)
        expect(error.name).toBe('PaymentRequiredError')
        // A consumer's class isn't shared between copies, so it matches only itself.
        expect(new cjs.NotFoundError()).not.toBeInstanceOf(PaymentRequiredError)
    })

    it('does not match look-alike values', () => {
        for (const value of [
            null,
            undefined,
            'ApiError',
            { name: 'ApiError', status: 400 },
            new Error('x'),
            Object.create(null)
        ]) {
            expect(value instanceof esm.ApiError).toBe(false)
        }
    })
})
