#!/usr/bin/env node
//
// Saves InterPro's domains for the protein browser's first example genes, which
// the page then shows without asking InterPro (fetchInterProRegions). One
// protein at a time, and a protein InterPro does not answer for keeps what was
// saved before. Run it when the examples change, or to take in a new InterPro
// release:
//
//   pnpm save-example-domains [P04637 ...]
import fs from 'node:fs'
import { setTimeout } from 'node:timers/promises'

import { readInterProRegions } from '../website/src/components/interpro.ts'
import { savedByProtein } from '../website/src/components/savedDomains.ts'

const EXAMPLES = [
  'P04637', // TP53
  'P68871', // HBB
  'P46531', // NOTCH1
  'P9WGY9', // rpoB, M. tuberculosis
  'P0DTC2', // S, SARS-CoV-2
  'P22981', // let-60
  'O18836', // MSTN, cattle
  'P14713', // PHYB, Arabidopsis
  'P15056', // BRAF
  'P03372', // ESR1
  'P00519', // ABL1
  'P01009', // SERPINA1
]

const file = new URL(
  '../website/src/components/savedDomains.json',
  import.meta.url,
)
const saved = { ...savedByProtein }

function save() {
  const inOrder = EXAMPLES.flatMap(id => (saved[id] ? [[id, saved[id]]] : []))
  fs.writeFileSync(
    file,
    `${JSON.stringify(Object.fromEntries(inOrder), null, 2)}\n`,
  )
}

const asked = process.argv.slice(2)
let failed = 0
for (const id of asked.length > 0 ? asked : EXAMPLES) {
  // InterPro answers 429 to a dozen in a row
  await setTimeout(5000)
  try {
    const regions = await readInterProRegions(id)
    // Every example has a domain, and InterPro answers 404, which reads as
    // none, while it is failing: it did for spike on 2027-01-02
    if (regions.length === 0) {
      throw new Error('InterPro lists no domain')
    }
    saved[id] = regions
    save()
    console.log(`${id}: ${regions.length} domains`)
  } catch (e) {
    failed++
    console.error(`${id}: ${String(e)}`)
  }
}
process.exitCode = failed > 0 ? 1 : 0
