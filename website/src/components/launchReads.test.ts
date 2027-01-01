import assert from 'node:assert'
import { test } from 'node:test'

import {
  contactReads,
  focusedResidue,
  launchFocus,
  launchWaits,
} from './launchReads.ts'

import type { Focus } from './focus.ts'
import type { ProteinRegion } from './proteinRegions.ts'

const idle = {
  regions: false,
  entryCount: false,
  partners: false,
  ligands: false,
  entries: false,
}
const residue: Focus = { kind: 'residue', position: 248 }
const waits = (over: Partial<Parameters<typeof launchWaits>[0]>) =>
  launchWaits({
    focus: residue,
    residueEntry: undefined,
    structureNamed: false,
    forResidue: false,
    interproLate: false,
    reading: idle,
    ...over,
  })

// On 2026-12-31 InterPro timed out at 30 s, and Open was off for all of it.
test('a residue waits for InterPro, and no longer once it is late', () => {
  const reading = { ...idle, regions: true }
  assert.equal(waits({ reading }).open, true)
  assert.deepEqual(waits({ reading, interproLate: true }), {
    family: false,
    contacts: false,
    open: false,
  })
})

test('a domain the link names is waited for to the end, as it is the focus', () => {
  const reading = { ...idle, regions: true }
  for (const preset of [{ pfam: 'PF00008' }, { interpro: 'IPR006212' }]) {
    assert.equal(
      waits({ preset, focus: undefined, reading, interproLate: true }).open,
      true,
    )
  }
  // and one the reader has since cleared is not
  assert.equal(
    waits({
      preset: { pfam: 'PF00008' },
      picked: null,
      focus: undefined,
      reading,
    }).open,
    false,
  )
})

test('nothing in focus waits for nothing, whatever is being read', () => {
  const reading = {
    regions: true,
    entryCount: false,
    partners: true,
    ligands: true,
    entries: true,
  }
  assert.equal(waits({ focus: undefined, reading }).open, false)
})

test('a residue waits for the entry that shows it, unless the structure is named', () => {
  const reading = { ...idle, partners: true }
  assert.equal(waits({ forResidue: true, reading }).open, true)
  assert.equal(
    waits({ forResidue: true, reading, structureNamed: true }).open,
    false,
  )
  const ordering = { ...idle, entries: true }
  assert.equal(waits({ residueEntry: '3kmd', reading: ordering }).open, true)
  assert.equal(waits({ reading: ordering }).open, false)
})

test('a partner or a ligand waits for its list and for the order of its entries', () => {
  for (const [preset, list] of [
    [{ partner: 'P69905' }, 'partners'],
    [{ ligand: 'ZN' }, 'ligands'],
  ] as const) {
    for (const read of [list, 'entries']) {
      assert.equal(
        waits({
          preset,
          focus: undefined,
          reading: { ...idle, [read]: true },
        }).open,
        true,
      )
    }
  }
})

test('PDBe lists are read unasked only for a residue on a protein in few entries', () => {
  assert.deepEqual(contactReads(undefined, 248, 321), {
    forResidue: true,
    partners: true,
    ligands: true,
  })
  assert.deepEqual(contactReads(undefined, 501, 2268), {
    forResidue: false,
    partners: false,
    ligands: false,
  })
  assert.equal(contactReads(undefined, 248, undefined).partners, false)
  assert.equal(contactReads({ partner: 'DNA' }, undefined, 9).partners, true)
})

test("a pick or a clear replaces the preset, and a preset's problem drops it", () => {
  const preset = { residue: 900 }
  const lists = { regions: undefined, partners: undefined, ligands: undefined }
  assert.equal(focusedResidue({ preset }), 900)
  assert.equal(focusedResidue({ preset, problem: 'past the end' }), undefined)
  assert.equal(focusedResidue({ preset, picked: null }), undefined)
  assert.equal(focusedResidue({ preset, picked: residue }), 248)
  assert.equal(
    launchFocus({ preset, problem: 'past the end', ...lists }).focus,
    undefined,
  )
  assert.deepEqual(
    launchFocus({ preset, picked: residue, ...lists }).focus,
    residue,
  )
})

test('a residue opens with the family it lies in and the entry it is seen in', () => {
  const region: ProteinRegion = {
    kind: 'domain',
    name: 'p53, DNA-binding domain',
    start: 94,
    end: 292,
    accession: 'IPR011615',
    pfam: 'PF00870',
  }
  const dna: ProteinRegion = {
    kind: 'interface',
    name: 'DNA',
    accession: 'DNA',
    start: 241,
    end: 283,
    residues: [248],
    entryAt: new Map([[248, '2ac0']]),
  }
  const opened = launchFocus({
    preset: { residue: 248 },
    regions: [region],
    partners: [dna],
    ligands: [],
  })
  assert.equal(opened.family, region)
  assert.equal(opened.residueEntry, '2ac0')
})
