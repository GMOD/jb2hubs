import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { fetchWikipediaImages, wikipediaImagesByTitle } from './util.ts'

const thumb = (source: string) => ({ source })

describe('wikipediaImagesByTitle', () => {
  const query = {
    normalized: [{ from: 'bos taurus', to: 'Bos taurus' }],
    redirects: [{ from: 'Bos taurus', to: 'Cattle' }],
    pages: {
      '26051975': { title: 'Cattle', thumbnail: thumb('https://x/cattle.jpg') },
      '-1': { title: 'Nopeus nopeus' },
      '40114': {
        title: 'Escherichia coli',
        thumbnail: thumb('https://x/e.jpg'),
      },
    },
  }
  const images = wikipediaImagesByTitle(query, [
    'bos taurus',
    'Nopeus nopeus',
    'Escherichia coli',
  ])

  it('follows a normalized title and then its redirect', () => {
    assert.deepEqual(images.get('bos taurus'), {
      imageUrl: 'https://x/cattle.jpg',
      pageUrl: 'https://wikipedia.org/wiki/bos taurus',
    })
  })

  it('maps a missing page to undefined', () => {
    assert.equal(images.get('Nopeus nopeus'), undefined)
    assert.ok(images.has('Nopeus nopeus'))
  })

  it('reads a page that needed no rewriting', () => {
    assert.equal(images.get('Escherichia coli')?.imageUrl, 'https://x/e.jpg')
  })

  it('answers every title when the query holds no pages', () => {
    const empty = wikipediaImagesByTitle(undefined, ['A b'])
    assert.ok(empty.has('A b'))
    assert.equal(empty.get('A b'), undefined)
  })
})

describe('fetchWikipediaImages', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })
  const answerWith = (body: unknown) => {
    globalThis.fetch = () => Promise.resolve(Response.json(body))
  }

  it('answers a name Wikipedia has no image for with undefined', async () => {
    answerWith({ query: { pages: { '-1': { title: 'Nopeus nopeus' } } } })
    const images = await fetchWikipediaImages(['Nopeus nopeus'])
    assert.deepEqual([...images], [['Nopeus nopeus', undefined]])
  })

  // MediaWiki sends these with a 200, and getTaxonImages.ts writes a .notfound
  // for every name of a batch that returns
  it('throws on an error sent with a 200', async () => {
    answerWith({
      error: { code: 'internal_api_error_DBQueryError', info: 'Caught' },
    })
    await assert.rejects(
      fetchWikipediaImages(['Bos taurus']),
      /internal_api_error_DBQueryError: Caught/,
    )
  })

  it('throws on a 200 that answers no query', async () => {
    answerWith({ batchcomplete: '' })
    await assert.rejects(
      fetchWikipediaImages(['Bos taurus']),
      /without a query/,
    )
  })
})
