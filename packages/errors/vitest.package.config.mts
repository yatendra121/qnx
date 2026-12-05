import { defineConfig } from 'vitest/config'

/**
 * Tests of the built package, loaded the way a consumer loads it: `@qnx/errors` resolves
 * through its package.json `exports` to dist/, not to src/ as in the unit tests. Run after a build: `nx test-package errors`.
 */
export default defineConfig({
  test: {
    include: ['package-tests/**/*.spec.ts'],
    environment: 'node',
    // Node, not Vite, loads the built files, so ESM/CJS resolution is what consumers get.
    server: { deps: { external: [/\/dist\//] } }
  }
})
