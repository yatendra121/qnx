import type { UserConfig } from 'vitest/config'
import { collectViteConfig } from '../../vite.config.base'
import packageJson from './package.json'

const viteConfig = collectViteConfig(packageJson, __dirname, { formats: ['es', 'cjs'] }) as UserConfig
// Not minified: class names stay readable when debugging. The app's own bundler minifies.
viteConfig.build = { ...viteConfig.build, minify: false }
viteConfig.test = {
    ...viteConfig.test,
    // Type-level tests for the public API, in src/**/*.test-d.ts.
    typecheck: {
        enabled: true,
        tsconfig: './tsconfig.spec.json',
        include: ['src/**/*.test-d.ts'],
        ignoreSourceErrors: true
    }
}
export default viteConfig
