#!/usr/bin/env bun
/**
 * Builds `@scribo/ooxml` as one self-contained package that needs nothing else
 * from this repository, and packs it into `release/`.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rollup } from 'rollup'
import { dts } from 'rollup-plugin-dts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = path.join(ROOT, 'packages/ooxml')
const OUTPUT = path.join(ROOT, 'release/ooxml')
const ENTRY = path.join(SOURCE, 'src/index.ts')
// Built in, as it is not published on its own.
const CONTRACTS = '@scribo/contracts'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const manifest = read(path.join(SOURCE, 'package.json'))
const contracts = read(path.join(ROOT, 'packages/contracts/package.json'))
const { [CONTRACTS]: _, ...own } = manifest.dependencies
const dependencies = { ...own, ...contracts.dependencies }

rmSync(OUTPUT, { recursive: true, force: true })
mkdirSync(path.join(OUTPUT, 'dist'), { recursive: true })

const built = await Bun.build({
  entrypoints: [ENTRY],
  outdir: path.join(OUTPUT, 'dist'),
  format: 'esm',
  external: Object.keys(dependencies),
})
if (!built.success) throw new AggregateError(built.logs, 'The build failed.')

const types = await rollup({
  input: ENTRY,
  external: Object.keys(dependencies),
  plugins: [
    dts({
      tsconfig: path.join(SOURCE, 'tsconfig.json'),
      includeExternal: [CONTRACTS],
    }),
  ],
})
await types.write({ file: path.join(OUTPUT, 'dist/index.d.ts') })
await types.close()

writeFileSync(
  path.join(OUTPUT, 'package.json'),
  `${JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      description: 'Reads, edits and writes Word documents (.docx).',
      license: manifest.license,
      repository: {
        type: 'git',
        url: 'git+https://github.com/ObiterDictum/scribo.git',
        directory: 'packages/ooxml',
      },
      type: 'module',
      sideEffects: false,
      exports: {
        '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      },
      files: ['dist', 'NOTICE'],
      dependencies,
    },
    null,
    2,
  )}\n`,
)
for (const name of ['LICENSE', 'NOTICE'])
  cpSync(path.join(ROOT, name), path.join(OUTPUT, name))

execFileSync('npm', ['pack', '--pack-destination', '..'], {
  cwd: OUTPUT,
  stdio: 'inherit',
})
