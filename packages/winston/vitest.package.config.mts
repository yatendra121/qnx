import { defineConfig } from 'vitest/config'

/**
 * Tests of the built package, loaded the way a consumer loads it: `@qnx/winston` resolves
 * through its package.json `exports` to dist/, not to src/ as in the unit tests. Run after a build: `nx test-package winston`.
 */
export default defineConfig({
  test: {
    include: ['package-tests/**/*.spec.ts'],
    environment: 'node',
    // Node, not Vite, loads the built files, so ESM/CJS resolution is what consumers get.
    server: { deps: { external: [/\/dist\//] } }
  }
})
