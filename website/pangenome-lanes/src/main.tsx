import { createRoot } from 'react-dom/client'

import LanesPage, { postToParent } from './LanesPage.tsx'
import { messageOf } from './lanesMessages.ts'
import { parseLanesQuery } from './lanesQuery.ts'

const root = document.getElementById('lanes')
if (root) {
  try {
    const query = parseLanesQuery(window.location.search, window.location.hash)
    createRoot(root).render(<LanesPage query={query} />)
  } catch (e) {
    const message = messageOf(e)
    root.textContent = message
    postToParent({ type: 'error', message })
    throw e
  }
}
