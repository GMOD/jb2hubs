import '../styles/ui.css'
import './Autocomplete.css'

import { useRef, useState } from 'react'

import { useCombobox } from '../hooks/useCombobox.ts'
import { useDebouncedValue } from '../hooks/useDebouncedValue.ts'
import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import { optionNamed, rankOptions } from '../utils/rankOptions.ts'

const MAX_SHOWN = 100

interface AutocompleteOption {
  value: string
  label: string
}

// What an async backend answered for one search. A rejection is shown the same
// way as an `error`, so an outage does not read as "no results".
interface QueryAnswer {
  options: AutocompleteOption[]
  error?: string
}

interface Props {
  // Static option list (fuzzy-ranked locally). Omit when using queryOptions.
  options?: AutocompleteOption[]
  // Database-like async backend: given the current search string, returns the
  // ranked options to show. Its identity is the backend's, so a caller keeps it
  // stable (useCallback): a new function asks again.
  queryOptions?: (search: string) => Promise<QueryAnswer>
  // The option some text is without asking the backend, for text that is left
  // before the answer to it arrives
  readText?: (text: string) => AutocompleteOption | undefined
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  id?: string
  // For a box a click just added
  autoFocus?: boolean
}

function ClearIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  )
}

export default function Autocomplete({
  options = [],
  queryOptions,
  readText,
  value,
  onChange,
  placeholder = 'Search...',
  disabled = false,
  id,
  autoFocus,
}: Props) {
  const [inputValue, setInputValue] = useState('')
  // Remembers the picked option so async mode can label the input without the
  // selection necessarily being in the latest query results.
  const [pickedOption, setPickedOption] = useState<AutocompleteOption | null>(
    null,
  )
  const inputRef = useRef<HTMLInputElement>(null)

  const selectedOption =
    pickedOption?.value === value
      ? pickedOption
      : options.find(o => o.value === value)

  const [open, setOpen] = useState(false)
  const showList = open && !disabled
  // Asked once the text holds still, whenever the list is open, so focusing the
  // box asks the backend for its default (empty-query) list. A new backend
  // asks again. An answer carrying an error is thrown rather than kept, so the
  // same text asks again later.
  const settled = useDebouncedValue(inputValue, 220)
  const { data, error } = useSWRImmutable(
    queryOptions && showList ? ['autocomplete', queryOptions, settled] : null,
    async ([, ask, search]) => {
      const res = await ask(search)
      if (res.error !== undefined) {
        throw new Error(res.error)
      }
      return res
    },
    LIVE_QUERY,
  )
  const failure = error instanceof Error ? error.message : String(error)
  const answered = error
    ? {
        options: [],
        error: failure,
      }
    : data
  // Async (adapter) mode shows the backend's answer for exactly the text in the
  // box, and nothing while that answer is on its way, so Enter cannot pick from
  // the previous search's list. Static mode runs the shared ranked + capped
  // fuzzy match locally, so a thousand-gene list ranks the best symbol first
  // instead of dumping every hit in source order.
  const answer = queryOptions && settled === inputValue ? answered : undefined
  const searching = queryOptions !== undefined && answer === undefined
  const ranked = queryOptions
    ? (answer?.options ?? [])
    : rankOptions(inputValue, options, MAX_SHOWN + 1)
  const truncated = !queryOptions && ranked.length > MAX_SHOWN
  const filteredOptions = truncated ? ranked.slice(0, MAX_SHOWN) : ranked

  const close = () => {
    setInputValue('')
  }

  const pick = (option: AutocompleteOption) => {
    setPickedOption(option)
    onChange(option.value)
    close()
  }

  const combobox = useCombobox({
    open,
    setOpen,
    optionCount: filteredOptions.length,
    // A list that changes length under the same text (a re-asked backend, new
    // static options) starts over too, so the highlight never names a row past
    // its end.
    resetKey: `${inputValue}\n${filteredOptions.length}`,
    onPick: index => {
      const option = filteredOptions[index]
      if (option) {
        pick(option)
      }
    },
    onClose: close,
  })
  const { highlighted, setHighlighted, listboxId, optionId } = combobox

  return (
    <div className="ui-combobox">
      <div
        className={`autocomplete-input-wrapper${disabled ? ' disabled' : ''}`}
        // An option's mousedown prevents default below, so picking one never
        // blurs the box; anything else that takes focus closes the list, except
        // Clear, which is part of the box. Text that is an option in full is
        // picked, before the click that left the box lands: a region typed and
        // then "Open synteny view" opened the whole genome. Other text is
        // dropped.
        onBlur={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            const typed = showList
              ? (readText?.(inputValue) ??
                optionNamed(inputValue, filteredOptions))
              : undefined
            setOpen(false)
            if (typed) {
              pick(typed)
            } else {
              close()
            }
          }
        }}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          autoFocus={autoFocus}
          value={open ? inputValue : (selectedOption?.label ?? '')}
          onChange={e => {
            setInputValue(e.target.value)
            setOpen(true)
          }}
          onFocus={() => {
            setOpen(true)
          }}
          onKeyDown={e => {
            combobox.onKeyDown(e)
          }}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            showList && filteredOptions.length > 0
              ? optionId(highlighted)
              : undefined
          }
          className="autocomplete-input"
        />
        {value && !disabled && (
          <button
            type="button"
            className="autocomplete-clear"
            onClick={() => {
              setPickedOption(null)
              onChange('')
              close()
              inputRef.current?.focus()
            }}
            aria-label="Clear"
          >
            <ClearIcon />
          </button>
        )}
      </div>
      {showList && (
        // Chrome puts a scrollable list in the tab order, and tabbing into it
        // blurs the input, which unmounts the list and drops focus on <body>.
        <ul
          id={listboxId}
          className="ui-listbox"
          role="listbox"
          aria-busy={searching}
          tabIndex={-1}
        >
          {searching ? (
            <li className="ui-listbox-note">Searching…</li>
          ) : answer?.error ? (
            <li className="ui-listbox-note">Search failed ({answer.error})</li>
          ) : filteredOptions.length === 0 ? (
            <li className="ui-listbox-note">No results found</li>
          ) : (
            filteredOptions.map((option, index) => (
              <li
                key={option.value}
                id={optionId(index)}
                role="option"
                aria-selected={index === highlighted}
                className={`ui-option ${index === highlighted ? 'highlighted' : ''} ${option.value === value ? 'selected' : ''}`}
                // A callback ref runs on every render of the highlighted row,
                // which is exactly when it may have moved out of view.
                ref={
                  index === highlighted
                    ? el => {
                        el?.scrollIntoView({ block: 'nearest' })
                      }
                    : undefined
                }
                onMouseDown={e => {
                  e.preventDefault()
                  pick(option)
                  setOpen(false)
                }}
                onMouseEnter={() => {
                  setHighlighted(index)
                }}
              >
                {option.label}
              </li>
            ))
          )}
          {truncated && !searching && (
            <li className="ui-listbox-note">
              Showing the first {MAX_SHOWN}. Keep typing to narrow the list.
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
