import baseConfig from '../../eslint.config.mjs'

export default [
  ...baseConfig,
  {
    // Tests import the package by its name, as consumers do, to test the public API rather
    // than internal modules. In src/ that resolves to the source; in package-tests/ to dist/.
    files: ['src/**/__tests__/**', 'src/**/__bench__/**', 'package-tests/**'],
    rules: { '@nx/enforce-module-boundaries': 'off' }
  }
]
