import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { Film, MyCinema, Service, Store } from "./types"
import { addFilm, cleanTags, load, newFilm, removeFilm, setCinema, setSeriesStart, setServices, STORAGE_KEY, updateFilm, updateMany, type ImportResult } from "./lib/storage"
import { formatRating } from "./lib/format"
import { fetchFilmMeta, hasToken, listItemToInfo, loadFilmInfo, type TmdbListItem } from "./lib/tmdb"
import { releaseNeedsRefresh, upcomingRelease } from "./lib/release"
import { useStreams } from "./hooks/useStreams"
import { useSeries } from "./hooks/useSeries"
import ServicesPicker from "./components/ServicesPicker"
import ListsView from "./components/ListsView"
import CinemaPicker from "./components/CinemaPicker"
import PersonView from "./components/PersonView"
import type { TmdbPerson } from "./lib/tmdb"
import { useCinemaProgramme } from "./hooks/useCinemaProgramme"
import { useOnline } from "./hooks/useOnline"
import { useViewportFix } from "./hooks/useViewportFix"
import { loadSettings, saveSettings, type Settings } from "./lib/settings"
import TabBar, { type Tab } from "./components/TabBar"
import SearchView from "./components/SearchView"
import WatchedView from "./components/WatchedView"
import WatchlistView from "./components/WatchlistView"
import EarlierView from "./components/EarlierView"
import MoreView from "./components/MoreView"
import FilmDetail from "./components/FilmDetail"
import RatingFlow, { type RatingResult } from "./components/RatingFlow"
import RerateStep from "./components/RerateStep"
import RandomPick from "./components/RandomPick"
import StatsView from "./components/StatsView"
import LoginScreen from "./components/LoginScreen"
import { loadSession, onSessionChange, signOut, type Session } from "./lib/cloud"
import { resetSyncState, startSync } from "./lib/sync"
import PartyHost from "./components/party/PartyHost"
import { usePartyBuilder } from "./hooks/usePartyBuilder"
import PartyScreen from "./components/party/PartyScreen"
import { partyCodeFromUrl, serverParty } from "./lib/party"

/** Nur beim Entwickeln: #/abend/demo (Gastgeber) und #/abend/demo-gast zeigen den Filmabend ohne Server. */
const PartyDemo = import.meta.env.DEV ? lazy(() => import("./components/party/PartyDemo")) : null

/** Zeitstempel für neue Einträge (außerhalb der Komponente, damit klar ist: nur in Ereignissen benutzt). */
const nowIso = () => new Date().toISOString()
const nowMs = () => Date.now()

/** Ziel aus einer Mitteilung: ?film=123 öffnet den Film, ?tab=watchlist die Watchlist. */
interface DeepLink { film: number | null; tab: Tab | null }

function parseLink(href: string): DeepLink | null {
  const u = new URL(href, window.location.href)
  const film = Number(u.searchParams.get("film")) || null
  const tab = u.searchParams.get("tab") === "watchlist" ? "watchlist" : null
  return film || tab ? { film, tab } : null
}

/** Beim Start aus einer Mitteilung: Ziel merken und die Adresse wieder aufräumen. */
const START_LINK = (() => {
  const link = parseLink(window.location.href)
  if (link) window.history.replaceState(null, "", window.location.pathname)
  return link
})()

/** Tab, in dem ein gespeicherter Film steht. */
function tabOf(film: Film): Tab {
  return film.status === "watchlist" ? "watchlist" : film.rating === null ? "earlier" : "watched"
}

/** Eine geöffnete Detailseite. Von dort aus geöffnete Filme (Filmreihe, Empfehlungen) liegen als Stapel darüber. */
interface DetailEntry {
  tmdbId: number
  /** Vorschau eines noch nicht gespeicherten Films; null = gespeicherter Film. */
  draft: Film | null
  /** Ohne Einblend-Animation zeigen. */
  instant?: boolean
  /** Scroll-Position, zu der beim Zurückkehren gesprungen wird. */
  scroll?: number
}

interface Toast {
  id: number
  text: string
  undo?: () => void
}

/** Ohne Anmeldung keine App: erst der Anmelde-Bildschirm, danach filmio. Ausnahme: der Link zu einem Filmabend. */
export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession)
  const [partyCode, setPartyCode] = useState(() => partyCodeFromUrl())
  useViewportFix()

  // Abgelaufene Anmeldung (oder Abmelden auf diesem Gerät) → zurück zum Anmelde-Bildschirm.
  useEffect(() => onSessionChange(setSession), [])
  const signedOut = useCallback(() => setSession(null), [])

  // Link zu einem Filmabend geöffnet, während filmio schon lief.
  useEffect(() => {
    const onHash = () => setPartyCode(partyCodeFromUrl())
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])

  if (partyCode) {
    if (PartyDemo && partyCode.startsWith("demo")) return <Suspense fallback={null}><PartyDemo guest={partyCode === "demo-gast"} /></Suspense>
    if (!session) return <PartyScreen api={serverParty} code={partyCode} />
    const leave = () => { window.history.replaceState(null, "", window.location.pathname); setPartyCode(null) }
    return <SignedInParty code={partyCode} onLeave={leave} />
  }
  if (!session) return <LoginScreen onSignedIn={setSession} />
  return <FilmApp account={session.name} onSignOut={signedOut} />
}

/** Filmabend-Link auf einem angemeldeten Gerät (z.B. der Gastgeber im Browser): mit Watchlist zum Nachladen. */
function SignedInParty({ code, onLeave }: { code: string; onLeave: () => void }) {
  const [store] = useState<Store>(load)
  const [settings] = useState(loadSettings)
  const services = useMemo<Service[]>(() => store.services?.list ?? [], [store.services])
  const builder = usePartyBuilder(store.films, services, settings.region)
  return <PartyScreen api={serverParty} code={code} builder={builder} onMinimize={onLeave} />
}

function FilmApp({ account, onSignOut }: { account: string; onSignOut: () => void }) {
  const [store, setStore] = useState<Store>(load)
  const [tab, setTab] = useState<Tab>(() => {
    const saved = START_LINK?.film ? load().films.find((f) => f.tmdbId === START_LINK.film) : undefined
    return saved ? tabOf(saved) : START_LINK?.tab ?? "watched"
  })
  const [settings, setSettings] = useState(loadSettings)
  /** Stapel der geöffneten Detailseiten; die oberste wird angezeigt. */
  const [details, setDetails] = useState<DetailEntry[]>(() =>
    START_LINK?.film && load().films.some((f) => f.tmdbId === START_LINK.film) ? [{ tmdbId: START_LINK.film, draft: null, instant: true }] : [])
  const detailRef = useRef<HTMLDivElement>(null)
  const [statsOpen, setStatsOpen] = useState(false)
  /** Film, der gerade bewertet wird. */
  const [rating, setRating] = useState<Film | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  /** Zufallsvorschlag aus der Watchlist geöffnet. */
  const [picking, setPicking] = useState(false)
  /** Filmabend (gemeinsam swipen) geöffnet. */
  const [partyOpen, setPartyOpen] = useState(false)
  /** Nachbewerten: aktueller Film; last = gerade bewertet (Vergleich wird gezeigt). */
  const [rerate, setRerate] = useState<{ id: number; last: { film: Film; before: number; after: number | null } | null } | null>(null)
  const online = useOnline()
  const scrollPositions = useRef<Record<Tab, number>>({ watched: 0, watchlist: 0, earlier: 0, search: 0, more: 0 })

  // Änderungen aus anderen Browser-Tabs übernehmen.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY || e.key === null) setStore(load())
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  // Mitteilung angetippt, während die App schon offen war.
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; url?: string } | null
      if (data?.type !== "filmio-open" || !data.url) return
      const link = parseLink(data.url)
      if (!link) return
      setRating(null)
      setPicking(false)
      setStatsOpen(false)
      setServicesOpen(false)
      setListsOpen(false)
      const saved = link.film ? load().films.find((f) => f.tmdbId === link.film) : undefined
      if (saved) {
        setTab(tabOf(saved))
        setDetails([{ tmdbId: saved.tmdbId, draft: null }])
      } else {
        setDetails([])
        if (link.tab) setTab(link.tab)
      }
    }
    sw.addEventListener("message", onMessage)
    return () => sw.removeEventListener("message", onMessage)
  }, [])

  // Abgleich mit den anderen Geräten. Übernommene Änderungen frisch aus dem Speicher lesen –
  // so geht keine Eingabe verloren, die während des Abgleichs passiert ist.
  useEffect(() => startSync({ onRemoteChange: () => setStore(load()), onSignedOut: onSignOut }), [onSignOut])

  // Szenenbilder für Filme nachladen, die noch keins haben (z.B. aus einem Import oder älteren Versionen).
  // Ebenso die Erscheinungstermine – bei Filmen, die noch nicht draußen sind, alle paar Tage neu (Termine verschieben sich).
  // Beides zählt nicht als eigene Änderung (touch: false).
  const region = settings.region
  const needsMeta = (f: Film) => f.backdropPath === undefined || releaseNeedsRefresh(f, region)
  const metaPending = store.films.some(needsMeta)
  useEffect(() => {
    if (!online || !hasToken || !metaPending) return
    let cancelled = false
    const queue = load().films.filter(needsMeta).map((f) => f.tmdbId)
    const worker = async () => {
      while (queue.length && !cancelled) {
        const id = queue.shift()!
        try {
          const meta = await fetchFilmMeta(id)
          if (cancelled) return
          // Gibt es den Film bei TMDB nicht (mehr), nicht endlos weiterfragen.
          const patch = meta ?? { backdropPath: null, release: { date: null, local: {}, pending: false, checkedAt: new Date().toISOString() } }
          setStore(updateFilm(id, patch, { touch: false }))
        } catch {
          // Netzfehler o.ä.: beim nächsten Start erneut versuchen.
        }
      }
    }
    void Promise.all([worker(), worker(), worker()])
    return () => { cancelled = true }
    // needsMeta hängt nur von region ab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, metaPending, region])

  // Meine Streaming-Dienste und wo die Watchlist-Filme gerade laufen.
  const services = useMemo<Service[]>(() => store.services?.list ?? [], [store.services])
  const streams = useStreams(store.films, services, region, online)
  // Filmreihen der Watchlist (für den Würfel: immer der nächste fällige Teil).
  const series = useSeries(store.films, online)
  const seriesStart = useMemo(() => new Map(Object.entries(store.seriesStart?.starts ?? {}).map(([k, v]) => [Number(k), v])), [store.seriesStart])
  const [servicesOpen, setServicesOpen] = useState(false)
  const [listsOpen, setListsOpen] = useState(false)
  // Mein Kino und dessen Programm.
  const cinema = store.cinema?.value ?? null
  const programme = useCinemaProgramme(cinema?.id ?? null, online)
  const [cinemaOpen, setCinemaOpen] = useState(false)
  const [person, setPerson] = useState<TmdbPerson | null>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.undo ? 6000 : 3500)
    return () => clearTimeout(t)
  }, [toast])

  const overlayOpen = details.length > 0 || rating !== null || rerate !== null || picking || partyOpen || statsOpen || servicesOpen || listsOpen || cinemaOpen || person !== null
  useEffect(() => {
    document.body.classList.toggle("no-scroll", overlayOpen)
  }, [overlayOpen])

  // Scroll-Position je Tab merken.
  useLayoutEffect(() => {
    window.scrollTo(0, scrollPositions.current[tab])
  }, [tab])

  function changeTab(next: Tab) {
    if (next === tab) {
      window.scrollTo({ top: 0, behavior: "smooth" })
      return
    }
    scrollPositions.current[tab] = window.scrollY
    setTab(next)
  }

  function notify(text: string, undo?: () => void) {
    setToast({ id: Date.now(), text, undo })
  }

  /** Führt eine Speicher-Operation aus; Fehler (z.B. Speicher voll) werden angezeigt. */
  function persist(op: () => Store): boolean {
    try {
      setStore(op())
      return true
    } catch (e) {
      notify(e instanceof Error ? e.message : "Speichern fehlgeschlagen.")
      return false
    }
  }

  const findSaved = (tmdbId: number) => store.films.find((f) => f.tmdbId === tmdbId)

  function addToWatchlist(film: Film) {
    if (findSaved(film.tmdbId)) {
      notify(`„${film.title}“ ist schon in deiner Liste.`)
      return
    }
    const entry: Film = {
      ...film, status: "watchlist", rating: null, answers: null, watchedAt: null, fromNotes: false, addedAt: nowIso(),
    }
    if (persist(() => addFilm(entry))) notify(`„${film.title}“ zur Watchlist hinzugefügt.`)
  }

  /** Fälligen Teil einer Filmreihe auf die Watchlist – mit vollständigen Daten, falls TMDB erreichbar ist. */
  async function addPartToWatchlist(film: Film) {
    const info = await loadFilmInfo(film.tmdbId).catch(() => null)
    addToWatchlist(info ? newFilm(info) : film)
  }

  /**
   * Nachbewerten: Filme mit Bewertung aus den Notizen der Reihe nach per Fragebogen bewerten
   * (zuletzt gesehen zuerst). Nach jedem Film ein Vergleich Notiz → jetzt.
   */
  function rerateQueue(films: Film[]): number[] {
    return films
      .filter((f) => f.status === "watched" && f.fromNotes && f.rating !== null)
      .sort((a, b) => (Date.parse(b.watchedAt ?? "") || 0) - (Date.parse(a.watchedAt ?? "") || 0) || a.title.localeCompare(b.title, "de"))
      .map((f) => f.tmdbId)
  }
  function startRerate() {
    const queue = rerateQueue(store.films)
    if (queue.length) setRerate({ id: queue[0], last: null })
  }
  function nextRerate() {
    const queue = rerateQueue(load().films)
    setRerate(queue.length ? { id: queue[0], last: null } : null)
  }
  function finishRerate(film: Film, after: number | null, save: () => boolean) {
    const before = film.rating ?? 0
    if (save()) setRerate({ id: film.tmdbId, last: { film, before, after } })
  }

  function saveRating(film: Film, result: RatingResult) {
    const existing = findSaved(film.tmdbId)
    const now = nowIso()
    const updated: Film = {
      ...(existing ?? film),
      status: "watched",
      rating: result.rating,
      answers: result.answers,
      questionVersion: 2,
      addedAt: existing?.addedAt ?? now,
      // Beim ersten Markieren als gesehen = heute. Neu-Bewerten ändert das Datum nicht
      // (auch nicht bei importierten Filmen ohne bekanntes Datum).
      watchedAt: existing?.status === "watched" ? existing.watchedAt : now,
      // Jetzt in der App per Fragebogen bewertet.
      fromNotes: false,
      priority: undefined,
    }
    if (persist(() => addFilm(updated))) {
      setRating(null)
      // Nach der Enthüllung direkt auf der Detailseite des Films landen.
      showSaved(film.tmdbId)
      notify(`Gespeichert · ★ ${formatRating(result.rating)}`)
    }
  }

  /** Als gesehen speichern, ohne Bewertung (z.B. weil der Film zu lange her ist). */
  function saveWithoutRating(film: Film) {
    const existing = findSaved(film.tmdbId)
    const updated: Film = {
      ...(existing ?? film),
      status: "watched",
      rating: null,
      answers: null,
      fromNotes: false,
      priority: undefined,
      addedAt: existing?.addedAt ?? nowIso(),
      // Wann genau, ist unbekannt – kein erfundenes Datum.
      watchedAt: existing?.status === "watched" ? existing.watchedAt : null,
    }
    if (persist(() => addFilm(updated))) {
      setRating(null)
      showSaved(film.tmdbId)
      notify("In „Früher gesehen“ gespeichert")
    }
  }

  function moveToWatchlist(film: Film) {
    if (film.rating !== null &&
      !window.confirm(`„${film.title}“ zurück auf die Watchlist schieben? Bewertung und Antworten werden entfernt.`)) return
    if (persist(() => updateFilm(film.tmdbId, { status: "watchlist", rating: null, answers: null, watchedAt: null, fromNotes: false, rewatches: [], starred: undefined }))) {
      notify(`„${film.title}“ ist wieder auf der Watchlist.`)
    }
  }

  function deleteFilm(film: Film) {
    if (!window.confirm(`„${film.title}“ wirklich löschen?`)) return
    const snapshot = findSaved(film.tmdbId)
    if (persist(() => removeFilm(film.tmdbId))) {
      closeDetail()
      notify(`„${film.title}“ gelöscht.`, snapshot
        ? () => { if (persist(() => addFilm(snapshot))) setToast(null) }
        : undefined)
    }
  }

  function saveNote(film: Film, note: string) {
    persist(() => updateFilm(film.tmdbId, { note }))
  }

  function setFromNotes(film: Film, fromNotes: boolean) {
    persist(() => updateFilm(film.tmdbId, { fromNotes }))
  }

  function togglePriority(film: Film) {
    if (persist(() => updateFilm(film.tmdbId, { priority: film.priority ? undefined : true }))) {
      notify(film.priority ? "Priorität entfernt" : `„${film.title}“ steht jetzt oben auf der Watchlist.`)
    }
  }

  function toggleStarred(film: Film) {
    if (persist(() => updateFilm(film.tmdbId, { starred: film.starred ? undefined : true }))) {
      notify(film.starred ? "Stern entfernt" : `★ „${film.title}“ hat einen Stern.`)
    }
  }

  function setRewatches(film: Film, rewatches: string[]) {
    const added = rewatches.length > (film.rewatches?.length ?? 0)
    const sorted = [...rewatches].sort()
    if (persist(() => updateFilm(film.tmdbId, { rewatches: sorted })) && added) {
      notify(`${sorted.length + 1}× gesehen`, () => { if (persist(() => updateFilm(film.tmdbId, { rewatches: film.rewatches ?? [] }))) setToast(null) })
    }
  }

  function setTags(film: Film, tags: string[]) {
    const clean = cleanTags(tags)
    persist(() => updateFilm(film.tmdbId, { tags: clean.length ? clean : undefined }))
  }

  /** Liste umbenennen – heißt eine andere schon so, werden beide zusammengelegt. */
  function renameTag(from: string, to: string) {
    persist(() => updateMany((f) => (f.tags?.includes(from) ? { tags: cleanTags(f.tags.map((t) => (t === from ? to : t))) } : null)))
  }

  function deleteTag(tag: string) {
    const without = (tags: string[]) => { const rest = tags.filter((t) => t !== tag); return rest.length ? rest : undefined }
    if (persist(() => updateMany((f) => (f.tags?.includes(tag) ? { tags: without(f.tags) } : null)))) {
      notify(`Liste „${tag}“ gelöscht`)
    }
  }

  function changeCinema(value: MyCinema | null) {
    persist(() => setCinema(value))
  }

  function changeServices(list: Service[]) {
    persist(() => setServices(list))
  }

  function changeSettings(patch: Partial<Settings>) {
    const next = { ...settings, ...patch }
    setSettings(next)
    saveSettings(next)
  }

  /** Mehrere Filme auf einmal auf die Watchlist (z.B. die fehlenden Teile einer Filmreihe). */
  function addManyToWatchlist(list: Film[]) {
    const fresh = list.filter((f) => !findSaved(f.tmdbId))
    if (fresh.length === 0) return
    const now = nowMs()
    const ok = fresh.every((f, i) => persist(() => addFilm({
      ...f, status: "watchlist", rating: null, answers: null, watchedAt: null, fromNotes: false, addedAt: new Date(now + i).toISOString(),
    })))
    if (ok) notify(fresh.length === 1 ? `„${fresh[0].title}“ zur Watchlist hinzugefügt.` : `${fresh.length} Filme zur Watchlist hinzugefügt.`)
  }

  function onImported(result: ImportResult) {
    setStore(result.store)
  }

  async function logOut() {
    if (!window.confirm("Auf diesem Gerät abmelden? Zum Weiterverwenden musst du dich wieder anmelden.")) return
    resetSyncState()
    await signOut()
  }

  /** Detailseite eines gespeicherten Films aus einer Liste öffnen. */
  const openSaved = (film: Film) => setDetails([{ tmdbId: film.tmdbId, draft: null }])
  const closeDetail = () => setDetails((s) => s.slice(0, -1))

  /**
   * Film aus Suche, Stöber-Reihen, Filmreihe oder Empfehlungen öffnen – sofort, mit den Daten aus der Liste;
   * die Detailseite lädt den Rest nach. Ist schon eine Detailseite offen, kommt der Film darüber.
   */
  function openItem(item: TmdbListItem) {
    const entry: DetailEntry = { tmdbId: item.id, draft: findSaved(item.id) ? null : newFilm(listItemToInfo(item)) }
    const scroll = detailRef.current?.scrollTop ?? 0
    setDetails((s) => (s.length === 0 ? [entry] : [...s.slice(0, -1), { ...s[s.length - 1], scroll, instant: true }, entry]))
  }

  /** Nach dem Speichern die Detailseite des Films zeigen (falls sie nicht schon offen ist). */
  function showSaved(tmdbId: number) {
    setDetails((s) => (s.length > 0 && s[s.length - 1].tmdbId === tmdbId ? s : [...s, { tmdbId, draft: null, instant: true }]))
  }

  const detail = details[details.length - 1] ?? null
  const savedDetail = detail ? findSaved(detail.tmdbId) : undefined
  const detailFilm = savedDetail ?? detail?.draft ?? null

  return (
    <div className="app" data-grid={settings.gridSize}>
      <main className="main">
        <div hidden={tab !== "watched"}>
          <WatchedView films={store.films} onOpen={openSaved} onRerate={startRerate} onFindFilms={() => changeTab("search")} />
        </div>
        <div hidden={tab !== "watchlist"}>
          <WatchlistView
            films={store.films}
            region={region}
            services={services}
            streams={streams}
            cinema={cinema}
            programme={programme}
            series={series}
            seriesStart={seriesStart}
            onOpen={openSaved}
            onAddPart={(film) => void addPartToWatchlist(film)}
            onFindFilms={() => changeTab("search")}
            onRandom={() => setPicking(true)}
            onParty={() => setPartyOpen(true)}
            onOpenServices={() => setServicesOpen(true)}
          />
        </div>
        <div hidden={tab !== "earlier"}>
          <EarlierView films={store.films} onOpen={openSaved} onFindFilms={() => changeTab("search")} />
        </div>
        <div hidden={tab !== "search"}>
          <SearchView
            films={store.films}
            region={settings.region}
            active={tab === "search"}
            onOpenItem={openItem}
            onOpenPerson={setPerson}
            cinema={cinema}
            programme={programme}
          />
        </div>
        <div hidden={tab !== "more"}>
          <MoreView
            store={store}
            account={account}
            onSignOut={logOut}
            onImported={onImported}
            settings={settings}
            onSettingsChange={changeSettings}
            onOpenStats={() => setStatsOpen(true)}
            services={services}
            onOpenServices={() => setServicesOpen(true)}
            onOpenLists={() => setListsOpen(true)}
            cinema={cinema}
            onOpenCinema={() => setCinemaOpen(true)}
          />
        </div>
      </main>

      <TabBar active={tab} onChange={changeTab} />

      {statsOpen && <StatsView films={store.films} onClose={() => setStatsOpen(false)} onOpen={openSaved} />}

      {person && <PersonView person={person} films={store.films} onOpen={openItem} onClose={() => setPerson(null)} />}

      {cinemaOpen && <CinemaPicker selected={cinema} onChange={changeCinema} onClose={() => setCinemaOpen(false)} />}

      {listsOpen && (
        <ListsView films={store.films} onOpen={openSaved} onRename={renameTag} onDelete={deleteTag} onClose={() => setListsOpen(false)} />
      )}

      {servicesOpen && (
        <ServicesPicker selected={services} region={region} onChange={changeServices} onClose={() => setServicesOpen(false)} />
      )}

      {detailFilm && (
        <FilmDetail
          key={`${details.length}-${detailFilm.tmdbId}`}
          film={detailFilm}
          saved={savedDetail !== undefined}
          instant={detail?.instant}
          initialScroll={detail?.scroll}
          scrollerRef={detailRef}
          region={settings.region}
          services={services}
          cinema={cinema}
          films={store.films}
          onClose={closeDetail}
          onOpenItem={openItem}
          onRate={setRating}
          onAddToWatchlist={addToWatchlist}
          onAddManyToWatchlist={addManyToWatchlist}
          onMoveToWatchlist={moveToWatchlist}
          onDelete={deleteFilm}
          onSaveNote={saveNote}
          onSetFromNotes={setFromNotes}
          onSaveWithoutRating={saveWithoutRating}
          onTogglePriority={togglePriority}
          onToggleStarred={toggleStarred}
          onSetRewatches={setRewatches}
          onSetTags={setTags}
          seriesStart={seriesStart}
          onSetSeriesStart={(id, tmdbId) => persist(() => setSeriesStart(id, tmdbId))}
        />
      )}

      {rating && (
        <RatingFlow
          key={rating.tmdbId}
          film={findSaved(rating.tmdbId) ?? rating}
          onCancel={() => setRating(null)}
          onSave={(result) => saveRating(rating, result)}
          onSaveWithoutRating={() => saveWithoutRating(rating)}
          showHelp={settings.questionHelp}
        />
      )}

      {rerate && !rerate.last && findSaved(rerate.id) && (() => {
        const film = findSaved(rerate.id)!
        return (
          <RatingFlow
            key={`rerate-${film.tmdbId}`}
            film={{ ...film, answers: null }}
            onCancel={() => setRerate(null)}
            onSave={(result) => finishRerate(film, result.rating, () => persist(() => updateFilm(film.tmdbId, { rating: result.rating, answers: result.answers, questionVersion: 2, fromNotes: false })))}
            onSaveWithoutRating={() => finishRerate(film, null, () => persist(() => updateFilm(film.tmdbId, { rating: null, answers: null, fromNotes: false })))}
            showHelp={settings.questionHelp}
            skipLabel="Weiß ich nicht mehr"
          />
        )
      })()}
      {rerate?.last && (
        <RerateStep
          film={rerate.last.film}
          before={rerate.last.before}
          after={rerate.last.after}
          left={rerateQueue(store.films).length}
          onNext={nextRerate}
          onDone={() => setRerate(null)}
        />
      )}

      {picking && (
        <RandomPick
          films={store.films.filter((f) => f.status === "watchlist" && !upcomingRelease(f, region))}
          allFilms={store.films}
          series={series}
          seriesStart={seriesStart}
          streams={streams}
          hasServices={services.length > 0}
          onClose={() => setPicking(false)}
          onOpen={(film, saved) => { setPicking(false); setDetails([{ tmdbId: film.tmdbId, draft: saved ? null : film }]) }}
          onAddToWatchlist={addToWatchlist}
        />
      )}

      {partyOpen && (
        <PartyHost account={account} films={store.films} services={services} region={region} onClose={() => setPartyOpen(false)} />
      )}

      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.text}</span>
          {toast.undo && <button type="button" className="text-btn" onClick={toast.undo}>Rückgängig</button>}
        </div>
      )}
    </div>
  )
}
