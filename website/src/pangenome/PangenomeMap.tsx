import '../styles/pangenome.css'

import { useLayoutEffect, useRef, useState } from 'react'

import {
  MIN_LABELLED,
  NAME_AFTER_UNTIL,
  geneReach,
  packRows,
  placed,
  placement,
  rulerTicks,
  scale,
  spanStyle,
} from './pangenomeMapLayout.ts'
import { drawsAsTick, legendItems, markLook } from './pangenomeMapLooks.ts'
import { changeKey, notAligned } from './pangenomePanels.ts'
import { referenceRowLabel, unitsTied } from './pangenomeProse.ts'

import type { Drawn } from './pangenomeGraphLayout.ts'
import type { FormMark } from './pangenomeMarks.ts'
import type { PanelRow, StructuralPanel } from './pangenomePanels.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'

export function Ruler({
  region,
  trackPx,
}: {
  region: ParsedRegion
  trackPx: number
}) {
  const x = scale(region)
  const { ticks, digits } = rulerTicks(region, trackPx)
  return (
    <div className="ui-lane ui-ruler">
      <span className="ui-lane-name" />
      <div className="ui-track">
        {ticks.map(pos => (
          <span
            key={pos}
            className="ui-tick"
            style={{ left: `${100 * x(pos)}%` }}
          >
            {(pos / 1e6).toFixed(digits)}
          </span>
        ))}
        <span className="ui-tick ui-tick-end">{region.chrom} Mb</span>
      </div>
    </div>
  )
}

export function GeneLanes({
  region,
  genes,
  named,
}: {
  region: ParsedRegion
  genes: WindowGene[]
  named: ReadonlySet<string>
}) {
  const x = scale(region)
  return packRows(genes, geneReach(region, named)).map((row, i) => (
    <div
      key={row.map(g => g.symbol).join(' ')}
      className="ui-lane ui-lane-thin"
    >
      <span className="ui-lane-name">{i === 0 ? 'Genes' : ''}</span>
      <div className="ui-track">
        {row.map(g => (
          <span
            key={g.symbol}
            className={`ui-gene${named.has(g.symbol) ? ' named' : ''}`}
            style={spanStyle(placed(region, g.start, g.end))}
            title={g.symbol}
          >
            {x(g.end) - x(g.start) >= MIN_LABELLED ? g.symbol : ''}
          </span>
        ))}
        {row
          .filter(
            g => named.has(g.symbol) && x(g.end) - x(g.start) < MIN_LABELLED,
          )
          .map(g => (
            <span
              key={`${g.symbol} label`}
              className="ui-gene-label"
              style={
                x(g.end) < NAME_AFTER_UNTIL
                  ? { left: `${100 * x(g.end)}%` }
                  : { right: `${100 * (1 - x(g.start))}%` }
              }
            >
              {g.symbol}
            </span>
          ))}
      </div>
    </div>
  ))
}

export function Legend({
  drawn,
  hint,
}: {
  drawn: ReadonlySet<string>
  hint?: string
}) {
  return (
    <ul className="ui-legend">
      {legendItems(drawn).map(({ says, looks }) => (
        <li key={says}>
          {looks.map(look => (
            <span
              key={look}
              className={`ui-mark ${look}`}
            />
          ))}
          {says}
        </li>
      ))}
      {hint && <li className="ui-legend-hint">{hint}</li>}
    </ul>
  )
}

const markTitle = (m: FormMark, title: string | undefined) =>
  m.kind === 'uncalled' ? 'Unknown here' : title

function FormRow({
  row,
  label,
  region,
  trackPx,
  shade,
  carried,
  lit,
  swatch,
  focused,
  onHover,
  onFocus,
}: {
  row: PanelRow
  label: string
  region: ParsedRegion
  trackPx: number
  shade: WindowGene[]
  carried: ReadonlySet<string>
  lit?: string
  swatch?: Drawn['lit'][number]
  focused: boolean
  onHover: (key?: string) => void
  onFocus?: () => void
}) {
  const unaligned = notAligned(row.marks)
  const about = [
    !row.label || label === row.structure
      ? label
      : `${label}: ${row.structure}`,
    `${row.haplotype} among them`,
  ].join(', ')
  const body = (
    <>
      <span
        className="ui-lane-name"
        title={about}
      >
        {swatch && (
          <span
            className="ui-swatch"
            style={{ background: swatch.swatch }}
            data-haplotypes={swatch.haplotypes.join(' ')}
          />
        )}
        {unitsTied(label)}
      </span>
      <span className="ui-track">
        {shade.map(g => (
          <span
            key={g.symbol}
            className="ui-shade"
            style={spanStyle(placed(region, g.start, g.end))}
          />
        ))}
        {row.marks.map((m, i) => {
          const key = changeKey(m)
          const p = placement(m, region)
          const tick = drawsAsTick(m, region, trackPx)
          return (
            <span
              key={i}
              className={`ui-mark ${markLook(m, tick)}${p.clipLeft ? ' clip-left' : ''}${p.clipRight ? ' clip-right' : ''}${lit === key ? ' lit' : ''}`}
              style={spanStyle(
                tick ? { left: p.left + p.width / 2, width: 0 } : p,
              )}
              title={markTitle(m, row.titles[i])}
              onMouseEnter={() => {
                onHover(carried.has(key) ? key : undefined)
              }}
              onMouseLeave={() => {
                onHover(undefined)
              }}
            />
          )
        })}
      </span>
    </>
  )
  return onFocus ? (
    <button
      type="button"
      className="ui-lane ui-lane-btn ui-form-row"
      aria-pressed={focused}
      aria-disabled={unaligned}
      aria-label={about}
      onClick={unaligned ? undefined : onFocus}
    >
      {body}
    </button>
  ) : (
    <div className="ui-lane ui-form-row">{body}</div>
  )
}

// the map's width on a laptop, until the ruler's track is measured
const TRACK_PX_GUESS = 800

// The width of the tracks under a ruler, which `lanes` holds
export function useTrackPx() {
  const lanes = useRef<HTMLDivElement>(null)
  const [trackPx, setTrackPx] = useState(TRACK_PX_GUESS)
  useLayoutEffect(() => {
    const track = lanes.current?.querySelector('.ui-ruler .ui-track')
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setTrackPx(entry.contentRect.width)
      }
    })
    if (track) {
      observer.observe(track)
    }
    return () => {
      observer.disconnect()
    }
  }, [])
  return { lanes, trackPx }
}

// The reference's structure, then one row per group of structural forms, under
// a ruler and the window's genes, and a row the graph lights in its thread's
// colour.
// Given `onFocus`, a row `focusable` names is a button: the focused one is what
// the launch opens on. Hovering a change lights it in every row that carries
// it.
export default function PangenomeMap({
  region,
  genes,
  named,
  referenceLabel,
  panel,
  focus,
  swatches,
  hint,
  focusable,
  onFocus,
}: {
  region: ParsedRegion
  genes: WindowGene[]
  named: string[]
  referenceLabel: string
  panel: StructuralPanel
  focus?: string
  swatches: Drawn['lit']
  hint?: string
  focusable: (row: PanelRow) => boolean
  onFocus?: (haplotype?: string) => void
}) {
  const [lit, setLit] = useState<string>()
  const { lanes, trackPx } = useTrackPx()
  const namedSet = new Set(named)
  const shade = genes.filter(g => namedSet.has(g.symbol))
  const carried = new Set(panel.changes.map(c => changeKey(c.mark)))
  const { rows } = panel
  // a row with no call at any place it is told apart at is not to be clicked
  const pickable = rows.some(r => focusable(r) && !notAligned(r.marks))
  return (
    <>
      <div
        ref={lanes}
        className={`ui-lanes${lit ? ' has-lit' : ''}`}
      >
        <Ruler
          region={region}
          trackPx={trackPx}
        />
        {genes.length > 0 && (
          <GeneLanes
            region={region}
            genes={genes}
            named={namedSet}
          />
        )}
        {rows.map(row => {
          const { haplotype } = row
          return (
            <FormRow
              key={haplotype}
              row={row}
              label={row.label || referenceRowLabel(panel, referenceLabel)}
              region={region}
              trackPx={trackPx}
              shade={shade}
              carried={carried}
              lit={lit}
              swatch={swatches.find(s => s.haplotype === haplotype)}
              focused={focus === haplotype}
              onHover={setLit}
              onFocus={
                onFocus && focusable(row)
                  ? () => {
                      onFocus(focus === haplotype ? undefined : haplotype)
                    }
                  : undefined
              }
            />
          )
        })}
      </div>
      <Legend
        drawn={
          new Set(
            rows.flatMap(r =>
              r.marks.map(m => markLook(m, drawsAsTick(m, region, trackPx))),
            ),
          )
        }
        hint={pickable ? hint : undefined}
      />
    </>
  )
}
