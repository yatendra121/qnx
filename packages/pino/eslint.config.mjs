import baseConfig from '../../eslint.config.mjs'

export default [
  {
    ignores: ['**/dist', '**/out-tsc']
  },
  ...baseConfig,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    // Override or add rules here
    rules: {}
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    // Override or add rules here
    rules: {}
  },
  {
    files: ['**/*.js', '**/*.jsx'],
    // Override or add rules here
    rules: {}
  },
  {
    // Tests import the package by its name, as consumers do, to test the public API rather
    // than internal modules. In src/ that resolves to the source; in package-tests/ to dist/.
    files: ['src/**/__tests__/**', 'src/**/__bench__/**', 'package-tests/**'],
    rules: { '@nx/enforce-module-boundaries': 'off' }
  },
  {
    ignores: [
      '.history',
      '.husky',
      '.vscode',
      'coverage',
      'dist',
      'vite.config.ts',
      'jest.config.ts'
    ]
  }
]
