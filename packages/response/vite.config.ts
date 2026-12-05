import type { UserConfig } from 'vitest/config'
import { collectViteConfig } from '../../vite.config.base'
import packageJson from './package.json'
const option = {
    formats: ['es', 'cjs'],
    rolldownOptions: {
        external: ['@qnx/errors', 'express', /^node:/]
    }
}
const viteConfig = collectViteConfig(packageJson, __dirname, option) as UserConfig
// Not minified: logs and stack traces show class names such as NotFoundError, not `c`.
// The consumer's own bundler minifies, if it wants to.
viteConfig.build = { ...viteConfig.build, minify: false }
viteConfig.test = {
    ...viteConfig.test,
    // Type-level tests for the public API, in src/**/*.test-d.ts. Errors in other files are left to
    // the typecheck target, so the workspace's vite config doesn't fail these.
    typecheck: {
        enabled: true,
        tsconfig: './tsconfig.spec.json',
        include: ['src/**/*.test-d.ts'],
        ignoreSourceErrors: true
    }
}
export default viteConfig
