import { legendItems } from './pangenomeMapLooks.ts'

// What each colour of the marks drawn means, under the map and under the gene
// rows, which mark a change in the same colours
export default function PangenomeLegend({
  drawn,
  reference,
  hint,
}: {
  drawn: ReadonlySet<string>
  // the reference, where its line is drawn again above each row
  reference?: string
  hint?: string
}) {
  return (
    <ul className="ui-legend">
      {reference && (
        <li>
          <span className="ui-reference-line" />
          {reference}, above each row
        </li>
      )}
      {reference && (
        <li>
          <span className="ui-mark aligned" />
          aligns to {reference}
        </li>
      )}
      {legendItems(drawn).map(({ says, looks }) => (
        <li key={says}>
          {looks.map(look => (
            <span
              key={look}
              className={`ui-mark ${look}`}
            />
          ))}
          {says}
        </li>
      ))}
      {hint && <li className="ui-legend-hint">{hint}</li>}
    </ul>
  )
}
