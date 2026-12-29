// The page's walk-forms read, in a worker of its own: the read can run for
// seconds of CPU and an AbortSignal stops it only between awaits, while a
// worker can be terminated. In node, which has no page to block, the read runs
// in place, so `check-pangenome-launches` asks the same question.

import { WALK_FORMS_DEADLINE_MS } from './pangenomeDeadlines.ts'
import { workerClient } from './pangenomeWorkerClient.ts'

import type { NamedPlace } from './pangenomeDiffers.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type { StructuralFormsResult } from './pangenomeSvStates.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'
import type { Hooks, PangenomeWorker } from './pangenomeWorkerClient.ts'

export interface WalkFormsRequest {
  walksUrl: string
  // the haplotypes' paths, undefined where the dataset has none
  eventsUrl: string | undefined
  // whether to read the rows from those paths, and answer undefined where they
  // lack what rows are made of. They lack the small changes that `strip` counts,
  // so it isn't answered from them
  readsPaths: boolean
  // the dataset's, undefined where it has none
  movedCopiesUrl: string | undefined
  region: ParsedRegion
  strip?: StripRequest
}

// What the strip of a page without rows needs beside the walks: the haplotypes
// the graph misreads over a stretch, whom it leaves out as the rows do, and the
// places it names
export interface StripRequest {
  misread: { start: number; end: number; haplotypes: string[] }[]
  named: NamedPlace[]
}

export class WalkFormsTooSlow extends Error {
  constructor(deadlineMs: number) {
    super(`no walk forms in ${deadlineMs / 1000} s`)
    this.name = 'WalkFormsTooSlow'
  }
}

// The reader stopped the read, so the answer comes without its rows.
export class WalkFormsStopped extends Error {
  constructor() {
    super('the reader stopped the read')
    this.name = 'WalkFormsStopped'
  }
}

// The worker's read of its file's index serves the next question, unless the page
// dropped the worker, as it does the walk file's where the paths have rows
export const walkFormsClient = (
  spawn: () => PangenomeWorker<
    WalkFormsRequest,
    StructuralFormsResult | undefined,
    WalkFormsProgress
  >,
  deadlineMs = WALK_FORMS_DEADLINE_MS,
) =>
  workerClient(spawn, {
    name: 'walk forms',
    deadline: { ms: deadlineMs, error: ms => new WalkFormsTooSlow(ms) },
  })

const spawnWorker = () =>
  new Worker(new URL('./pangenomeWalkForms.worker.ts', import.meta.url), {
    type: 'module',
  })

// A worker for each file, so the walk file's read doesn't hold up the paths' and
// can be dropped by itself
const askPaths = walkFormsClient(spawnWorker)
const askWalks = walkFormsClient(spawnWorker)

async function readInPlace(
  request: WalkFormsRequest,
  signal?: AbortSignal,
  onProgress?: (progress: WalkFormsProgress) => void,
) {
  const { readWalkForms } = await import('./pangenomeWalkForms.ts')
  return readWalkForms(request, signal, onProgress)
}

export async function walkForms(
  request: WalkFormsRequest,
  signal?: AbortSignal,
  hooks: Hooks<WalkFormsProgress> = {},
) {
  return typeof Worker === 'undefined'
    ? readInPlace(request, signal, hooks.onProgress)
    : (request.readsPaths ? askPaths : askWalks)(request, signal, hooks)
}
