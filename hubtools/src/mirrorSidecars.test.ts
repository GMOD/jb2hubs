import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { resetHgdownloadAnswers } from './hgdownloadPace.ts'
import {
  assemblySidecars,
  downloadToFile,
  mirrorAssemblySidecars,
  SidecarGoneError,
  sidecarFileName,
} from './mirrorSidecars.ts'

afterEach(resetHgdownloadAnswers)

const makeAssembly = () => ({
  name: 'hg38',
  sequence: {
    adapter: {
      type: 'TwoBitAdapter',
      uri: 'https://hgdownload.soe.ucsc.edu/goldenPath/hg38/bigZips/hg38.2bit',
      chromSizes:
        'https://hgdownload.soe.ucsc.edu/goldenPath/hg38/bigZips/hg38.chrom.sizes',
    },
  },
  refNameAliases: {
    adapter: {
      type: 'RefNameAliasAdapter',
      uri: 'https://hgdownload.soe.ucsc.edu/goldenPath/hg38/bigZips/hg38.chromAlias.txt',
    },
  },
  cytobands: {
    adapter: {
      type: 'CytobandAdapter',
      uri: 'https://hgdownload.soe.ucsc.edu/goldenPath/hg38/database/cytoBand.txt.gz',
    },
  },
})

const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sidecars-'))

// every one of these is fetched by assembly.loadPre()'s Promise.all, where a
// single rejection fails the whole assembly
describe('assemblySidecars', () => {
  it('finds all three load-blocking files', () => {
    assert.deepEqual(
      assemblySidecars(makeAssembly()).map(s => s.label),
      ['chromSizes', 'refNameAliases', 'cytobands'],
    )
  })

  it('skips fields the assembly does not have', () => {
    const assembly = { name: 'foo', sequence: { adapter: { uri: 'x.2bit' } } }
    assert.deepEqual(assemblySidecars(assembly), [])
  })
})

describe('sidecarFileName', () => {
  it('keeps an already-namespaced basename', () => {
    assert.equal(
      sidecarFileName('hg38', 'https://x/goldenPath/hg38/hg38.chrom.sizes'),
      'hg38.chrom.sizes',
    )
  })

  // database/cytoBand.txt.gz shares a directory with the derived track files
  // once mirrored, so a bare basename has to be namespaced
  it('namespaces a bare basename', () => {
    assert.equal(
      sidecarFileName(
        'hg38',
        'https://x/goldenPath/hg38/database/cytoBand.txt.gz',
      ),
      'hg38.cytoBand.txt.gz',
    )
  })
})

describe('mirrorAssemblySidecars', () => {
  it('writes local copies and rewrites the config to name them', async () => {
    const dir = tmpdir()
    const assembly = makeAssembly()
    const result = await mirrorAssemblySidecars({
      assembly,
      dir,
      provideLocal: ({ file }) => Buffer.from(`contents of ${file}`),
    })

    assert.equal(result.changed, true)
    assert.deepEqual(result.failed, [])
    assert.equal(assembly.sequence.adapter.chromSizes, 'hg38.chrom.sizes')
    assert.equal(assembly.refNameAliases.adapter.uri, 'hg38.chromAlias.txt')
    assert.equal(assembly.cytobands.adapter.uri, 'hg38.cytoBand.txt.gz')
    // the 2bit is deliberately left upstream
    assert.match(assembly.sequence.adapter.uri, /^https:\/\/hgdownload/)
    assert.equal(
      fs.readFileSync(path.join(dir, 'hg38.chrom.sizes'), 'utf8'),
      'contents of hg38.chrom.sizes',
    )
  })

  it('reuses an existing mirrored file without fetching', async () => {
    const dir = tmpdir()
    fs.writeFileSync(path.join(dir, 'hg38.chrom.sizes'), 'chr1\t1000\n')
    const assembly = makeAssembly()
    let provided = 0
    await mirrorAssemblySidecars({
      assembly,
      dir,
      provideLocal: ({ file }) => {
        provided++
        return Buffer.from(file)
      },
    })
    assert.equal(provided, 2) // chromAlias and cytoBand, not chrom.sizes
    assert.equal(assembly.sequence.adapter.chromSizes, 'hg38.chrom.sizes')
    assert.equal(
      fs.readFileSync(path.join(dir, 'hg38.chrom.sizes'), 'utf8'),
      'chr1\t1000\n',
    )
  })

  // buildConfigs.ts --out-root compares a build against the committed tree, so
  // it must not write into the real built dir or spend hgdownload requests on a
  // cold one -- but the rewrite to the local name is exactly what makes the
  // compared config match, so a sidecar already on disk is still pointed at.
  it('reuseOnly points at what is there and neither fetches nor writes', async () => {
    const dir = tmpdir()
    fs.writeFileSync(path.join(dir, 'hg38.chrom.sizes'), 'chr1\t1000\n')
    const assembly = makeAssembly()
    let provided = 0
    const result = await mirrorAssemblySidecars({
      assembly,
      dir,
      force: true,
      reuseOnly: true,
      provideLocal: () => {
        provided++
        return Buffer.from('nope')
      },
      download: () => {
        throw new Error('reuseOnly must not download')
      },
    })
    assert.equal(provided, 0, 'nothing is derived either')
    assert.deepEqual(result.reused, ['chromSizes'])
    assert.deepEqual(result.failed, ['refNameAliases', 'cytobands'])
    assert.equal(assembly.sequence.adapter.chromSizes, 'hg38.chrom.sizes')
    assert.match(assembly.refNameAliases.adapter.uri, /^https:/)
    assert.deepEqual(fs.readdirSync(dir), ['hg38.chrom.sizes'])
  })

  // an unreachable file must leave the config working as well as it did
  // before, not naming a local file that isn't there
  it('leaves a failed sidecar pointing upstream', async () => {
    const dir = tmpdir()
    const assembly = makeAssembly()
    const warnings: string[] = []
    const result = await mirrorAssemblySidecars({
      assembly,
      dir,
      provideLocal: ({ file }) =>
        file === 'hg38.chrom.sizes' ? Buffer.from('chr1\t1\n') : undefined,
      download: () => Promise.reject(new Error('hgdownload is down')),
      onWarn: msg => warnings.push(msg),
    })
    assert.equal(assembly.sequence.adapter.chromSizes, 'hg38.chrom.sizes')
    assert.deepEqual(result.failed, ['refNameAliases', 'cytobands'])
    assert.match(assembly.refNameAliases.adapter.uri, /^https:\/\/hgdownload/)
    assert.match(assembly.cytobands.adapter.uri, /^https:\/\/hgdownload/)
    assert.equal(warnings.length, 2)
    // an outage must never be read as "upstream removed this file"
    assert.deepEqual(result.dropped, [])
  })

  // 404 is upstream saying the file does not exist. Leaving the url in place
  // would fail loadPre()'s Promise.all forever, and that fails the whole
  // assembly rather than this one file -- which is what made mpxvRivers
  // unopenable. Without the node, the assembly loads.
  it('keeps a sidecar dropped when a later run gets no answer', async () => {
    const dir = tmpdir()
    const run = async (download: (url: string) => Promise<void>) => {
      const assembly = makeAssembly()
      await mirrorAssemblySidecars({
        assembly,
        dir,
        provideLocal: ({ file }) =>
          file === 'hg38.chrom.sizes' ? Buffer.from('chr1\t1\n') : undefined,
        download,
        onWarn: () => {},
      })
      return assembly
    }
    await run(url => Promise.reject(new SidecarGoneError(`${url}: HTTP 404`)))
    const unanswered = await run(() => Promise.reject(new Error('no answer')))
    assert.equal(unanswered.refNameAliases, undefined)
    assert.equal(unanswered.cytobands, undefined)
  })

  it('drops an optional sidecar that upstream no longer has', async () => {
    const dir = tmpdir()
    const assembly = makeAssembly()
    const warnings: string[] = []
    const result = await mirrorAssemblySidecars({
      assembly,
      dir,
      provideLocal: ({ file }) =>
        file === 'hg38.chrom.sizes' ? Buffer.from('chr1\t1\n') : undefined,
      download: url => Promise.reject(new SidecarGoneError(`${url}: HTTP 404`)),
      onWarn: msg => warnings.push(msg),
    })
    assert.deepEqual(result.dropped, ['refNameAliases', 'cytobands'])
    assert.deepEqual(result.failed, [])
    assert.equal(result.changed, true)
    assert.equal(assembly.refNameAliases, undefined)
    assert.equal(assembly.cytobands, undefined)
    // and what remains is a loadable assembly, not a stripped one
    assert.equal(assembly.sequence.adapter.chromSizes, 'hg38.chrom.sizes')
    assert.match(assembly.sequence.adapter.uri, /^https:\/\/hgdownload/)
  })

  it('never drops chromSizes, even when upstream 404s', async () => {
    const dir = tmpdir()
    const assembly = makeAssembly()
    const result = await mirrorAssemblySidecars({
      assembly,
      dir,
      download: url => Promise.reject(new SidecarGoneError(`${url}: HTTP 404`)),
      onWarn: () => {},
    })
    assert.deepEqual(result.failed, ['chromSizes'])
    assert.ok(!result.dropped.includes('chromSizes'))
    assert.match(assembly.sequence.adapter.chromSizes, /^https:\/\/hgdownload/)
  })

  it('is idempotent over an already-mirrored config', async () => {
    const dir = tmpdir()
    const assembly = makeAssembly()
    const opts = {
      assembly,
      dir,
      provideLocal: ({ file }: { file: string }) => Buffer.from(file),
    }
    await mirrorAssemblySidecars(opts)
    const first = JSON.stringify(assembly)
    const second = await mirrorAssemblySidecars(opts)
    assert.equal(JSON.stringify(assembly), first)
    assert.deepEqual(second.failed, [])
  })
})

describe('downloadToFile', () => {
  it('reports a 404 as gone, without retrying it', async () => {
    const dir = tmpdir()
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = () => {
      calls++
      return Promise.resolve(new Response('not found', { status: 404 }))
    }
    try {
      await assert.rejects(
        () =>
          downloadToFile('https://x/hg38.chromAlias.txt', path.join(dir, 'f')),
        SidecarGoneError,
      )
    } finally {
      globalThis.fetch = original
    }
    assert.equal(calls, 1)
  })

  it('retries a 500, and does not report it as gone', async () => {
    const dir = tmpdir()
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = () => {
      calls++
      return Promise.resolve(new Response('boom', { status: 500 }))
    }
    try {
      await assert.rejects(
        () =>
          downloadToFile('https://x/hg38.chromAlias.txt', path.join(dir, 'f'), {
            retries: 2,
            timeoutMs: 1000,
          }),
        (e: unknown) => e instanceof Error && !(e instanceof SidecarGoneError),
      )
    } finally {
      globalThis.fetch = original
    }
    assert.equal(calls, 2)
  })
})
