import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { generateJBrowseConfigForAssemblyHub } from './generateJBrowseConfigForAssemblyHub.ts'

// The stanzas of GCA_049354715.1's hub.txt, 2026-12-27
const toga = (track: string, shortLabel: string, longLabel: string) => `
    track ${track}
    parent TOGAv2
    shortLabel ${shortLabel}
    longLabel ${longLabel}
    group genes
    type bigBed 12 +
    bigDataUrl contrib/TOGAv2/${track}.bb
`

function tracks(...stanzas: string[]) {
  const { tracks: made } = generateJBrowseConfigForAssemblyHub({
    trackDbUrl: 'https://example.com/hub.txt',
    hubFileText: `hub h
shortLabel h
longLabel h
useOneFile on
email a@example.com

genome GCA_1.1
trackDb trackDb.txt
organism x
description x
twoBitPath x.2bit
chromSizes x.txt

track TOGAv2
shortLabel TOGA V2
longLabel TOGA 2.0 annotations, multiple reference
group genes
type bigBed 12 +
superTrack on
${stanzas.join('')}`,
  })
  return made.map(t => ({ name: t.name, description: t.description }))
}

const ZEBRAFINCH = [
  'TOGA2 zebrafinch annotations',
  'TOGA 2.0 annotations using zebrafinch taeGut5 as reference',
] as const

describe('withCorrectLabels', () => {
  it("names a mammal's TOGA2 tracks after the reference each was made from", () => {
    assert.deepEqual(
      tracks(
        toga('HLTOGAannotvsHg38v2', ...ZEBRAFINCH),
        toga('HLTOGAannotvsHLeleMaxInd3Av2', ...ZEBRAFINCH),
      ),
      [
        {
          name: 'TOGA V2 - TOGA2 human annotations',
          description: 'TOGA 2.0 annotations using human hg38 as reference',
        },
        {
          name: 'TOGA V2 - TOGA2 elephant annotations',
          description:
            'TOGA 2.0 annotations using elephant HLeleMaxInd3A as reference',
        },
      ],
    )
  })

  it("leaves the birds' own label, and any label UCSC changes", () => {
    const own = ['TOGA2 mouse genes', 'TOGA2 from mouse mm39'] as const
    assert.deepEqual(
      tracks(
        toga('HLTOGAannotvsHLtaeGut5v2', ...ZEBRAFINCH),
        toga('HLTOGAannotvsMm10v2', ...own),
      ).map(t => [t.name, t.description]),
      [
        [`TOGA V2 - ${ZEBRAFINCH[0]}`, ZEBRAFINCH[1]],
        [`TOGA V2 - ${own[0]}`, own[1]],
      ],
    )
  })
})
