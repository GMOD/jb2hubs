import { loadSearchIndex } from '../lib/searchIndex.ts'
import { entryHref, otherVersionsNote } from './searchScoring.ts'
import {
  MIN_SUGGEST_LENGTH,
  suggestEntries,
  suggestionMeta,
  suggestionTitle,
} from './searchSuggestions.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'

// The typeahead is on all 125K pages, and hydrating it as a React island cost
// 210KB of JS per page view — react-dom alone was 178KB — to decorate a form
// that already works as a plain GET to /search. This is the same behaviour
// written against the DOM, sharing the ranking and formatting helpers with the
// /search page, which is still React because it is a real application view.

const OPTION_ID_PREFIX = 'header-search-option-'

export function initHeaderSearch() {
  const form = document.querySelector('.header-search')
  const input = document.getElementById('header-search-input')
  const popup = document.getElementById('header-search-popup')
  const listbox = popup?.querySelector('[role="listbox"]')
  const message = popup?.querySelector('[role="status"]')
  const all = popup?.querySelector('button[type="submit"]')
  if (
    form instanceof HTMLFormElement &&
    input instanceof HTMLInputElement &&
    popup instanceof HTMLElement &&
    listbox instanceof HTMLElement &&
    message instanceof HTMLElement &&
    all instanceof HTMLButtonElement
  ) {
    attach({ form, input, popup, listbox, message, all })
  }
}

function attach({
  form,
  input,
  popup,
  listbox,
  message,
  all,
}: {
  form: HTMLFormElement
  input: HTMLInputElement
  popup: HTMLElement
  listbox: HTMLElement
  message: HTMLElement
  all: HTMLButtonElement
}) {
  // The index is several megabytes; nothing downloads it until the user focuses
  // the box, so the other pages on the site are unaffected by this being in the
  // header of every one of them. loadJsonOnce is also what useSearchIndex
  // fetches through, so the /search page and this box share one download, and
  // it forgets a failed one, so asking again downloads again.
  let index: IndexEntry[] = []
  let status: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
  let open = false
  // -1 means "no suggestion picked", which is what makes Enter run the full
  // search rather than jumping to whichever assembly happens to rank first.
  let highlighted = -1
  let suggestions: IndexEntry[] = []
  let otherVersionsOf: string | undefined
  let options: HTMLAnchorElement[] = []

  const shown = () => open && input.value.trim().length >= MIN_SUGGEST_LENGTH

  // Highlight moves are a class toggle rather than a re-render: rebuilding the
  // rows under the pointer would re-fire the mouseenter that asked for the move.
  const paintHighlight = () => {
    for (const [i, option] of options.entries()) {
      option.classList.toggle('highlighted', i === highlighted)
      option.parentElement?.setAttribute(
        'aria-selected',
        String(i === highlighted),
      )
    }
    if (highlighted >= 0) {
      input.setAttribute(
        'aria-activedescendant',
        `${OPTION_ID_PREFIX}${highlighted}`,
      )
    } else {
      input.removeAttribute('aria-activedescendant')
    }
  }

  const optionRow = (entry: IndexEntry, i: number) => {
    const li = document.createElement('li')
    li.id = `${OPTION_ID_PREFIX}${i}`
    li.setAttribute('role', 'option')
    li.setAttribute('aria-selected', 'false')

    const anchor = document.createElement('a')
    anchor.className = 'ui-option header-search-option'
    anchor.href = entryHref(entry)
    anchor.addEventListener('mouseenter', () => {
      if (highlighted !== i) {
        highlighted = i
        paintHighlight()
      }
    })

    const title = document.createElement('span')
    title.className = 'header-search-title'
    title.textContent = suggestionTitle(entry)

    const meta = document.createElement('span')
    meta.className = 'header-search-meta'
    meta.textContent = suggestionMeta(entry)

    anchor.append(title, meta)
    li.append(anchor)
    options.push(anchor)
    return li
  }

  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'header-search-retry'
  retry.textContent = 'Retry'
  retry.addEventListener('click', () => {
    load()
    input.focus()
  })

  // A live region announces every write, so this writes only on a change.
  const showMessage = (text: string, withRetry = false) => {
    if (message.dataset.text !== text || withRetry !== retry.isConnected) {
      message.dataset.text = text
      message.replaceChildren(text, ...(withRetry ? [retry] : []))
    }
  }

  // The list starts at the box's left edge, which on a phone leaves too little
  // room to its right, so it moves left by whatever would overflow.
  const keepInViewport = () => {
    popup.style.left = ''
    const { left, right } = popup.getBoundingClientRect()
    const overflow = right - (document.documentElement.clientWidth - 8)
    if (overflow > 0) {
      popup.style.left = `${-Math.min(overflow, Math.max(0, left - 8))}px`
    }
  }

  const render = () => {
    const trimmed = input.value.trim()
    const show = shown()
    input.setAttribute('aria-expanded', String(show))
    popup.hidden = !show
    options = []
    listbox.replaceChildren(
      ...(show ? suggestions.map((entry, i) => optionRow(entry, i)) : []),
    )
    listbox.hidden = options.length === 0
    if (show) {
      if (status === 'failed') {
        showMessage("Couldn't load the genome list. ", true)
      } else if (suggestions.length === 0) {
        showMessage(
          status === 'ready' ? `No genomes match “${trimmed}”` : 'Loading…',
        )
      } else {
        showMessage(otherVersionsOf ? otherVersionsNote(otherVersionsOf) : '')
      }
      all.textContent = `See all results for “${trimmed}”`
      keepInViewport()
    }
    paintHighlight()
  }

  const requery = () => {
    const result = suggestEntries(index, input.value)
    suggestions = result.entries
    otherVersionsOf = result.otherVersionsOf
    render()
  }

  function load() {
    if (status === 'idle' || status === 'failed') {
      status = 'loading'
      render()
      loadSearchIndex().then(
        data => {
          index = data
          status = 'ready'
          requery()
        },
        () => {
          status = 'failed'
          render()
        },
      )
    }
  }

  input.addEventListener('focus', () => {
    open = true
    load()
    render()
  })

  input.addEventListener('input', () => {
    open = true
    highlighted = -1
    load()
    requery()
  })

  input.addEventListener('keydown', e => {
    // Enter and the arrows belong to an input method while it is composing a
    // character, not to the list.
    if (e.isComposing) {
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      // Rebuild only when the arrow is what opened the list: rebuilding while it
      // is already up would re-fire mouseenter under a resting pointer and steal
      // the selection back.
      const wasShown = shown()
      open = true
      highlighted = Math.min(highlighted + 1, suggestions.length - 1)
      if (wasShown) {
        paintHighlight()
      } else {
        render()
      }
    } else if (e.key === 'ArrowUp') {
      // Only while the list is up. Unconditionally preventing default would eat
      // the keystroke in a closed box, where ArrowUp is the browser's own "jump
      // to the start of the input" and nothing here has a use for it.
      if (shown()) {
        e.preventDefault()
        highlighted = Math.max(highlighted - 1, -1)
        paintHighlight()
      }
    } else if (e.key === 'Enter') {
      // Only an arrowed-to suggestion hijacks Enter; otherwise the form submits
      // to /search normally, which is also the no-JS path.
      const active = highlighted >= 0 ? suggestions[highlighted] : undefined
      if (shown() && active) {
        e.preventDefault()
        window.location.assign(entryHref(active))
      }
    } else if (e.key === 'Escape') {
      open = false
      highlighted = -1
      render()
    }
  })

  document.addEventListener('mousedown', e => {
    if (e.target instanceof Node && !form.contains(e.target)) {
      open = false
      render()
    }
  })

  // Tabbing away closes the list too. A press inside it keeps focus in the box,
  // or a browser that does not focus a clicked link (Safari) would close the
  // list under the pointer before its click landed.
  popup.addEventListener('mousedown', e => {
    e.preventDefault()
  })
  form.addEventListener('focusout', e => {
    if (!(e.relatedTarget instanceof Node && form.contains(e.relatedTarget))) {
      open = false
      highlighted = -1
      render()
    }
  })
}
