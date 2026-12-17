# Release notes: the next three pushes

Keep users in the loop with one short, plain-language note per release.
- **Web:** the What's new sheet (`src/models/whatsNew/WhatsNew.ts`). It shows once to existing users and can be reopened from Settings. Only one note is current at a time; older ones stay exported.
- **iPhone / Mac:** the App Store and TestFlight "What's New" text below. The native app has no in-app sheet.

Rules for every note: say what changed for *them*, in their words, with no jargon (VOR, xFP, robust pace). Make no claim the code doesn't back. Keep it to 3–4 items.

---

## Push 1: Waiver picks that fit your team (`feat/lineup-upgrades`)

**Status: written and in code.** `LINEUP_UPGRADES` is the current announcement on this branch.

**Web sheet:** the title "Waiver picks that fit your team", with four items:
1. ranked by what he adds to your lineup;
2. the drop is on the card;
3. only real upgrades;
4. built on the retuned projections.

The last item also recaps last week's projection retune for anyone who missed that sheet.

**App Store / TestFlight "What's New":**
> Planning's waiver suggestions now fit your team. Every free agent is tried in your own lineup, in your league's scoring and roster spots, and ranked by how many points a week he'd add. Each suggestion names the starter he'd replace and the bench player you'd drop. If nobody on the wire beats your lineup, Planning says so. Also: sharper projections that read the betting lines and the injury report.

---

## Push 2: the Decide check (after the week 13 test)

**Status: copy depends on the decision** in `docs/decide-check-wk13.md` (run it on Wednesday or Thursday). Pick one version.

**If the Decide hub stays:** "Close calls, called"
- *One slot, one call.* Lineup › Decide takes a single lineup spot and gives a firm start call with the reasons, plus free agents who'd beat your option.
- *Find the close ones fast.* The Lineup header counts your close calls this week.
- *Same call everywhere.* The Decide button on each Sit/Start row opens the same answer.

**If it's cut to the row button:** "A simpler Lineup tab"
- *Decide lives on the row.* Tap Decide next to any Sit/Start slot for the head-to-head call; there's no separate tab to check.
- *Fewer places to look.* The Lineup tab is now Sit/Start, Matchup and Injuries.

**App Store:**
> Lineup: [kept: "Decide gives a firm start call for any one slot, with the reasons" / cut: "Decide now lives on each Sit/Start row; the Lineup tab is simpler"].

---

## Push 3: Ask Claude about your league (when the MCP is public)

**Status: drafted, held.** The full copy is in `docs/whats-new-mcp-draft.md` (PR #27). Ship only after `docs/mcp-roadmap.md` item 3 (hosting, a public URL, rate limits) is done.

**Short version:** connect Command Center to Claude once, then ask "start X or Y?", "best RB I can add?" or "am I winning?" and get answers from the same projections as the app, in your league's scoring.

**App Store:**
> New: use Command Center inside Claude. Connect it once, then ask about your own team in plain English: start/sit, waivers, your matchup. You get the same projections as the app.

---

## Already shipped (for the record)
- **2026-11-30, "Sharper projections"** (`PROJECTION_RETUNE`, web): the projection retune plus the Rotowire stat correction, with numbers backed by `reports/validation-2025.json`.
- **2026-12-01, MCP v0.4.0** (no user note; the MCP isn't public yet): league defaults, the same engine as the app, and the low-sample waiver fix.
