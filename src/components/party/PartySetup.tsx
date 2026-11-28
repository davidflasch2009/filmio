import { useState } from "react"
import type { Service } from "../../types"
import type { PartyFilters } from "../../lib/party"
import { GENRE_IDS } from "../../lib/genres"
import { smallImageUrl } from "../../lib/tmdb"
import { IconCheck, IconX } from "../Icons"

interface Props {
  initial: PartyFilters
  /** Meine Streaming-Dienste (zur Auswahl). */
  services: Service[]
  title: string
  intro: string
  submitLabel: string
  busy: boolean
  busyLabel: string
  error: string | null
  onSubmit: (filters: PartyFilters) => void
  onCancel: () => void
}

const GENRES = Object.keys(GENRE_IDS).filter((g) => g !== "TV-Film").sort((a, b) => a.localeCompare(b, "de"))

const RUNTIMES: { value: number | null; label: string }[] = [
  { value: null, label: "Egal" },
  { value: 100, label: "bis 1:40" },
  { value: 120, label: "bis 2 Std." },
  { value: 150, label: "bis 2:30" },
]

/** Filter des Filmabends: Genres, maximale Länge, Streamingdienste. Beim Lockern dieselbe Ansicht. */
export default function PartySetup({ initial, services, title, intro, submitLabel, busy, busyLabel, error, onSubmit, onCancel }: Props) {
  const [genres, setGenres] = useState<string[]>(initial.genres)
  const [maxRuntime, setMaxRuntime] = useState<number | null>(initial.maxRuntime)
  const [chosen, setChosen] = useState<number[]>(initial.services.filter((id) => services.some((s) => s.id === id)))

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  function submit() {
    const changed = genres.join() !== initial.genres.join() || maxRuntime !== initial.maxRuntime || chosen.join() !== initial.services.join()
    // Andere Filter = bei den Vorschlägen von vorn beginnen.
    onSubmit(changed
      ? { ...initial, genres, maxRuntime, services: chosen, page: 1, exhausted: false }
      : initial)
  }

  return (
    <div className="overlay party-setup" role="dialog" aria-modal="true" aria-labelledby="party-setup-title">
      <div className="party-setup-inner">
        <div className="party-setup-head">
          <button type="button" className="glass-btn" onClick={onCancel} aria-label="Abbrechen"><IconX /></button>
        </div>
        <h1 id="party-setup-title" className="view-title">{title}</h1>
        <p className="party-setup-intro">{intro}</p>

        <section className="party-field" aria-labelledby="pf-genres">
          <div className="party-field-head">
            <h2 id="pf-genres" className="section-title">Genres</h2>
            <span className="hint">{genres.length === 0 ? "Alle" : `${genres.length} gewählt`}</span>
          </div>
          <div className="party-chips">
            {GENRES.map((g) => (
              <button key={g} type="button" className={`chip chip-toggle${genres.includes(g) ? " chip-active" : ""}`} aria-pressed={genres.includes(g)} onClick={() => setGenres((l) => toggle(l, g))}>
                <span className="chip-text">{g}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="party-field" aria-labelledby="pf-runtime">
          <h2 id="pf-runtime" className="section-title">Länge</h2>
          <div className="party-seg" role="radiogroup" aria-labelledby="pf-runtime">
            {RUNTIMES.map((r) => (
              <button key={String(r.value)} type="button" role="radio" aria-checked={maxRuntime === r.value} className={`party-seg-btn${maxRuntime === r.value ? " on" : ""}`} onClick={() => setMaxRuntime(r.value)}>
                {r.label}
              </button>
            ))}
          </div>
        </section>

        <section className="party-field" aria-labelledby="pf-services">
          <div className="party-field-head">
            <h2 id="pf-services" className="section-title">Streaming</h2>
            <span className="hint">{chosen.length === 0 ? "Egal" : "läuft bei einem davon"}</span>
          </div>
          {services.length === 0 ? (
            <p className="hint">Unter Mehr → Meine Streaming-Dienste kannst du deine Dienste wählen, dann lässt sich hier danach filtern.</p>
          ) : (
            <div className="party-chips">
              {services.map((s) => {
                const on = chosen.includes(s.id)
                const logo = smallImageUrl(s.logoPath, "w92")
                return (
                  <button key={s.id} type="button" className={`chip chip-toggle party-service${on ? " chip-active" : ""}`} aria-pressed={on} onClick={() => setChosen((l) => toggle(l, s.id))}>
                    {logo && <img src={logo} alt="" />}
                    <span className="chip-text">{s.name}</span>
                    {on && <IconCheck />}
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <p className="hint party-setup-note">Passende Filme aus deiner Watchlist wechseln sich mit neuen Vorschlägen ab. Gesehene Filme kommen nicht dran.</p>

        {error && <p className="notice notice-error" role="alert">{error}</p>}

        <div className="party-setup-actions">
          <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={submit}>
            {busy ? busyLabel : submitLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
