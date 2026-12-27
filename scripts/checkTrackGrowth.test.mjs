// checkTrackGrowth.mjs over a small repository: what it exits with, and what it
// says, for each way a build can change a config.
// Run: node --test scripts/checkTrackGrowth.test.mjs

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const script = path.join(import.meta.dirname, 'checkTrackGrowth.mjs')
const HUB = 'hubs/GCF/000/001/735/GCF_000001735.4/config.json'

const plain = (n, prefix = 'track') =>
  Array.from({ length: n }, (_, i) => ({
    trackId: `${prefix}_${i}`,
    name: `${prefix} ${i}`,
  }))
const samples = n =>
  Array.from({ length: n }, (_, i) => ({
    trackId: `hg38-tads_${i}`,
    name: `TAD calls - sample ${i}`,
    metadata: { ucsc: { parent: 'tads3dgb off' } },
  }))

function repo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'track-growth-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
      { cwd: root },
    )
  const write = (file, tracks) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(
      path.join(root, file),
      typeof tracks === 'string' ? tracks : JSON.stringify({ tracks }),
    )
  }
  for (const [file, tracks] of Object.entries(files)) {
    write(file, tracks)
  }
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'shipped')
  const check = (env = {}, ...args) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [script, '--root', root, '--min-configs', '1', ...args],
      { encoding: 'utf8', env: { ...process.env, ...env } },
    )
    return { status, stdout, stderr }
  }
  return { write, git, check }
}

const shipped = {
  'ucsc2jbrowse/configs/hg38.json': plain(10),
  'ucsc2jbrowse/configs/mm10.json': plain(10),
  [HUB]: plain(5),
}

test('passes where nothing changed, and where a config gains a few tracks', t => {
  const { write, check } = repo(t, shipped)
  assert.equal(check().status, 0)
  write('ucsc2jbrowse/configs/hg38.json', plain(35))
  const { status, stdout } = check()
  assert.equal(status, 0)
  assert.match(
    stdout,
    /1 configs changed since HEAD, 1 of those with over 25 tracks gained some/,
  )
})

test('stops a set of one track per sample, naming the set and how to accept it', t => {
  const { write, check } = repo(t, shipped)
  write('ucsc2jbrowse/configs/hg38.json', [...plain(10), ...samples(26)])
  const { status, stdout } = check()
  assert.equal(status, 1)
  assert.match(stdout, /hg38: 26 new tracks \(10 -> 36\)/)
  assert.match(stdout, /26 {2}TAD calls \(tads3dgb\)/)
  assert.match(stdout, /ACCEPT_NEW_TRACKS="hg38"/)
})

test('counts new tracks, not the net change', t => {
  const { write, check } = repo(t, {
    ...shipped,
    'ucsc2jbrowse/configs/hg38.json': plain(200, 'old'),
  })
  write('ucsc2jbrowse/configs/hg38.json', samples(30))
  assert.equal(check().status, 1)
})

test('accepts only the assemblies named', t => {
  const { write, check } = repo(t, shipped)
  write('ucsc2jbrowse/configs/hg38.json', [...plain(10), ...samples(30)])
  assert.equal(check({ ACCEPT_NEW_TRACKS: 'hg38' }).status, 0)
  assert.equal(check({ ACCEPT_NEW_TRACKS: 'mm10, hg38' }).status, 0)
  write('ucsc2jbrowse/configs/mm10.json', [...plain(10), ...samples(30)])
  const { status, stdout } = check({ ACCEPT_NEW_TRACKS: 'hg38' })
  assert.equal(status, 1)
  assert.match(stdout, /hg38: 30 new tracks \(10 -> 40\), accepted/)
  assert.match(stdout, /ACCEPT_NEW_TRACKS="hg38 mm10"/)
})

test('stops a GenArk hub too, by its accession', t => {
  const { write, check } = repo(t, shipped)
  write(HUB, plain(60))
  const { status, stdout } = check()
  assert.equal(status, 1)
  assert.match(stdout, /GCF_000001735\.4: 55 new tracks/)
})

test('reports a new config, untracked or staged, without stopping', t => {
  const { write, git, check } = repo(t, shipped)
  write('ucsc2jbrowse/configs/newGen1.json', plain(300))
  assert.match(check().stdout, /1 are new/)
  git('add', '-A')
  const { status, stdout } = check()
  assert.equal(status, 0)
  assert.match(stdout, /1 are new/)
})

test('still stops when it is run again, and passes once the run is committed', t => {
  const { write, git, check } = repo(t, shipped)
  write('ucsc2jbrowse/configs/hg38.json', [...plain(10), ...samples(30)])
  assert.equal(check().status, 1)
  assert.equal(check().status, 1)
  git('commit', '-qam', 'Updates')
  assert.equal(check().status, 0)
})

test('exits 2 where it could not check', t => {
  const { write, check } = repo(t, shipped)
  assert.equal(check({}, '--min-configs', '100').status, 2)
  assert.equal(check({}, '--base', 'no-such-commit').status, 2)
  assert.equal(check({}, '--max', 'lots').status, 2)
  write('ucsc2jbrowse/configs/hg38.json', '{"tracks": [')
  assert.equal(check().status, 2)
})
