/**
 * Publishes one package to npm, with the version in its package.json, which `nx release` sets.
 *
 * Usage: tsx tools/scripts/publish.ts <project> [dist-tag]
 * Without a dist-tag, a prerelease goes to `next`, never to `latest`.
 */

import { readCachedProjectGraph } from '@nx/devkit'
import { execSync } from 'child_process'
import { copyFileSync, readFileSync } from 'fs'
import chalk from 'chalk'
import { resolve } from 'path'
import { distTag } from './dist-tag.mjs'

function invariant(condition, message) {
    if (!condition) {
        console.error(chalk.bold.red(message))
        process.exit(1)
    }
}

const [, , name, tag] = process.argv

const project = readCachedProjectGraph().nodes[name]
invariant(
    project,
    `Could not find project "${name}" in the workspace. Is the project.json configured correctly?`
)

const packagePath = project.data?.targets?.build?.options?.cwd
invariant(
    packagePath,
    `Could not find "build.options.cwd" of project "${name}". Is project.json configured correctly?`
)

// npm includes a license file only from the package's own folder, and the license is at the root.
copyFileSync('license', resolve(packagePath, 'license'))

process.chdir(packagePath)

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
execSync(`npm publish --access=public --tag ${tag ?? distTag(version)}`, { stdio: 'inherit' })

console.log(chalk.bold.green(`${name} package published with version ${version}`))
