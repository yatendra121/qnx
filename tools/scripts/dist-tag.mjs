/**
 * The npm dist-tag for a version: `next` for a prerelease (`1.0.0-beta.2`), or `latest` for a
 * stable version. A prerelease must never be published as `latest`, or every
 * `npm install @qnx/<pkg>` would get it.
 *
 * Run as a script, it prints the tag for the package.json in the current directory.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function distTag(version) {
    return /^\d+\.\d+\.\d+-/.test(version) ? 'next' : 'latest'
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
    process.stdout.write(distTag(version))
}
