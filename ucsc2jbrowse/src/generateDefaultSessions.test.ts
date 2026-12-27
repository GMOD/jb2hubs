import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { spelledAsIn } from './generateDefaultSessions.ts'

describe('spelledAsIn', () => {
  const sizes = 'chr1\t100\nscaffold10671\t22807\n'

  it('writes a name as the assembly has it', () => {
    assert.equal(
      spelledAsIn('SCAFFOLD10671:4650-8779', sizes),
      'scaffold10671:4650-8779',
    )
  })

  it('leaves a name the assembly has, or knows by an alias', () => {
    assert.equal(spelledAsIn('chr1:1-9', sizes), 'chr1:1-9')
    assert.equal(spelledAsIn('chr1:1-9', `CHR1\t5\n${sizes}`), 'chr1:1-9')
    assert.equal(spelledAsIn('NC_1.1:1-9', sizes), 'NC_1.1:1-9')
  })
})
