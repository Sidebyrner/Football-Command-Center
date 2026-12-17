# Decide check: week 13 (2026)

**Goal:** check Lineup › Decide on a real league, with real projections, against your own read. Then choose whether the Decide hub segment stays, or whether the Sit/Start row button is enough.

**When:** Wednesday 2026-12-02 or Thursday 2026-12-03, before the TNF kickoff, once Sleeper has week 13 projections up. Allow about 30 minutes.

**Why not the demo league:** it has no projections, so its calls rest on about 4 signals. That's not a fair test.

## Steps

1. Open your real league on the web app and go to **Lineup › Decide**.
2. Pick 3 slots, preferring the ones marked **close**. If fewer than 3 are close, use the slot where you're least sure.
3. Before looking at each card, write down your own call. Then record the app's call.
4. Open the same slot from the **Decide** button on its Sit/Start row and check that the call is identical.

| # | Slot | My call (before looking) | App's call | Confidence (clear / lean / close) | Agree? | Why the app was right/wrong |
|---|------|--------------------------|------------|-----------------------------------|--------|-----------------------------|
| 1 |      |                          |            |                                   |        |                             |
| 2 |      |                          |            |                                   |        |                             |
| 3 |      |                          |            |                                   |        |                             |

**Optional, after Monday's games:** who scored more in each slot? ______

## The decision

- [ ] Did the hub card's "N close" count make me open a slot I wouldn't have looked at from Sit/Start? ______
- [ ] Did I use the Decide screen itself, or just its row button? ______

**Decision:** ☐ Keep the hub segment  ☐ Cut it and keep only the row button

## If cutting: what changes

The row button (`DecideButton` → `DecideDialog` in `src/screens/lineup/SitStartScreen.tsx`) and `DecideModel` stay. Remove the segment from both apps:

**Web**
- `src/models/navigation/screens.ts`: drop `'decide'` from the `lineup` segment list, and decide what happens to the `/lineup/decide` path.
- `src/models/navigation/redirects.ts`: send `/decide` and `/lineup/decide` to Sit/Start, so old links still work.
- `src/screens/lineup/LineupHubHeader.tsx`: remove the Decide `HubCard` and `decideStatus`.
- `src/screens/ScreenView.tsx`: remove the `decide: DecideScreen` entry. Delete `src/screens/lineup/DecideScreen.tsx` if nothing else uses it.
- `src/models/workspaces/PanelKind.ts`: check whether `decide` is still a workspace panel.
- Update `navigation.spec.ts`, `redirects.spec.ts` and `decide.spec.tsx`.

**Native** (`apple/Packages/FCApp/Sources/FCApp/`)
- `Views/Shell/ShellLayout.swift`: drop `.decide` from `.lineup`'s sections.
- `Views/Shell/LineupHubHeader.swift`: remove the Decide card.
- `Views/RootView.swift`: remove the `.decide` case, or route it to Sit/Start.
- `Views/Decide/DecideView.swift`: delete it if only the hub used it.
- Update `ShellLayoutTests` and `LineupHubTests`.
