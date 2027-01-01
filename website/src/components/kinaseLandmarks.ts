// The landmarks every protein kinase domain carries, found by motif: the
// glycine-rich loop (GxGxxG), the catalytic loop (HRD, YRD in the AGC kinases)
// and the activation segment from DFG to APE (Nolen, Taylor & Ghosh 2004).
// EGFR, ERBB2 and MET end theirs in ALE and ALK and BTK in PPE; RET's AIE and
// CK2's missing one stay unnamed rather than guessed.
export const KINASE_DOMAIN =
  /protein kinase|tyrosine-protein kinase|serine\/threonine-protein kinase/i

interface KinaseLandmark {
  name: string
  start: number
  end: number
}

export function kinaseLandmarks(
  sequence: string,
  start: number,
  end: number,
): KinaseLandmark[] {
  const domain = sequence.slice(start - 1, end)
  const at = (offset: number) => start + offset
  const landmarks: KinaseLandmark[] = []
  const gly = /G.G..G/.exec(domain.slice(0, 40))
  if (gly) {
    landmarks.push({
      name: 'glycine-rich loop, which closes over the ATP',
      start: at(gly.index),
      end: at(gly.index + 5),
    })
  }
  const motif = (re: RegExp, from: number, to: number) => {
    const m = re.exec(domain.slice(from, to))
    return m ? from + m.index : undefined
  }
  for (const hrd of domain.matchAll(/[HY][RYCLFNG]D/g)) {
    const from = hrd.index + 3
    const dfg = motif(/D[FLYW]G/, from, from + 30)
    if (dfg === undefined) {
      continue
    }
    landmarks.push({
      name: `catalytic loop (${hrd[0]})`,
      start: at(hrd.index),
      end: at(hrd.index + 7),
    })
    const ape = motif(/[ASPV][PL]E/, dfg + 15, dfg + 45)
    if (ape !== undefined) {
      const triplet = (i: number) => domain.slice(i, i + 3)
      landmarks.push({
        name: `activation segment (${triplet(dfg)}${at(dfg)}–${triplet(ape)}${at(ape)}), which switches the kinase on`,
        start: at(dfg),
        end: at(ape + 2),
      })
    }
    break
  }
  return landmarks
}
