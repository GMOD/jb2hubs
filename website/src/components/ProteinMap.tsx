import '../styles/proteinBrowser.css'

import { useRef } from 'react'

import {
  type Focus,
  type ProteinRegion,
  residueFlag,
  residueRuns,
  sameFocus,
} from './proteinFeatures.ts'

import type { ResidueRange } from './proteinSession.ts'
import type { CSSProperties, ReactNode } from 'react'

// One protein, end to end: its InterPro domains and, in Advanced, the residues
// PDBe has seen touching each partner and ligand. Every block focuses the
// session on its range; a Pfam domain opens with its family's seed alignment.

// Each fill with the ink its label reads best in: white on the blue alone, whose
// contrast is 4.5; on the yellow white is 1.6.
const DARK_INK = '#16191d'
const PALETTE = [
  { background: '#4e79a7', color: '#fff' },
  ...[
    '#f28e2b',
    '#59a14f',
    '#e15759',
    '#76b7b2',
    '#edc948',
    '#b07aa1',
    '#ff9da7',
    '#9c755f',
    '#bab0ac',
  ].map(background => ({ background, color: DARK_INK })),
]

// Same accession, same color, in order of first appearance along the protein.
function colorsByAccession(regions: ProteinRegion[]) {
  const colors = new Map<string, (typeof PALETTE)[number]>()
  for (const r of regions) {
    const key = r.accession ?? r.name
    if (!colors.has(key)) {
      colors.set(key, PALETTE[colors.size % PALETTE.length]!)
    }
  }
  return colors
}

// Greedy lane packing: a region goes in the first lane whose last block ends
// before it starts, so overlapping entries (a kinase domain and the catalytic
// domain inside it) stack instead of hiding each other.
function packLanes<T extends { start: number; end: number }>(items: T[]) {
  const lanes: { end: number; items: T[] }[] = []
  for (const item of items.toSorted((a, b) => a.start - b.start)) {
    const lane = lanes.find(l => l.end < item.start)
    if (lane) {
      lane.end = item.end
      lane.items.push(item)
    } else {
      lanes.push({ end: item.end, items: [item] })
    }
  }
  return lanes.map(l => l.items)
}

// A block narrower than this share of the protein shows no label: at that
// width a label is an ellipsis, and the title carries the name.
const MIN_LABELLED = 0.05

// Ten labels at most: at 500 residues each, titin's 34,350 overlapped into a bar
function tickStep(length: number) {
  return length > 2000
    ? ([500, 1000, 2000, 5000].find(step => length / step <= 10) ?? 10_000)
    : length > 800
      ? 200
      : length > 300
        ? 100
        : 50
}

// Regions a service lists: InterPro's domains, and PDBe's partners and ligands,
// which are idle until the reader asks for them.
export type LaneState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; regions: ProteinRegion[] }

// A lane whose rows load when its name is clicked, with the wait or the
// failure written in the track.
function RequestLane({
  name,
  hint,
  busy,
  note,
  onClick,
}: {
  name: string
  hint: string
  busy?: boolean
  note?: ReactNode
  onClick: () => void
}) {
  return (
    <div className="pm-lane">
      <button
        type="button"
        className="pm-lane-name pm-lane-btn"
        title={hint}
        aria-busy={busy}
        onClick={onClick}
      >
        {name}…
      </button>
      <div className="pm-track">
        {note && (
          <span
            className="pm-track-note"
            role="status"
          >
            {note}
          </span>
        )}
      </div>
    </div>
  )
}

// What a request lane says and how its loaded rows read: one lane per partner
// or ligand site, its contact residues drawn as runs.
interface ContactKind {
  name: string
  hint: string
  none: string
  laneTitle: (r: ProteinRegion) => string
  blockTitle: (r: ProteinRegion) => string
}

const PARTNERS: ContactKind = {
  name: 'Partners',
  hint: 'The residues PDBe has seen touching each binding partner, in any PDB entry',
  none: 'no complex of this protein in PDBe',
  laneTitle: p =>
    `${p.name} (${p.accession}) · ${p.residues?.length ?? 0} interface residues in ${p.pdbIds?.length ?? 0} PDB entries`,
  blockTitle: p =>
    `Open the session on the ${p.name} interface (${p.start}–${p.end}), in ${p.pdbIds?.[0]?.toUpperCase() ?? 'a PDB entry'} with the partner`,
}

const LIGANDS: ContactKind = {
  name: 'Ligands',
  hint: 'The sites PDBe has seen small molecules bound at, crystallisation additives left out',
  none: 'no bound ligand of this protein in PDBe',
  laneTitle: l =>
    `${(l.ligands ?? [])
      .map(x => `${x.id} ${x.name.toLowerCase()}`)
      .slice(0, 5)
      .join(
        '; ',
      )}${(l.ligands?.length ?? 0) > 5 ? `; and ${l.ligands!.length - 5} more` : ''} · ${l.residues?.length ?? 0} contact residues`,
  blockTitle: l =>
    `Open the session on the ${l.name} site (${l.start}–${l.end}), in ${l.pdbIds?.[0]?.toUpperCase() ?? 'a PDB entry'} with it bound`,
}

// The rows a request lane loads, or the lane asking for them. Its name goes
// away with the rows, which would drop keyboard focus on the page, so the
// first row that appears after a click takes it, once, where nothing else has
// it by then: rows also appear when Advanced is ticked again. Rows that arrive
// for a chip's or a link's preset move nothing.
function ContactLanes({
  kind,
  state,
  onRequest,
  offer,
  isFocused,
  toggle,
  pct,
  width,
}: {
  kind: ContactKind
  state: LaneState
  onRequest: () => void
  // Advanced: the lane offers its rows and shows them all. Otherwise only the
  // row a chip or link focuses is drawn.
  offer: boolean
  isFocused: (r: ProteinRegion) => boolean
  toggle: (focus: Focus) => void
  pct: (residue: number) => string
  width: (start: number, end: number) => string
}) {
  const asked = useRef(false)
  if (state.status === 'idle' && !offer) {
    return null
  }
  if (state.status !== 'loaded') {
    return (
      <RequestLane
        name={kind.name}
        hint={
          state.status === 'error'
            ? 'PDBe did not answer; click to try again'
            : kind.hint
        }
        busy={state.status === 'loading'}
        note={
          state.status === 'loading' ? (
            'Reading PDBe…'
          ) : state.status === 'error' ? (
            <span className="pm-track-error">{state.message}</span>
          ) : undefined
        }
        onClick={() => {
          if (state.status !== 'loading') {
            asked.current = true
            onRequest()
          }
        }}
      />
    )
  }
  const rows = offer ? state.regions : state.regions.filter(isFocused)
  if (!offer && rows.length === 0) {
    return null
  }
  return rows.length === 0 ? (
    <div className="pm-lane">
      <span className="pm-lane-name">{kind.name}</span>
      <div className="pm-track">
        <span className="pm-track-note">{kind.none}</span>
      </div>
    </div>
  ) : (
    rows.map((r, i) => (
      <div
        className="pm-lane pm-lane-thin"
        key={`${r.accession}-${r.name}`}
      >
        <span
          className="pm-lane-name pm-partner"
          title={kind.laneTitle(r)}
        >
          {r.name}
        </span>
        <div className="pm-track">
          <button
            type="button"
            ref={
              i === 0
                ? el => {
                    if (
                      el &&
                      asked.current &&
                      document.activeElement === document.body
                    ) {
                      asked.current = false
                      el.focus()
                    }
                  }
                : undefined
            }
            className={isFocused(r) ? 'pm-interface selected' : 'pm-interface'}
            title={kind.blockTitle(r)}
            aria-label={kind.blockTitle(r)}
            aria-pressed={isFocused(r)}
            onClick={() => {
              toggle({ kind: 'region', region: r })
            }}
          >
            {residueRuns(r.residues ?? []).map(run => (
              <span
                key={run.start}
                className="pm-run"
                style={{
                  left: pct(run.start),
                  width: width(run.start, run.end),
                }}
              />
            ))}
          </button>
        </div>
      </div>
    ))
  )
}

// What the Domains lane says while it has none to draw. The rest of the map
// needs nothing from InterPro, so it is drawn beside this.
function domainsNote(state: LaneState, onRetry: () => void) {
  switch (state.status) {
    case 'loaded':
      return state.regions.length === 0
        ? 'InterPro annotates no domains on this protein'
        : undefined
    case 'error':
      return (
        <span title={state.message}>
          InterPro is not answering ·{' '}
          <button
            type="button"
            className="ui-linkbtn"
            onClick={onRetry}
          >
            Retry
          </button>
        </span>
      )
    default:
      return 'Reading InterPro…'
  }
}

export default function ProteinMap({
  length,
  domains,
  onRetryDomains,
  partners,
  onLoadPartners,
  ligands,
  onLoadLigands,
  offerContacts,
  focus,
  onFocus,
  shade,
}: {
  // residues in the canonical sequence
  length: number
  // InterPro's domains and repeats
  domains: LaneState
  onRetryDomains: () => void
  partners: LaneState
  onLoadPartners: () => void
  ligands: LaneState
  onLoadLigands: () => void
  offerContacts: boolean
  focus: Focus | undefined
  onFocus: (focus: Focus | undefined) => void
  // residues shaded on the ruler, and why: an edit at the focus removes them,
  // or they change shape between two structures
  shade?: { ranges: readonly ResidueRange[]; why: string }
}) {
  const regions = domains.status === 'loaded' ? domains.regions : []
  const colors = colorsByAccession(regions)
  const note = domainsNote(domains, onRetryDomains)
  const pct = (residue: number) => `${((residue - 1) / length) * 100}%`
  const width = (start: number, end: number) =>
    `${((end - start + 1) / length) * 100}%`
  const toggle = (next: Focus) => {
    onFocus(sameFocus(focus, next) ? undefined : next)
  }
  const isFocused = (region: ProteinRegion) =>
    sameFocus(focus, { kind: 'region', region })

  const block = (region: ProteinRegion, style: CSSProperties) => (
    <button
      type="button"
      key={`${region.accession}-${region.start}-${region.end}`}
      className={isFocused(region) ? 'pm-block selected' : 'pm-block'}
      style={style}
      title={`${region.name} · ${region.start}–${region.end}${region.pfam ? ` · ${region.pfam}` : ''} — open the session on this`}
      aria-label={`${region.name} · ${region.start}–${region.end}`}
      aria-pressed={isFocused(region)}
      onClick={() => {
        toggle({ kind: 'region', region })
      }}
    >
      {(region.end - region.start + 1) / length >= MIN_LABELLED && (
        <span>{region.name}</span>
      )}
    </button>
  )

  const step = tickStep(length)
  // the end tick names the length, so a regular tick close to it is dropped,
  // and so is one the focused residue's flag would cover
  const flagged = focus?.kind === 'residue' ? focus.position : undefined
  const ticks = Array.from(
    { length: Math.floor(length / step) },
    (_, i) => (i + 1) * step,
  ).filter(
    t =>
      t <= length - step / 2 &&
      (flagged === undefined ||
        t < flagged - step * 0.3 ||
        t > flagged + step * 0.6),
  )

  return (
    <div className="pm">
      <div className="pm-lanes">
        <div className="pm-lane pm-ruler">
          <span className="pm-lane-name">
            {focus?.kind === 'residue' ? 'Residue' : ''}
          </span>
          <div className="pm-track">
            {ticks.map(t => (
              <span
                key={t}
                className="pm-tick"
                style={{ left: pct(t) }}
              >
                {t}
              </span>
            ))}
            <span className="pm-tick pm-tick-end">{length} aa</span>
            {shade?.ranges.map(r => (
              <span
                key={r.start}
                className="pm-shade"
                style={{ left: pct(r.start), width: width(r.start, r.end) }}
                title={`residues ${r.start}–${r.end}, ${shade.why}`}
              />
            ))}
            {focus?.kind === 'residue' && (
              <>
                <span
                  className="pm-residue"
                  style={{ left: pct(focus.position) }}
                  title={`residue ${focus.position}`}
                />
                <span
                  className={`pm-residue-flag${focus.position > length * 0.85 ? ' pm-residue-flag-left' : ''}`}
                  style={{ left: pct(focus.position) }}
                >
                  {residueFlag(focus)}
                </span>
              </>
            )}
          </div>
        </div>

        {note ? (
          <div className="pm-lane">
            <span className="pm-lane-name">Domains</span>
            <div className="pm-track">
              <span
                className="pm-track-note"
                role="status"
              >
                {note}
              </span>
            </div>
          </div>
        ) : null}

        {packLanes(regions).map((lane, i) => (
          <div
            className="pm-lane"
            key={`domains-${i}`}
          >
            <span className="pm-lane-name">{i === 0 ? 'Domains' : ''}</span>
            <div className="pm-track">
              {lane.map(r =>
                block(r, {
                  left: pct(r.start),
                  width: width(r.start, r.end),
                  ...colors.get(r.accession ?? r.name),
                }),
              )}
            </div>
          </div>
        ))}

        <ContactLanes
          kind={PARTNERS}
          state={partners}
          onRequest={onLoadPartners}
          offer={offerContacts}
          isFocused={isFocused}
          toggle={toggle}
          pct={pct}
          width={width}
        />
        <ContactLanes
          kind={LIGANDS}
          state={ligands}
          onRequest={onLoadLigands}
          offer={offerContacts}
          isFocused={isFocused}
          toggle={toggle}
          pct={pct}
          width={width}
        />
      </div>
    </div>
  )
}
