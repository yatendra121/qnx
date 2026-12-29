import { describe, expect, it } from 'vitest'
import { packageJson, resolveDependencies } from '../../vite.config'

describe('the published dependency list', () => {
    const [major, minor] = packageJson.version.split('.')

    it('has only what the bundle imports, once per package', () => {
        const dependencies = resolveDependencies(['express', '@qnx/errors', '@qnx/errors/sub', 'node:fs'])
        expect(Object.keys(dependencies)).toEqual(['@qnx/errors', 'express'])
        expect(dependencies.express).toBe(packageJson.dependencies.express)
    })

    // `^1.0.0` matches no beta, so `npx @qnx/mcp@next` failed with "No matching version found".
    it('accepts prereleases of the workspace packages', () => {
        expect(resolveDependencies(['@qnx/errors'])).toEqual({ '@qnx/errors': `^${major}.${minor}.0-0` })
    })
})
