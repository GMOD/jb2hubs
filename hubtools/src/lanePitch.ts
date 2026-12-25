// MultiWaySyntenyDisplay's MIN_LANE_PITCH and its gene-name row (laneStack.ts):
// a track this tall per lane never scrolls. Its own subpath, with no imports, so a page's client island
// reads it without the rest of hubtools.
const LANE_PITCH = 22
const GENE_NAME_ROW = 12

// the display's key row (legend.ts KEY_LINE_PX), above the anchor lane
export const KEY_ROW = 14

/** px a multi-way display gives each lane, by whether its lanes name their
 * genes */
export const lanePitch = (geneNames: boolean) =>
  LANE_PITCH + (geneNames ? GENE_NAME_ROW : 0)
