import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'
import {
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

import {
  ANCHOR_CHOICES,
  DEFAULT_FLANK_BP,
  DEFAULT_MAX_ANCHORS,
  FLANK_CHOICES_BP,
  GeneNotFoundError,
  assembleNeighborhood,
} from '../../../website/src/components/neighborhood.ts'

import type { APIGatewayProxyResultV2 } from 'aws-lambda'

// Tolerant of both REST API (v1: event.httpMethod) and HTTP API (v2:
// event.requestContext.http.method) payloads, so the function works regardless
// of which API Gateway type fronts it.
interface ApiEvent {
  httpMethod?: string
  requestContext?: { http?: { method?: string } }
  queryStringParameters?: Record<string, string | undefined> | null
  // This function's own call to itself, which API Gateway cannot send: a
  // request's query and body arrive inside the fields above
  rebuild?: Params
}

// The assembler logic is imported verbatim from the website package (esbuild
// bundles it in), and so is the vocabulary of options the form offers, so the
// Lambda refuses exactly what the form cannot ask for. This Lambda adds only
// the durable S3 cache around it.

const s3 = new S3Client({})
const lambda = new LambdaClient({})
const BUCKET = process.env.CACHE_BUCKET
// Bump when the assembler's output or its gene resolution changes, or a cached
// answer from the old code is served as a HIT forever. v3: resolveGeneId stopped
// taking NCBI's first hit (human `TTN` resolved to TTR). v4: a Datasets failure
// no longer falls through to esearch's single guess, which cached the wrong gene
// under the right symbol, and the key keeps the symbol's case, since fly `Dl`
// (Delta) and `dl` (dorsal) are different genes. v5: an ortholog far longer
// than its anchor's median spans its coding exons, not every transcript. v6:
// every candidate neighbour is read, not Datasets' first page of 20, and the
// query's merged GeneIDs, readthrough loci and genes off the query's own
// sequence are left out. v7: outside fly a symbol in any case goes before
// another gene's alias (mouse `FAS` resolved to Fasn), and a pseudogene's alias
// goes last. v8: a species NCBI has merged into another taxon keeps its name and
// its place in the tree.
const PREFIX = 'neighborhood/v8'

// NCBI moves species to new assemblies and adds ortholog calls, so the first
// request for a month-old answer gets it as it is and has it rebuilt: TP53's
// differed from live NCBI in 12 of about 666 species after 37 days, 6 of them on
// superseded assemblies.
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

// How long a browser keeps an answer. An old one is asked for again soon, when
// its rebuild, normally 10-20 s, is there.
const KEEP_S = 86_400
const KEEP_OLD_S = 60

// Far past any gene symbol or locus tag, and keeps the cache key under S3's
// 1024 bytes however it encodes.
const MAX_GENE_LENGTH = 100

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
}
const json = { ...cors, 'Content-Type': 'application/json' }

interface Params {
  gene: string
  ref: number
  flankBp: number
  maxAnchors: number
}

// Every anchor is one more NCBI call and the reference is part of the cache
// key, so a request outside the form's vocabulary is refused rather than
// costing ~200 calls (`maxAnchors=200`) or being cached under human (`ref=abc`).
function chosen(raw: string | undefined, choices: number[], fallback: number) {
  return raw === undefined
    ? fallback
    : choices.includes(Number(raw))
      ? Number(raw)
      : undefined
}

export function parseParams(
  q: Record<string, string | undefined>,
): { params: Params } | { error: string } {
  const gene = q.gene?.trim()
  const ref =
    q.ref === undefined
      ? 9606
      : /^[1-9]\d*$/.test(q.ref)
        ? Number(q.ref)
        : undefined
  const flankBp = chosen(q.flank, FLANK_CHOICES_BP, DEFAULT_FLANK_BP)
  const maxAnchors = chosen(q.maxAnchors, ANCHOR_CHOICES, DEFAULT_MAX_ANCHORS)
  return !gene
    ? { error: 'gene query parameter is required' }
    : gene.length > MAX_GENE_LENGTH
      ? { error: `gene must be at most ${MAX_GENE_LENGTH} characters` }
      : ref === undefined
        ? { error: 'ref must be a positive integer NCBI taxon id' }
        : flankBp === undefined
          ? { error: `flank must be one of ${FLANK_CHOICES_BP.join(', ')}` }
          : maxAnchors === undefined
            ? {
                error: `maxAnchors must be one of ${ANCHOR_CHOICES.join(', ')}`,
              }
            : { params: { gene, ref, flankBp, maxAnchors } }
}

function cacheKey({ gene, ref, flankBp, maxAnchors }: Params) {
  // injective, so `HLA-A`, `HLA_A` and `HLA A` cannot answer for each other
  const slug = encodeURIComponent(gene)
  return `${PREFIX}/${ref}/${slug}.f${flankBp}.a${maxAnchors}.json`
}

async function readCache(key: string) {
  try {
    const res = BUCKET
      ? await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
      : undefined
    const body = await res?.Body?.transformToString()
    const age = Date.now() - (res?.LastModified?.getTime() ?? 0)
    return body === undefined ? undefined : { body, fresh: age < MAX_AGE_MS }
  } catch (error) {
    if (!(error instanceof NoSuchKey)) {
      throw error
    }
    return undefined
  }
}

async function writeCache(key: string, body: string) {
  if (BUCKET) {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: body,
        ContentType: 'application/json',
        CacheControl: 'public, max-age=86400',
      }),
    )
  }
}

async function assemble({ gene, ref, flankBp, maxAnchors }: Params) {
  return JSON.stringify(
    await assembleNeighborhood(gene, ref, { flankBp, maxAnchors }),
  )
}

// A call of its own, since Lambda freezes whatever is unfinished once a request
// is answered
async function rebuildLater(params: Params) {
  await lambda.send(
    new InvokeCommand({
      FunctionName: process.env.AWS_LAMBDA_FUNCTION_NAME,
      InvocationType: 'Event',
      Payload: JSON.stringify({ rebuild: params } satisfies ApiEvent),
    }),
  )
}

const live = { readCache, writeCache, assemble, rebuildLater }

function ok(body: string, cache: 'HIT' | 'MISS' | 'STALE') {
  return {
    statusCode: 200,
    headers: {
      ...json,
      'Cache-Control': `public, max-age=${cache === 'STALE' ? KEEP_OLD_S : KEEP_S}`,
      // Not `X-Cache`: API Gateway's edge overwrites that one with its own.
      'X-Assembler-Cache': cache,
    },
    body,
  }
}

async function answer(params: Params, io: typeof live) {
  const key = cacheKey(params)
  const cached = await io.readCache(key)
  if (!cached) {
    const body = await io.assemble(params)
    await io.writeCache(key, body)
    return ok(body, 'MISS')
  }
  if (!cached.fresh) {
    // the old answer is still one where its rebuild cannot start
    await io.rebuildLater(params).catch((error: unknown) => {
      console.error('ortholog-assembler: no rebuild started:', error)
    })
  }
  return ok(cached.body, cached.fresh ? 'HIT' : 'STALE')
}

export async function respond(
  event: ApiEvent,
  io = live,
): Promise<APIGatewayProxyResultV2 | undefined> {
  if (event.rebuild) {
    // A failure is thrown for Lambda to try again, twice, and leaves the old
    // answer in the cache
    await io.writeCache(
      cacheKey(event.rebuild),
      await io.assemble(event.rebuild),
    )
    return undefined
  }
  const method = event.requestContext?.http?.method ?? event.httpMethod ?? 'GET'
  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: cors, body: '' }
  }
  if (method !== 'GET') {
    return {
      statusCode: 405,
      headers: json,
      body: JSON.stringify({ error: 'Method not allowed. Use GET' }),
    }
  }

  const parsed = parseParams(event.queryStringParameters ?? {})
  if ('error' in parsed) {
    return {
      statusCode: 400,
      headers: json,
      body: JSON.stringify({
        error: parsed.error,
        message: parsed.error,
        example: '?gene=BRCA1&ref=9606',
      }),
    }
  }

  try {
    return await answer(parsed.params, io)
  } catch (error) {
    console.error('ortholog-assembler error:', error)
    return {
      statusCode: error instanceof GeneNotFoundError ? 404 : 502,
      headers: json,
      body: JSON.stringify({
        error: 'Failed to assemble ortholog neighborhood',
        message: error instanceof Error ? error.message : 'Unknown error',
      }),
    }
  }
}

export const handler = (event: ApiEvent) => respond(event)
