import '../styles/pangenome.css'

import { useMemo } from 'react'

import { GeneLanes, Legend, Ruler, useTrackPx } from './PangenomeMap.tsx'
import {
  STRIP_PX,
  barHint,
  barsOf,
  countedText,
  kindsSeen,
  namedBars,
} from './pangenomeDiffersLayout.ts'
import { placed, spanStyle } from './pangenomeMapLayout.ts'

import type { Differs, DiffersStrip } from './pangenomeDiffers.ts'
import type { Bar } from './pangenomeDiffersLayout.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { ParsedRegion, WindowGene } from './pangenomeRegion.ts'

// Each kind in the colour the rows give it, back to front
const LOOK = [
  ['unknown', 'uncalled'],
  ['small', 'small'],
  ['inversion', 'inversion'],
  ['skips', 'deletion'],
  ['adds', 'insertion'],
] as const satisfies [Differs, string][]

const outline = (bars: Bar[]) =>
  bars
    .map(
      ({ x, width, from, to }) =>
        `M${x} ${STRIP_PX - to}h${width}v${to - from}h-${width}z`,
    )
    .join('')

// Under a ruler and the genes, one strip for all the haplotypes: at each place,
// how many differ from the reference, up to all of those aligned in the window. A
// known allele under 50 bp has its bar dark, with its name and how
// many have it
export default function PangenomeDiffers({
  region,
  genes,
  named,
  referenceLabel,
  panelHaplotypes,
  strip,
  alleles,
}: {
  region: ParsedRegion
  genes: WindowGene[]
  named: string[]
  referenceLabel: string
  // all that the dataset has, more than the strip counts where some are not
  // aligned
  panelHaplotypes: number
  strip: DiffersStrip
  alleles: readonly KnownAllele[]
}) {
  const { lanes, trackPx } = useTrackPx()
  const width = Math.max(1, Math.round(trackPx))
  const bars = useMemo(
    () => barsOf(strip, region, width),
    [strip, region, width],
  )
  const names = namedBars(strip, alleles, region, width)
  const namedGenes = new Set(named)
  const seen = kindsSeen(bars)
  return (
    <>
      <div
        ref={lanes}
        className="ui-lanes"
      >
        <Ruler
          region={region}
          trackPx={trackPx}
        />
        {genes.length > 0 && (
          <GeneLanes
            region={region}
            genes={genes}
            named={namedGenes}
          />
        )}
        <div className="ui-lane ui-differs">
          <span className="ui-lane-name">
            Haplotypes that differ from {referenceLabel}
          </span>
          <span
            className="ui-differs-axis"
            aria-hidden="true"
          >
            <span>{countedText(strip.haplotypes, panelHaplotypes)}</span>
            <span>none</span>
          </span>
          <div
            className="ui-track"
            style={{ height: STRIP_PX }}
          >
            {genes
              .filter(g => namedGenes.has(g.symbol))
              .map(g => (
                <span
                  key={g.symbol}
                  className="ui-shade"
                  style={spanStyle(placed(region, g.start, g.end))}
                />
              ))}
            <svg
              viewBox={`0 0 ${width} ${STRIP_PX}`}
              preserveAspectRatio="none"
              shapeRendering="crispEdges"
              aria-hidden="true"
            >
              {LOOK.filter(([kind]) => bars[kind].length > 0).map(
                ([kind, look]) => (
                  <path
                    key={kind}
                    className={look}
                    d={outline(bars[kind])}
                  />
                ),
              )}
              {names.map(n => (
                <path
                  key={n.id}
                  className="named"
                  d={outline([
                    n.bar,
                    ...(n.stemFrom === undefined
                      ? []
                      : [
                          {
                            x: n.bar.x + Math.floor(n.bar.width / 2),
                            width: 1,
                            from: n.stemFrom,
                            to: n.bottom + 3,
                          },
                        ]),
                  ])}
                />
              ))}
            </svg>
            {names.map(n => (
              <span
                key={n.id}
                className="ui-differs-name"
                style={{
                  ...(n.right === undefined
                    ? { left: n.left }
                    : { right: width - n.right }),
                  bottom: n.bottom,
                }}
              >
                {n.text}
              </span>
            ))}
          </div>
        </div>
      </div>
      <Legend
        drawn={
          new Set(
            LOOK.filter(([kind]) => seen.includes(kind)).map(
              ([, look]) => look,
            ),
          )
        }
        hint={barHint(region, width)}
      />
    </>
  )
}
