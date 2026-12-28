/**
 * Builds both surfaces for GitHub Pages and publishes the build, and only the
 * build, to the gh-pages branch of the repository named in package.json's homepage.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'

const home = new URL((JSON.parse(readFileSync('package.json', 'utf8')) as { homepage: string }).homepage)
const repo = `https://github.com/${home.hostname.split('.')[0]}${home.pathname.replace(/\/$/, '')}.git`
process.env.PLUMB_BASE = home.pathname
await build({ root: 'app', configFile: 'app/vite.config.ts', logLevel: 'warn' })

const dir = mkdtempSync(join(tmpdir(), 'plumb-pages-'))
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'inherit' })
try {
  cpSync('app/dist', dir, { recursive: true })
  writeFileSync(join(dir, '.nojekyll'), '')
  git('init', '-q', '-b', 'gh-pages')
  for (const key of ['user.name', 'user.email']) git('config', key, execFileSync('git', ['config', key], { encoding: 'utf8' }).trim())
  git('add', '-A'); git('commit', '-q', '-m', 'Publish build')
  git('push', '-q', '--force', repo, 'gh-pages')
  console.log(`Published to ${home.href}`)
} finally { rmSync(dir, { recursive: true, force: true }) }
