// How long the page waits for a worker or a frame before it says that none
// answered, so a stalled one ends. A slow one isn't stopped: each wait is about
// three times what HLA-DRB1, the slowest window we list, takes on a laptop with
// other work on every core (rows 25-45 s, its graph 21 s, its lanes 6 s).
export const WALK_FORMS_DEADLINE_MS = 120_000
export const DRAWING_DEADLINE_MS = 60_000

// How long a request for the haplotypes' paths may take before the graph is
// drawn from the walk file, which the rows have mostly fetched by then. The
// longest is about 1.5 MB
export const PATHS_REQUEST_MS = 10_000

// The gene lookup comes before the read, and past this the page has no answer at
// all, not even the link to JBrowse
export const ANSWER_DEADLINE_MS = WALK_FORMS_DEADLINE_MS + 30_000

// A read that has run this long says that it is slow and can be stopped.
export const SLOW_READ_S = 10
