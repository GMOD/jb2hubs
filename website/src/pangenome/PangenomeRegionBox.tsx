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
  NOTHING_DRAWS,
  WRONG_COPY,
  SYNTENY_LINK,
  answerParts,
  graphLeavesOutMany,
  refusedPicks,
} from './pangenomeComplex.ts'
import {
  ANSWER_DEADLINE_MS,
  PATIENT_ANSWER_DEADLINE_MS,
  PATIENT_WALK_FORMS_DEADLINE_MS,
  WALK_FORMS_DEADLINE_MS,
} from './pangenomeDeadlines.ts'
import { pangenomeExamples } from './pangenomeExamples.ts'
import { indexSymbols } from './pangenomeGeneIndex.ts'
import {
  graphHaplotypes,
  graphLayoutOf,
  readWhole,
} from './pangenomeGraphLayout.ts'
import { referenceStretch } from './pangenomeLocusLanes.ts'
import { graphRow } from './pangenomePanels.ts'
import { formsErrorNote, readingStage, spoken } from './pangenomeProse.ts'
import { formatRegion } from './pangenomeRegion.ts'
import { WIDE_WINDOW_NOTE, isWide } from './pangenomeWindow.ts'

import type { RegionAnswer } from './pangenomeAnswer.ts'
import type { PangenomeDataset } from './pangenomeDataset.ts'
import type { PangenomeExample } from './pangenomeExamples.ts'
import type { GraphRequest } from './pangenomeGraphLayout.ts'
import type { KnownAllele } from './pangenomeKnownAlleles.ts'
import type { PanelRow, StructuralPanel } from './pangenomePanels.ts'
import type { GraphSequence } from './pangenomeRegion.ts'
import type { WalkFormsProgress } from './pangenomeWalkForms.ts'
import type { CSSProperties } from 'react'

class Dropped extends Error {
  constructor() {
    super('another question replaced this one')
    this.name = 'Dropped'
  }
}

function deadlineMessage(e: unknown, deadlineMs: number) {
  return cancelled(e)
    ? `No answer in ${deadlineMs / 1000} s; try again.`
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
      r?.haplotype
        ? [
            {
              haplotype: r.haplotype,
              members: r.members,
              inverted: r.marks.some(m => m.kind === 'inversion'),
            },
          ]
        : [],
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

// One question's answer: its heading with one button and the other launches
// beside it, then the map and the graph. Mounted per question, so a walk read in full belongs to
// the answer it was picked in.
function Answer({
  answer,
  asked,
  dataset,
  focus,
  patient,
  onFocus,
  onKeepReading,
}: {
  answer: RegionAnswer
  asked: string
  dataset: PangenomeDataset
  focus: string
  patient: boolean
  onFocus: (haplotype?: string) => void
  onKeepReading: () => void
}) {
  const [expand, setExpand] = useState<string[]>([])
  const [layoutParam, setLayout] = useUrlState('layout', 'stress')
  const layout = graphLayoutOf(layoutParam)
  const { region, reading, launches } = answer
  const { walksUrl } = dataset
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
  const fold = lanesFold(dataset, answer, {
    unplaced,
    picked: focused?.haplotype,
  })
  // A window whose changes are not listed links to no walk lanes (lanesFold),
  // only to lanes of its locus's own
  const lanesUrl =
    unplaced && !own
      ? undefined
      : lanesLaunch(dataset, answer, focused?.haplotype)
  // A locus whose lanes stand for it has no launch but them
  const open = launches[0]?.url ?? (fold?.alone ? lanesUrl : undefined)
  // The window folded with the focused row lit, else the row a visit opens
  // on, so the page shows a graph before any click. A window with no such
  // row, whose changes are not listed or where no haplotype's differ from the
  // reference's, lights none and opens on its first pick
  const picks = reading ? refusedPicks(reading, referenceLabel) : []
  const opening = walksUrl && panel ? graphRow(panel, region.chrom) : undefined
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
  // Where the window has no launch, the page says nothing draws legibly
  // there (NOTHING_DRAWS), and draws no graph either
  const graphed: GraphRequest | undefined =
    reading && requested && openingHaplotype && walksUrl && open && !asksTooFew
      ? {
          walksUrl,
          region,
          layout,
          haplotype: openingHaplotype,
          ...requested,
          lit: panel && lit ? litRows(panel, lit, focused !== undefined) : [],
          expand,
          genes,
          haplotypeGenesUrl: dataset.graphBrowser.haplotypeGenesUrl,
        }
      : undefined
  const drawing = useGraphDrawing(graphed)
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
    pending: graphed !== undefined && !drawing.data && !drawing.failed,
  })
  // The rows show as soon as they are read, whatever the drawing is doing. A
  // graph shown lights them; until one is, or beside a drawing that failed,
  // they light nothing and are no buttons
  const graphShown =
    shows.graph && drawing.data !== undefined && !drawing.failed
  const lanes = fold && (
    <PangenomeLanesFold
      title={fold.title}
      src={fold.src}
      launchUrl={fold.launchUrl}
      expectedHeight={fold.expectedHeight}
      about={fold.about}
      genesDrawn={fold.note}
      startsOpen={fold.startsOpen}
    />
  )
  const graph = graphed && (
    <PangenomeGraph
      region={region}
      drawing={drawing}
      layout={layout}
      called={reading?.matrixRows.order ?? []}
      notReadWhole={reading?.notReadWhole ?? []}
      rowsFloorBp={shows.rows ? panel?.floorBp : undefined}
      listed={shows.rows}
      onLayout={setLayout}
      onExpand={haplotype => {
        setExpand([...expand, haplotype])
      }}
    />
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
          !panel && (
            <p className="ui-hint">
              {answer.wrongCopy ? WRONG_COPY : NOTHING_DRAWS}
            </p>
          )
        )}
      </div>
      {!shows.rows ? (
        <>
          {shows.note && !fold?.alone && (
            <p className="ui-note ui-refused">{shows.note}</p>
          )}
          {fold?.alone && <KnownAlleles alleles={answer.alleles} />}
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
              <KnownAlleles alleles={answer.alleles} />
              <PangenomeMap
                region={region}
                genes={graphGenes(answer)}
                named={answer.named}
                referenceLabel={referenceLabel}
                panel={panel}
                focus={focus}
                swatches={graphShown ? (drawing.data?.lit ?? []) : []}
                focusable={row =>
                  !walksUrl ||
                  (graphShown &&
                    row.members.some(h => drawing.data?.held.includes(h)))
                }
                hint={
                  focusable && graphShown
                    ? 'Click a row to light it in the graph'
                    : undefined
                }
                onFocus={focusable ? onFocus : undefined}
              />
            </>
          )}
          {isWide(region) && !answer.wrongCopy && (
            <p className="ui-hint">{WIDE_WINDOW_NOTE}</p>
          )}
          {answer.formsError && (
            <div className="ui-unread">
              <p className="ui-note">
                {formsErrorNote(answer.formsError, patient)}
              </p>
              {answer.formsError.name === 'WalkFormsTooSlow' && !patient && (
                <p className="ui-actions">
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    onClick={onKeepReading}
                  >
                    Keep reading, up to{' '}
                    {PATIENT_WALK_FORMS_DEADLINE_MS / 60_000} min
                  </button>
                </p>
              )}
            </div>
          )}
          {shows.graph
            ? graph
            : shows.note && <p className="ui-note ui-no-graph">{shows.note}</p>}
          {lanes}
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

function ReadingClock({ patient }: { patient: boolean }) {
  const elapsed = useSecondsSinceMount()
  const limit =
    (patient ? PATIENT_WALK_FORMS_DEADLINE_MS : WALK_FORMS_DEADLINE_MS) / 1000
  return (
    <>
      <span
        className="ui-hint"
        aria-hidden="true"
      >
        {elapsed} s of up to {limit} s
      </span>
      <progress
        value={Math.min(elapsed, limit)}
        max={limit}
        aria-hidden="true"
      />
    </>
  )
}

function ReadingStatus({
  progress,
  patient,
  onStop,
}: {
  progress?: WalkFormsProgress
  patient: boolean
  onStop: () => void
}) {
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
        {progress && <ReadingClock patient={patient} />}
      </div>
      {patient && (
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
  const [patientFor, setPatientFor] = useState('')
  const patient = patientFor === asked
  const readKey = `${asked} ${patient}`
  const [heard, setHeard] = useState<{
    readKey: string
    progress: WalkFormsProgress
  }>()
  const deadlineMs = patient ? PATIENT_ANSWER_DEADLINE_MS : ANSWER_DEADLINE_MS
  const {
    data: answer,
    error,
    isLoading,
    isValidating,
    mutate,
  } = useSWRImmutable(
    asked ? ['pangenome-region', dataset.id, asked, patient] : null,
    ([, , text]) => {
      question.current?.abort()
      const asking = new AbortController()
      question.current = asking
      return regionAnswer(
        dataset,
        examples,
        text,
        AbortSignal.any([asking.signal, AbortSignal.timeout(deadlineMs)]),
        {
          patient,
          onProgress: progress => {
            if (question.current === asking) {
              setHeard({ readKey, progress })
            }
          },
        },
      ).catch((e: unknown) => {
        throw asking.signal.aborted
          ? new Dropped()
          : new Error(deadlineMessage(e, deadlineMs), { cause: e })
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
      setRow('')
      setPatientFor('')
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
          patient={patient}
          onStop={() => {
            question.current?.abort()
            setPatientFor('')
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
          patient={patient}
          onFocus={haplotype => {
            setRow(haplotype ?? '')
          }}
          onKeepReading={() => {
            setPatientFor(asked)
          }}
        />
      )}
    </div>
  )
}
