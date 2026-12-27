#!/usr/bin/env node
// Fails on a catch clause or .catch() handler that never binds its error, or a
// clause that binds it and neither reads it nor throws, and so cannot test for
// the error it expects (agent-docs/reference/TOOLCHAIN.md).
// ALLOWED holds the reviewed ones per file; a count that drops has to drop
// here too.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const ALLOWED = {
  'genark2jbrowse/src/staleNcbiGffs.ts': 1,
  // URL parse; waitForFunction timeouts; a JSON that is not a config
  'scripts/checkConfigCompat.mjs': 4,
  'scripts/checkDisplayTypes.mjs': 2,
  // an image that fails to decode, whose zero width the check reports
  'scripts/checkPangenomeGraphs.mjs': 1,
  // a Fetch.fulfillRequest for a request the page already dropped
  'scripts/checkPangenomeLaunches.mjs': 1,
  'scripts/checkTrackUrls.mjs': 1,
  'ucsc2jbrowse/src/measureItemRgbPalettes.ts': 1,
  'ucsc2jbrowse/src/mitoCodes.ts': 1,
  'website/src/components/neighborhoodClient.ts': 1,
  // forgets a rejected promise; the caller still receives the rejection
  'website/src/pangenome/pangenomeGraphLayout.worker.ts': 1,
  // localStorage throws where site data is blocked
  'website/src/lib/localFlag.ts': 2,
}

const UNBOUND =
  /\bcatch\s*\{|\.catch\(\s*(?:async\s*)?(?:\(\s*\)|\(?_\w*\)?)\s*=>/g

const BOUND = /\bcatch\s*\(\s*(\w+)[^)]*\)\s*\{/g

// The bound clauses whose body, up to its closing brace, names neither the
// error nor `throw`
function unreadCatches(text) {
  return [...text.matchAll(BOUND)].filter(m => {
    const start = m.index + m[0].length
    let end = start
    for (let depth = 1; depth > 0 && end < text.length; end++) {
      depth += { '{': 1, '}': -1 }[text[end]] ?? 0
    }
    const body = text.slice(start, end).replace(/\/\/.*$/gm, '')
    return !new RegExp(`\\b(${m[1]}|throw)\\b`).test(body)
  })
}

const files = execFileSync(
  'git',
  ['ls-files', '*.ts', '*.tsx', '*.mjs', '*.js', '*.astro'],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter(f => f && !f.startsWith('hubs/') && fs.existsSync(f))

const problems = []
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  const lines = [...text.matchAll(UNBOUND), ...unreadCatches(text)].map(
    m => text.slice(0, m.index).split('\n').length,
  )
  const allowed = ALLOWED[file] ?? 0
  if (lines.length > allowed) {
    problems.push(
      `${file}:${lines.join(',')}: ${lines.length} catch(es) that never read the error (allowed ${allowed}); test for the expected error and rethrow the rest`,
    )
  } else if (lines.length < allowed) {
    problems.push(
      `${file}: ALLOWED in scripts/checkCatchAlls.mjs says ${allowed}, found ${lines.length}; lower it`,
    )
  }
}
for (const file of Object.keys(ALLOWED)) {
  if (!files.includes(file)) {
    problems.push(`${file}: in ALLOWED but not tracked; remove it`)
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
