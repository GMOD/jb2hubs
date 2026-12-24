import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'

import { resetHgdownloadAnswers, setHgdownloadIntervalMs } from 'hubtools'

import {
  checkIfFileAccessible,
  flushFileAccessCaches,
  resetRenewals,
  setFileAccessCacheDir,
} from './checkIfFileAccessible.ts'
import { parseRsyncList, setGbdbLister } from './gbdbListing.ts'

const DAY = 24 * 60 * 60 * 1000
const root = 'https://hgdownload.soe.ucsc.edu/gbdb/hg38'
const listing = `drwxr-sr-x             44 2026/10/29 13:52:17 .
drwxr-sr-x             44 2026/10/29 13:52:17 sub
-rw-rw-r--         36,692 2020/03/17 13:59:11 a.bb
-rw-rw-r--            972 2020/05/13 15:01:15 sub/b c.bw
`

let tmp: string
let heads: string[]
let listed: string[]
const realFetch = globalThis.fetch

function seed(entries: Record<string, { age: number; blocked: boolean }>) {
  fs.writeFileSync(
    path.join(tmp, 'hg38.json'),
    JSON.stringify(
      Object.fromEntries(
        Object.entries(entries).map(([url, { age, blocked }]) => [
          url,
          { lastChecked: Date.now() - age, blocked },
        ]),
      ),
    ),
  )
}

function stub({ code, status }: { code: number; status: number }) {
  setGbdbLister(db => {
    listed.push(db)
    return Promise.resolve({ code, stdout: listing })
  })
  globalThis.fetch = input => {
    heads.push(input instanceof Request ? input.url : input.toString())
    return Promise.resolve(new Response(null, { status }))
  }
}

const check = (url: string, assembly = 'hg38') =>
  checkIfFileAccessible({ url, assembly, retryDelayMs: 0 })

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gbdblisting-'))
  setFileAccessCacheDir(tmp)
  process.env.CHECK_404 = 'true'
  setHgdownloadIntervalMs(0)
  resetHgdownloadAnswers()
  resetRenewals()
  heads = []
  listed = []
  mock.method(console, 'error', () => {})
})

afterEach(() => {
  flushFileAccessCaches()
  fs.rmSync(tmp, { recursive: true, force: true })
  globalThis.fetch = realFetch
  setGbdbLister()
  delete process.env.CHECK_404
  mock.restoreAll()
})

describe('gbdb listings', () => {
  it('reads file names, spaces included, and no directories', () => {
    assert.deepEqual([...parseRsyncList(listing)], ['a.bb', 'sub/b c.bw'])
  })

  it('answers every listed url from one listing and no HEAD', async () => {
    stub({ code: 0, status: 404 })
    seed({ [`${root}/a.bb`]: { age: 200 * DAY, blocked: true } })
    assert.deepEqual(
      await Promise.all([
        check('/gbdb/hg38/a.bb'),
        check(`${root}/sub/b c.bw`),
      ]),
      [true, true],
    )
    assert.deepEqual([listed, heads], [['hg38'], []])
  })

  it('renews a known-dead url the listing also misses', async () => {
    stub({ code: 0, status: 200 })
    seed({ [`${root}/gone.bb`]: { age: 200 * DAY, blocked: true } })
    assert.equal(await check(`${root}/gone.bb`), false)
    assert.deepEqual(heads, [])
  })

  it('asks the web server before dropping a track the listing misses', async () => {
    stub({ code: 0, status: 200 })
    seed({ [`${root}/odd.bb`]: { age: 200 * DAY, blocked: false } })
    assert.equal(await check(`${root}/odd.bb`), true)
    stub({ code: 0, status: 404 })
    assert.equal(await check(`${root}/new.bb`), false)
    assert.deepEqual(heads, [`${root}/odd.bb`, `${root}/new.bb`])
  })

  it('needs no listing for a fresh answer or a url outside the genome', async () => {
    stub({ code: 0, status: 200 })
    seed({ [`${root}/a.bb`]: { age: DAY, blocked: false } })
    await check(`${root}/a.bb`)
    await check('https://hgdownload.soe.ucsc.edu/gbdb/genark/x.bb')
    assert.deepEqual(listed, [])
  })

  it('falls back to HEADs, and lists no other genome, when rsync cannot connect', async () => {
    stub({ code: 10, status: 200 })
    assert.equal(await check(`${root}/a.bb`), true)
    await check('/gbdb/hg19/a.bb', 'hg19')
    assert.deepEqual(listed, ['hg38'])
    assert.equal(heads.length, 2)
  })
})
