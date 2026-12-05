import type { UserConfig } from 'vitest/config'
import { collectViteConfig } from '../../vite.config.base'
import packageJson from './package.json'

const option = {
    formats: ['es', 'cjs'],
    rolldownOptions: {
        external: ['winston', 'winston-daily-rotate-file', /^node:/]
    }
}
const viteConfig = collectViteConfig(packageJson, __dirname, option) as UserConfig
// Not minified, so stack traces through the logger stay readable. The consumer's own bundler
// minifies, if it wants to.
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
