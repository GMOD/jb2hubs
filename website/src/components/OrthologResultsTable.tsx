import { useMemo, useState } from 'react'

import { downloadText } from '../lib/downloadText.ts'
import { ncbiGeneUrl } from '../lib/externalLinks.ts'
import { LaunchLink } from './DesktopLaunch.tsx'
import ExternalLink from './ExternalLink.tsx'
import OrthologLaunchBar from './OrthologLaunchBar.tsx'
import { formatSpan } from './multiSyntenyLayout.ts'
import { MAX_PICKED_GENOMES, canTickAnother } from './multiSyntenyPicker.ts'
import { cladeNames, groupByClade } from './orthologClades.ts'
import { orthoSyntenyUrl, syntenyLinks } from './orthologLaunches.ts'
import {
  geneSpanRatio,
  matchesQuery,
  orthologsToTsv,
  spanText,
  strandText,
  typicalSpan,
} from './orthologResults.ts'
import { COMMON_TAX_RANK, geneUrl } from './referenceSpecies.ts'

import type { DrilldownData } from './multiSyntenyDrilldown.ts'
import type { OrthologResult } from './orthologResults.ts'
import type { SyntenyLink } from './syntenyPairIndex.ts'
import type { ReactNode } from 'react'

// A row's launches: JBrowse on its own genome, synteny against the reference
// where we host that alignment, and the protein browser. Each sits in a fixed
// slot, so a row without synteny leaves a gap instead of shifting Protein left.
export function OrthologLinks({
  result: r,
  link,
  refResult,
  drilldown,
}: {
  result: OrthologResult
  link: SyntenyLink | undefined
  refResult: OrthologResult | undefined
  // undefined until the catalog of alignments has loaded
  drilldown: DrilldownData | undefined
}) {
  const isRef = r.assembly.accession === refResult?.assembly.accession
  return (
    <span className="orthologs-links">
      <LaunchLink
        href={r.jbrowseUrl}
        title={`Open ${r.assembly.scientificName} at ${r.geneSymbol} (${r.chromosome}) in JBrowse`}
      >
        JBrowse
      </LaunchLink>
      {link ? (
        <LaunchLink
          href={orthoSyntenyUrl(r, link, refResult)}
          title={`Open pairwise synteny: reference vs ${r.assembly.scientificName}, both centered on ${r.geneSymbol}`}
        >
          Synteny
        </LaunchLink>
      ) : isRef || !drilldown ? (
        <span />
      ) : (
        <span
          className="orthologs-no-link"
          title={
            drilldown.unavailable
              ? 'The list of whole-genome alignments did not load'
              : 'We host no whole-genome alignment between this assembly and the reference'
          }
        >
          –
        </span>
      )}
      <a
        href={geneUrl('/protein-browser/', r.geneSymbol, r.assembly.taxonId)}
        title={`Open ${r.geneSymbol} in the ${r.assembly.scientificName} protein browser`}
      >
        Protein
      </a>
    </span>
  )
}

// Marks coordinates as those of the version NCBI annotated, where that is not
// the version we host.
export function OtherVersionNote({ result }: { result: OrthologResult }) {
  return result.otherVersion ? (
    <span
      className="orthologs-model-label"
      title={`NCBI places this gene on ${result.otherVersion}, another version of the assembly we host. The location opens on ours wherever the two versions share the sequence.`}
    >
      NCBI: {result.otherVersion}
    </span>
  ) : null
}

interface ResultRowProps {
  result: OrthologResult
  symbol: string
  isRef: boolean
  clade: string
  // the median span of the gene in that clade
  typical: number | undefined
  link: SyntenyLink | undefined
  refResult: OrthologResult | undefined
  drilldown: DrilldownData | undefined
  ticked: boolean
  tickable: boolean
  onTick: () => void
}

// The ortholog's own symbol shows only where it differs from the query's: in
// 636 of 641 TP53 rows it would repeat "TP53", and the rows where NCBI names
// it otherwise (LOC…, actb1) are the ones worth a look.
function ResultRow({
  result: r,
  symbol,
  isRef,
  clade,
  typical,
  link,
  refResult,
  drilldown,
  ticked,
  tickable,
  onTick,
}: ResultRowProps) {
  const model = COMMON_TAX_RANK.has(r.assembly.taxonId)
  const renamed = r.geneSymbol.toLowerCase() !== symbol.toLowerCase()
  return (
    <tr
      className={isRef ? 'orthologs-row-ref' : undefined}
      title={
        isRef ? 'The reference species your search started from' : undefined
      }
    >
      <td className="orthologs-tick">
        {!isRef && (
          <input
            type="checkbox"
            checked={ticked}
            disabled={!ticked && !tickable}
            title={
              !ticked && !tickable
                ? `At most ${MAX_PICKED_GENOMES} genomes`
                : undefined
            }
            onChange={onTick}
            aria-label={`Open ${r.assembly.scientificName} with the others ticked`}
          />
        )}
      </td>
      <td>
        <em className={model ? 'orthologs-model' : undefined}>
          {r.assembly.scientificName}
        </em>
        {r.assembly.commonName ? ` (${r.assembly.commonName})` : ''}
        {renamed && (
          <>
            {' · '}
            <ExternalLink
              href={ncbiGeneUrl(r.geneId)}
              title={`NCBI names this ortholog ${r.geneSymbol}`}
            >
              {r.geneSymbol}
            </ExternalLink>
          </>
        )}
      </td>
      <td>
        <a href={`/accession/${r.assembly.accession}/`}>
          {r.assembly.accession}
        </a>
        <OtherVersionNote result={r} />
      </td>
      <td className="orthologs-loc">
        {spanText(r.chromosome, r.begin, r.end)}
      </td>
      <td className="orthologs-strand">{strandText(r.strand)}</td>
      <td className="orthologs-loc">
        <SpanCell
          result={r}
          clade={clade}
          typical={typical}
        />
      </td>
      <td className="orthologs-actions">
        <OrthologLinks
          result={r}
          link={link}
          refResult={refResult}
          drilldown={drilldown}
        />
      </td>
    </tr>
  )
}

// A gene several times longer or shorter than is usual in its clade is worth a
// second look: an expanded intron, a fragmented annotation, or a different
// gene model. Against the reference's span instead, human BRCA1 marked 179 of
// 181 birds: the gene is 21 kb in chicken and six times that in human
// (2026-12-31).
const SPAN_OUTLIER = 3

function SpanCell({
  result,
  clade,
  typical,
}: {
  result: OrthologResult
  clade: string
  typical: number | undefined
}) {
  const ratio = typical && geneSpanRatio(result, typical)
  const outlier =
    ratio !== undefined && (ratio > SPAN_OUTLIER || ratio < 1 / SPAN_OUTLIER)
  return (
    <>
      {formatSpan(result.end - result.begin + 1)}
      {outlier && (
        <span
          className="orthologs-model-label"
          title={`${ratio.toFixed(1)}× the median span in ${clade}: an expanded intron, a fragmented annotation, or a different gene model`}
        >
          ×{ratio < 1 ? ratio.toFixed(2) : ratio.toFixed(1)}
        </span>
      )}
    </>
  )
}

function clades(
  rows: OrthologResult[],
  lineages: Map<number, Set<number>> | undefined,
  refTaxId: number,
) {
  return lineages
    ? groupByClade(rows, r => r.assembly.taxonId, lineages, refTaxId)
    : [{ label: 'All species', rows }]
}

interface OrthologResultsTableProps {
  symbol: string
  results: OrthologResult[]
  refTaxId: number
  refResult: OrthologResult | undefined
  drilldown: DrilldownData | undefined
  lineages: Map<number, Set<number>> | undefined
  toolbarStart?: ReactNode
}

export default function OrthologResultsTable({
  symbol,
  results,
  refTaxId,
  refResult,
  drilldown,
  lineages,
  toolbarStart,
}: OrthologResultsTableProps) {
  const pairIndex = drilldown?.index
  const [query, setQuery] = useState('')
  const [syntenyOnly, setSyntenyOnly] = useState(false)
  // Which clade sections the reader opened or closed, over the default: the
  // first group while browsing, every group with a hit while filtering. Each
  // has its own, and a changed filter starts afresh, or "Collapse all" hid the
  // rows the next filter found.
  const [browsed, setBrowsed] = useState<Record<string, boolean>>({})
  const [sifted, setSifted] = useState<Record<string, boolean>>({})
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())

  const refAccession = refResult?.assembly.accession

  // One link lookup per row, done once rather than per render pass: with several
  // hundred rows this is the only thing in the table that isn't cheap.
  const links = useMemo(
    () => syntenyLinks(results, pairIndex, refAccession),
    [results, pairIndex, refAccession],
  )

  const filtered = useMemo(
    () =>
      results.filter(
        r =>
          matchesQuery(
            r,
            query,
            cladeNames(lineages?.get(r.assembly.taxonId)),
          ) &&
          (!syntenyOnly || links.has(r.assembly.accession)),
      ),
    [results, query, syntenyOnly, links, lineages],
  )

  // Cutting several hundred alphabetised binomials into Primates / Rodents /
  // Birds makes the answer readable. The section withholds the table until the
  // lineages land, so one flat group means they timed out or failed.
  const groups = useMemo(
    () => clades(filtered, lineages, refTaxId),
    [filtered, lineages, refTaxId],
  )
  // Of every row in the clade, whatever the filter leaves of it
  const typical = useMemo(
    () =>
      new Map(
        clades(results, lineages, refTaxId).map(g => [
          g.label,
          typicalSpan(g.rows),
        ]),
      ),
    [results, lineages, refTaxId],
  )

  // The first group is the reference's own, which groupByClade leads with.
  const filtering = query.trim() !== '' || syntenyOnly
  const [toggled, setToggled] = filtering
    ? [sifted, setSifted]
    : [browsed, setBrowsed]
  const isOpen = (label: string, i: number) =>
    toggled[label] ?? (filtering || i === 0)

  const syntenyCount = links.size
  const allOpen = groups.every((g, i) => isOpen(g.label, i))
  const tickable = canTickAnother(ticked.size)
  const picked = results.filter(r => ticked.has(r.assembly.accession))
  const tick = (accession: string) => {
    const next = new Set(ticked)
    if (!next.delete(accession)) {
      next.add(accession)
    }
    setTicked(next)
  }

  return (
    <>
      <div className="orthologs-toolbar">
        {toolbarStart}
        <input
          type="search"
          className="ui-input orthologs-filter"
          value={query}
          onChange={e => {
            setQuery(e.target.value)
            setSifted({})
          }}
          placeholder="Species, clade or accession"
          aria-label="Filter the ortholog rows"
        />
        <label
          className="orthologs-toggle"
          title="Only the species we host a whole-genome alignment against the reference for"
        >
          <input
            type="checkbox"
            checked={syntenyOnly}
            disabled={syntenyCount === 0}
            onChange={e => {
              setSyntenyOnly(e.target.checked)
              setSifted({})
            }}
          />
          With synteny
          {drilldown && !drilldown.unavailable ? ` (${syntenyCount})` : ''}
        </label>
        <span className="orthologs-count">
          {filtered.length === results.length
            ? `${results.length} species`
            : `${filtered.length} of ${results.length} species`}
          {ticked.size === 0 && ' · tick rows to open together'}
        </span>
        {groups.length > 1 && (
          <button
            className="ui-linkbtn"
            onClick={() => {
              setToggled(
                Object.fromEntries(groups.map(g => [g.label, !allOpen])),
              )
            }}
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
        <button
          className="ui-linkbtn"
          onClick={() => {
            downloadText(`${symbol}_orthologs.tsv`, orthologsToTsv(filtered))
          }}
          title="The rows currently shown, as a tab-separated file"
        >
          Download TSV
        </button>
      </div>

      {filtered.length === 0 ? (
        <p className="ui-hint">No ortholog rows match this filter.</p>
      ) : (
        groups.map((group, i) => {
          const open = isOpen(group.label, i)
          return (
            <section
              key={group.label}
              className="orthologs-group"
            >
              <h3 className="orthologs-group-head">
                <button
                  className="orthologs-group-btn"
                  aria-expanded={open}
                  onClick={() => {
                    setToggled(t => ({ ...t, [group.label]: !open }))
                  }}
                >
                  <span className="orthologs-caret">{open ? '▾' : '▸'}</span>
                  {group.label}
                  <span className="orthologs-group-count">
                    {group.rows.length}
                  </span>
                </button>
              </h3>
              {open && (
                <div className="table-scroll">
                  <table className="orthologs-table">
                    <thead>
                      <tr>
                        <th aria-label="Tick to open together" />
                        <th>Species</th>
                        <th>Assembly</th>
                        <th>Location</th>
                        <th className="orthologs-strand">Strand</th>
                        <th>Span</th>
                        <th>Open in</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map(r => (
                        <ResultRow
                          key={r.assembly.accession}
                          result={r}
                          symbol={symbol}
                          isRef={r.assembly.accession === refAccession}
                          clade={group.label}
                          typical={typical.get(group.label)}
                          link={links.get(r.assembly.accession)}
                          refResult={refResult}
                          drilldown={drilldown}
                          ticked={ticked.has(r.assembly.accession)}
                          tickable={tickable}
                          onTick={() => {
                            tick(r.assembly.accession)
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )
        })
      )}

      {picked.length > 0 && (
        <OrthologLaunchBar
          picked={picked}
          results={results}
          refResult={refResult}
          drilldown={drilldown}
          lineages={lineages}
          onClear={() => {
            setTicked(new Set())
          }}
        />
      )}
    </>
  )
}
