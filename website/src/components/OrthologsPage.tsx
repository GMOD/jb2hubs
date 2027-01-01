import '../styles/ui.css'

import { useTitlePrefix } from '../hooks/useTitlePrefix.ts'
import GeneIdentityLine from './GeneIdentityLine.tsx'
import GeneQueryForm, { useGeneQuery } from './GeneQueryForm.tsx'
import OrthologHelp from './OrthologHelp.tsx'
import OrthologSection from './OrthologSection.tsx'

// /orthologs: every ortholog of a gene in the genomes we host, grouped by
// clade, on the same ?gene=&ref= as /gene plus scope= for the clade NCBI is
// asked about. /gene's preview links here.
export default function OrthologsPage() {
  const query = useGeneQuery()
  const { identity } = query
  useTitlePrefix(identity?.symbol)

  return (
    <div>
      <p className="ui-lede">
        Every species we host a genome for that has an ortholog of the gene,
        grouped by clade, each one click from JBrowse.
      </p>
      <GeneQueryForm
        query={query}
        help={<OrthologHelp page="orthologs" />}
      />
      {identity && (
        <>
          <GeneIdentityLine identity={identity} />
          <OrthologSection identity={identity} />
        </>
      )}
    </div>
  )
}
