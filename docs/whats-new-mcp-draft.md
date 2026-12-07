# Draft: "Use it with Claude" — the next What's new

**Status: not shipped.** Hold this until the MCP is public. See [mcp-roadmap.md](mcp-roadmap.md) for what has to happen first.

To ship it, copy the object below into `src/models/whatsNew/WhatsNew.ts` in place of `CURRENT_ANNOUNCEMENT`, with a new `id` so it shows again. Then fill in the connect steps.

```ts
export const CURRENT_ANNOUNCEMENT: Announcement = {
  id: '2027-xx-claude-connector',           // new id = shows once more to everyone
  date: '<ship date>',
  title: 'Ask Claude about your league',
  intro: 'Command Center now works inside Claude. Connect it once, and you can ask about your own team in plain English — the same projections, in your league’s scoring, answered on the spot.',
  items: [
    {
      title: 'Start/sit calls without opening the app',
      body: '“Should I start Pitts or Kincaid this week?” Claude pulls both projections in your scoring, with the reasons behind them: recent usage, the matchup, the betting line’s team total and the injury report. Then it gives you a call.',
    },
    {
      title: 'Waivers, matchups and form, on the fly',
      body: '“Best RB I can add for this week?” ranks the free agents in your league. “Am I winning?” reads your live matchup. “How has Etienne been used lately?” shows his game log with snap share and targets. “What’s the game script Sunday?” lists every spread and team total.',
    },
    {
      title: 'Connect it in a minute',
      body: '<steps: open Claude → Settings → Connectors → Add custom connector → paste <public URL> → give your Sleeper username or league link the first time>',
    },
  ],
  footnote: 'Claude reads your league through Sleeper’s public API, the same as the app. Nothing is stored and no Sleeper password is needed.',
}
```

## Example questions and the tool behind each

Questions marked ✓ were checked against the real league on 2026-11-30. Use these in the copy and in any demo.

| Question | Tool | Checked |
|---|---|---|
| "Start Pitts or Kincaid this week?" | `project_players` | ✓ week 13: CC gives Pitts 8.1 and Kincaid 5.7 (Sleeper: 10.7 and 11.8) |
| "Best RB I can add this week?" | `rank_free_agents` (`sort: week`) | ✓ answers, but see the roadmap: low-sample players rank too high |
| "Am I winning?" | `get_matchup` | needs a username, not yet checked |
| "Who's on my bench that should start?" | `get_my_roster` + `project_players` | needs a username, not yet checked |
| "How has X been used lately?" | `get_player_log` | — |
| "What's the game script Sunday?" | `get_week_context` | ✓ spreads, totals and implied totals per team |
| "Is X hurt, and who's behind him?" | `find_player` | — |

## Copy rules

- Don't claim that Claude uses the same numbers as the app until roadmap item 2 is done. The items above say "the same projections", so either finish parity first or reword that line.
- Keep the examples to questions people ask on game day. This is about deciding on the fly, not a feature list.
