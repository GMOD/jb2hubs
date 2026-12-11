// How long the page waits on a walk read before it says the read took too long:
// MHC class II takes 10–17 s on a laptop, and a phone is slower.
export const WALK_FORMS_DEADLINE_MS = 18_000

// What a reader who chose to wait on a slow read gets.
export const PATIENT_WALK_FORMS_DEADLINE_MS = 120_000

// The box's own deadline on a whole answer: a gene lookup answers in about a
// second, the walk read gives up at its own, and past this the button would
// say "Reading…" for as long as any stalls.
export const ANSWER_DEADLINE_MS = WALK_FORMS_DEADLINE_MS + 7_000
export const PATIENT_ANSWER_DEADLINE_MS = PATIENT_WALK_FORMS_DEADLINE_MS + 7_000
