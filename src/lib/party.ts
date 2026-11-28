// Filmabend: Freunde per Link einladen und gemeinsam swipen, bis alle denselben Film sehen wollen.
// Server: supabase/party.sql. Gäste brauchen kein Konto – sie kennen nur den Code im Link
// und bekommen beim Beitreten ein eigenes Kennwort, das im Browser bleibt.
import { authedRpc, publicRpc } from "./cloud"
import { formatRuntime } from "./format"
import type { RegionCode } from "../types"

/** Ein Film in der Runde – alles, was die Karte zeigt (Gäste fragen TMDB nicht selbst). */
export interface PartyCard {
  id: number
  title: string
  year: number | null
  poster: string | null
  backdrop: string | null
  genres: string[]
  runtime: number | null
  overview: string
  /** Steht auf der Watchlist des Gastgebers. */
  watchlist: boolean
  /** TMDB-Bewertung (0–10), falls bekannt. */
  score: number | null
}

export interface PartyFilters {
  genres: string[]
  /** Höchstens so viele Minuten; null = egal. */
  maxRuntime: number | null
  /** IDs der gewählten Streaming-Dienste (Service.id); leer = egal. */
  services: number[]
  region: RegionCode
  /** Nächste Seite der Vorschläge (TMDB) beim Nachladen. */
  page: number
  /** Keine weiteren Vorschläge zu diesen Filtern. */
  exhausted: boolean
}

export interface PartyMember {
  id: string
  name: string
  host: boolean
  /** Hatte in den letzten 30 Sekunden Verbindung. */
  present: boolean
}

export interface PartyMe {
  id: string
  name: string
  host: boolean
  gone: "left" | "removed" | null
}

export type PartyStatus = "lobby" | "running" | "closed"

export interface PartyState {
  status: PartyStatus
  hostName: string
  /** null = auf diesem Gerät noch nicht beigetreten. */
  me: PartyMe | null
  /** Alle, die gerade dabei sind. */
  members: PartyMember[]
  deckRev: number
  /** null = seit dem letzten Abruf unverändert. */
  deck: PartyCard[] | null
  filters: PartyFilters | null
  /** Meine Stimmen: tmdbId → nach rechts gewischt. */
  votes: Record<string, boolean>
  /** Treffer in der Reihenfolge, in der sie entstanden sind. */
  matches: number[]
  /** Nur für den Gastgeber: wer seit 30 Sekunden nicht erreichbar ist. */
  absent: { id: string; name: string }[]
}

export type HostAction =
  | { action: "start" }
  | { action: "close" }
  | { action: "remove"; member: string }
  | { action: "wait"; member: string }
  | { action: "add"; cards: PartyCard[]; filters: PartyFilters }

/** Alles, was die Oberfläche vom Server braucht (echt oder – nur beim Entwickeln – die Vorschau). */
export interface PartyApi {
  state(code: string, secret: string | null, deckRev: number): Promise<PartyState>
  join(code: string, name: string, secret: string | null): Promise<string>
  vote(code: string, secret: string, tmdbId: number, yes: boolean): Promise<void>
  leave(code: string, secret: string): Promise<void>
  host(code: string, secret: string, act: HostAction): Promise<void>
}

/** Mindestens so viele Mitspieler braucht ein Treffer; darunter pausiert die Runde. */
export const MIN_PLAYERS = 2
/** So oft fragt jedes Handy nach dem Stand (und meldet sich damit als „da“). */
export const POLL_MS = 2500

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

interface RawState {
  status: PartyStatus
  hostName?: string
  me?: PartyMe | null
  members?: PartyMember[]
  deckRev?: number
  deck?: PartyCard[] | null
  filters?: PartyFilters | null
  votes?: Record<string, boolean>
  matches?: number[]
  absent?: { id: string; name: string }[]
}

function normalize(r: RawState): PartyState {
  return {
    status: r.status,
    hostName: r.hostName ?? "",
    me: r.me ?? null,
    members: r.members ?? [],
    deckRev: r.deckRev ?? 0,
    deck: Array.isArray(r.deck) ? r.deck : null,
    filters: r.filters && typeof r.filters === "object" && "genres" in r.filters ? r.filters : null,
    votes: r.votes ?? {},
    matches: r.matches ?? [],
    absent: r.absent ?? [],
  }
}

export const serverParty: PartyApi = {
  async state(code, secret, deckRev) {
    return normalize(await publicRpc<RawState>("filmio_party_state", { p_code: code, p_secret: secret, p_deck_rev: deckRev }))
  },
  join(code, name, secret) {
    return publicRpc<string>("filmio_party_join", { p_code: code, p_name: name, p_secret: secret })
  },
  async vote(code, secret, tmdbId, yes) {
    await publicRpc("filmio_party_vote", { p_code: code, p_secret: secret, p_tmdb_id: tmdbId, p_yes: yes })
  },
  async leave(code, secret) {
    await publicRpc("filmio_party_leave", { p_code: code, p_secret: secret })
  },
  async host(code, secret, act) {
    await publicRpc("filmio_party_host", {
      p_code: code,
      p_secret: secret,
      p_action: act.action,
      p_member: act.action === "remove" || act.action === "wait" ? act.member : null,
      p_cards: act.action === "add" ? act.cards : null,
      p_filters: act.action === "add" ? act.filters : null,
    })
  },
}

/** Neue Runde (nur angemeldet). */
export function createParty(name: string, filters: PartyFilters, deck: PartyCard[]): Promise<{ code: string; secret: string }> {
  return authedRpc("filmio_party_create", { p_name: name, p_filters: filters, p_deck: deck })
}

/** Offene Runde des Gastgebers (auch von einem anderen Gerät aus). */
export function myOpenParty(): Promise<{ code: string; secret: string } | null> {
  return authedRpc("filmio_party_mine", {})
}

// ---------------------------------------------------------------------------
// Link
// ---------------------------------------------------------------------------

const HASH = /^#\/abend\/([A-Za-z0-9-]{4,64})$/

/** Code aus der Adresse (#/abend/<code>), sonst null. */
export function partyCodeFromUrl(href: string = window.location.href): string | null {
  const m = HASH.exec(new URL(href).hash)
  return m ? m[1] : null
}

export function partyLink(code: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}#/abend/${code}`
}

/** Link teilen (Teilen-Menü des Handys, sonst in die Zwischenablage). */
export async function shareParty(code: string, hostName: string): Promise<"shared" | "copied" | "failed"> {
  const url = partyLink(code)
  const text = `${hostName || "Ich"} lädt dich zum Filmabend ein – swipe mit, bis wir einen Film haben.`
  if (navigator.share) {
    try {
      await navigator.share({ title: "Filmabend", text, url })
      return "shared"
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "shared"
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return "copied"
  } catch {
    return "failed"
  }
}

// ---------------------------------------------------------------------------
// Platz auf diesem Gerät (Kennwort + gesehene Treffer)
// ---------------------------------------------------------------------------

const SEAT_KEY = "filmio.party"

export interface Seat {
  secret: string
  /** Treffer, die auf diesem Gerät schon gezeigt wurden. */
  seen: number[]
}

type Seats = Record<string, Seat & { at: number }>

function readSeats(): Seats {
  try {
    const raw = JSON.parse(localStorage.getItem(SEAT_KEY) || "{}") as unknown
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Seats) : {}
  } catch {
    return {}
  }
}

export function loadSeat(code: string): Seat | null {
  const s = readSeats()[code]
  return s && typeof s.secret === "string" && s.secret ? { secret: s.secret, seen: Array.isArray(s.seen) ? s.seen : [] } : null
}

export function saveSeat(code: string, seat: Seat) {
  const seats = readSeats()
  seats[code] = { ...seat, at: Date.now() }
  // Nur die letzten paar Runden behalten.
  const keep = Object.entries(seats).sort((a, b) => b[1].at - a[1].at).slice(0, 8)
  try {
    localStorage.setItem(SEAT_KEY, JSON.stringify(Object.fromEntries(keep)))
  } catch {
    // Ohne Speicher gilt der Platz nur, bis der Tab zu ist.
  }
}

// Spitzname fürs nächste Mal vorschlagen.
const NAME_KEY = "filmio.party.name"
export function lastName(): string {
  try { return localStorage.getItem(NAME_KEY) ?? "" } catch { return "" }
}
export function rememberName(name: string) {
  try { localStorage.setItem(NAME_KEY, name) } catch { /* egal */ }
}

// ---------------------------------------------------------------------------
// Reihenfolge
// ---------------------------------------------------------------------------

/** „2010 · 2 Std. 28 Min. · Action, Science Fiction“ */
export function cardMeta(card: PartyCard): string {
  return [card.year, formatRuntime(card.runtime), card.genres.slice(0, 2).join(", ")].filter(Boolean).join(" · ")
}

/** Nächster Film, über den ich noch nicht abgestimmt habe (in der Reihenfolge der Runde). */
export function nextCard(deck: PartyCard[], votes: Record<string, boolean>): PartyCard | null {
  return deck.find((c) => !(String(c.id) in votes)) ?? null
}

/** Watchlist und neue Vorschläge abwechselnd; ist eine Seite leer, kommt der Rest der anderen. */
export function interleave(a: PartyCard[], b: PartyCard[]): PartyCard[] {
  const out: PartyCard[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i])
    if (i < b.length) out.push(b[i])
  }
  return out
}
