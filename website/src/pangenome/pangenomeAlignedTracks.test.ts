import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const CONFIGS = new URL('../../pangenome-config/', import.meta.url)

interface SyntenyTrack {
  type: string
  trackId: string
  assemblyNames: string[]
  adapter: {
    type: string
    uri: string
    assemblyNameToPanSN?: Record<string, string>
  }
  displays?: { type: string; rows?: { spans?: Record<string, string> } }[]
}

// Where an alignment lies on one of its two sequences, from 0
interface Placement {
  sequence?: string
  from: number
  to: number
}

// A track's alignments, where git keeps its file. The cattle files and AMY1's are
// hosted only, and align every row to the reference.
function alignments(config: string, uri: string) {
  const file = new URL(`${config}/${uri}`, CONFIGS)
  return uri.startsWith('https:') || !existsSync(file)
    ? undefined
    : readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map(line => line.split('\t'))
}

const genomeOf = (sequence: string) => sequence.replace(/#[^#]*$/, '')

const tracks = readdirSync(CONFIGS)
  .filter(name => name.endsWith('.json') && !name.startsWith('.'))
  .flatMap(name => {
    const config = JSON.parse(readFileSync(new URL(name, CONFIGS), 'utf8')) as {
      tracks?: SyntenyTrack[]
    }
    return (config.tracks ?? [])
      .filter(t => t.type === 'SyntenyTrack' && t.adapter.type === 'PAFAdapter')
      .map(track => ({ config: name.replace(/\.json$/, ''), track }))
  })

// The display finds a row's stretch from what aligns it to the reference. A row
// aligned to the row above alone is drawn empty unless the track states it, and
// a reader who turns the track on by hand has no page to state it for them.
test('a row that is not aligned to the reference has its stretch stated by its track', () => {
  let stated = 0
  for (const { config, track } of tracks) {
    const lines = alignments(config, track.adapter.uri)
    const pansn = (name: string) =>
      track.adapter.assemblyNameToPanSN?.[name] ?? name
    const [reference, ...others] = track.assemblyNames
    if (lines && reference) {
      const genomes = lines.map(l => [genomeOf(l[0]!), genomeOf(l[5]!)])
      const spans = track.displays?.find(
        d => d.type === 'MultiWaySyntenyDisplay',
      )?.rows?.spans
      for (const name of others) {
        const direct = genomes.some(
          pair => pair.includes(pansn(reference)) && pair.includes(pansn(name)),
        )
        if (!direct) {
          assert.ok(spans?.[name], `${track.trackId}: ${name} has no stretch`)
          stated += 1
        }
      }
      for (const [name, span] of Object.entries(spans ?? {})) {
        const [, contig, start, end] =
          /^(.+):(\d+)-(\d+)(?:\[rev\])?$/.exec(span) ?? []
        const own: Placement[] = lines
          .flatMap(l => [
            { sequence: l[0], from: Number(l[2]), to: Number(l[3]) },
            { sequence: l[5], from: Number(l[7]), to: Number(l[8]) },
          ])
          .filter(({ sequence }) => sequence === `${pansn(name)}#${contig}`)
        assert.ok(own.length > 0, `${track.trackId}: ${name} on ${contig}`)
        assert.ok(
          own.every(
            ({ from, to }) => from >= Number(start) - 1 && to <= Number(end),
          ),
          `${track.trackId}: ${name}'s alignments run past ${span}`,
        )
      }
    }
  }
  assert.ok(stated > 20, `only ${stated} rows needed a stretch`)
})
