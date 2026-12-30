// SPDX-License-Identifier: GPL-3.0-or-later
// Starts the layout worker, the one module that imports @jbrowse/bandage-core,
// which is GPL-3.0: the site as deployed is distributed under GPL terms, and
// its source is public.

import '../styles/pangenome.css'

import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import { DRAWING_DEADLINE_MS } from './pangenomeDeadlines.ts'
import {
  GRAPH_LAYOUTS,
  layoutClient,
  readGroupsOf,
} from './pangenomeGraphLayout.ts'
import {
  abridgedSummary,
  bp,
  graphCaption,
  readGroupsText,
} from './pangenomeProse.ts'
import { Superseded } from './pangenomeWorkerClient.ts'

import type { GraphLayout, GraphRequest } from './pangenomeGraphLayout.ts'
import type { ParsedRegion } from './pangenomeRegion.ts'

const draw = layoutClient(
  () =>
    new Worker(new URL('./pangenomeGraphLayout.worker.ts', import.meta.url), {
      type: 'module',
    }),
)

// A drawing of the window, kept on screen while the next one draws; `failed`
// is an error the page shows, not one a newer request superseded.
export function useGraphDrawing(request: GraphRequest | undefined) {
  const { data, error, isLoading } = useSWRImmutable(
    request ? ['pangenome-graph', request] : null,
    ([, r]) => draw(r, AbortSignal.timeout(DRAWING_DEADLINE_MS)),
    { ...LIVE_QUERY, keepPreviousData: true },
  )
  const failed = error && !isLoading && !(error instanceof Superseded)
  return { data, error, isLoading, failed }
}

// The window as Bandage draws it once every difference under the worker's
// threshold is folded into the reference, which the caption states: cut live
// from the graph's walks with every haplotype of the read, the ones that
// take one route drawn as one thread, and each lit row's haplotypes
// highlighted in its colour on every route they take. A walk the file abridged
// draws a placeholder for each of its runs off the reference: the lit
// haplotype's is read in full, and each other's on a click. It holds the
// graph's place while the first drawing loads, and a drawing that fails always
// says why.
export default function PangenomeGraph({
  region,
  drawing,
  layout,
  called,
  notReadWhole,
  rowsFloorBp,
  listed,
  mayBeLine,
  onLayout,
  onExpand,
}: {
  region: ParsedRegion
  drawing: ReturnType<typeof useGraphDrawing>
  layout: GraphLayout
  // the read's haplotypes with a call here, and those not read whole
  called: string[]
  notReadWhole: string[]
  // the size the rows split changes out from, where it is the walks'
  rowsFloorBp?: number
  // whether the window's changes are listed; where not, the graph counts no
  // haplotypes
  listed: boolean
  // whether the page draws nothing should this come out as a straight line, so
  // that it offers no layouts before it has
  mayBeLine: boolean
  onLayout: (layout: GraphLayout) => void
  onExpand: (haplotype: string) => void
}) {
  const { data, error, isLoading, failed } = drawing
  const drawn = data?.region ?? region
  const loc = `${drawn.chrom}:${drawn.start + 1}-${drawn.end}`
  const undecided = mayBeLine && !data && !failed
  const caption = data && graphCaption(data, { rowsFloorBp, listed })
  const lit =
    data && data.lit.length > 0
      ? `, lit in the colours of their rows: the haplotypes of the rows of ${data.lit.map(l => l.haplotype).join(', ')}`
      : ''
  const alt = [`Graph of ${loc}${lit}.`, caption].filter(Boolean).join(' ')
  const notes = [caption, data && !failed && isLoading && 'Redrawing…']
    .filter(Boolean)
    .join(' ')
  return (
    <figure
      className="ui-graph"
      aria-busy={isLoading}
    >
      {!undecided && (
        <p
          className="ui-actions ui-graph-layouts"
          role="group"
          aria-label="Graph layout"
        >
          {GRAPH_LAYOUTS.map(({ value, label, about }) => (
            <button
              key={value}
              type="button"
              className="ui-chip-btn"
              aria-pressed={value === layout}
              title={about}
              onClick={() => {
                onLayout(value)
              }}
            >
              {label}
            </button>
          ))}
        </p>
      )}
      {failed ? (
        <p className="ui-error">
          {error instanceof DOMException && error.name === 'TimeoutError'
            ? `The graph gave no answer in ${DRAWING_DEADLINE_MS / 1000} s.`
            : 'The graph failed to draw.'}
        </p>
      ) : data ? (
        <img
          src={data.image}
          alt={alt}
        />
      ) : (
        <p className="ui-hint ui-graph-pending">
          Cutting {bp(region.end - region.start)} of the graph…
        </p>
      )}
      {data && !failed && notes && (
        <figcaption className="ui-hint">{notes}</figcaption>
      )}
      {listed && data && data.abridged.length > 0 && (
        <details className="ui-fold">
          <summary
            title={readGroupsText(
              readGroupsOf(
                data.abridged.map(w => w.haplotype),
                called,
                notReadWhole,
              ),
            )}
          >
            {abridgedSummary(data.abridged.length)}
          </summary>
          <p className="ui-hint">
            Click a name to load that haplotype in full.
          </p>
          <p className="ui-actions">
            {data.abridged.map(w => (
              <button
                key={w.haplotype}
                type="button"
                className="ui-chip-btn"
                title="Load this haplotype in full"
                onClick={() => {
                  onExpand(w.haplotype)
                }}
              >
                {w.haplotype}
              </button>
            ))}
          </p>
        </details>
      )}
    </figure>
  )
}
