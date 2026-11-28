// Nur beim Entwickeln: #/abend/demo zeigt den Filmabend ohne Server (siehe lib/partyDemo.ts).
import { useMemo, useState } from "react"
import { saveSeat, type PartyApi, type PartyFilters } from "../../lib/party"
import { createDemoParty, DEMO_CARDS } from "../../lib/partyDemo"
import { emptyFilters } from "../../lib/partyDeck"
import PartyScreen, { type PartyBuilder } from "./PartyScreen"
import PartySetup from "./PartySetup"

export default function PartyDemo({ guest }: { guest: boolean }) {
  const [party, setParty] = useState<{ api: PartyApi; code: string } | null>(() => {
    if (!guest) return null
    // Gast: noch nicht beigetreten → Beitrittsseite.
    saveSeat("demo-gast", { secret: "", seen: [] })
    return createDemoParty(DEMO_CARDS, emptyFilters("AT"), "David", true)
  })
  const builder = useMemo<PartyBuilder>(() => ({
    services: [],
    build: async (filters: PartyFilters, exclude: Set<number>) => {
      const cards = DEMO_CARDS.filter((c) => !exclude.has(c.id) && (filters.genres.length === 0 || c.genres.some((g) => filters.genres.includes(g))))
      return { cards, filters: { ...filters, exhausted: true } }
    },
  }), [])

  if (party) return <PartyScreen api={party.api} code={party.code} builder={builder} onMinimize={() => setParty(null)} />
  return (
    <PartySetup
      initial={emptyFilters("AT")}
      services={[]}
      title="Filmabend"
      intro="Wähle, was heute in Frage kommt. Deine Freunde bekommen per Link dieselben Filme und wischen auf ihrem Handy mit."
      submitLabel="Einladungslink erstellen"
      busy={false}
      busyLabel=""
      error={null}
      onSubmit={async (f) => {
        const { cards, filters } = await builder.build(f, new Set())
        const demo = createDemoParty(cards, filters, "David")
        saveSeat(demo.code, { secret: demo.secret, seen: [] })
        setParty(demo)
      }}
      onCancel={() => {}}
    />
  )
}
