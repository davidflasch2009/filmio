import { useMemo } from "react"
import type { Film, RegionCode, Service } from "../types"
import type { PartyFilters } from "../lib/party"
import { buildCards } from "../lib/partyDeck"
import type { PartyBuilder } from "../components/party/PartyScreen"

/** Filme für den Filmabend suchen – mit Watchlist und TMDB (nur auf dem Gerät des Gastgebers). */
export function usePartyBuilder(films: Film[], services: Service[], region: RegionCode): PartyBuilder {
  return useMemo(() => ({
    services,
    build: (filters: PartyFilters, exclude: Set<number>) => buildCards({ films, services, region }, filters, exclude),
  }), [films, services, region])
}
