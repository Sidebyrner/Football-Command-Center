/**
 * The cup standings map as data: one column per playoff week, and the pipes
 * between games. Kept apart from the view so it can be tested without a DOM.
 */
import type { BowlState } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'

export type Node = { key: string; week: number; game?: BowlGame; bye?: number }
export type Link = { from: string; to: string; kind: 'winner' | 'loser' | 'both' }

/** Columns of games, ordered so feeders sit beside what they feed. */
export function layout(state: BowlState): { columns: Node[][]; links: Link[] } {
  const columns: Node[][] = state.weeks.map((w) => {
    const d = state.weekData[w]!
    return [
      ...d.games.filter((g) => g.kind !== 'toilet').map((g) => ({ key: g.id, week: w, game: g })),
      ...d.byes.map((r) => ({ key: `bye-${w}-${r}`, week: w, bye: r })),
    ]
  })
  const links: Link[] = []
  columns.forEach((col, i) => {
    const next = columns[i + 1] ?? []
    for (const n of next) for (const f of n.game?.feeds ?? []) links.push({ from: f.gameID, to: n.key, kind: f.result })
    for (const n of col) {
      if (n.bye === undefined) continue
      const into = next.find((x) => x.game?.teams.includes(n.bye!))
      if (into) links.push({ from: n.key, to: into.key, kind: 'winner' })
    }
  })
  // Right to left: each node sits by the first thing it feeds, winners first.
  for (let i = columns.length - 2; i >= 0; i--) {
    const order = new Map(columns[i + 1]!.map((n, j) => [n.key, j]))
    const rank = (n: Node) => {
      const out = links.filter((l) => l.from === n.key)
      const win = out.find((l) => l.kind === 'winner') ?? out[0]
      return win ? order.get(win.to) ?? 99 : 99
    }
    columns[i]!.sort((x, y) => rank(x) - rank(y) || (x.bye === undefined ? 0 : 1) - (y.bye === undefined ? 0 : 1))
  }
  return { columns, links }
}
