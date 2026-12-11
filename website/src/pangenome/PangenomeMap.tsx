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
import {
  leftOutRowName,
  leftOutTitle,
  percent,
  referenceRowLabel,
} from './pangenomeProse.ts'

import type { Drawn } from './pangenomeGraphLayout.ts'
import type { FormMark } from './pangenomeMarks.ts'
import type { PanelRow, StructuralPanel } from './pangenomePanels.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'

function Ruler({ region }: { region: ParsedRegion }) {
  const x = scale(region)
  const { ticks, digits } = rulerTicks(region)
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
      <span className="ui-lane-count" />
      <span className="ui-lane-share" />
    </div>
  )
}

function GeneLanes({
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
      <span className="ui-lane-count" />
      <span className="ui-lane-share" />
    </div>
  ))
}

function Legend({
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

const STATE_TITLES = {
  uncalled: 'No call here',
  bypassed: 'On another route through a larger variant',
  rarer: 'Another change here that this row does not name',
}

const markTitle = (m: FormMark, title: string | undefined) =>
  m.kind === 'uncalled' || m.kind === 'bypassed' || m.kind === 'rarer'
    ? STATE_TITLES[m.kind]
    : title

function FormRow({
  row,
  label,
  region,
  trackPx,
  shade,
  panel,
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
  panel: StructuralPanel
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
    `${row.shares} of ${panel.placed} haplotypes`,
    ...(row.haplotype ? [`${row.haplotype} among them`] : []),
    ...(row.forms > 1
      ? [`${row.forms} versions grouped here, differing by smaller changes`]
      : []),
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
        {label}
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
      <span className="ui-lane-count">{row.shares}</span>
      <span className="ui-lane-share">{percent(row.shares, panel.placed)}</span>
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

function CountRow({
  name,
  count,
  share,
  title,
}: {
  name: string
  count?: number
  share?: string
  title?: string
}) {
  return (
    <div
      className="ui-lane ui-lane-rest"
      title={title}
    >
      <span className="ui-lane-name">{name}</span>
      <span className="ui-track" />
      <span className="ui-lane-count">{count}</span>
      <span className="ui-lane-share">{share}</span>
    </div>
  )
}

function CountHead() {
  return (
    <div className="ui-lane ui-lane-head">
      <span className="ui-lane-name" />
      <span className="ui-track" />
      <span className="ui-lane-count">
        <span>haplotypes</span>
      </span>
      <span className="ui-lane-share" />
    </div>
  )
}

// the map's width on a laptop, until the ruler's track is measured
const TRACK_PX_GUESS = 800

// The reference's structure, then one row per group of structural forms, under
// a ruler and the window's genes, each with its count and share of the
// haplotypes placed here, and a row the graph lights in its thread's colour.
// Given `onFocus`, a row `focusable` names is a button: the focused one is what
// the launch opens on. Hovering a change lights it in every row that carries
// it, with how many haplotypes do.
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
  const namedSet = new Set(named)
  const shade = genes.filter(g => namedSet.has(g.symbol))
  const carried = new Set(panel.changes.map(c => changeKey(c.mark)))
  const { rows, placed: aligned, unplaced, pastEdge, leftOut } = panel
  const uncalled = unplaced - pastEdge
  const total = aligned + uncalled
  const shown = rows.reduce((n, r) => n + r.shares, 0) + leftOut + pastEdge
  return (
    <>
      <div
        ref={lanes}
        className={`ui-lanes${lit ? ' has-lit' : ''}`}
      >
        <Ruler region={region} />
        {genes.length > 0 && (
          <GeneLanes
            region={region}
            genes={genes}
            named={namedSet}
          />
        )}
        <CountHead />
        {rows.map(row => {
          const { haplotype } = row
          return (
            <FormRow
              key={haplotype ?? ''}
              row={row}
              label={row.label || referenceRowLabel(panel, referenceLabel)}
              region={region}
              trackPx={trackPx}
              shade={shade}
              panel={panel}
              carried={carried}
              lit={lit}
              swatch={swatches.find(s => s.haplotype === haplotype)}
              focused={haplotype !== undefined && focus === haplotype}
              onHover={setLit}
              onFocus={
                onFocus && haplotype && focusable(row)
                  ? () => {
                      onFocus(focus === haplotype ? undefined : haplotype)
                    }
                  : undefined
              }
            />
          )
        })}
        {aligned > shown && (
          <CountRow
            name="in no row above"
            count={aligned - shown}
            share={percent(aligned - shown, aligned)}
          />
        )}
        {leftOut > 0 && (
          <CountRow
            name={leftOutRowName(panel.leftOutWhy, panel.floorBp ?? 0)}
            count={leftOut}
            share={percent(leftOut, aligned)}
            title={leftOutTitle(panel)}
          />
        )}
        {unplaced * 100 >= total && uncalled > 0 && (
          <CountRow
            name={`${uncalled} with no call here`}
            title={`No call for ${uncalled} of ${total} haplotypes in this window; shares are of the other ${aligned}`}
          />
        )}
        {pastEdge > 0 && (
          <CountRow
            name="not read whole here"
            count={pastEdge}
            share={percent(pastEdge, aligned)}
            title={`${pastEdge} of ${total} haplotypes have a change reaching beyond the window's edge that was not read whole`}
          />
        )}
      </div>
      <Legend
        drawn={
          new Set(
            rows.flatMap(r =>
              r.marks.map(m => markLook(m, drawsAsTick(m, region, trackPx))),
            ),
          )
        }
        hint={hint}
      />
    </>
  )
}
