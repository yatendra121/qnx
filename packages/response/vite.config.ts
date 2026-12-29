import { mergeConfig } from 'vitest/config'
import { collectViteConfig } from '../../vite.config.base'
import packageJson from './package.json'

const baseConfig = collectViteConfig(packageJson, __dirname, {
    formats: ['es', 'cjs'],
    rolldownOptions: {
        external: ['@qnx/errors', 'express', /^node:/]
    }
})

export default mergeConfig(baseConfig, {
    // Not minified: logs and stack traces show class names such as NotFoundError, not `c`.
    // The consumer's own bundler minifies, if it wants to.
    build: { minify: false },
    test: {
        // Runs the type-level tests of the public API, in src/**/*.test-d.ts. A type error in any
        // other test fails the run too.
        typecheck: {
            enabled: true,
            tsconfig: './tsconfig.spec.json',
            include: ['src/**/*.test-d.ts']
        }
    }
})
