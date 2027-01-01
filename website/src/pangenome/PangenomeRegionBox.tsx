import '../styles/pangenome.css'

import { useEffect, useRef, useState } from 'react'

import GeneCombobox from '../components/GeneCombobox.tsx'
import { useUrlState } from '../hooks/useUrlState.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import PangenomeGraph, { useGraphDrawing } from './PangenomeGraph.tsx'
import PangenomeLanesFold from './PangenomeLanesFold.tsx'
import PangenomeMap from './PangenomeMap.tsx'
import {
  cancelled,
  exampleFor,
  lanesFold,
  lanesLaunch,
  locusLanesOf,
  regionAnswer,
  rowsFocusable,
  syntenyLinkTitle,
} from './pangenomeAnswer.ts'
import {
  NOTHING_TO_PLOT,
  SYNTENY_LINK,
  answerParts,
  graphLeavesOutMany,
  nothingShown,
  refusedPicks,
  SOME_UNKNOWN,
  straightLine,
} from './pangenomeComplex.ts'
import { ANSWER_DEADLINE_MS, SLOW_READ_S } from './pangenomeDeadlines.ts'
import { pangenomeExamples } from './pangenomeExamples.ts'
import { indexSymbols } from './pangenomeGeneIndex.ts'
import {
  LIT_SWATCHES,
  graphHaplotypes,
  graphLayoutOf,
  readWhole,
} from './pangenomeGraphLayout.ts'
import {
  graphSourceOf,
  inRowNames,
  inWalkNames,
} from './pangenomeGraphSource.ts'
import { referenceStretch } from './pangenomeLocusLanes.ts'
import { rowMembers } from './pangenomeMemberNames.ts'
import { graphRow, litRows } from './pangenomePanels.ts'
import {
  formsErrorNote,
  graphCaption,
  readingStage,
  spoken,
} from './pangenomeProse.ts'
import { formatRegion } from './pangenomeRegion.ts'
import { WIDE_WINDOW_NOTE, isUnread } from './pangenomeWindow.ts'

import type { RegionAnswer } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { PangenomeExample } from './pangenomeExamples.ts'
import type { GraphRequest } from './pangenomeGraphLayout.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { GraphSequence } from './pangenomeRegion.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'
import type { CSSProperties } from 'react'

class Dropped extends Error {
  constructor() {
    super('another question replaced this one')
    this.name = 'Dropped'
  }
}

function deadlineMessage(e: unknown) {
  return cancelled(e)
    ? `No answer in ${ANSWER_DEADLINE_MS / 1000} s; try again.`
    : e instanceof Error
      ? e.message
      : String(e)
}

function KnownAlleles({ alleles }: { alleles: KnownAllele[] }) {
  return alleles.map(a => (
    <p
      key={a.id}
      className="ui-allele"
    >
      <strong>{a.name}.</strong> {a.about}{' '}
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

// The genes the graph names: those the question names, as the map draws them
// dark, else every gene of a window that names none. Naming them all put
// HSPA6 on FCGR's graph and three genes cut by the window's edge on C4's.
const graphGenes = ({ genes, named }: RegionAnswer) =>
  named.length > 0 ? genes.filter(g => named.includes(g.symbol)) : genes

// One question's answer: its heading with one button and the other launches
// beside it, then the map and the graph. Mounted per question, so a walk read in full belongs to
// the answer it was picked in.
function Answer({
  answer,
  asked,
  dataset,
  focus,
  onFocus,
  onRead,
}: {
  answer: RegionAnswer
  asked: string
  dataset: PangenomeDataset
  focus: string
  onFocus: (haplotype?: string) => void
  onRead: () => void
}) {
  const [expand, setExpand] = useState<string[]>([])
  const [layoutParam, setLayout] = useUrlState('layout', 'stress')
  const layout = graphLayoutOf(layoutParam)
  const { region, reading, launches } = answer
  const source = graphSourceOf(dataset)
  // A locus with lanes of its own is answered without a walk read, and its
  // changes are not listed
  const unplaced = reading
    ? reading.tooManyUnplaced
    : locusLanesOf(dataset, answer) !== undefined
  const panel = unplaced ? undefined : reading?.panel
  const own = locusLanesOf(dataset, answer)
  const located = formatRegion(own?.headed ? referenceStretch(own) : region)
  const referenceLabel = dataset.reference.label
  const focusable = rowsFocusable(dataset)
  const focused = focus
    ? panel?.rows.find(r => r.haplotype === focus)
    : undefined
  // The window folded with the focused row lit, else the row a visit opens
  // on, so the page shows a graph before any click. A window with no such
  // row, whose changes are not listed or where no haplotype's differ from the
  // reference's, lights none and opens on its first pick
  const picks = reading ? refusedPicks(reading, referenceLabel) : []
  const opening = source && panel ? graphRow(panel, region.chrom) : undefined
  const lit = focused?.haplotype ? focused : opening
  const openingHaplotype = lit?.haplotype ?? picks[0]
  const genes = graphGenes(answer)
  const requested = reading
    ? panel
      ? graphHaplotypes(reading.matrixRows)
      : readWhole(reading.matrixRows, reading.notReadWhole)
    : undefined
  // Without rows, a graph requested of too few of the aligned haplotypes is not
  // drawn, and its note shows at once
  const asksTooFew =
    unplaced &&
    reading !== undefined &&
    requested !== undefined &&
    graphLeavesOutMany(reading.aligned, requested.haplotypes)
  // The four colours the graph lights its rows in, which the map shows beside
  // each row's name. The gene rows take the same four, so a row is the same
  // colour above and below. Read off the page's own choice of rows and not off
  // the drawing, so the gene rows, which are read first, never wait for a
  // graph; where no graph is asked for the map shows no swatch and neither do
  // they. Four rows have one: bandage-core has four colour families
  const laneColours =
    panel && lit && launches[0]?.url && source && !asksTooFew
      ? Object.fromEntries(
          litRows(panel, lit, focused !== undefined).flatMap((row, i) => {
            const swatch = LIT_SWATCHES[i]
            return swatch === undefined
              ? []
              : [[row.haplotype, swatch] as const]
          }),
        )
      : undefined
  const fold = lanesFold(dataset, answer, {
    unplaced,
    picked: focused?.haplotype,
    colours: laneColours,
  })
  // A window whose changes are not listed links to no walk lanes (lanesFold),
  // only to lanes of its locus's own
  const lanesUrl =
    unplaced && !own
      ? undefined
      : lanesLaunch(dataset, answer, focused?.haplotype)
  // A locus whose lanes stand for it has no launch but them
  const open = launches[0]?.url ?? (fold?.alone ? lanesUrl : undefined)
  // A window with no launch draws no graph either
  const graphed: GraphRequest | undefined =
    reading && requested && openingHaplotype && source && open && !asksTooFew
      ? inWalkNames(source, {
          walksUrl: source.walksUrl,
          eventsUrl: source.eventsUrl,
          region,
          layout,
          haplotype: openingHaplotype,
          ...requested,
          lit: panel && lit ? litRows(panel, lit, focused !== undefined) : [],
          expand,
          genes,
          haplotypeGenesUrl: dataset.graphBrowser.haplotypeGenesUrl,
        })
      : undefined
  const drawn = useGraphDrawing(graphed)
  const drawing = {
    ...drawn,
    data: drawn.data && source && inRowNames(source, drawn.data),
  }
  const graphPending = graphed !== undefined && !drawing.data && !drawing.failed
  const shows = answerParts({
    unplaced,
    asked: open !== undefined || !panel,
    nodes: drawing.data?.nodes,
    branches: drawing.data?.branches,
    leavesOutMany:
      asksTooFew ||
      (unplaced &&
        reading !== undefined &&
        drawing.data !== undefined &&
        graphLeavesOutMany(reading.aligned, drawing.data.held)),
    error: drawing.failed ? drawing.error : undefined,
    pending: graphPending,
  })
  // The rows show as soon as they are read, whatever the drawing is doing. A
  // graph shown lights them; until one is, or beside a drawing that failed,
  // they light nothing and are no buttons
  const graphShown =
    shows.graph && drawing.data !== undefined && !drawing.failed
  // Each haplotype's own genes come before the map of its rows and the graph,
  // where they start open: they are what a visitor came to see (Colin,
  // 2026-12-30). A fold that starts shut stays at the foot. What leads the page
  // is not read last: only a fold at the foot waits for the graph
  const lanesLead = fold?.startsOpen === true
  const lanes = fold && (
    <PangenomeLanesFold
      title={fold.title}
      src={fold.src}
      launchUrl={fold.launchUrl}
      expectedHeight={fold.expectedHeight}
      about={fold.about}
      reference={fold.reference}
      aligned={fold.aligned}
      colours={laneColours}
      startsOpen={fold.startsOpen}
      graphPending={!lanesLead && graphPending}
    />
  )
  // What the graph says of itself, whether it is drawn or would be a line
  const captioned = {
    rowsFloorBp: shows.rows ? panel?.floorBp : undefined,
    listed: shows.rows,
  }
  const line =
    graphShown &&
    straightLine({ rows: panel !== undefined, unplaced, drawing: drawing.data })
      ? drawing.data
      : undefined
  // "Nothing to plot here." claims nothing is there, so the page says it only
  // where every haplotype the dataset compares is aligned in the window. At
  // NPHP1 just 122 of 462 are, and the other 340 are unknown, not unchanged
  const compared = dataset.haplotypeCounts.haplotypes
  const unknown = reading ? compared - reading.aligned.length : 0
  // A sidecar's rows list changes from 50 bp and the graph folds those under
  // 1 kb, so beside them a graph with no fork shows nothing: POLLED's one change
  // is 202 bp
  const addsNothing =
    dataset.walksUrl === undefined && drawing.data?.branches === false
  const graph = addsNothing ? undefined : line ? (
    <p className="ui-note ui-nothing">
      {[
        unknown > 0 ? SOME_UNKNOWN : NOTHING_TO_PLOT,
        graphCaption(line, captioned),
      ].join(' ')}
    </p>
  ) : (
    graphed && (
      <PangenomeGraph
        region={region}
        drawing={drawing}
        layout={layout}
        called={reading?.matrixRows.order ?? []}
        notReadWhole={reading?.notReadWhole ?? []}
        {...captioned}
        mayBeLine={!panel && !unplaced}
        onLayout={setLayout}
        onExpand={haplotype => {
          setExpand([...expand, haplotype])
        }}
      />
    )
  )
  return (
    <section className="ui-answer">
      <div className="ui-answer-head">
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
        {open ? (
          <p className="ui-actions">
            <a
              className="ui-btn"
              href={open}
              target="_blank"
              rel="noreferrer"
            >
              Open in JBrowse ↗
            </a>
            {launches.slice(1).map(l => (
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
            {lanesUrl && lanesUrl !== open && (
              <a
                href={lanesUrl}
                title={syntenyLinkTitle(dataset, answer)}
                target="_blank"
                rel="noreferrer"
              >
                {SYNTENY_LINK} ↗
              </a>
            )}
          </p>
        ) : (
          !panel && <p className="ui-hint">{nothingShown(answer)}</p>
        )}
      </div>
      {!shows.rows ? (
        <>
          {/* a `wrongGraph` page says in its heading why it shows neither */}
          {shows.note && !fold?.alone && !answer.wrongGraph && (
            <p className="ui-note ui-refused">{shows.note}</p>
          )}
          {/* The cited allele is told wherever the window holds one. It used
              to be drawn inside the bars, so taking those off left GSTM1, fly's
              plexus and dog's RSPO2 — every page with no rows and no figure of
              its own — with no citation at all */}
          <KnownAlleles alleles={answer.alleles} />
          {fold?.figure && (
            <figure className="ui-graph ui-locus-figure">
              <img
                src={fold.figure.src}
                width={fold.figure.width}
                height={fold.figure.height}
                alt={fold.figure.alt}
              />
              <figcaption>
                <ul>
                  {fold.figure.key.map(k => (
                    <li key={k.name}>
                      <span
                        className="ui-line-swatch"
                        style={{ background: k.color }}
                        aria-hidden="true"
                      />
                      <span>
                        <strong>{k.name}</strong> {k.text}
                      </span>
                    </li>
                  ))}
                  {fold.figure.genes?.map(g => (
                    <li key={g.name}>
                      <span
                        className={
                          g.mark === 'outline'
                            ? 'ui-outline-swatch'
                            : 'ui-line-swatch'
                        }
                        style={
                          g.mark === 'outline'
                            ? { borderColor: g.color }
                            : { background: g.color }
                        }
                        aria-hidden="true"
                      />
                      <span>{g.name}</span>
                    </li>
                  ))}
                </ul>
                {fold.figure.notes.map(note => (
                  <p
                    key={note}
                    className="ui-hint"
                  >
                    {note}
                  </p>
                ))}
              </figcaption>
            </figure>
          )}
          {shows.graph && graph}
          {fold?.withoutRows && lanes}
        </>
      ) : (
        <>
          {panel && <KnownAlleles alleles={answer.alleles} />}
          {lanesLead && lanes}
          {panel && (
            <>
              {answer.widenedFrom && (
                <p className="ui-hint">
                  Haplotypes' changes{' '}
                  {answer.title ? `at ${answer.title} ` : ''}run past{' '}
                  {formatRegion(answer.widenedFrom)}, so the map reads on to
                  where they end.
                </p>
              )}
              <PangenomeMap
                region={region}
                genes={graphGenes(answer)}
                named={answer.named}
                referenceLabel={referenceLabel}
                panel={panel}
                focus={focus}
                swatches={
                  graphShown && !addsNothing ? (drawing.data?.lit ?? []) : []
                }
                focusable={row =>
                  graphShown &&
                  !addsNothing &&
                  row.members.some(h => drawing.data?.held.includes(h))
                }
                membersOf={row => rowMembers(dataset, row.members)}
                hint={
                  focusable && graphShown
                    ? 'Click a row to light it in the graph'
                    : undefined
                }
                onFocus={focusable ? onFocus : undefined}
              />
            </>
          )}
          {isUnread(region) && open && (
            <p className="ui-hint">{WIDE_WINDOW_NOTE}</p>
          )}
          {answer.formsError && (
            <div className="ui-unread">
              <p className="ui-note">{formsErrorNote(answer.formsError)}</p>
              {answer.formsError.name === 'WalkFormsStopped' && (
                <p className="ui-actions">
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    onClick={onRead}
                  >
                    Read it
                  </button>
                </p>
              )}
            </div>
          )}
          {shows.graph
            ? graph
            : shows.note && <p className="ui-note ui-no-graph">{shows.note}</p>}
          {!lanesLead && lanes}
        </>
      )}
    </section>
  )
}

function useSecondsSinceMount() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000))
    }, 500)
    return () => {
      clearInterval(timer)
    }
  }, [])
  return seconds
}

function ReadingStatus({
  progress,
  onStop,
}: {
  progress?: WalkFormsProgress
  onStop: () => void
}) {
  const elapsed = useSecondsSinceMount()
  const slow = progress !== undefined && elapsed >= SLOW_READ_S
  return (
    <div
      className="ui-reading"
      role="status"
    >
      <span
        className="ui-spinner"
        aria-hidden="true"
      />
      <div className="ui-reading-text">
        <span>{readingStage(progress)}…</span>
        {progress && (
          <span className="ui-hint">
            <span aria-hidden="true">
              {elapsed} s{slow && '. '}
            </span>
            {slow && 'A window like this can take a minute on a busy device.'}
          </span>
        )}
      </div>
      {slow && (
        <button
          type="button"
          className="ui-btn-secondary"
          onClick={onStop}
        >
          Stop
        </button>
      )}
    </div>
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
// out. The question rides in the url as `?region=` and a clicked row as
// `?row=`, so an answer can be linked to and reloads as itself; a bare visit
// opens the first example and writes it into the url.
export default function PangenomeRegionBox({
  dataset,
}: {
  dataset: PangenomeDataset
}) {
  const examples = pangenomeExamples(dataset)
  const [asked, setAsked] = useUrlState('region', examples[0]?.region ?? '', {
    keepDefault: true,
  })
  const [row, setRow] = useUrlState('row', '')
  const question = useRef<AbortController | undefined>(undefined)
  const [stoppedFor, setStoppedFor] = useState('')
  const stopped = stoppedFor === asked
  const readKey = `${asked} ${stopped}`
  const [heard, setHeard] = useState<{
    readKey: string
    progress: WalkFormsProgress
  }>()
  const {
    data: answer,
    error,
    isLoading,
    isValidating,
    mutate,
  } = useSWRImmutable(
    asked ? ['pangenome-region', dataset.id, asked, stopped] : null,
    ([, , text]) => {
      question.current?.abort()
      const asking = new AbortController()
      question.current = asking
      return regionAnswer(
        dataset,
        examples,
        text,
        AbortSignal.any([
          asking.signal,
          AbortSignal.timeout(ANSWER_DEADLINE_MS),
        ]),
        {
          stopped,
          onProgress: progress => {
            if (question.current === asking) {
              setHeard({ readKey, progress })
            }
          },
        },
      ).catch((e: unknown) => {
        throw asking.signal.aborted
          ? new Dropped()
          : new Error(deadlineMessage(e), { cause: e })
      })
    },
    LIVE_QUERY,
  )
  // Ends the read in progress. A question that SWR holds an answer to runs no
  // fetcher, so the next one can't be left to end it.
  const drop = () => {
    question.current?.abort()
    setHeard(undefined)
  }
  // The same question again retries it, once its read has ended, and reads one
  // that was stopped.
  const ask = (raw: string) => {
    const text = raw.trim()
    if (text === asked && !stopped) {
      if (!isValidating) {
        void mutate()
      }
    } else if (text) {
      drop()
      setRow('')
      setStoppedFor('')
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

      {isLoading && dataset.walksUrl && (
        <ReadingStatus
          key={readKey}
          progress={heard?.readKey === readKey ? heard.progress : undefined}
          onStop={() => {
            drop()
            setStoppedFor(asked)
          }}
        />
      )}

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
        {answer && spoken(answer)}
      </p>

      {answer && (
        <Answer
          key={`answer ${asked}`}
          answer={answer}
          asked={asked}
          dataset={dataset}
          focus={row}
          onFocus={haplotype => {
            setRow(haplotype ?? '')
          }}
          onRead={() => {
            setStoppedFor('')
          }}
        />
      )}
    </div>
  )
}
