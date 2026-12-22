// The widest window drawn at segment level, and the widest the callset opens
// on. Past it a graph is one unreadable thread, and the 464-haplotype callset
// (~200 bytes/bp of VCF text over these loci) is behind "too much data". The
// HPRC tutorial's cuts run 70–130 kb. Every human window fits; a wider one
// draws from the coarse tier.
export const MAX_DETAIL_WINDOW_BP = 150_000

export const isWide = (region: { start: number; end: number }) =>
  region.end - region.start > MAX_DETAIL_WINDOW_BP

// The widest window JBrowse's graph track still draws in full: HPRC's config
// cuts the coarse tier past 1,000 bp per pixel, and a wide screen gives the
// track about 2,000 pixels
export const MAX_FULL_GRAPH_BP = 2_000_000

// What a wide window says in place of a map
export const WIDE_WINDOW_NOTE = `A window over ${MAX_DETAIL_WINDOW_BP / 1000} kb opens in JBrowse only. Narrow it to map its forms here.`
