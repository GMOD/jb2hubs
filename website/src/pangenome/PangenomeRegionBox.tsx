import '../styles/pangenome.css'

import { useRef, useState } from 'react'

import GeneCombobox from '../components/GeneCombobox.tsx'
import { useUrlState } from '../hooks/useUrlState.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import PangenomeGraph, { useGraphDrawing } from './PangenomeGraph.tsx'
import PangenomeMap from './PangenomeMap.tsx'
import {
  cancelled,
  exampleFor,
  focusedLaunch,
  regionAnswer,
  rowsFocusable,
} from './pangenomeAnswer.ts'
import { pangenomeExamples } from './pangenomeExamples.ts'
import { indexSymbols } from './pangenomeGeneIndex.ts'
import { WALK_ROWS_PANEL, drawsWalkRows } from './pangenomeGraphLayout.ts'
import { graphRow } from './pangenomePanels.ts'
import { carriersHere, readingSentence, spoken } from './pangenomeProse.ts'
import { formatRegion } from './pangenomeRegion.ts'
import { MAX_DETAIL_WINDOW_BP, isWide } from './pangenomeWindow.ts'

import type { RegionAnswer } from './pangenomeAnswer.ts'
import type { DrawingRequest } from './pangenomeGraphLayout.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { PangenomeExample } from './pangenomeExamples.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { PanelRow, StructuralPanel } from './pangenomePanels.ts'
import type { GraphSequence } from './pangenomeRegion.ts'
import type { CSSProperties } from 'react'

// A gene lookup answers in about a second, a walk-forms read in under 2 s
// at most windows and the sidecar it falls back to in a third of one; past
// this, the button would say "Reading…" for as long as any stalls.
const DEADLINE_MS = 20_000

class Dropped extends Error {
  constructor() {
    super('another question replaced this one')
    this.name = 'Dropped'
  }
}

function deadlineMessage(e: unknown) {
  return cancelled(e)
    ? `No answer in ${DEADLINE_MS / 1000} s; try again.`
    : e instanceof Error
      ? e.message
      : String(e)
}

// A walk-rows page draws no rows, so its box counts no carriers
function KnownAlleles({
  dataset,
  alleles,
  panel,
  panelHaplotypes,
  counted,
}: {
  dataset: PangenomeDataset
  alleles: KnownAllele[]
  panel?: StructuralPanel
  panelHaplotypes: string[]
  counted: boolean
}) {
  return alleles.map(a => (
    <p
      key={a.id}
      className="ui-allele"
    >
      <strong>{a.name}.</strong> {a.about}{' '}
      {counted ? `${carriersHere(dataset, a, panel, panelHaplotypes)} ` : ''}
      <span className="ui-cite">
        {a.citations.map((c, i) => (
          <span key={c.url}>
            {i > 0 && ' · '}
            <a
              href={c.url}
              target="_blank"
              rel="noreferrer"
            >
              {c.label}
            </a>
          </span>
        ))}
      </span>
    </p>
  ))
}

const SPOKEN_ONLY: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
}

const samples = [...new Set(WALK_ROWS_PANEL.map(h => h.split('#')[0]))]
const panelSamples = `${samples.slice(0, -1).join(', ')} and ${samples.at(-1)}`

// How many rows the graph lights before a click: the reference's and three
// more, one per colour bandage-core has.
const LIT_ROWS = 4

// The rows lit in the graph, the reference row's first: with it, the picked
// row alone after a click, and before one the row a visit opens on and the
// commonest others. With two lit, a rare branch was a faint grey line.
const litRows = (
  { rows }: Pick<StructuralPanel, 'rows'>,
  picked: PanelRow,
  focused: boolean,
) =>
  [rows[0], picked, ...(focused ? [] : rows.slice(1))]
    .flatMap(r =>
      r?.haplotype ? [{ haplotype: r.haplotype, members: r.members }] : [],
    )
    .filter(
      (r, i, all) => all.findIndex(o => o.haplotype === r.haplotype) === i,
    )
    .slice(0, LIT_ROWS)

// The genes the graph names: those the question names, as the map draws them
// dark, else every gene of a window that names none. Naming them all put
// HSPA6 on FCGR's graph and three genes cut by the window's edge on C4's.
const graphGenes = ({ genes, named }: RegionAnswer) =>
  named.length > 0 ? genes.filter(g => named.includes(g.symbol)) : genes

// One question's answer: the map, then one button and the other launches
// beside it. Mounted per question, so a focused row and a walk read in full
// belong to the answer they were picked in.
function Answer({
  answer,
  asked,
  dataset,
}: {
  answer: RegionAnswer
  asked: string
  dataset: PangenomeDataset
}) {
  const [focus, setFocus] = useState<string>()
  const [expand, setExpand] = useState<string[]>([])
  const { region, reading, launches } = answer
  const { walksUrl } = dataset
  const walkRowsPage =
    !!walksUrl && !isWide(region) && drawsWalkRows(dataset.loci, region)
  const panel = walkRowsPage ? undefined : reading?.panel
  const located = formatRegion(region)
  const referenceLabel = dataset.reference.label
  const focusable = rowsFocusable(dataset)
  const focused = focus
    ? panel?.rows.find(r => r.haplotype === focus)
    : undefined
  const focusedUrl =
    focus && focused ? focusedLaunch(dataset, answer, focus) : undefined
  const open = focusedUrl ?? launches[0]?.url
  // The window folded with the focused row lit, else the row a visit opens
  // on, so the page shows a graph before any click
  const opening = walksUrl && panel ? graphRow(panel, region.chrom) : undefined
  const lit = focused?.haplotype ? focused : opening
  const genes = graphGenes(answer)
  const graphed: DrawingRequest | undefined =
    walksUrl && walkRowsPage
      ? { kind: 'walkRows', walksUrl, region, panel: WALK_ROWS_PANEL, genes }
      : panel && lit?.haplotype && walksUrl && reading
        ? {
            kind: 'graph',
            walksUrl,
            region,
            haplotype: lit.haplotype,
            haplotypes: reading.matrixRows.order,
            lit: litRows(panel, lit, focused !== undefined),
            expand,
            genes,
          }
        : undefined
  const drawing = useGraphDrawing(graphed)
  return (
    <section className="ui-answer">
      <h2>
        {answer.title ?? located}{' '}
        {answer.title && (
          <span className="ui-sub">
            {[
              ...(answer.example?.description
                ? [answer.example.description]
                : []),
              ...(located === asked ? [] : [located]),
            ].join(', ')}
          </span>
        )}
      </h2>
      <KnownAlleles
        dataset={dataset}
        alleles={answer.alleles}
        panel={panel}
        panelHaplotypes={reading?.matrixRows.order ?? []}
        counted={!walkRowsPage}
      />
      {walkRowsPage ? null : panel ? (
        <PangenomeMap
          region={region}
          genes={graphGenes(answer)}
          named={answer.named}
          referenceLabel={referenceLabel}
          panel={panel}
          focus={focus}
          swatches={drawing.failed ? [] : (drawing.data?.lit ?? [])}
          focusable={row =>
            !walksUrl ||
            (!drawing.failed &&
              row.members.some(h => drawing.data?.held.includes(h)))
          }
          hint={
            focusable
              ? walksUrl
                ? 'Click a row to pick its haplotype'
                : 'Click a row to open its haplotype'
              : undefined
          }
          onFocus={focusable ? setFocus : undefined}
        />
      ) : (
        reading && (
          <p className="ui-hint">{readingSentence(reading, referenceLabel)}</p>
        )
      )}
      {walkRowsPage && (
        <p className="ui-hint">
          Each row is one haplotype's walk through the window, drawn at its own
          length: {referenceLabel}'s, then those of {panelSamples}, the same
          samples wherever a page draws walk rows.
        </p>
      )}
      {isWide(region) && (
        <p className="ui-hint">
          A window over {MAX_DETAIL_WINDOW_BP / 1000} kb opens in JBrowse only.
          Narrow it to map its forms here.
        </p>
      )}
      {answer.formsError && (
        <p className="ui-note">The structural forms could not be read.</p>
      )}
      {open ? (
        <p className="ui-actions">
          <a
            className="ui-btn"
            href={open}
            target="_blank"
            rel="noreferrer"
          >
            {focusedUrl ? `Open ${focus} in JBrowse ↗` : 'Open in JBrowse ↗'}
          </a>
          {(focusedUrl ? launches : launches.slice(1)).map(l => (
            <a
              key={l.kind}
              href={l.url}
              title={l.about}
              target="_blank"
              rel="noreferrer"
            >
              {l.label} ↗
            </a>
          ))}
        </p>
      ) : (
        <p className="ui-hint">Nothing draws legibly at this window.</p>
      )}
      {graphed && (
        <PangenomeGraph
          region={region}
          drawing={drawing}
          kind={graphed.kind}
          asked={focused !== undefined || graphed.kind === 'walkRows'}
          onExpand={haplotype => {
            setExpand([...expand, haplotype])
          }}
        />
      )}
    </section>
  )
}

// The text in the box is the question asked until the reader edits it, and a
// draft is of the question it was typed over: an example picked beside the box
// replaces what was typed, with nothing to clear and the input never remounted,
// so Enter leaves the keyboard in it.
function RegionForm({
  asked,
  geneIndexUrl,
  sequences,
  placeholder,
  busy,
  onAsk,
}: {
  asked: string
  geneIndexUrl: string
  sequences: readonly GraphSequence[]
  placeholder?: string
  busy: boolean
  onAsk: (text: string) => void
}) {
  const [draft, setDraft] = useState({ over: asked, text: asked })
  const text = draft.over === asked ? draft.text : asked
  return (
    <form
      className="ui-query-form"
      onSubmit={e => {
        e.preventDefault()
        onAsk(text)
      }}
    >
      <GeneCombobox
        value={text}
        suggest={indexSymbols(geneIndexUrl, sequences)}
        placeholder={
          placeholder ? `Gene or region, e.g. ${placeholder}` : 'Gene or region'
        }
        onChange={typed => {
          setDraft({ over: asked, text: typed })
        }}
        onSubmit={onAsk}
      />
      <button
        type="submit"
        className="ui-btn"
        disabled={busy}
      >
        {busy ? 'Reading…' : 'Show'}
      </button>
    </form>
  )
}

function ExamplePicker({
  asked,
  examples,
  onAsk,
}: {
  asked: string
  examples: PangenomeExample[]
  onAsk: (text: string) => void
}) {
  return (
    <select
      className="ui-select"
      aria-label="Examples"
      value={exampleFor(examples, asked)?.id ?? ''}
      onChange={e => {
        const picked = examples.find(x => x.id === e.target.value)
        if (picked) {
          onAsk(picked.region)
        }
      }}
    >
      <option
        value=""
        disabled
      >
        Examples ({examples.length})
      </option>
      {examples.map(e => (
        <option
          key={e.id}
          value={e.id}
        >
          {e.label}
        </option>
      ))}
    </select>
  )
}

// The one control on a pangenome page: a gene or a region in, that window drawn
// out. The question rides in the url as `?region=`, so an answer can be
// linked to and reloads as itself; a bare visit opens the first example.
export default function PangenomeRegionBox({
  dataset,
}: {
  dataset: PangenomeDataset
}) {
  const examples = pangenomeExamples(dataset)
  const [asked, setAsked] = useUrlState('region', examples[0]?.region ?? '')
  const question = useRef<AbortController | undefined>(undefined)
  const {
    data: answer,
    error,
    isValidating,
    mutate,
  } = useSWRImmutable(
    asked ? ['pangenome-region', dataset.id, asked] : null,
    ([, , text]) => {
      question.current?.abort()
      const asking = new AbortController()
      question.current = asking
      return regionAnswer(
        dataset,
        examples,
        text,
        AbortSignal.any([asking.signal, AbortSignal.timeout(DEADLINE_MS)]),
      ).catch((e: unknown) => {
        throw asking.signal.aborted
          ? new Dropped()
          : new Error(deadlineMessage(e), { cause: e })
      })
    },
    LIVE_QUERY,
  )
  // The same question again retries it, once its read has ended.
  const ask = (raw: string) => {
    const text = raw.trim()
    if (text === asked) {
      if (!isValidating) {
        void mutate()
      }
    } else if (text) {
      setAsked(text)
    }
  }

  return (
    <div>
      <div className="ui-form">
        <RegionForm
          asked={asked}
          geneIndexUrl={dataset.reference.geneIndexUrl}
          sequences={dataset.graphBrowser.chromosomes}
          placeholder={examples[0]?.region}
          busy={isValidating}
          onAsk={ask}
        />
        {examples.length > 0 && (
          <ExamplePicker
            asked={asked}
            examples={examples}
            onAsk={ask}
          />
        )}
      </div>

      {error instanceof Error && !(error instanceof Dropped) && (
        <p
          role="alert"
          className="ui-error"
        >
          {error.message}
        </p>
      )}

      <p
        aria-live="polite"
        style={SPOKEN_ONLY}
      >
        {answer &&
          spoken(
            answer,
            dataset.reference.label,
            !!dataset.walksUrl &&
              !isWide(answer.region) &&
              drawsWalkRows(dataset.loci, answer.region),
          )}
      </p>

      {answer && (
        <Answer
          key={`answer ${asked}`}
          answer={answer}
          asked={asked}
          dataset={dataset}
        />
      )}
    </div>
  )
}
