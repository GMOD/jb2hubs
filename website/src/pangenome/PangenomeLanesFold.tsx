import { useEffect, useRef, useState } from 'react'

import { lanesMessageFrom } from '../../pangenome-lanes/src/lanesMessages.ts'
import {
  LANES_DEADLINE_MS,
  lanesCaptionsShown,
  lanesFrameStep,
} from './pangenomeLanesFrame.ts'

import type { LanesFrameState } from './pangenomeLanesFrame.ts'

interface LanesFrameProps {
  src: string
  launchUrl?: string
  expectedHeight: number
  minWidth?: number
}

function LanesFrame({
  src,
  launchUrl,
  expectedHeight,
  minWidth,
  onPhase,
}: LanesFrameProps & { onPhase: (phase: LanesFrameState['phase']) => void }) {
  const [srcWhenOpened] = useState(src)
  const frame = useRef<HTMLIFrameElement>(null)
  const [state, setState] = useState<LanesFrameState>({ phase: 'reading' })
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = lanesMessageFrom(
        event,
        window.location.origin,
        frame.current?.contentWindow ?? null,
      )
      if (message) {
        setState(s => lanesFrameStep(s, message))
      }
    }
    window.addEventListener('message', onMessage)
    const timer = setTimeout(() => {
      setState(s => lanesFrameStep(s, { type: 'deadline' }))
    }, LANES_DEADLINE_MS)
    return () => {
      window.removeEventListener('message', onMessage)
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => {
    onPhase(state.phase)
  }, [onPhase, state.phase])
  return state.phase === 'failed' ? (
    <p className="ui-note">
      {state.why}{' '}
      {launchUrl && (
        <a
          href={launchUrl}
          target="_blank"
          rel="noreferrer"
        >
          Multiway synteny ↗
        </a>
      )}
    </p>
  ) : (
    <>
      {state.phase === 'reading' && (
        <div
          className="ui-reading"
          role="status"
        >
          <span
            className="ui-spinner"
            aria-hidden="true"
          />
          <span>Reading the lanes…</span>
        </div>
      )}
      {minWidth && (
        <p className="ui-hint ui-lanes-scroll-hint">
          The rows go on to the right. Scroll them sideways.
        </p>
      )}
      <div className="ui-lanes-scroll">
        <iframe
          ref={frame}
          className="ui-lanes-frame"
          data-phase={state.phase}
          src={srcWhenOpened}
          title="Haplotype lanes"
          style={{ height: state.height ?? expectedHeight, minWidth }}
        />
      </div>
    </>
  )
}

export default function PangenomeLanesFold({
  title,
  about,
  genesDrawn,
  startsOpen = false,
  ...frame
}: LanesFrameProps & {
  title: string
  about?: readonly string[]
  genesDrawn?: string
  startsOpen?: boolean
}) {
  const [open, setOpen] = useState(startsOpen)
  const [phase, setPhase] = useState<LanesFrameState['phase']>('reading')
  const captions = open && lanesCaptionsShown(phase)
  return (
    <details
      className="ui-fold ui-lanes-fold"
      open={open}
      onToggle={e => {
        setOpen(e.currentTarget.open)
      }}
    >
      <summary>{title}</summary>
      {captions &&
        about?.map(paragraph => (
          <p
            key={paragraph}
            className="ui-hint ui-lanes-about"
          >
            {paragraph}
          </p>
        ))}
      {open && (
        <LanesFrame
          {...frame}
          onPhase={setPhase}
        />
      )}
      {captions && genesDrawn && <p className="ui-hint">{genesDrawn}</p>}
    </details>
  )
}
