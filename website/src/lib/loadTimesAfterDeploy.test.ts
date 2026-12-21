// scripts/loadTimesAfterDeploy.sh, the website's postsync hook: run beside
// stand-ins for its two checks, it must tell a check that timed its pages and
// found them slow from one that crashed before judging any, run the second
// whatever the first did, and hand run.sh both outcomes.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(
  new URL('../../../scripts/loadTimesAfterDeploy.sh', import.meta.url),
)
const SITE = 'https://genomes.jbrowse.org'

const LAUNCHES_PASS = `console.log('\\n0/3 launches failed on jbrowse-web main')
`

function afterDeploy(
  check: string,
  env: Record<string, string> = {},
  launches = LAUNCHES_PASS,
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'load-times-'))
  copyFileSync(SCRIPT, path.join(dir, 'loadTimesAfterDeploy.sh'))
  writeFileSync(path.join(dir, 'checkPangenomeLoadTimes.mjs'), check)
  writeFileSync(path.join(dir, 'checkLaunchTimes.mjs'), launches)
  const outcome = path.join(dir, 'outcome')
  const run = spawnSync(
    'bash',
    [path.join(dir, 'loadTimesAfterDeploy.sh'), SITE],
    {
      encoding: 'utf8',
      env: { ...process.env, LOAD_TIMES_OUTCOME: outcome, ...env },
    },
  )
  try {
    return {
      status: run.status,
      stderr: run.stderr,
      outcome: readFileSync(outcome, 'utf8').trim(),
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

const SLOW = `console.log('FAIL hprc/amy1: first 17.0 s')
console.log('\\n1/22 loci failed on ${SITE} (first 10 s, settled 30 s, note 3 s)')
process.exit(1)
`
const CRASH = `throw new Error('no Chrome found')
`

test('a pass is recorded as one', () => {
  const r = afterDeploy(`console.log('\\n0/22 loci failed on ${SITE}')\n`)
  assert.equal(r.status, 0)
  assert.equal(r.outcome, `passed on ${SITE}; launches passed on jbrowse-web`)
  assert.equal(r.stderr, '')
})

test('slow loci are told apart from a crash, and recorded', () => {
  const slow = afterDeploy(SLOW, { LOAD_TIMES_REPORT_ONLY: '1' })
  const crash = afterDeploy(CRASH, { LOAD_TIMES_REPORT_ONLY: '1' })
  assert.equal(slow.status, 0)
  assert.equal(crash.status, 0)
  assert.match(slow.outcome, /^over budget: 1\/22 loci failed on /)
  assert.match(slow.stderr, /found slow loci/)
  assert.match(crash.outcome, /^crashed \(exit 1\)/)
  assert.match(crash.stderr, /crashed .*no load time was judged/)
  assert.doesNotMatch(crash.stderr, /slow loci/)
})

test('run by hand, either failure exits non-zero', () => {
  assert.notEqual(afterDeploy(SLOW).status, 0)
  assert.notEqual(afterDeploy(CRASH).status, 0)
})

const PASS = `console.log('\\n0/22 loci failed on ${SITE}')\n`

test('slow launches are red with the pages green, and recorded beside them', () => {
  const slow = `console.log('\\n1/3 launches failed on jbrowse-web main (80 ms round trips, median of 3)')
process.exit(1)
`
  const reported = afterDeploy(PASS, { LOAD_TIMES_REPORT_ONLY: '1' }, slow)
  assert.equal(reported.status, 0)
  assert.match(
    reported.outcome,
    /^passed on https.*; launches over budget: 1\/3 launches failed on /,
  )
  assert.match(reported.stderr, /found slow launches/)
  assert.notEqual(afterDeploy(PASS, {}, slow).status, 0)
})

test('launches are timed after the page check crashed, and their own crash is told apart', () => {
  const r = afterDeploy(CRASH, { LOAD_TIMES_REPORT_ONLY: '1' }, CRASH)
  assert.match(r.outcome, /^crashed \(exit 1\).*; launches crashed \(exit 1\)/)
})
