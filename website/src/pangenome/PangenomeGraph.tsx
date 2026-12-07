// SPDX-License-Identifier: GPL-3.0-or-later
// Starts the layout worker, the one module that imports @jbrowse/bandage-core,
// which is GPL-3.0: the site as deployed is distributed under GPL terms, and
// its source is public.

import '../styles/pangenome.css'

import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import { layoutClient } from './pangenomeGraphLayout.ts'
import { bp, foldCaption, steps } from './pangenomeProse.ts'
import { Superseded } from './pangenomeWorkerClient.ts'

import type { GraphRequest } from './pangenomeGraphLayout.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'
import type { AbridgedWalk } from './pangenomeWalkCut.ts'

// The page gives up on a stalled read or layout after this long.
const DEADLINE_MS = 30_000

const draw = layoutClient(
  () =>
    new Worker(new URL('./pangenomeGraphLayout.worker.ts', import.meta.url), {
      type: 'module',
    }),
)

const blockLabel = (w: AbridgedWalk) =>
  `${w.haplotype}: ${steps(w.steps)} steps, ${bp(w.bp)} not loaded`

// A drawing of the window, kept on screen while the next one draws; `failed`
// is an error the page shows, not one a newer request superseded.
export function useGraphDrawing(request: GraphRequest | undefined) {
  const { data, error, isLoading } = useSWRImmutable(
    request ? ['pangenome-graph', request] : null,
    ([, r]) => draw(r, AbortSignal.timeout(DEADLINE_MS)),
    { ...LIVE_QUERY, keepPreviousData: true },
  )
  const failed = error && !isLoading && !(error instanceof Superseded)
  return { data, error, isLoading, failed }
}

// The window as Bandage draws it once every difference under the worker's
// threshold is folded into the reference, which the caption states: cut live
// from the graph's walks with every haplotype the map places, the ones that
// take one route drawn as one thread, and each lit row's haplotypes
// highlighted in its colour on every route they take. A walk the file abridged
// draws a placeholder for each of its runs off the reference: the lit
// haplotype's is read in full, and each other's on a click. Until a row is clicked it says nothing while it loads; a drawing that
// fails always says why.
export default function PangenomeGraph({
  region,
  drawing,
  asked,
  onExpand,
}: {
  region: ParsedRegion
  drawing: ReturnType<typeof useGraphDrawing>
  asked: boolean
  onExpand: (haplotype: string) => void
}) {
  const { data, error, isLoading, failed } = drawing
  const drawn = data?.region ?? region
  const loc = `${drawn.chrom}:${drawn.start + 1}-${drawn.end}`
  const caption = data && foldCaption(data.foldedBelowBp)
  const lit =
    data && data.lit.length > 0
      ? `lit in the colours of their rows: the haplotypes of the rows of ${data.lit.map(l => l.haplotype).join(', ')}`
      : 'no row lit'
  const alt = [`Graph of ${loc}, ${lit}.`, caption].filter(Boolean).join(' ')
  const notes = [caption, data && !failed && isLoading && 'Redrawing…']
    .filter(Boolean)
    .join(' ')
  return !asked && !failed && !data ? null : (
    <figure
      className="ui-graph"
      aria-busy={isLoading}
    >
      {failed ? (
        <p className="ui-error">
          {error instanceof DOMException && error.name === 'TimeoutError'
            ? `The graph gave no answer in ${DEADLINE_MS / 1000} s.`
            : error instanceof Error && error.name === 'TooTangled'
              ? error.message
              : error instanceof Error && 'regionTooLarge' in error
                ? 'This stretch of the graph is too large to draw.'
                : 'The graph could not be cut here.'}
        </p>
      ) : data ? (
        <img
          src={data.image}
          alt={alt}
        />
      ) : (
        <p className="ui-hint">
          Cutting {bp(region.end - region.start)} of the graph…
        </p>
      )}
      {data && !failed && notes && (
        <figcaption className="ui-hint">{notes}</figcaption>
      )}
      {data && data.abridged.length > 0 && (
        <details className="ui-fold">
          <summary>
            {data.abridged.length === 1
              ? '1 haplotype is abridged here, drawn without the nodes of its runs off the reference'
              : `${data.abridged.length} haplotypes are abridged here, drawn without the nodes of their runs off the reference`}
          </summary>
          <p className="ui-hint">Click one to read its walk in full.</p>
          <p className="ui-actions">
            {data.abridged.map(w => (
              <button
                key={w.haplotype}
                type="button"
                className="ui-chip-btn"
                title="Read this walk in full"
                onClick={() => {
                  onExpand(w.haplotype)
                }}
              >
                {blockLabel(w)}
              </button>
            ))}
          </p>
        </details>
      )}
    </figure>
  )
}
