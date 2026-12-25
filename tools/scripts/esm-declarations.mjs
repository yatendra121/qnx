/**
 * Writes an ES module copy (`.d.mts`) of each declaration file (`.d.ts`) in a folder, for the
 * `import` condition of package.json `exports`.
 *
 * Without it, TypeScript reads the `.d.ts` files as CommonJS, since the packages have no
 * `"type": "module"`. It then accepts code that only works with the CommonJS build, such as
 * `import errors from '@qnx/errors'`, which fails in Node with "does not provide an export
 * named 'default'".
 *
 * Relative imports get the `.mjs` extension, as ES modules need, so `./lib/handler` becomes
 * `./lib/handler.mjs`, which TypeScript resolves to `./lib/handler.d.mts`.
 *
 * Usage: node tools/scripts/esm-declarations.mjs <folder>
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const folder = process.argv[2]
if (!folder || !existsSync(folder)) {
  console.error(
    `esm-declarations: no folder "${folder ?? ''}". Usage: esm-declarations.mjs <folder>`
  )
  process.exit(1)
}

const files = readdirSync(folder, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.d.ts'))
  .map((file) => join(folder, file))

if (files.length === 0) {
  console.error(`esm-declarations: no .d.ts files in "${folder}".`)
  process.exit(1)
}

// `from './x'`, `import('./x')` and `import './x'`, with either quote.
const relativeSpecifier = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g

for (const file of files) {
  const source = readFileSync(file, 'utf8')
  const esm = source.replace(relativeSpecifier, (_match, before, quote, specifier) => {
    return `${before}${quote}${withEsmExtension(file, specifier)}${quote}`
  })
  writeFileSync(file.replace(/\.d\.ts$/, '.d.mts'), esm)
}

console.log(`esm-declarations: wrote ${files.length} .d.mts file(s) in ${folder}`)

/** `./lib/handler` → `./lib/handler.mjs`, or `./lib` → `./lib/index.mjs` for a folder. */
function withEsmExtension(file, specifier) {
  const target = join(dirname(file), specifier)
  if (existsSync(`${target}.d.ts`)) return `${specifier}.mjs`
  if (existsSync(join(target, 'index.d.ts'))) return `${specifier.replace(/\/$/, '')}/index.mjs`
  // A specifier that already has an extension, or points nowhere, would give consumers a
  // broken import. Fail the build instead.
  throw new Error(
    `esm-declarations: can't resolve "${specifier}" in ${relative(process.cwd(), file)}.`
  )
}
