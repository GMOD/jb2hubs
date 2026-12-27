import assert from 'node:assert/strict'
import { it } from 'node:test'

import { droppedSpelling } from './droppedSpellings.mjs'

// As main writes them, 2026-12-27
it('reads each line main logs for a setting it drops', () => {
  for (const line of [
    'BigBedAdapter "x" does not declare fooBar: loading without it',
    'LinearBasicDisplay ignored unknown key(s): colour',
    'LinearGenomeView did not apply tracksX: no config slot takes it',
    'DotplotView nests its settings under "init", which is deprecated: write every setting directly on the view object.',
    'Track "hg38-x": display setting "colour" is not a slot on any display of a FeatureTrack',
    'Dropping display of unknown type "OldDisplay" from track "hg38-x": no registered display type has that name',
  ]) {
    assert.equal(droppedSpelling(line), line)
  }
})

it('accepts the init v4.3.0 needs, and any other warning', () => {
  for (const line of [
    'LinearGenomeView nests its settings under "init", which is deprecated: write every setting directly on the view object.',
    'Assembly hg38 already exists',
  ]) {
    assert.equal(droppedSpelling(line), undefined)
  }
})
