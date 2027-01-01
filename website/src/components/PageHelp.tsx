import '../styles/ui.css'

import { useState } from 'react'

import Modal from './Modal.tsx'

import type { ReactNode } from 'react'

const LABEL = 'How this page works'

// The `?` beside a tool page's form, and the help dialog it opens
export default function PageHelp({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="ui-btn-help"
        title={LABEL}
        aria-label={LABEL}
        onClick={() => {
          setOpen(true)
        }}
      >
        ?
      </button>
      {open && (
        <Modal
          title={LABEL}
          onClose={() => {
            setOpen(false)
          }}
        >
          {children}
        </Modal>
      )}
    </>
  )
}
