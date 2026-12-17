import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { AMY1_ROWS } from '../pangenomeAmy1Rows.ts'
import {
  AMY1_PAF_SHA256_FILE,
  amy1Expected,
  copiesBedText,
  pafRibbonFields,
  pafSha256,
  pafSha256Line,
  sha256Of,
} from './pangenomeAmy1Expected.ts'

const committed = (f: string) =>
  readFileSync(
    new URL(`../../../pangenome-config/amy1/${f}`, import.meta.url),
    'utf8',
  )

test("the committed data's rows are the page's, each with copies, and every ribbon on a pair of rows", () => {
  const snapshot = committed('ribbons-snapshot.tsv')
  const e = amy1Expected(snapshot, committed('snapshot.tsv'))
  assert.deepEqual(
    e.rows.map(({ pafName: _p, copies: _c, ...r }) => r),
    AMY1_ROWS,
  )
  assert.ok(e.rows.every(r => r.copies.length > 0))
  assert.equal(
    e.ribbons.length,
    snapshot.split('\n').filter(l => l.startsWith('ribbon\t')).length,
  )
  assert.equal(e.adjacent.length, e.rows.length - 1)
  assert.ok(e.adjacent.every(p => p.ribbons.length > 0))
  const names = new Set(e.rows.map(r => r.pafName))
  assert.ok(e.ribbons.every(r => names.has(r.q) && names.has(r.t)))
})

test('a PAF line reads as the snapshot keeps it; a BED line as the ribbon build writes it', () => {
  const line =
    'GRCh38#0#chr1\t9\t1\t5\t-\tHG1#1#c\t9\t2\t6\t4\t4\t255\trk:Z:cover\tAS:i:4\tcg:Z:4M'
  assert.equal(
    pafRibbonFields(line),
    'GRCh38#0#chr1\t9\t1\t5\t-\tHG1#1#c\t9\t2\t6\trk:Z:cover',
  )
  const e = amy1Expected(
    committed('ribbons-snapshot.tsv'),
    committed('snapshot.tsv'),
  )
  assert.match(
    copiesBedText(e.rows[0]!),
    /^chr1\t103571588\t103579534\tAMY2B\t0\t\+\twhole\n/,
  )
})

test('an empty snapshot, or a row with no copies, is refused', () => {
  const rows = committed('ribbons-snapshot.tsv')
    .split('\n')
    .filter(l => !l.startsWith('ribbon\t'))
    .join('\n')
  assert.throws(
    () => amy1Expected(rows, committed('snapshot.tsv')),
    /no ribbon/,
  )
  assert.throws(
    () => amy1Expected(committed('ribbons-snapshot.tsv'), 'haplotype\tkind\n'),
    /no copies for HG00544#2/,
  )
})

test("the committed PAF sha256 reads as sha256sum's line; one CIGAR changed changes it", () => {
  const sha = pafSha256(committed(AMY1_PAF_SHA256_FILE))
  assert.match(sha, /^[0-9a-f]{64}$/)
  const paf =
    'GRCh38#0#chr1\t9\t1\t5\t-\tHG1#1#c\t9\t2\t6\t4\t4\t255\trk:Z:cover\tAS:i:4\tcg:Z:4M\n'
  const line = pafSha256Line(paf)
  assert.equal(line, `${sha256Of(paf)}  amy1-ribbons.paf\n`)
  assert.equal(pafSha256(line), sha256Of(paf))
  const cigar = paf.replace('cg:Z:4M', 'cg:Z:2M1I1M')
  assert.equal(pafRibbonFields(cigar.trimEnd()), pafRibbonFields(paf.trimEnd()))
  assert.notEqual(sha256Of(cigar), sha256Of(paf))
  assert.throws(() => pafSha256(line.replace('amy1-ribbons.paf', 'x.paf')))
  assert.throws(() => pafSha256(line.trimEnd()))
  assert.throws(() => pafSha256(`${line}${line}`))
})
