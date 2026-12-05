import { createRequire } from 'node:module'
import * as esmErrors from '@qnx/errors'
import * as esmResponse from '@qnx/response'
import type expressModule from 'express'

const require = createRequire(import.meta.url)

export interface Packages {
    response: typeof esmResponse
    errors: typeof esmErrors
}

/**
 * `require(name)`, as a CommonJS consumer loads the package. The name is a parameter because Nx
 * reads a literal `require('@qnx/errors')` as a lazy-loaded dependency of this project, which
 * its lint rules then forbid alongside the library's own static imports.
 */
export function requirePackage<Name extends keyof PackageNames>(name: Name): PackageNames[Name] {
    return require(name)
}

interface PackageNames {
    '@qnx/response': Packages['response']
    '@qnx/errors': Packages['errors']
}

/** The published builds, loaded by package name, as `import` and `require` would. */
export const formats: Array<[name: string, load: () => Promise<Packages>]> = [
    ['ESM', async () => ({ response: esmResponse, errors: esmErrors })],
    [
        'CJS',
        async () => ({
            response: requirePackage('@qnx/response'),
            errors: requirePackage('@qnx/errors')
        })
    ]
]

/** Every Express major the peer dependency allows. */
export const expressVersions: Array<[name: string, express: typeof expressModule]> = [
    ['Express 4', require('express4')],
    ['Express 5', require('express')]
]

/** Each published build with each Express version. */
export const matrix = formats.flatMap(([format, load]) =>
    expressVersions.map(([version, express]) => [`${format} + ${version}`, load, express] as const)
)

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
