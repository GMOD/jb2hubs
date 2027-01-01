import PageHelp from './PageHelp.tsx'

// What the gene-order figure's marks can and cannot mean
export default function GeneOrderHelp() {
  return (
    <PageHelp>
      <p>
        Each row is one species. We take the reference gene and its nearest
        protein-coding neighbors, and draw the ortholog NCBI pairs with each.
      </p>
      <dl className="ui-help">
        <dt>Crossing ribbon</dt>
        <dd>A change of gene order between two neighboring rows.</dd>

        <dt>Mirrored rows</dt>
        <dd>
          A row whose genes run the other way is turned around to read in the
          reference&rsquo;s order.
        </dd>

        <dt>Blank</dt>
        <dd>
          NCBI pairs no gene there with the reference&rsquo;s. The gene may be
          lost, or it may be unannotated, in an assembly gap, or a duplicate
          NCBI left unpaired. NCBI weighs a gene&rsquo;s neighbors when it pairs
          orthologs, so a gene that has moved is more likely to go unpaired.
        </dd>

        <dt>Dashed box</dt>
        <dd>
          A gene placed elsewhere in that genome: on another chromosome, far
          along this one, or on a scaffold the assembly has not placed, which
          need not be a rearrangement. Drawn in the even spacing only.
        </dd>
      </dl>
    </PageHelp>
  )
}
