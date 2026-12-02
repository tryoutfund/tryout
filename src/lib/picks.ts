// The exact message a holder signs for a pick (shared by the site and the server, which must rebuild it byte for byte).
export const PICK_SEASON = 1
export const pickMessage = (agent: string, wallet: string, time: string) =>
  `Tryout holder pick\nSeason: ${PICK_SEASON}\nAgent: ${agent}\nWallet: ${wallet.toLowerCase()}\nTime: ${time}\n\nThis signature costs no gas and moves nothing.`

export type PicksView = {
  season: number; question: string; opens: string; open: boolean; rules: string; agents: string[]; total: number
  counts: Record<string, number>; share_pct: Record<string, number> | null
  result: { agent: string; passed_at: string; called_it: number | null } | null
  mine: { agent: string; picked_at: string; counts: boolean | null } | null
}
