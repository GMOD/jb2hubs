import { Fragment } from 'react'

import ErrorWithRetry from './ErrorWithRetry.tsx'
import styles from './SearchPage.module.css'
import { RS_ID, genomeLabel } from './placeQuery.ts'

import type { usePlaceAnswer } from '../hooks/usePlaceAnswer.ts'
import type { PlaceTarget } from './placeQuery.ts'

function listed(names: string[]) {
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
    : (names[0] ?? '')
}

// The line that answers a search for a place in a genome: links that open it, or
// why there are none. `quiet` is a search with results of its own, where only an
// answer is worth a line.
export default function PlaceLine({
  target,
  lookup,
  quiet,
}: {
  target: PlaceTarget
  lookup: ReturnType<typeof usePlaceAnswer>
  quiet: boolean
}) {
  const { answer, error, looking, retry } = lookup
  if (answer?.links.length) {
    return (
      <p className={styles.place}>
        Open {answer.place} in JBrowse:{' '}
        {answer.links.map((link, i) => (
          <Fragment key={link.href}>
            {i > 0 ? ' · ' : ''}
            <a
              href={link.href}
              title={link.title}
            >
              {link.label}
            </a>
          </Fragment>
        ))}
      </p>
    )
  }
  if (quiet) {
    return null
  }
  const names = listed(target.genomes.map(genomeLabel))
  const what = target.kind === 'gene' ? target.symbol : target.loc
  return error ? (
    <ErrorWithRetry
      error={error}
      onRetry={retry}
      context={`Couldn't look ${what} up in ${names}`}
      className="ui-error"
    />
  ) : (
    <p className={styles.noResults}>
      {looking
        ? `Looking for ${what} in ${names}…`
        : answer?.without.length
          ? `No ${RS_ID.test(what) ? 'variant' : 'gene'} named “${what}” in ${listed(answer.without)}.`
          : `${names} can’t be searched by gene name.`}
    </p>
  )
}
