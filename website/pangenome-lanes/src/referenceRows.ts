// How the rows that are read against the reference differ from the display's own

import Plugin from '@jbrowse/core/Plugin'
import { extendDisplayType } from '@jbrowse/core/pluggableElementTypes'
import { getSession } from '@jbrowse/core/util'

import { isLaneFrame, matchPx, nameLeft, scaleToFit } from './laneInView.ts'

import type { LanesQuery } from './lanesQuery.ts'
import type PluginManager from '@jbrowse/core/PluginManager'

export const referenceRowsPlugin = ({ changes = {}, against }: LanesQuery) =>
  class ReferenceRowsPlugin extends Plugin {
    name = 'ReferenceRowsPlugin'

    install(pluginManager: PluginManager) {
      extendDisplayType(pluginManager, 'MultiWaySyntenyDisplay', stateModel =>
        stateModel.views(self => {
          // the display's own, held before the one below takes its place
          const named = self.laneGeneLabels.bind(self)
          const decided = self.settledLaneDecisions.bind(self)
          return {
            // The display's badge has the assembly's name in the config, which
            // for a plant is an accession
            get againstAnchor() {
              return against
            },
            // The reference's line stands over every row. Its ticks have no
            // number, and ran into the names of the genes above them
            anchorTickXsAt() {
              return []
            },
            // Where a lane skips 10 kb or more of the reference the display opens
            // a hole in it, so that what follows stays under its own place there.
            // A skip then drew as a block, as wide at the lane as at the
            // reference, though the lane has no base there, and one under 10 kb
            // as a triangle. Without the hole each comes to a point: where the
            // lane's two sides meet. That says how the haplotype is laid out
            // against the reference and no more, as the key's "skips" does;
            // whether it lacks the sequence the graph cannot tell.
            //
            // A gap in the lane's assembly keeps its hole: its two sides were
            // never seen to meet
            get laneOpenings() {
              const { assemblyManager } = getSession(self)
              const gaps = new Map(
                Object.entries(changes).map(([lane, made]) => [
                  assemblyManager.get(lane)?.name ?? lane,
                  made.filter(c => c.gap),
                ]),
              )
              const indels = self.laneIndels
              return (...lane: Parameters<typeof indels.openings>) => {
                const unknown = gaps.get(lane[0]) ?? []
                return unknown.length === 0
                  ? []
                  : indels
                      .openings(...lane)
                      .filter(opening =>
                        indels
                          .changes(...lane)
                          .some(
                            ({ at, anchor }) =>
                              at === opening.at &&
                              unknown.some(
                                gap =>
                                  gap.start < anchor.end &&
                                  anchor.start < gap.end,
                              ),
                          ),
                      )
              }
            },
            // The display scales a lane in steps, and lets one run a tenth past
            // the page: at TPSAB1 a haplotype that matches 42 kb of the window
            // was drawn at a scale that holds 39, without TPSB2. Each lane is
            // drawn at the reference's scale, or where it is longer than that
            // holds, at the one it just fits in. A lane the page has placed keeps
            // its scale (`placeLanes`): a zoom is to take it as far as the
            // reference
            settledLaneDecisions(...asked: Parameters<typeof decided>) {
              const [{ frozen }] = asked
              return new Map(
                [...decided(...asked)].map(([lane, decision]) => [
                  lane,
                  decision && !frozen.has(lane)
                    ? {
                        ...decision,
                        rung: scaleToFit(
                          decision,
                          self.laneOpenings(
                            lane,
                            decision.refName,
                            decision.flipped,
                          ),
                          self.visibleBpSpan,
                        ),
                      }
                    : decision,
                ]),
              )
            },
            // The page covers what a lane has past its match (`laneEnds`), and
            // with it the start of the name of a gene that the match starts in
            laneGeneLabels(...asked: Parameters<typeof named>) {
              const { lanes } = asked[2]?.stack ?? self.laneStack
              const width = asked[2]?.width ?? self.canvasWidthPx
              const placed = named(...asked).flatMap(label => {
                const lane = lanes[label.row]
                const frame = lane && self.rowFrames.get(lane.assemblyName)
                const gene =
                  lane &&
                  self.laneGenes.held
                    .get(lane.assemblyName)
                    ?.genes.find(
                      ({ feature }) =>
                        `${lane.assemblyName}:${feature.id()}` === label.key,
                    )
                const px =
                  gene &&
                  lane.spanOf(
                    gene.feature.get('refName'),
                    gene.drawn.get('start'),
                    gene.drawn.get('end'),
                  )
                if (!px || !isLaneFrame(frame)) {
                  return [{ label, moved: false }]
                }
                const left = nameLeft(label, px, matchPx(frame, width))
                return left === undefined
                  ? []
                  : [{ label: { ...label, left }, moved: left !== label.left }]
              })
              // a name that was moved gives way to one it would run into
              return placed
                .filter(
                  ({ label, moved }) =>
                    !moved ||
                    placed.every(
                      ({ label: other }) =>
                        other === label ||
                        other.row !== label.row ||
                        other.left >= label.left + label.width ||
                        other.left + other.width <= label.left,
                    ),
                )
                .map(({ label }) => label)
            },
          }
        }),
      )
    }
  }
