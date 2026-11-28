import { forwardRef, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { cardMeta, type PartyCard } from "../../lib/party"
import { Poster } from "../FilmCard"
import { IconBookmark, IconStar } from "../Icons"

interface Props {
  card: PartyCard
  hostName: string
  onVote: (yes: boolean) => void
}

export interface SwipeCardHandle {
  /** Per Knopf abstimmen: Karte fliegt in die Richtung raus. */
  fling: (yes: boolean) => void
}

/** Ab so viel Weg (px) oder Tempo (px/ms) zählt das Loslassen als Wisch. */
const DISTANCE = 110
const VELOCITY = 0.55
const OUT_MS = 260

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

/**
 * Filmkarte, die dem Finger folgt: nach rechts = will ich sehen, nach links = eher nicht.
 * Antippen zeigt die Handlung.
 */
const SwipeCard = forwardRef<SwipeCardHandle, Props>(function SwipeCard({ card, hostName, onVote }, ref) {
  const el = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; t: number; dx: number; dy: number; moved: boolean; vx: number } | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [info, setInfo] = useState(false)

  function paint(dx: number, dy: number, animate: boolean) {
    const node = el.current
    if (!node) return
    node.style.transition = animate ? `transform ${OUT_MS}ms cubic-bezier(.2,.8,.3,1)` : "none"
    node.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${dx / 18}deg)`
    const p = Math.max(-1, Math.min(1, dx / DISTANCE))
    node.style.setProperty("--pull-yes", String(Math.max(0, p)))
    node.style.setProperty("--pull-no", String(Math.max(0, -p)))
  }

  function leave(yes: boolean, dy = 0) {
    if (leaving) return
    setLeaving(true)
    if (reducedMotion()) { onVote(yes); return }
    const w = window.innerWidth
    paint(yes ? w * 1.2 : -w * 1.2, dy + 40, true)
    window.setTimeout(() => onVote(yes), OUT_MS - 40)
  }

  useImperativeHandle(ref, () => ({ fling: (yes: boolean) => leave(yes) }))

  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (leaving || e.button > 0) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, dy: 0, moved: false, vx: 0 }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const now = performance.now()
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    d.vx = (dx - d.dx) / Math.max(1, now - d.t)
    d.t = now
    d.dx = dx
    d.dy = dy
    if (!d.moved && Math.hypot(dx, dy) > 6) d.moved = true
    if (d.moved) paint(dx, dy * 0.35, false)
  }

  function up(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (!d.moved) { setInfo((v) => !v); return }
    if (d.dx > DISTANCE || (d.dx > 30 && d.vx > VELOCITY)) leave(true, d.dy * 0.35)
    else if (d.dx < -DISTANCE || (d.dx < -30 && d.vx < -VELOCITY)) leave(false, d.dy * 0.35)
    else paint(0, 0, true)
  }

  function cancel() {
    drag.current = null
    paint(0, 0, true)
  }

  const meta = cardMeta(card)
  return (
    <div
      ref={el}
      className={`swipe-card${info ? " show-info" : ""}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      role="group"
      aria-roledescription="Filmkarte"
      aria-label={`${card.title}${meta ? `, ${meta}` : ""}`}
    >
      <Poster path={card.poster} title={card.title} variant="large" />
      <span className="swipe-stamp swipe-stamp-yes" aria-hidden="true">Ja!</span>
      <span className="swipe-stamp swipe-stamp-no" aria-hidden="true">Nö</span>
      <div className="swipe-text">
        {card.watchlist && <span className="swipe-badge"><IconBookmark />Auf {hostName ? `${hostName}s` : "der"} Watchlist</span>}
        <h2 className="swipe-title">{card.title}</h2>
        <p className="swipe-meta">
          {meta}
          {card.score !== null && card.score > 0 && <span className="swipe-score"><IconStar />{card.score.toLocaleString("de-DE")}</span>}
        </p>
        {card.overview && <p className="swipe-overview">{card.overview}</p>}
        {card.overview && <p className="swipe-more" aria-hidden="true">{info ? "Tippen zum Schließen" : "Tippen für die Handlung"}</p>}
      </div>
    </div>
  )
})

export default SwipeCard
