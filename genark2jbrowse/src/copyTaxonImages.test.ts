import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

const script = path.join(import.meta.dirname, 'copyTaxonImages.ts')
const accession = 'GCF_000001405.40'
const hubDir = 'hubs/GCF/000/001/405/GCF_000001405.40'

// The script reads and writes under the directory it runs in
function run(setup: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jb2hubs-taxon-'))
  fs.mkdirSync(path.join(dir, 'processedHubJson'))
  fs.mkdirSync(path.join(dir, 'taxon_images'))
  fs.writeFileSync(
    path.join(dir, 'processedHubJson/all.json'),
    JSON.stringify([{ accession, taxonId: 9606 }]),
  )
  setup(dir)
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', script],
    { cwd: dir, encoding: 'utf8' },
  )
  return { dir, status, stdout, stderr }
}

const image = (dir: string) => path.join(dir, 'taxon_images/9606.json')

describe('copyTaxonImages', () => {
  it('copies a taxon image beside each of its hubs', () => {
    const { dir, status } = run(d => {
      fs.writeFileSync(image(d), '{}')
      fs.mkdirSync(path.join(d, hubDir), { recursive: true })
    })
    assert.equal(status, 0)
    assert.equal(
      fs.readFileSync(path.join(dir, hubDir, 'image.json'), 'utf8'),
      '{}',
    )
  })

  it('counts a hub that has no directory', () => {
    const { status, stdout } = run(d => {
      fs.writeFileSync(image(d), '{}')
    })
    assert.equal(status, 0)
    assert.match(stdout, /No hub directory: +1/)
  })

  it('fails on any other copy error', () => {
    const { status, stderr } = run(d => {
      // a directory where the image file belongs
      fs.mkdirSync(image(d))
      fs.mkdirSync(path.join(d, hubDir), { recursive: true })
    })
    assert.notEqual(status, 0)
    assert.match(stderr, /copyfile/)
  })
})
