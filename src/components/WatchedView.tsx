import { useMemo, useState } from "react"
import type { Film } from "../types"
import { formatRating, normalizeText } from "../lib/format"
import FilmCard from "./FilmCard"
import FilterChip from "./FilterChip"
import ViewHeader from "./ViewHeader"
import SearchField from "./SearchField"
import { IconNote, IconStarFilled } from "./Icons"

type SortKey = "rating-desc" | "rating-asc" | "added-desc" | "watched-desc" | "title"

const SORTS: { value: SortKey; label: string }[] = [
  { value: "rating-desc", label: "Bewertung ↓" },
  { value: "rating-asc", label: "Bewertung ↑" },
  { value: "added-desc", label: "Zuletzt hinzugefügt" },
  { value: "watched-desc", label: "Zuletzt gesehen" },
  { value: "title", label: "Titel A–Z" },
]

type Origin = "" | "app" | "notes"

const ORIGINS: { value: Origin; label: string }[] = [
  { value: "", label: "Alle Bewertungen" },
  { value: "app", label: "In Filmio bewertet" },
  { value: "notes", label: "Aus Notizen" },
]

/** Markierung für Bewertungen, die aus den eigenen Notizen übernommen wurden. */
const NOTES_MARKER = { icon: <IconNote />, label: "Bewertung aus meinen Notizen" }

interface Props {
  films: Film[]
  onOpen: (film: Film) => void
  /** Filme mit Bewertung aus den Notizen der Reihe nach per Fragebogen neu bewerten. */
  onRerate: () => void
  onFindFilms: () => void
}

const byTitle = (a: Film, b: Film) => a.title.localeCompare(b.title, "de", { sensitivity: "base" })
const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0)

function lastSeen(f: Film): number {
  return Math.max(Date.parse(f.watchedAt ?? "") || 0, ...(f.rewatches ?? []).map((r) => Date.parse(r) || 0))
}

export default function WatchedView({ films, onOpen, onRerate, onFindFilms }: Props) {
  const [sort, setSort] = useState<SortKey>("rating-desc")
  const [genre, setGenre] = useState("")
  const [minRating, setMinRating] = useState(0)
  const [query, setQuery] = useState("")
  /** Herkunft der Bewertung: alle, nur in Filmio bewertet oder nur aus den eigenen Notizen. */
  const [origin, setOrigin] = useState<Origin>("")
  /** Eigene Liste („“ = alle). */
  const [tag, setTag] = useState("")
  /** Nur Filme mit Stern. */
  const [starredOnly, setStarredOnly] = useState(false)

  // Gesehene Filme ohne Bewertung stehen im Tab „Früher“.
  const watched = useMemo(() => films.filter((f) => f.status === "watched" && f.rating !== null), [films])
  const genres = useMemo(
    () => [...new Set(watched.flatMap((f) => f.genres))].sort((a, b) => a.localeCompare(b, "de")),
    [watched],
  )

  const minOptions = [
    { value: 0, label: "Alle Sterne" },
    { value: 5, label: "★ 5" },
    ...[4.5, 4, 3.5, 3, 2, 1].map((r) => ({ value: r, label: `ab ★ ${formatRating(r).replace(",0", "")}` })),
  ]

  const visible = useMemo(() => {
    const q = normalizeText(query.trim())
    const list = watched.filter((f) =>
      (!genre || f.genres.includes(genre)) &&
      (f.rating ?? 0) >= minRating &&
      (!origin || (origin === "notes") === f.fromNotes) &&
      (!tag || (f.tags ?? []).includes(tag)) &&
      (!starredOnly || !!f.starred) &&
      (!q || normalizeText(f.title).includes(q) || normalizeText(f.note).includes(q)))

    const sorted = [...list]
    switch (sort) {
      case "rating-desc":
        // Gleiche Sterne: echte Bewertungen vor denen aus den Notizen.
        sorted.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || Number(a.fromNotes) - Number(b.fromNotes) || byTitle(a, b))
        break
      case "rating-asc":
        sorted.sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0) || Number(a.fromNotes) - Number(b.fromNotes) || byTitle(a, b))
        break
      case "added-desc":
        sorted.sort((a, b) => time(b.addedAt) - time(a.addedAt) || byTitle(a, b))
        break
      case "watched-desc":
        // Zuletzt gesehen – auch das letzte Mal, wenn ein Film mehrmals geschaut wurde.
        sorted.sort((a, b) => lastSeen(b) - lastSeen(a) || byTitle(a, b))
        break
      case "title":
        sorted.sort(byTitle)
        break
    }
    return sorted
  }, [watched, sort, genre, minRating, query, origin, tag, starredOnly])
  const tags = useMemo(() => [...new Set(watched.flatMap((f) => f.tags ?? []))].sort((a, b) => a.localeCompare(b, "de")), [watched])
  // Liste gibt es nicht mehr (umbenannt/gelöscht) → Filter lösen.
  if (tag && !tags.includes(tag)) setTag("")
  const notesCount = watched.filter((f) => f.fromNotes).length
  // Ohne Notiz-Bewertungen ist alles in Filmio bewertet – dann verschwindet die Auswahl und der Filter darf nicht hängen bleiben.
  if (origin && notesCount === 0) setOrigin("")
  const starredCount = watched.filter((f) => f.starred).length
  if (starredOnly && starredCount === 0) setStarredOnly(false)

  const filtered = genre !== "" || minRating !== 0 || query.trim() !== "" || origin !== "" || tag !== "" || starredOnly

  function resetFilters() {
    setGenre("")
    setMinRating(0)
    setQuery("")
    setOrigin("")
    setTag("")
    setStarredOnly(false)
  }

  return (
    <section className="view" aria-labelledby="watched-heading">
      <ViewHeader id="watched-heading" title="Gesehen">
        {watched.length > 0 && (
          <>
            <SearchField value={query} onChange={setQuery} placeholder="In „Gesehen“ suchen" ariaLabel="In gesehenen Filmen suchen" />
            <div className="chips">
              {notesCount > 0 && (
                <button type="button" className="chip chip-rerate" onClick={onRerate}>
                  <IconNote /><span className="chip-text">Nachbewerten · {notesCount}</span>
                </button>
              )}
              {starredCount > 0 && (
                <button type="button" className={`chip chip-toggle${starredOnly ? " chip-active" : ""}`} aria-pressed={starredOnly} onClick={() => setStarredOnly((s) => !s)}>
                  <IconStarFilled /><span className="chip-text">Mit Stern · {starredCount}</span>
                </button>
              )}
              <FilterChip id="watched-sort" label="Sortieren" options={SORTS} value={sort} onChange={setSort} active={sort !== "rating-desc"} />
              <FilterChip
                id="watched-genre"
                label="Genre"
                options={[{ value: "", label: "Alle Genres" }, ...genres.map((g) => ({ value: g, label: g }))]}
                value={genre}
                onChange={setGenre}
                active={genre !== ""}
                idleLabel="Genre"
              />
              <FilterChip id="watched-rating" label="Bewertung" options={minOptions} value={minRating} onChange={setMinRating} active={minRating !== 0} idleLabel="Sterne" />
              {tags.length > 0 && (
                <FilterChip
                  id="watched-tag"
                  label="Liste"
                  options={[{ value: "", label: "Alle Listen" }, ...tags.map((t) => ({ value: t, label: t }))]}
                  value={tag}
                  onChange={setTag}
                  active={tag !== ""}
                  idleLabel="Liste"
                />
              )}
              {notesCount > 0 && (
                <FilterChip id="watched-origin" label="Bewertet" options={ORIGINS} value={origin} onChange={setOrigin} active={origin !== ""} idleLabel="Bewertet" />
              )}
            </div>
          </>
        )}
      </ViewHeader>

      {watched.length === 0 ? (
        <div className="empty">
          <p>Noch keine gesehenen Filme.</p>
          <button type="button" className="btn btn-primary" onClick={onFindFilms}>Film suchen</button>
        </div>
      ) : (
        <>
          {filtered && (
            <p className="filter-info">
              {visible.length} von {watched.length} Filmen ·{" "}
              <button type="button" className="text-btn text-btn-inline" onClick={resetFilters}>Filter zurücksetzen</button>
            </p>
          )}
          {visible.length === 0 ? (
            <p className="empty">Keine Filme passen zu Suche oder Filter.</p>
          ) : (
            <div className="grid">
              {visible.map((f) => (
                <FilmCard
                  key={f.tmdbId}
                  title={f.title}
                  year={f.year}
                  posterPath={f.posterPath}
                  rating={f.rating}
                  ratingMuted={f.fromNotes}
                  marker={f.fromNotes ? NOTES_MARKER : undefined}
                  starred={f.starred}
                  onOpen={() => onOpen(f)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
