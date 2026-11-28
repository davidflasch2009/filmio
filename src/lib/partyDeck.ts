// Filme für den Filmabend zusammenstellen (nur auf dem Handy des Gastgebers – dort liegen Watchlist und TMDB-Zugang).
import type { Film, RegionCode, Service } from "../types"
import { GENRE_IDS } from "./genres"
import { upcomingRelease } from "./release"
import { cachedStreams, matchServices, refreshStreams, staleStreams } from "./streams"
import { discoverMovies, hasToken, type TmdbListItem } from "./tmdb"
import { interleave, type PartyCard, type PartyFilters } from "./party"

export interface DeckContext {
  /** Alle gespeicherten Filme (Watchlist liefert Kandidaten, Gesehenes wird nicht vorgeschlagen). */
  films: Film[]
  services: Service[]
  region: RegionCode
}

/** Für die erste Runde mindestens so viele Vorschläge laden (sofern es sie gibt). */
const FIRST_SUGGESTIONS = 30
/** Beim Nachladen so viele TMDB-Seiten (je bis zu 20 Filme). */
const MORE_PAGES = 2

const GENRE_NAMES = new Map(Object.entries(GENRE_IDS).map(([name, id]) => [id, name]))

export function emptyFilters(region: RegionCode): PartyFilters {
  return { genres: [], maxRuntime: null, services: [], region, page: 1, exhausted: false }
}

function fromFilm(f: Film): PartyCard {
  return {
    id: f.tmdbId,
    title: f.title,
    year: f.year,
    poster: f.posterPath,
    backdrop: f.backdropPath ?? null,
    genres: f.genres,
    runtime: f.runtime,
    overview: f.overview,
    watchlist: true,
    score: null,
  }
}

function fromItem(item: TmdbListItem): PartyCard {
  const year = Number((item.release_date ?? "").slice(0, 4)) || null
  return {
    id: item.id,
    title: item.title || item.original_title || "Unbekannter Titel",
    year,
    poster: item.poster_path,
    backdrop: item.backdrop_path ?? null,
    genres: (item.genre_ids ?? []).map((id) => GENRE_NAMES.get(id)).filter((g): g is string => !!g),
    runtime: null,
    overview: (item.overview ?? "").trim(),
    watchlist: false,
    score: typeof item.vote_average === "number" && item.vote_count ? Math.round(item.vote_average * 10) / 10 : null,
  }
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Passende Watchlist-Filme: schon erschienen, Genre, Länge, bei einem der gewählten Dienste. Priorität zuerst. */
async function watchlistCards(ctx: DeckContext, filters: PartyFilters, exclude: Set<number>): Promise<PartyCard[]> {
  const chosen = ctx.services.filter((s) => filters.services.includes(s.id))
  let films = ctx.films.filter((f) =>
    f.status === "watchlist" &&
    !exclude.has(f.tmdbId) &&
    !upcomingRelease(f, ctx.region) &&
    (filters.genres.length === 0 || f.genres.some((g) => filters.genres.includes(g))) &&
    (!filters.maxRuntime || (f.runtime !== null && f.runtime <= filters.maxRuntime)))
  if (chosen.length) {
    const ids = films.map((f) => f.tmdbId)
    if (hasToken) await refreshStreams(staleStreams(ids), () => {}, () => false)
    const raw = cachedStreams(ids)
    films = films.filter((f) => matchServices(raw.get(f.tmdbId)?.[ctx.region], chosen).length > 0)
  }
  const top = shuffle(films.filter((f) => f.priority))
  const rest = shuffle(films.filter((f) => !f.priority))
  return [...top, ...rest].map(fromFilm)
}

/** Neue Vorschläge von TMDB ab filters.page (ohne Gesehenes, Watchlist und was schon in der Runde ist). */
async function suggestionCards(ctx: DeckContext, filters: PartyFilters, exclude: Set<number>, want: number, maxPages: number) {
  const saved = new Set(ctx.films.map((f) => f.tmdbId))
  const providerIds = ctx.services.filter((s) => filters.services.includes(s.id)).flatMap((s) => s.ids)
  const cards: PartyCard[] = []
  let page = filters.page
  let exhausted = filters.exhausted || !hasToken
  for (let n = 0; n < maxPages && !exhausted && cards.length < want; n++) {
    const { items, totalPages } = await discoverMovies({
      genreIds: filters.genres.map((g) => GENRE_IDS[g]).filter(Boolean),
      maxRuntime: filters.maxRuntime,
      providerIds,
      region: ctx.region,
      page,
    })
    for (const item of items) {
      if (saved.has(item.id) || exclude.has(item.id) || cards.some((c) => c.id === item.id)) continue
      cards.push(fromItem(item))
    }
    page++
    if (page > Math.min(totalPages, 500)) exhausted = true
  }
  return { cards, filters: { ...filters, page, exhausted } }
}

/**
 * Filme für die Runde: passende Watchlist-Filme abwechselnd mit neuen Vorschlägen.
 * exclude = schon in der Runde (beim Nachladen oder mit gelockerten Filtern kommt nichts doppelt).
 */
export async function buildCards(ctx: DeckContext, filters: PartyFilters, exclude: Set<number> = new Set()) {
  const first = exclude.size === 0
  const mine = await watchlistCards(ctx, filters, exclude)
  const more = await suggestionCards(ctx, filters, exclude, first ? Math.max(FIRST_SUGGESTIONS, mine.length) : 20 * MORE_PAGES, first ? 3 : MORE_PAGES)
  return { cards: interleave(mine, more.cards), filters: more.filters }
}
