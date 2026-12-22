#!/usr/bin/env bun
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EDITOR_PACKAGES = ['contracts', 'ooxml', 'core', 'react']
const TRACKER_MODULE = '@scribo/tracker'
const TRACKER_IMPORT_PATTERN = new RegExp(
  String.raw`(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"](@scribo\/tracker(?:\/[^'"]*)?)['"]`,
  'g',
)
const SCRIBO_IMPORT_PATTERN = new RegExp(
  String.raw`(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"](@scribo\/[^'"]+)['"]`,
  'g',
)
const TRACKER_FORMAT_PREFIX = 'formats/docx/'
// Scribo packages are reached only through the Word converter, which needs the
// Word package alone, and the Scribo integration seam. All other tracker source
// is format- and host-neutral.
function trackerSourceImportAllowed(relativeToTrackerSource, specifier) {
  if (relativeToTrackerSource.startsWith('integrations/scribo/')) return true
  return (
    relativeToTrackerSource.startsWith(TRACKER_FORMAT_PREFIX) &&
    specifier === '@scribo/ooxml'
  )
}

function walkFiles(directory) {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkFiles(absolute))
    } else if (entry.isFile()) {
      files.push(absolute)
    }
  }
  return files
}

function importViolations(root, packageName) {
  const sourceRoot = path.join(root, 'packages', packageName, 'src')
  if (!statSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory()) {
    return { violations: [], scanned: 0 }
  }
  const violations = []
  const files = walkFiles(sourceRoot)
  for (const absolute of files) {
    const relative = path.relative(root, absolute).split(path.sep).join('/')
    const content = readFileSync(absolute, 'utf8')
    if (content.includes('\0')) continue
    for (const match of content.matchAll(TRACKER_IMPORT_PATTERN)) {
      const specifier = match[1]
      const line = content.slice(0, match.index).split('\n').length
      violations.push(
        `${relative}:${line}: import '${specifier}' crosses the editor package boundary`,
      )
    }
  }
  return { violations, scanned: files.length }
}

function manifestViolations(root, packageName) {
  const relative = `packages/${packageName}/package.json`
  const manifest = JSON.parse(readFileSync(path.join(root, relative), 'utf8'))
  const violations = []
  for (const section of [
    'dependencies',
    'peerDependencies',
    'devDependencies',
  ]) {
    const entries = manifest[section]
    if (entries === null || typeof entries !== 'object') continue
    for (const name of Object.keys(entries)) {
      if (name === TRACKER_MODULE || name.startsWith(`${TRACKER_MODULE}/`)) {
        violations.push(`${relative}: ${section} must not list '${name}'`)
      }
    }
  }
  return violations
}

function trackerNeutralImportViolations(root) {
  const sourceRoot = path.join(root, 'packages', 'tracker', 'src')
  if (!statSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory()) {
    return { violations: [], scanned: 0 }
  }
  const violations = []
  let scanned = 0
  for (const absolute of walkFiles(sourceRoot)) {
    const relative = path
      .relative(sourceRoot, absolute)
      .split(path.sep)
      .join('/')
    if (relative.endsWith('.test.ts')) continue
    scanned += 1
    const relativeToRoot = path
      .relative(root, absolute)
      .split(path.sep)
      .join('/')
    const content = readFileSync(absolute, 'utf8')
    if (content.includes('\0')) continue
    for (const match of content.matchAll(SCRIBO_IMPORT_PATTERN)) {
      const specifier = match[1]
      if (trackerSourceImportAllowed(relative, specifier)) continue
      const line = content.slice(0, match.index).split('\n').length
      violations.push(
        `${relativeToRoot}:${line}: import '${specifier}' crosses the tracker boundary`,
      )
    }
  }
  return { violations, scanned }
}

function main() {
  const violations = []
  let scanned = 0
  for (const packageName of EDITOR_PACKAGES) {
    const result = importViolations(ROOT, packageName)
    scanned += result.scanned
    violations.push(...result.violations)
    violations.push(...manifestViolations(ROOT, packageName))
  }
  const trackerResult = trackerNeutralImportViolations(ROOT)
  violations.push(...trackerResult.violations)
  if (violations.length > 0) {
    for (const violation of violations) console.error(violation)
    console.error(
      `\n${violations.length} package boundary violation(s) found: editor packages must not import or depend on ${TRACKER_MODULE}, and tracker source must import only @scribo/ooxml under formats/docx, and no @scribo/* module elsewhere outside integrations/scribo.`,
    )
    process.exit(1)
  }
  console.log(
    `no editor package imports or depends on ${TRACKER_MODULE} (${scanned} source files checked)`,
  )
  console.log(
    `tracker source imports only @scribo/ooxml, under formats/docx, outside integrations/scribo (${trackerResult.scanned} source files checked)`,
  )
}

main()
