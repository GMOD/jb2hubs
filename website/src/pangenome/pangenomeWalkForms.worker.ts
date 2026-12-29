// Reads a window's structural forms off the walk file away from the page's
// main thread, where at MHC class II the read cost 13 s of CPU. The page keeps
// two across questions, one for the haplotypes' paths and one for the walk file,
// so each file's index is read once. It terminates one on an abort or a deadline,
// and the walk file's where the paths have the rows.

import { readWalkForms } from './pangenomeWalkForms.ts'
import { serve } from './pangenomeWorkerClient.ts'

import type { StructuralFormsResult } from './pangenomeSvStates.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'
import type { WalkFormsRequest } from './pangenomeWalkFormsClient.ts'

serve<WalkFormsRequest, StructuralFormsResult | undefined, WalkFormsProgress>(
  (request, report) => readWalkForms(request, undefined, report),
)
