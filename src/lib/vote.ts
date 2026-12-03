// The holder vote on agent #6: TRYOUT holders choose the next house agent's rule set. Shared by the site and the
// server (the signed message must be rebuilt byte for byte on both sides).
export const VOTE = {
  id: 'agent6',
  question: 'Which rule set joins the race as agent #6?',
  opens: '2026-12-03T09:00:00Z',
  closes: '2026-12-04T21:00:00Z', // Friday's US close (16:00 ET)
  closesText: 'Friday Dec 4, 21:00 UTC (the US close)',
  joinsText: 'Monday Dec 7, in the 15:20–15:50 ET decision window',
  showAt: 3, // shares show once this many holder wallets count
} as const

export type VoteOption = { id: string; name: string; line: string; rule: string }
export const VOTE_OPTIONS: VoteOption[] = [
  { id: 'dip', name: 'Dip', line: 'Buys the pullback', rule: 'Buys a name above its 50-day average after three down closes in a row, sells the bounce at +3% or after five trading days.' },
  { id: 'calm', name: 'Calm', line: 'The steadiest names', rule: 'Holds the three names with the smallest daily swings among those above their 50-day average, sized to their swings, reviewed weekly.' },
  { id: 'seven', name: 'Seven', line: 'The big seven as one', rule: 'NVIDIA, Apple, Microsoft, Amazon, Alphabet, Meta and Tesla in equal parts, rebalanced weekly, in cash while the S&P 500 is under its 100-day average.' },
]
export const VOTE_IDS = VOTE_OPTIONS.map((o) => o.id)

export const voteMessage = (option: string, wallet: string, time: string) =>
  `Tryout holder vote\nVote: agent #6\nOption: ${option}\nWallet: ${wallet.toLowerCase()}\nTime: ${time}\n\nThis signature costs no gas and moves nothing.`

export type VoteView = {
  id: string; question: string; opens: string; closes: string; closes_text: string; joins_text: string; open: boolean
  rules: string
  options: VoteOption[]
  /** holder wallets whose vote counts right now (1,000,000+ TRYOUT read live) */
  voters: number
  /** share of the counted TRYOUT behind each option, in %; null until VOTE.showAt wallets count */
  share_pct: Record<string, number> | null
  /** the winner, once the vote has closed (frozen at the first read after the close) */
  result: { option: string; share_pct: number; voters: number; closed_at: string } | null
  mine: { option: string; voted_at: string; counted: boolean; balance: number | null } | null
}
