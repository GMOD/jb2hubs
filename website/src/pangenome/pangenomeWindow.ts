// The widest window drawn at segment level, and the widest the callset opens
// on. Past it a graph is one unreadable thread, and the 464-haplotype callset
// (~200 bytes/bp of VCF text over these loci) is behind "too much data". The
// HPRC tutorial's cuts run 70–130 kb. Every human window fits.
export const MAX_DETAIL_WINDOW_BP = 150_000

// Rows in a window under this width tell changes from 50 bp up apart, and from
// 1 kb up in a wider one (gfa-tabix's `autoFloor`)
export const SMALL_CHANGES_BELOW_BP = 25_000

export const showsSmallChanges = (region: { start: number; end: number }) =>
  region.end - region.start < SMALL_CHANGES_BELOW_BP

export const isWide = (region: { start: number; end: number }) =>
  region.end - region.start > MAX_DETAIL_WINDOW_BP

// The widest window the page itself reads, as wide as 98.6% of human coding
// genes with their flanks: ESR1's 493 kb read in 6.6 s on a busy laptop
// (2026-12-28). JBrowse still draws one over MAX_DETAIL_WINDOW_BP from the
// coarse tier, without the callset
export const MAX_READ_BP = 500_000

export const isUnread = (region: { start: number; end: number }) =>
  region.end - region.start > MAX_READ_BP

// The widest window JBrowse's graph track still draws in full: HPRC's config
// cuts the coarse tier past 1,000 bp per pixel, and a wide screen gives the
// track about 2,000 pixels
export const MAX_FULL_GRAPH_BP = 2_000_000

// What a wide window says in place of a map
export const WIDE_WINDOW_NOTE = `A window over ${MAX_READ_BP / 1000} kb opens in JBrowse only. Narrow it to map its forms here.`
