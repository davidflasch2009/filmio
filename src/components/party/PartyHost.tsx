import { useEffect, useState } from "react"
import type { Film, RegionCode, Service } from "../../types"
import { createParty, loadSeat, myOpenParty, saveSeat, serverParty, type PartyFilters } from "../../lib/party"
import { emptyFilters } from "../../lib/partyDeck"
import { usePartyBuilder } from "../../hooks/usePartyBuilder"
import { CloudError } from "../../lib/cloud"
import PartyScreen from "./PartyScreen"
import PartySetup from "./PartySetup"

interface Props {
  account: string
  films: Film[]
  services: Service[]
  region: RegionCode
  onClose: () => void
}

/** Filmabend aus der App heraus: offene Runde fortsetzen oder eine neue einrichten. */
export default function PartyHost({ account, films, services, region, onClose }: Props) {
  const [code, setCode] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const builder = usePartyBuilder(films, services, region)

  // Läuft schon eine Runde (auch von einem anderen Gerät gestartet)? Dann dort weitermachen.
  useEffect(() => {
    let cancelled = false
    myOpenParty()
      .then((open) => {
        if (cancelled || !open) return
        saveSeat(open.code, { secret: open.secret, seen: loadSeat(open.code)?.seen ?? [] })
        setCode(open.code)
      })
      .catch(() => { /* offline o.ä.: neu einrichten; Fehler zeigt dann das Erstellen */ })
      .finally(() => { if (!cancelled) setChecking(false) })
    return () => { cancelled = true }
  }, [])

  async function create(filters: PartyFilters) {
    setBusy(true)
    setError(null)
    try {
      const { cards, filters: next } = await builder.build(filters, new Set())
      if (cards.length === 0) {
        setError("Zu diesen Filtern gibt es keine Filme. Lockere die Filter.")
        return
      }
      const party = await createParty(account, next, cards)
      saveSeat(party.code, { secret: party.secret, seen: [] })
      setCode(party.code)
    } catch (e) {
      setError(e instanceof CloudError && e.kind === "offline" ? "Keine Verbindung – für den Filmabend braucht filmio Internet." : e instanceof Error ? e.message : "Das hat nicht geklappt.")
    } finally {
      setBusy(false)
    }
  }

  if (code) return <PartyScreen api={serverParty} code={code} builder={builder} onMinimize={onClose} />
  if (checking) {
    return (
      <div className="overlay party" role="dialog" aria-modal="true" aria-label="Filmabend">
        <div className="party-center"><p className="hint">Einen Moment …</p></div>
      </div>
    )
  }
  return (
    <PartySetup
      initial={emptyFilters(region)}
      services={services}
      title="Filmabend"
      intro="Wähle, was heute in Frage kommt. Deine Freunde bekommen per Link dieselben Filme und wischen auf ihrem Handy mit."
      submitLabel="Einladungslink erstellen"
      busy={busy}
      busyLabel="Filme werden gesucht …"
      error={error}
      onSubmit={(f) => void create(f)}
      onCancel={onClose}
    />
  )
}
