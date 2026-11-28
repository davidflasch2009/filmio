import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"
import type { Service } from "../../types"
import {
  cardMeta, lastName, loadSeat, MIN_PLAYERS, nextCard, POLL_MS, rememberName, saveSeat, shareParty,
  type PartyApi, type PartyCard, type PartyFilters, type PartyState, type Seat,
} from "../../lib/party"
import { CloudError } from "../../lib/cloud"
import { backdropUrl } from "../../lib/tmdb"
import { Poster } from "../FilmCard"
import { IconHeart, IconMore, IconShare, IconUsers, IconX } from "../Icons"
import SwipeCard, { type SwipeCardHandle } from "./SwipeCard"
import PartySetup from "./PartySetup"

/** Was nur der Gastgeber auf seinem Handy kann: neue Filme suchen (Watchlist + TMDB). */
export interface PartyBuilder {
  services: Service[]
  build: (filters: PartyFilters, exclude: Set<number>) => Promise<{ cards: PartyCard[]; filters: PartyFilters }>
}

interface Props {
  api: PartyApi
  code: string
  /** In der App geöffnet: X schließt nur die Ansicht, die Runde läuft weiter. */
  onMinimize?: () => void
  builder?: PartyBuilder
}

function errorText(e: unknown): string {
  if (e instanceof CloudError) return e.kind === "offline" ? "Keine Verbindung." : e.message
  return e instanceof Error ? e.message : "Das hat nicht geklappt."
}

const initials = (name: string) => name.trim().slice(0, 1).toUpperCase() || "?"

/** Der Filmabend auf einem Handy – für Gastgeber und Gäste gleich, der Gastgeber hat ein paar Knöpfe mehr. */
export default function PartyScreen({ api, code, onMinimize, builder }: Props) {
  const [seat, setSeat] = useState<Seat | null>(() => loadSeat(code))
  const [st, setSt] = useState<PartyState | null>(null)
  const [deck, setDeck] = useState<PartyCard[]>([])
  const deckRev = useRef(0)
  /** Stimmen, die schon abgeschickt, aber noch nicht im Stand vom Server sind. */
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [offline, setOffline] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [matchesOpen, setMatchesOpen] = useState(false)
  const [loosen, setLoosen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const cardRef = useRef<SwipeCardHandle>(null)

  const secret = seat?.secret ?? null

  const refresh = useCallback(async () => {
    try {
      const next = await api.state(code, secret, deckRev.current)
      if (next.deck) {
        deckRev.current = next.deckRev
        setDeck(next.deck)
      }
      // Geschlossen: den letzten Stand (mit den Treffern) behalten, nur als beendet markieren.
      setSt((prev) => (next.status === "closed" && prev ? { ...prev, status: "closed", absent: [] } : next))
      setOffline(false)
      setLoadError(null)
    } catch (e) {
      if (e instanceof CloudError && e.kind === "offline") setOffline(true)
      else setLoadError(errorText(e))
    }
  }, [api, code, secret])

  // Stand regelmäßig abfragen, solange die Seite sichtbar ist (zählt zugleich als „bin da“).
  useEffect(() => {
    void refresh()
    let timer = 0
    const tick = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === "visible") void refresh()
      timer = window.setTimeout(tick, POLL_MS)
    }
    timer = window.setTimeout(tick, POLL_MS)
    const onVisible = () => { if (document.visibilityState === "visible") tick() }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("online", onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("online", onVisible)
    }
  }, [refresh])

  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote(null), 3000)
    return () => window.clearTimeout(t)
  }, [note])

  // Server-Stimmen haben Vorrang; abgeschickte, die noch fehlen, zählen schon mit.
  const votes = useMemo(() => ({ ...pending, ...(st?.votes ?? {}) }), [pending, st?.votes])
  const byId = useMemo(() => new Map(deck.map((c) => [c.id, c])), [deck])
  const matches = useMemo(() => (st?.matches ?? []).map((id) => byId.get(id)).filter((c): c is PartyCard => !!c), [st?.matches, byId])

  const me = st?.me ?? null
  const isHost = !!me?.host
  const active = !!me && me.gone === null
  const players = st?.members.length ?? 0
  const paused = st?.status === "running" && players < MIN_PLAYERS
  const current = st?.status === "running" && active ? nextCard(deck, votes) : null
  const upNext = current ? nextCard(deck, { ...votes, [current.id]: true }) : null
  const voted = deck.filter((c) => String(c.id) in votes).length
  const newMatch = seat ? matches.find((c) => !seat.seen.includes(c.id)) ?? null : null
  const absent = isHost ? st?.absent[0] ?? null : null

  function updateSeat(next: Seat) {
    saveSeat(code, next)
    setSeat(next)
  }

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label)
    setError(null)
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  async function vote(card: PartyCard, yes: boolean) {
    if (!secret) return
    setPending((p) => ({ ...p, [card.id]: yes }))
    try {
      await api.vote(code, secret, card.id, yes)
      await refresh()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending((p) => {
        const { [card.id]: _, ...rest } = p
        return rest
      })
    }
  }

  async function share() {
    setMenu(false)
    const r = await shareParty(code, st?.hostName ?? "")
    if (r === "copied") setNote("Link kopiert – schick ihn deinen Freunden.")
    if (r === "failed") setNote("Teilen hat nicht geklappt.")
  }

  function host(act: Parameters<PartyApi["host"]>[2], label: string) {
    if (!secret) return
    void run(label, () => api.host(code, secret, act))
  }

  async function loadMore(filters: PartyFilters) {
    if (!builder || !secret) return
    await run("more", async () => {
      const { cards, filters: next } = await builder.build(filters, new Set(deck.map((c) => c.id)))
      await api.host(code, secret, { action: "add", cards, filters: next })
      if (cards.length === 0) setNote("Keine neuen Filme gefunden.")
      else setNote(cards.length === 1 ? "1 neuer Film" : `${cards.length} neue Filme`)
    })
    setLoosen(false)
  }

  function closeRound() {
    setMenu(false)
    if (!window.confirm("Runde für alle schließen? Der Link funktioniert danach nicht mehr.")) return
    host({ action: "close" }, "close")
  }

  function leaveRound() {
    setMenu(false)
    if (!secret || !window.confirm("Runde verlassen? Deine Stimme zählt dann nicht mehr.")) return
    void run("leave", () => api.leave(code, secret))
  }

  function dismissMatch(card: PartyCard) {
    if (seat) updateSeat({ ...seat, seen: [...seat.seen, card.id] })
  }

  // ------------------------------------------------------------------ Ansichten

  const filters = st?.filters ?? null

  if (loosen && builder && filters) {
    return (
      <PartySetup
        initial={filters}
        services={builder.services}
        title="Filter ändern"
        intro="Neue passende Filme kommen hinten dazu. Was ihr schon bewertet habt, kommt nicht noch einmal."
        submitLabel="Filme hinzufügen"
        busy={busy === "more"}
        busyLabel="Filme werden gesucht …"
        error={error}
        onSubmit={(f) => void loadMore(f)}
        onCancel={() => setLoosen(false)}
      />
    )
  }

  let body: ReactNode
  if (!st) {
    body = (
      <div className="party-center">
        {loadError ? (
          <>
            <p className="notice notice-error">{loadError}</p>
            <button type="button" className="btn" onClick={() => void refresh()}>Nochmal versuchen</button>
          </>
        ) : offline ? <p className="hint">Keine Verbindung …</p> : <p className="hint">Filmabend wird geladen …</p>}
      </div>
    )
  } else if (st.status === "closed") {
    const final = matches
    body = (
      <div className="party-center">
        <IconUsers className="party-big-icon" />
        <h2 className="party-h">Dieser Filmabend ist beendet</h2>
        {final.length > 0 ? (
          <>
            <p className="hint">{final.length === 1 ? "Euer Treffer:" : "Eure Treffer:"}</p>
            <MatchList cards={final} />
          </>
        ) : <p className="hint">Der Link funktioniert nicht mehr.</p>}
        {onMinimize && <button type="button" className="btn btn-block" onClick={onMinimize}>Zurück zu filmio</button>}
      </div>
    )
  } else if (!me) {
    body = <JoinForm hostName={st.hostName} onJoin={async (name) => {
      const s = await api.join(code, name, null)
      rememberName(name)
      updateSeat({ secret: s, seen: [] })
    }} />
  } else if (me.gone) {
    body = (
      <div className="party-center">
        <IconUsers className="party-big-icon" />
        <h2 className="party-h">{me.gone === "left" ? "Du hast die Runde verlassen" : `${st.hostName} hat dich aus der Runde genommen`}</h2>
        <p className="hint">Deine bisherigen Stimmen sind noch da. Du kannst einfach weitermachen.</p>
        <button type="button" className="btn btn-primary btn-block" disabled={busy !== null} onClick={() => void run("rejoin", async () => { await api.join(code, "", secret) })}>
          Wieder mitmachen
        </button>
      </div>
    )
  } else if (st.status === "lobby") {
    body = (
      <div className="party-center party-lobby">
        <h2 className="party-h">{isHost ? "Lade deine Freunde ein" : `Gleich geht's los`}</h2>
        <p className="hint">
          {isHost
            ? "Wer den Link öffnet, gibt einen Spitznamen ein und ist dabei – ganz ohne Konto."
            : `Warte, bis ${st.hostName} die Runde startet. Ihr bekommt alle dieselben ${deck.length} Filme.`}
        </p>
        <ul className="party-people" aria-label="Wer schon da ist">
          {st.members.map((m) => (
            <li key={m.id} className={m.present ? "" : "away"}>
              <span className="party-avatar" aria-hidden="true">{initials(m.name)}</span>
              <span>{m.name}{m.host ? " · Gastgeber" : ""}{m.id === me.id ? " (du)" : ""}</span>
            </li>
          ))}
        </ul>
        {isHost && (
          <div className="party-actions">
            <button type="button" className="btn btn-block" onClick={() => void share()}><IconShare />Link teilen</button>
            <button type="button" className="btn btn-primary btn-block" disabled={players < MIN_PLAYERS || busy !== null} onClick={() => host({ action: "start" }, "start")}>
              {players < MIN_PLAYERS ? "Warte auf Freunde …" : `Runde starten · ${deck.length} Filme`}
            </button>
          </div>
        )}
      </div>
    )
  } else if (paused) {
    body = (
      <div className="party-center">
        <IconUsers className="party-big-icon" />
        <h2 className="party-h">{isHost ? "Du bist gerade allein" : "Pause"}</h2>
        <p className="hint">
          {isHost
            ? "Für einen Treffer braucht es mindestens zwei. Sobald jemand über den Link dazukommt, geht's mit denselben Filtern weiter."
            : "Gerade ist niemand sonst in der Runde. Sobald jemand dazukommt, geht's weiter."}
        </p>
        {isHost && (
          <div className="party-actions">
            <button type="button" className="btn btn-primary btn-block" onClick={() => void share()}><IconShare />Link nochmal teilen</button>
            <button type="button" className="btn btn-block btn-danger" onClick={closeRound}>Runde schließen</button>
          </div>
        )}
      </div>
    )
  } else if (!current) {
    const exhausted = filters?.exhausted ?? true
    body = (
      <div className="party-center">
        <IconHeart className="party-big-icon" />
        <h2 className="party-h">Du bist durch</h2>
        <p className="hint">
          {isHost
            ? exhausted
              ? "Zu diesen Filtern gibt es keine weiteren Vorschläge. Lockere die Filter für neue Filme."
              : "Lade weitere Filme – oder lockere die Filter."
            : `Du hast alle ${deck.length} Filme bewertet. Sobald ${st.hostName} neue lädt, geht's weiter.`}
        </p>
        {isHost && builder && filters && (
          <div className="party-actions">
            {!exhausted && (
              <button type="button" className="btn btn-primary btn-block" disabled={busy !== null} onClick={() => void loadMore(filters)}>
                {busy === "more" ? "Filme werden gesucht …" : "Mehr Filme laden"}
              </button>
            )}
            <button type="button" className={`btn btn-block${exhausted ? " btn-primary" : ""}`} onClick={() => setLoosen(true)}>Filter lockern</button>
          </div>
        )}
        {matches.length > 0 && (
          <>
            <p className="hint party-matches-label">{matches.length === 1 ? "Euer Treffer bisher:" : "Eure Treffer bisher:"}</p>
            <MatchList cards={matches} />
          </>
        )}
      </div>
    )
  } else {
    body = (
      <div className="party-play">
        <div className="swipe-stack">
          {upNext && (
            <div className="swipe-card swipe-under" aria-hidden="true" key={`u${upNext.id}`}>
              <Poster path={upNext.poster} title={upNext.title} variant="large" />
            </div>
          )}
          <SwipeCard key={current.id} ref={cardRef} card={current} hostName={st.hostName} onVote={(yes) => void vote(current, yes)} />
        </div>
        <div className="swipe-buttons">
          <button type="button" className="swipe-btn swipe-btn-no" onClick={() => cardRef.current?.fling(false)} aria-label={`„${current.title}“ eher nicht`}><IconX /></button>
          <span className="swipe-count">{voted + 1} / {deck.length}</span>
          <button type="button" className="swipe-btn swipe-btn-yes" onClick={() => cardRef.current?.fling(true)} aria-label={`„${current.title}“ will ich sehen`}><IconHeart /></button>
        </div>
      </div>
    )
  }

  const showHeader = st && st.status !== "closed" && me

  return (
    <div className="overlay party" role="dialog" aria-modal="true" aria-label="Filmabend">
      <header className="party-head">
        {onMinimize ? (
          <button type="button" className="glass-btn" onClick={onMinimize} aria-label="Zurück zu filmio"><IconX /></button>
        ) : <span className="party-logo">filmio</span>}
        <div className="party-head-mid">
          <span className="party-title">Filmabend</span>
          {showHeader && st.members.length > 0 && (
            <span className="party-dots" aria-label={`${st.members.length} dabei`}>
              {st.members.slice(0, 6).map((m) => (
                <span key={m.id} className={`party-avatar small${m.present ? "" : " away"}`} title={m.present ? m.name : `${m.name} (gerade nicht da)`}>{initials(m.name)}</span>
              ))}
            </span>
          )}
        </div>
        {showHeader ? (
          <div className="party-head-right">
            {matches.length > 0 && (
              <button type="button" className="pill pill-accent" onClick={() => setMatchesOpen(true)}><IconHeart />{matches.length}</button>
            )}
            <button type="button" className="glass-btn" onClick={() => setMenu(true)} aria-label="Optionen"><IconMore /></button>
          </div>
        ) : <span className="party-head-spacer" />}
      </header>

      {offline && st && <p className="party-offline">Keine Verbindung – sobald du wieder online bist, geht es weiter.</p>}
      {error && <p className="notice notice-error party-error" role="alert" onClick={() => setError(null)}>{error}</p>}

      {absent && (
        <div className="party-absent" role="status">
          <span><strong>{absent.name}</strong> ist gerade nicht da.</span>
          <div className="party-absent-actions">
            <button type="button" className="pill" disabled={busy !== null} onClick={() => host({ action: "remove", member: absent.id }, "remove")}>Entfernen</button>
            <button type="button" className="pill pill-accent" disabled={busy !== null} onClick={() => host({ action: "wait", member: absent.id }, "wait")}>Auf {absent.name} warten</button>
          </div>
        </div>
      )}

      <main className="party-body">{body}</main>

      {note && <div className="toast party-toast" role="status">{note}</div>}

      {newMatch && st?.status !== "closed" && (
        <MatchReveal
          card={newMatch}
          isHost={isHost}
          onContinue={() => dismissMatch(newMatch)}
          onFinish={() => { dismissMatch(newMatch); closeRound() }}
        />
      )}

      {matchesOpen && (
        <div className="party-sheet-wrap" onClick={() => setMatchesOpen(false)}>
          <div className="party-sheet" role="dialog" aria-label="Treffer" onClick={(e) => e.stopPropagation()}>
            <h2 className="party-h">{matches.length === 1 ? "1 Treffer" : `${matches.length} Treffer`}</h2>
            <p className="hint">Die wollt ihr alle sehen.</p>
            <MatchList cards={matches} />
            <button type="button" className="btn btn-block" onClick={() => setMatchesOpen(false)}>Schließen</button>
          </div>
        </div>
      )}

      {menu && (
        <div className="party-sheet-wrap" onClick={() => setMenu(false)}>
          <div className="party-sheet" role="menu" onClick={(e) => e.stopPropagation()}>
            {isHost ? (
              <>
                <button type="button" className="btn btn-block" role="menuitem" onClick={() => void share()}><IconShare />Freunde einladen</button>
                {builder && filters && st?.status === "running" && (
                  <>
                    <button type="button" className="btn btn-block" role="menuitem" disabled={filters.exhausted || busy !== null} onClick={() => { setMenu(false); void loadMore(filters) }}>
                      {filters.exhausted ? "Keine weiteren Vorschläge" : "Mehr Filme laden"}
                    </button>
                    <button type="button" className="btn btn-block" role="menuitem" onClick={() => { setMenu(false); setLoosen(true) }}>Filter ändern</button>
                  </>
                )}
                <button type="button" className="btn btn-block btn-danger" role="menuitem" onClick={closeRound}>Runde schließen</button>
              </>
            ) : (
              <button type="button" className="btn btn-block btn-danger" role="menuitem" onClick={leaveRound}>Runde verlassen</button>
            )}
            <button type="button" className="btn btn-block" onClick={() => setMenu(false)}>Abbrechen</button>
          </div>
        </div>
      )}
    </div>
  )
}

function MatchList({ cards }: { cards: PartyCard[] }) {
  return (
    <ul className="party-match-list">
      {cards.map((c) => (
        <li key={c.id}>
          <div className="party-match-poster"><Poster path={c.poster} title={c.title} /></div>
          <div>
            <p className="party-match-title">{c.title}</p>
            <p className="hint">{cardMeta(c)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function MatchReveal({ card, isHost, onContinue, onFinish }: { card: PartyCard; isHost: boolean; onContinue: () => void; onFinish: () => void }) {
  const bg = card.backdrop ? backdropUrl(card.backdrop, "w780") : null
  return (
    <div className="party-match" role="alertdialog" aria-modal="true" aria-labelledby="party-match-title">
      {bg && <img className="party-match-bg" src={bg} alt="" aria-hidden="true" />}
      <div className="party-match-inner">
        <p className="party-match-kicker"><IconHeart />Treffer!</p>
        <div className="party-match-card"><Poster path={card.poster} title={card.title} variant="large" /></div>
        <h2 id="party-match-title" className="party-match-name">Alle wollen „{card.title}“ sehen</h2>
        <p className="hint">{cardMeta(card)}</p>
        <div className="party-actions">
          {isHost && <button type="button" className="btn btn-primary btn-block" onClick={onFinish}>Den schauen wir · Runde beenden</button>}
          <button type="button" className={`btn btn-block${isHost ? "" : " btn-primary"}`} onClick={onContinue}>Weitersuchen</button>
        </div>
      </div>
    </div>
  )
}

function JoinForm({ hostName, onJoin }: { hostName: string; onJoin: (name: string) => Promise<void> }) {
  const [name, setName] = useState(lastName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) { setError("Bitte gib einen Spitznamen ein."); return }
    setBusy(true)
    setError(null)
    try {
      await onJoin(n)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <form className="party-center party-join" onSubmit={(e) => void submit(e)}>
      <IconUsers className="party-big-icon" />
      <h2 className="party-h">{hostName ? `${hostName} lädt dich zum Filmabend ein` : "Filmabend"}</h2>
      <p className="hint">Ihr bekommt alle dieselben Filme. Wischt nach rechts, was ihr sehen wollt – sobald alle bei einem Film Ja sagen, habt ihr euren Film.</p>
      <label className="login-field party-name">
        <span className="vh">Spitzname</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Dein Spitzname" maxLength={24} autoComplete="nickname" enterKeyHint="go" />
      </label>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? "Einen Moment …" : "Mitmachen"}</button>
    </form>
  )
}
