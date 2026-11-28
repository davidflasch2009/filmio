// Nur beim Entwickeln (#/abend/demo): ein Filmabend ohne Server, mit zwei simulierten Freunden.
// Lena und Jonas treten bei, wischen in ihrem eigenen Tempo – und Jonas verschwindet irgendwann.
import type { HostAction, PartyApi, PartyCard, PartyFilters, PartyState, PartyStatus } from "./party"

interface Member {
  id: string
  name: string
  host: boolean
  secret: string
  gone: "left" | "removed" | null
  lastSeen: number
  waitAck: number | null
  votes: Map<number, boolean>
}

const ABSENT_MS = 30_000

export const DEMO_CARDS: PartyCard[] = [
  { id: 27205, title: "Inception", year: 2010, poster: "/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg", backdrop: "/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg", genres: ["Action", "Science Fiction"], runtime: 148, overview: "Dom Cobb ist ein Meisterdieb, der in die Träume anderer eindringt, um ihre Geheimnisse zu stehlen. Nun soll er das Gegenteil tun: einen Gedanken einpflanzen.", watchlist: true, score: null },
  { id: 157336, title: "Interstellar", year: 2014, poster: "/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg", backdrop: "/xJHokMbljvjADYdit5fK5VQsXEG.jpg", genres: ["Abenteuer", "Drama"], runtime: 169, overview: "Die Erde stirbt. Eine Gruppe Forscher reist durch ein Wurmloch, um eine neue Heimat für die Menschheit zu finden.", watchlist: false, score: 8.4 },
  { id: 680, title: "Pulp Fiction", year: 1994, poster: "/d5iIlFn5s0ImszYzBPb8JPIfbXD.jpg", backdrop: "/suaEOtk1N1sgg2MTM7oZd2cfVp3.jpg", genres: ["Thriller", "Krimi"], runtime: 154, overview: "Zwei Auftragskiller, ein Boxer, die Frau eines Gangsterbosses und ein Pärchen von Kleinganoven – ihre Geschichten kreuzen sich in Los Angeles.", watchlist: true, score: null },
  { id: 496243, title: "Parasite", year: 2019, poster: "/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg", backdrop: "/TU9NIjwzjoKPwQHoHshkFcQUCG.jpg", genres: ["Komödie", "Thriller"], runtime: 133, overview: "Die arme Familie Kim schleicht sich nach und nach in den Haushalt der reichen Familie Park ein.", watchlist: false, score: 8.5 },
  { id: 603, title: "Matrix", year: 1999, poster: "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg", backdrop: "/fNG7i7RqMErkcqhohV2a6cV1Ehy.jpg", genres: ["Action", "Science Fiction"], runtime: 136, overview: "Der Hacker Neo erfährt, dass seine Welt eine Simulation ist – und dass er sie vielleicht befreien kann.", watchlist: true, score: null },
  { id: 13, title: "Forrest Gump", year: 1994, poster: "/arw2vcBveWOVZr6pxd9XTd1TdQa.jpg", backdrop: "/qdIMHd4sEfJSckfVJfKQvisL02a.jpg", genres: ["Komödie", "Drama"], runtime: 142, overview: "Forrest Gump erzählt auf einer Parkbank sein Leben – und wie er dabei zufällig Geschichte geschrieben hat.", watchlist: false, score: 8.5 },
  { id: 550, title: "Fight Club", year: 1999, poster: "/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg", backdrop: "/hZkgoQYus5vegHoetLkCJzb17zJ.jpg", genres: ["Drama"], runtime: 139, overview: "Ein schlafloser Angestellter gründet mit dem charismatischen Tyler Durden einen Untergrund-Kampfclub.", watchlist: true, score: null },
  { id: 155, title: "The Dark Knight", year: 2008, poster: "/qJ2tW6WMUDux911r6m7haRef0WH.jpg", backdrop: "/dqK9Hag1054tghRQSqLSfrkvQnA.jpg", genres: ["Action", "Krimi"], runtime: 152, overview: "Batman, Gordon und Harvey Dent räumen in Gotham auf – bis der Joker auftaucht.", watchlist: false, score: 8.5 },
]

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** guest: Ansicht eines Gastes – David hat schon gestartet, sobald man beigetreten ist. */
export function createDemoParty(cards: PartyCard[], filters: PartyFilters, hostName: string, guest = false): { api: PartyApi; code: string; secret: string } {
  const now = () => Date.now()
  let status: PartyStatus = "lobby"
  let deck = [...cards]
  let deckRev = 1
  let currentFilters = filters
  const matches: number[] = []
  const members: Member[] = [
    { id: "host", name: hostName, host: true, secret: "demo-host", gone: null, lastSeen: now(), waitAck: null, votes: new Map() },
  ]
  let startedAt = 0

  const active = () => members.filter((m) => !m.gone)
  function check() {
    const list = active()
    if (list.length < 2) return
    for (const c of deck) {
      if (!matches.includes(c.id) && list.every((m) => m.votes.get(c.id) === true)) matches.push(c.id)
    }
  }

  function addFriend(name: string, id: string) {
    members.push({ id, name, host: false, secret: `demo-${id}`, gone: null, lastSeen: now(), waitAck: null, votes: new Map() })
  }
  setTimeout(() => addFriend("Lena", "lena"), 1500)
  setTimeout(() => addFriend("Jonas", "jonas"), 3200)

  // Freunde: halten Verbindung, wischen im eigenen Tempo. Jonas ist nach 15 s Runde weg (Hinweis nach weiteren 30 s).
  setInterval(() => {
    for (const m of members) {
      if (guest && m.host) { m.lastSeen = now(); if (status === "running") { const c = deck.find((x) => !m.votes.has(x.id)); if (c) { m.votes.set(c.id, deck.indexOf(c) % 3 === 1); check() } } continue }
      if (m.host || m.gone || m.id.startsWith("g")) continue
      const away = m.id === "jonas" && startedAt > 0 && now() - startedAt > 15_000
      if (away) continue
      m.lastSeen = now()
      if (status !== "running" || Math.random() < 0.4) continue
      const next = deck.find((c) => !m.votes.has(c.id))
      if (!next) continue
      const i = deck.indexOf(next)
      m.votes.set(next.id, i % 3 === 1 || Math.random() < 0.3)
      check()
    }
  }, 1000)

  const me = (secret: string | null) => members.find((m) => m.secret === secret)

  const api: PartyApi = {
    async state(_code, secret, rev) {
      await delay(80)
      if (status === "closed") return { status: "closed", hostName: "", me: null, members: [], deckRev: 0, deck: null, filters: null, votes: {}, matches: [], absent: [] }
      const m = me(secret)
      if (!m) return { status, hostName, me: null, members: [], deckRev: 0, deck: null, filters: null, votes: {}, matches: [], absent: [] }
      if (!m.gone) m.lastSeen = now()
      const t = now()
      const state: PartyState = {
        status,
        hostName,
        me: { id: m.id, name: m.name, host: m.host, gone: m.gone },
        members: active().map((x) => ({ id: x.id, name: x.name, host: x.host, present: x === m || t - x.lastSeen < ABSENT_MS })),
        deckRev,
        deck: rev === deckRev ? null : deck,
        filters: currentFilters,
        votes: Object.fromEntries([...m.votes].map(([k, v]) => [String(k), v])),
        matches: [...matches],
        absent: m.host
          ? active().filter((x) => !x.host && t - x.lastSeen >= ABSENT_MS && (x.waitAck === null || x.waitAck < x.lastSeen)).map((x) => ({ id: x.id, name: x.name }))
          : [],
      }
      return state
    },
    async join(_code, name, secret) {
      const m = me(secret)
      if (m) { m.gone = null; m.lastSeen = now(); return m.secret }
      addFriend(name, `g${members.length}`)
      if (guest) setTimeout(() => { status = "running"; startedAt = now() }, 4000)
      return members[members.length - 1].secret
    },
    async vote(_code, secret, tmdbId, yes) {
      await delay(120)
      const m = me(secret)
      if (!m || m.gone) throw new Error("Du bist nicht mehr in der Runde.")
      m.votes.set(tmdbId, yes)
      check()
    },
    async leave(_code, secret) {
      const m = me(secret)
      if (m && !m.host) m.gone = "left"
      check()
    },
    async host(_code, _secret, act: HostAction) {
      await delay(150)
      if (act.action === "start") { status = "running"; startedAt = now() }
      if (act.action === "close") status = "closed"
      if (act.action === "remove") { const m = members.find((x) => x.id === act.member); if (m) m.gone = "removed"; check() }
      if (act.action === "wait") { const m = members.find((x) => x.id === act.member); if (m) m.waitAck = now() }
      if (act.action === "add") {
        const fresh = act.cards.filter((c) => !deck.some((d) => d.id === c.id))
        if (fresh.length) { deck = [...deck, ...fresh]; deckRev++ }
        currentFilters = act.filters
      }
    },
  }
  return { api, code: guest ? "demo-gast" : "demo", secret: "demo-host" }
}
