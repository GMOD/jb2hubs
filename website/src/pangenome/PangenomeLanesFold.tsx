import { useEffect, useRef, useState } from 'react'

import {
  coloursEnvelope,
  lanesMessageFrom,
} from '../../pangenome-lanes/src/lanesMessages.ts'
import PangenomeLegend from './PangenomeLegend.tsx'
import {
  LANES_DEADLINE_MS,
  lanesCaptionsShown,
  lanesFrameStep,
} from './pangenomeLanesFrame.ts'

import type { LanesFrameState } from './pangenomeLanesFrame.ts'

// About a screen's half, so a reader who scrolls finds the lanes drawn
const NEAR_SCREEN = '400px 0px'

interface LanesFrameProps {
  src: string
  launchUrl?: string
  expectedHeight: number
  // the squares its rows' names have, which a click on the map changes
  colours?: Readonly<Record<string, string>>
}

function ReadingLanes() {
  return (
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
  )
}

// Whether the element has come within `NEAR_SCREEN` of the screen
function useNearScreen() {
  const ref = useRef<HTMLDetailsElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin: NEAR_SCREEN },
    )
    if (ref.current) {
      observer.observe(ref.current)
    }
    return () => {
      observer.disconnect()
    }
  }, [])
  return { ref, near }
}

function LanesFrame({
  src,
  launchUrl,
  expectedHeight,
  colours,
  onState,
}: LanesFrameProps & { onState: (state: LanesFrameState) => void }) {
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
    onState(state)
  }, [onState, state])
  const { phase } = state
  const painted = JSON.stringify(colours ?? {})
  useEffect(() => {
    if (phase === 'ready') {
      frame.current?.contentWindow?.postMessage(
        coloursEnvelope(painted),
        window.location.origin,
      )
    }
  }, [phase, painted])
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
      {state.phase === 'reading' && <ReadingLanes />}
      <iframe
        ref={frame}
        className="ui-lanes-frame"
        data-phase={state.phase}
        src={srcWhenOpened}
        title="Haplotype lanes"
        style={{ height: state.height ?? expectedHeight }}
      />
    </>
  )
}

// The lanes are JBrowse in a frame, on the page's own thread, so an open fold
// loads them once it is near the screen and the graph above it has settled
export default function PangenomeLanesFold({
  title,
  about,
  reference,
  aligned,
  startsOpen = false,
  graphPending = false,
  ...frame
}: LanesFrameProps & {
  title: string
  about?: readonly string[]
  // the reference's name, for the key under rows that are read against it
  reference?: string
  aligned?: string
  startsOpen?: boolean
  graphPending?: boolean
}) {
  const [open, setOpen] = useState(startsOpen)
  const [state, setState] = useState<LanesFrameState>({ phase: 'reading' })
  const { ref, near } = useNearScreen()
  // a graph drawn again, as in the other layout, doesn't unload the lanes
  const [waits, setWaits] = useState(graphPending)
  if (waits && !graphPending) {
    setWaits(false)
  }
  const captions = open && lanesCaptionsShown(state.phase)
  const looks = state.phase === 'ready' ? state.looks : undefined
  return (
    <details
      ref={ref}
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
      {open &&
        (near && !waits ? (
          <>
            <LanesFrame
              {...frame}
              onState={setState}
            />
            {captions && looks && (looks.length > 0 || aligned) && (
              <PangenomeLegend
                drawn={new Set(looks)}
                reference={reference}
                aligned={aligned}
              />
            )}
          </>
        ) : (
          <>
            {near && <ReadingLanes />}
            <div
              className="ui-lanes-room"
              style={{ height: frame.expectedHeight }}
            />
          </>
        ))}
    </details>
  )
}
