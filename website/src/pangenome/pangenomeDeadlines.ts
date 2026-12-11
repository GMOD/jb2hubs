// How long the page waits on a walk read before it says the read took too long:
// MHC class II takes 10–17 s on a laptop, and a phone is slower.
export const WALK_FORMS_DEADLINE_MS = 18_000

export const PATIENT_WALK_FORMS_DEADLINE_MS = 120_000

export const ANSWER_DEADLINE_MS = WALK_FORMS_DEADLINE_MS + 7_000
export const PATIENT_ANSWER_DEADLINE_MS = PATIENT_WALK_FORMS_DEADLINE_MS + 7_000
