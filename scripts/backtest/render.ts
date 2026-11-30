/**
 * Renders `Results` into one self-contained HTML report. Pure: the same
 * results give the same bytes. Charts are inline SVG built from the numbers.
 */
import type { Objective } from '../../src/backtest/tune'
import type { Results } from '../../src/backtest/run'
import type { SourceID } from '../../src/backtest/sources'
import type { Validation } from '../../src/backtest/validate'

type Row = Results['test']['lineups'][number]

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—')
const n2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '—')
const signed = (v: number) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1))
const pct = (v: number) => `${(v * 100).toFixed(1)}%`

/** `v`, when given, is the out-of-sample check on another season (`npm run backtest:validate`). */
export function renderReport(r: Results, v?: Validation): string {
  const label = (id: string) => r.meta.sourceLabels[id] ?? id
  const isCC = (id: string) => id === 'commandCenterTuned' || id === 'hybrid'
  const isShip = (id: string) => id === 'commandCenter'
  const rowClass = (id: string) => (isCC(id) ? ' class="us"' : isShip(id) ? ' class="ship"' : '')

  const lineups = r.test.lineups
  const get = (rows: Row[], id: string) => rows.find((x) => x.source === id)!
  const tunedLineup = get(lineups, 'commandCenterTuned')
  const shipLineup = get(lineups, 'commandCenter')
  const sleeperLineup = get(lineups, 'sleeper')
  const hybridLineup = get(lineups, 'hybrid')
  const defense = r.test.defense
  const fd = r.calibration.firstDowns
  const cs = r.customScoring
  const pctOver = (a: number, b: number) => `${Math.round((a / b - 1) * 100)}%`
  const keyLabel: Record<string, string> = {
    pass_fd: 'Passing first down', rec_fd: 'Receiving first down', rush_fd: 'Rushing first down',
    rec_40p: 'Reception of 40+ yards', rec_30_39: 'Reception of 30–39 yards', rush_40p: 'Rush of 40+ yards',
    pass_cmp_40p: 'Completion of 40+ yards', bonus_pass_cmp_25: '25+ completions',
    pass_td_40p: 'Passing TD of 40+ yards', pass_td_50p: 'Passing TD of 50+ yards',
    rec_td_40p: 'Receiving TD of 40+ yards', rec_td_50p: 'Receiving TD of 50+ yards',
    rush_td_40p: 'Rushing TD of 40+ yards', rush_td_50p: 'Rushing TD of 50+ yards',
    rush_yd: 'Rushing yard', rec_yd: 'Receiving yard', pass_yd: 'Passing yard', rec_td: 'Receiving TD', rush_td: 'Rushing TD', pass_td: 'Passing TD',
    pass_int: 'Interception thrown', pass_inc: 'Incompletion', pass_sack: 'Sacked', fum: 'Fumble', fum_lost: 'Fumble lost', idp_tkl_solo: 'Solo tackle (IDP)',
  }
  const keyName = (k: string) => keyLabel[k] ?? k
  const settingTable = `<div class="table-wrap"><table><thead><tr><th scope="col">Setting</th><th scope="col" class="num">Pays</th><th scope="col" class="num">Sleeper projected</th><th scope="col" class="num">ESPN projected</th><th scope="col" class="num">Players scored</th></tr></thead><tbody>
${cs.settings.map((x) => `<tr><th scope="row">${esc(keyName(x.key))}</th><td class="num">${x.rate}</td><td class="num${Math.abs(x.sleeper - x.actual) > 0.3 ? ' bad' : ''}">${n2(x.sleeper)}</td><td class="num">${x.espn === undefined ? '—' : n2(x.espn)}</td><td class="num">${n2(x.actual)}</td></tr>`).join('\n')}
<tr class="us"><th scope="row">All settings</th><td class="num"></td><td class="num">${n2(cs.totals.sleeper)}</td><td class="num">${n2(cs.totals.espn)}</td><td class="num">${n2(cs.totals.actual)}</td></tr>
</tbody></table><p class="note">Points per player-week. “All settings” also counts the settings not listed; any setting worth under 0.05 points a player-week is left out entirely.</p></div>`
  const spotTable = `<div class="table-wrap"><table><thead><tr><th scope="col">Player</th><th scope="col" class="num">Sleeper, PPR</th><th scope="col" class="num">Sleeper, this league</th><th scope="col" class="num">Corrected</th><th scope="col" class="num">ESPN, this league</th><th scope="col" class="num">Scored</th></tr></thead><tbody>
${cs.spotCheck.map((x) => `<tr><th scope="row">${esc(x.name)} <span class="pos">${x.position}</span></th><td class="num">${n1(x.sleeperPPR)}</td><td class="num">${n1(x.sleeperLeague)}</td><td class="num">${n1(x.sleeperCalibrated)}</td><td class="num">${x.espnLeague === undefined ? '—' : n1(x.espnLeague)}</td><td class="num">${n1(x.actual)}</td></tr>`).join('\n')}
</tbody></table></div>`
  const fdRatio = (fd.sleeperProjected.reduce((a, b) => a + b, 0)) / fd.sleeperActual.reduce((a, b) => a + b, 0)
  const lr = r.test.ranking.league
  const pr = r.test.ranking.ppr
  const testSpan = `weeks ${r.meta.testWeeks[0]}–${r.meta.testWeeks.at(-1)}`
  const trainSpan = `weeks ${r.meta.trainWeeks[0]}–${r.meta.trainWeeks.at(-1)}`
  const season = r.season
  const vAcc = v?.accuracy.league
  const vSleeper = vAcc?.sources.find((s) => s.source === 'sleeper')
  const vCorrected = vAcc?.sources.find((s) => s.source === 'sleeperCalibrated')
  const validationSection = !v ? '' : (() => {
    const vr = v.ranking.league
    const vl = (id: string) => v.lineups.find((x) => x.source === id)?.gainPerWeek
    const vMiss = (id: string) => vAcc!.sources.find((s) => s.source === id)?.mae.estimate
    const rows: [string, string, number | undefined, number | undefined, number | undefined, string][] = [
      ['Command Center, as shipped', 'us', v.shipped.skill.rho, v.shipped.rosteredMiss.shipped, v.shipped.lineupGain, ''],
      [label('commandCenterTuned') + ', frozen', '', vr.commandCenterTuned?.rho, v.shipped.rosteredMiss.tuned, vl('commandCenterTuned'), ''],
      [label('commandCenter'), 'ship', vr.commandCenter?.rho, vMiss('commandCenter'), vl('commandCenter'), ''],
      [label('sleeperCalibrated'), 'us', vr.sleeperCalibrated?.rho, vMiss('sleeperCalibrated'), vl('sleeperCalibrated'), ''],
      [label('sleeper'), '', vr.sleeper?.rho, vMiss('sleeper'), vl('sleeper'), ''],
      [label('espn'), '', vr.espn?.rho, vMiss('espn'), undefined, ''],
      [label('seasonAverage'), '', vr.seasonAverage?.rho, vMiss('seasonAverage'), vl('seasonAverage'), ''],
    ]
    const cell = (x: number | undefined, f: (n: number) => string) => (x === undefined ? '—' : f(x))
    const weeks = `weeks ${v.meta.weeks[0]}–${v.meta.weeks.at(-1)}`
    return `<section>
  <h2>Checked on ${v.meta.season}</h2>
  <p>Everything learned on ${r.meta.season} ${trainSpan} — the tuning, the stat correction, the hybrid’s choices — was frozen and scored on the whole ${v.meta.season} season, ${weeks}, which none of it saw: the same league’s previous season, ${v.meta.teams} teams, the same first-down and bonus scoring.</p>
  <div class="table-wrap"><table><thead><tr><th scope="col">Source, league scoring</th><th scope="col" class="num">Player rank corr.</th><th scope="col" class="num">Avg miss, rostered</th><th scope="col" class="num">Lineup pts/week</th></tr></thead><tbody>
${rows.map(([name, cls, rho, miss, gain]) => `<tr${cls ? ` class="${cls}"` : ''}><th scope="row">${esc(name)}</th><td class="num">${cell(rho, n2)}</td><td class="num">${cell(miss, n2)}</td><td class="num">${cell(gain, signed)}</td></tr>`).join('\n')}
  </tbody></table><p class="note">Rank correlation over every QB, RB, WR and TE a manager would weigh; average miss over rostered players; lineup points against what managers set, ${v.lineups.find((x) => x.source === 'setLineup')!.games} team-weeks. “As shipped” is the frozen tuning with the three changes listed under “What tuning changed”; ESPN can’t fill a full lineup.</p></div>
  <ul>
    <li><b>The correction held.</b> Sleeper ran just as high in ${v.meta.season}, and the ${r.meta.season} ratios cut its miss from ${n2(vSleeper!.mae.estimate)} to ${n2(vCorrected!.mae.estimate)}. Sleeper’s first downs came in at ${n2(v.calibrationDrift.find((d) => d.key === 'pass_fd')?.measured ?? NaN)}× of projected for passing, against ${n2(v.frozen.calibration.league.pass_fd ?? NaN)}× in ${r.meta.season}.</li>
    <li><b>The tuning held.</b> Against the engine before tuning: player ranking ${n2(vr.commandCenter!.rho)} → ${n2(v.shipped.skill.rho)}, team defenses ${n2(v.defense.commandCenter!.rho)} → ${n2(v.shipped.defense.rho)}, lineups ${signed(vl('commandCenter')!)} → ${signed(v.shipped.lineupGain)} points a week.</li>
    <li><b>The platforms still order players best,</b> and the hybrid’s tight-end choice did not hold, so the hybrid did not ship.</li>
  </ul>
</section>`
  })()
  const seasonPPR = season.accuracy.ppr.rostered
  const ccPPR = seasonPPR.sources.find((s) => s.source === 'commandCenter')!
  const slPPR = seasonPPR.sources.find((s) => s.source === 'sleeper')!

  // MARK: charts

  /** Horizontal diverging bars: points per week against the lineup actually set. */
  const lineupChart = (rows: Row[]) => {
    const items = rows.filter((x) => x.source !== 'setLineup')
    const max = Math.max(...items.map((x) => Math.abs(x.gainPerWeek)), 5)
    const W = 700, rowH = 34, left = 262, right = 64, top = 24
    const H = top + items.length * rowH + 28
    const plotW = W - left - right
    const zero = left + plotW * (max / (2 * max))
    const x = (v: number) => zero + (v / max) * (plotW / 2)
    const ticks = [-max, -max / 2, 0, max / 2, max].map((t) => Math.round(t))
    const bars = items.map((it, i) => {
      const y = top + i * rowH + 7
      const v = it.gainPerWeek
      const x0 = Math.min(zero, x(v)), w = Math.max(2, Math.abs(x(v) - zero))
      const fill = isCC(it.source) ? 'var(--accent)' : isShip(it.source) ? 'var(--ship)' : 'var(--neutral-mark)'
      const tip = `${label(it.source)}: ${signed(v)} pts/week, ${it.wins} of ${it.games} wins`
      return `<g class="mark" data-tip="${esc(tip)}" tabindex="0"><rect x="0" y="${y - 7}" width="${W}" height="${rowH}" fill="transparent"/>
<text x="${left - 12}" y="${y + 14}" text-anchor="end" class="axis-label${isCC(it.source) ? ' strong' : ''}">${esc(label(it.source))}</text>
<rect x="${x0}" y="${y + 2}" width="${w}" height="16" rx="3" fill="${fill}"/>
<text x="${v >= 0 ? x(v) + 6 : x(v) - 6}" y="${y + 14}" text-anchor="${v >= 0 ? 'start' : 'end'}" class="value">${signed(v)}</text></g>`
    }).join('\n')
    const grid = ticks.map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="${top - 6}" y2="${H - 24}" class="${t === 0 ? 'baseline' : 'grid'}"/><text x="${x(t)}" y="${H - 8}" text-anchor="middle" class="tick">${t > 0 ? '+' : ''}${t}</text>`).join('')
    return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Points per week each source's lineups gained or lost against the lineups managers actually set">${grid}${bars}</svg>
<figcaption>Points per week against the lineup the manager actually set, ${testSpan}, ${r.meta.teams} teams. Right of zero means better than what managers did.</figcaption></figure>`
  }

  /** Week-by-week MAE, three series, the engine before tuning vs the platforms. */
  const weekChart = () => {
    const series: { id: SourceID; cls: string; name: string }[] = [
      { id: 'commandCenter', cls: 's1', name: 'Command Center (before tuning)' },
      { id: 'sleeper', cls: 's2', name: 'Sleeper' },
      { id: 'espn', cls: 's3', name: 'ESPN' },
    ]
    const rows = season.weeks
    const vals = rows.flatMap((w) => series.map((s) => w.mae[s.id] ?? NaN)).filter(Number.isFinite)
    const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5)
    const W = 640, H = 260, left = 40, right = 150, top = 16, bottom = 32
    const x = (i: number) => left + (i / Math.max(1, rows.length - 1)) * (W - left - right)
    const y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom)
    const yTicks: number[] = []
    for (let t = lo; t <= hi; t++) yTicks.push(t)
    const grid = yTicks.map((t) => `<line x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end" class="tick">${t}</text>`).join('')
    const xTicks = rows.map((w, i) => `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" class="tick">W${w.week}</text>`).join('')
    // End labels, nudged apart so they never collide.
    const ends = series.map((s) => ({ s, v: rows.at(-1)!.mae[s.id]!, y: y(rows.at(-1)!.mae[s.id]!) })).sort((a, b) => a.y - b.y)
    for (let i = 1; i < ends.length; i++) if (ends[i]!.y - ends[i - 1]!.y < 15) ends[i]!.y = ends[i - 1]!.y + 15
    const lines = series.map((s) => {
      const pts = rows.map((w, i) => `${x(i).toFixed(1)},${y(w.mae[s.id]!).toFixed(1)}`).join(' ')
      const end = ends.find((e) => e.s.id === s.id)!
      return `<polyline points="${pts}" class="line ${s.cls}"/><circle cx="${x(rows.length - 1)}" cy="${y(rows.at(-1)!.mae[s.id]!)}" r="4" class="dot ${s.cls}"/><text x="${x(rows.length - 1) + 10}" y="${end.y + 4}" class="end-label">${esc(s.name)}</text>`
    }).join('')
    const hits = rows.map((w, i) => {
      const tip = `Week ${w.week} (${w.n} player-weeks): ` + series.map((s) => `${s.name} ${n2(w.mae[s.id]!)}`).join(' · ')
      const half = (W - left - right) / Math.max(1, rows.length - 1) / 2
      return `<rect class="mark hit" data-tip="${esc(tip)}" tabindex="0" x="${x(i) - half}" y="${top}" width="${half * 2}" height="${H - top - bottom}" fill="transparent"/>`
    }).join('')
    return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average miss per player by week for Command Center, Sleeper and ESPN">${grid}${xTicks}${lines}${hits}</svg>
<figcaption>Average miss per player (points, standard PPR, rostered players), each week. Lower is better.</figcaption>
<div class="legend"><span><i class="sw s1"></i>Command Center (before tuning)</span><span><i class="sw s2"></i>Sleeper (Rotowire)</span><span><i class="sw s3"></i>ESPN</span></div></figure>`
  }

  // MARK: tables

  const rankingTable = (cells: Partial<Record<SourceID, Objective>>, caption: string) => {
    const order = (Object.keys(cells) as SourceID[]).sort((a, b) => cells[b]!.rho - cells[a]!.rho)
    return `<div class="table-wrap"><table><caption>${caption}</caption><thead><tr><th scope="col">Source</th><th scope="col" class="num">Rank correlation</th><th scope="col" class="num">Average miss</th><th scope="col" class="num">Player-weeks</th></tr></thead><tbody>
${order.map((s) => `<tr${rowClass(s)}><th scope="row">${esc(label(s))}</th><td class="num">${n2(cells[s]!.rho)}</td><td class="num">${n2(cells[s]!.mae)}</td><td class="num">${cells[s]!.n}</td></tr>`).join('\n')}
</tbody></table></div>`
  }

  const lineupTable = (rows: Row[]) => `<div class="table-wrap"><table><thead><tr><th scope="col">Lineup set by</th><th scope="col" class="num">Points / week</th><th scope="col" class="num">vs. manager</th><th scope="col" class="num">Matchups won</th></tr></thead><tbody>
${rows.map((x) => `<tr${rowClass(x.source)}><th scope="row">${esc(label(x.source))}</th><td class="num">${n1(x.pointsPerWeek)}</td><td class="num">${x.source === 'setLineup' ? '—' : signed(x.gainPerWeek)}</td><td class="num">${x.wins} of ${x.games}</td></tr>`).join('\n')}
</tbody></table></div>`

  const closeTable = (rs: Results['test']['closeCalls']['results']) => `<div class="table-wrap"><table><thead><tr><th scope="col">Source</th><th scope="col" class="num">Right call</th><th scope="col" class="num">Calls</th></tr></thead><tbody>
${[...rs].sort((a, b) => b.rate - a.rate).map((x) => `<tr${rowClass(x.source)}><th scope="row">${esc(label(x.source))}</th><td class="num">${pct(x.rate)}</td><td class="num">${x.calls}</td></tr>`).join('\n')}
</tbody></table></div>`

  const waiverTable = (rs: Results['test']['waivers']) => `<div class="table-wrap"><table><thead><tr><th scope="col">Source</th><th scope="col" class="num">That week</th><th scope="col" class="num">Next 3 weeks, per week</th></tr></thead><tbody>
${[...rs].sort((a, b) => b.nextThree - a.nextThree).map((x) => `<tr${rowClass(x.source)}><th scope="row">${esc(label(x.source))}</th><td class="num">${n1(x.thisWeek)}</td><td class="num">${n1(x.nextThree)}</td></tr>`).join('\n')}
</tbody></table></div>`

  const accuracyTable = (block: Results['season']['accuracy']['ppr']['rostered']) => `<div class="table-wrap"><table><thead><tr><th scope="col">Source</th><th scope="col" class="num">Average miss</th><th scope="col" class="num">95% range</th><th scope="col" class="num">Bias</th><th scope="col" class="num">Rank corr.</th></tr></thead><tbody>
${[...block.sources].sort((a, b) => a.mae.estimate - b.mae.estimate).map((s) => `<tr${rowClass(s.source)}><th scope="row">${esc(label(s.source))}</th><td class="num">${n2(s.mae.estimate)}</td><td class="num">${n2(s.mae.low)}–${n2(s.mae.high)}</td><td class="num">${signed(s.bias)}</td><td class="num">${n2(s.spearman)}</td></tr>`).join('\n')}
</tbody></table><p class="note">${block.n} player-weeks. Bias above zero means the source projects too high on average.</p></div>`

  const knob = (name: string, ship: string, tuned: string, why: string) => `<tr><th scope="row">${name}</th><td>${ship}</td><td>${tuned}</td><td>${why}</td></tr>`
  const t = r.tuning.tuned, s0 = r.tuning.shipping
  const knobs = `<div class="table-wrap"><table><thead><tr><th scope="col">Setting</th><th scope="col">Before</th><th scope="col">Tuned</th><th scope="col">What it does</th></tr></thead><tbody>
${knob('Replacement-line prior', `× ${s0.replacementPriorScale}`, `× ${t.replacementPriorScale}`, 'What a player with no history regresses toward. Before tuning it was the last starter’s level, so unknown backups looked like starters.')}
${knob('Expected-points prior', `${s0.xfpPriorMinWeeks}+ weeks`, `${t.xfpPriorMinWeeks}+ week`, 'Weeks of usage data before his own expected points can be the prior.')}
${knob('Regression strength', `${s0.regressionGames} games`, `${t.regressionGames} games`, 'Games at which this season and the prior count equally.')}
${knob('Usage-level blend', pct(s0.xfpBlend), pct(t.xfpBlend), 'Share of the pace pulled toward his expected points in league scoring.')}
${knob('Team implied total', s0.teamTotalWeight ? `weight ${s0.teamTotalWeight}` : 'off', t.teamTotalWeight ? `weight ${t.teamTotalWeight}` : 'off', 'Skill players on teams the betting line expects to score more are bumped up, within ±25%.')}
${knob('Defense vs. opponent line', s0.defenseVegasWeight ? `weight ${s0.defenseVegasWeight}` : 'off', t.defenseVegasWeight ? `weight ${t.defenseVegasWeight}` : 'off', 'Team defenses facing a low implied total are bumped up, within ±25%.')}
${knob('Defense prior', s0.positionMeanPrior ? 'position average' : 'none', t.positionMeanPrior ? 'position average' : 'none', 'Defenses regress toward the league average instead of riding a hot start.')}
${knob('Last season, in-season', s0.inSeasonLastSeasonPrior ? 'kept' : 'dropped after week 3', t.inSeasonLastSeasonPrior ? 'kept as the prior' : 'dropped after week 3', 'Whether a veteran regresses toward last season once this season is the stats season.')}
${knob('Quarterback regression', s0.qbRegressionGames ? `${s0.qbRegressionGames} games` : 'same as others', t.qbRegressionGames ? `${t.qbRegressionGames} games` : 'same as others', 'Quarterback projections were spread too wide; a stronger pull toward the prior was tried.')}
${knob('Usage factor', s0.usageFactor ? 'on' : 'off', t.usageFactor ? 'on' : 'off', 'Recent expected points against the season, ±20%.')}
${knob('Injury report', 'ignored', `Out × ${t.availability.Out}, Doubtful × ${t.availability.Doubtful}, Questionable × ${t.availability.Questionable}`, 'The official designation, published before the game.')}
</tbody></table></div>`

  const caseRows = (cs: Results['cases']['wins']) => cs.map((c) => `<tr><th scope="row">${esc(c.name)} <span class="pos">${c.position}</span></th><td class="num">W${c.week}</td><td class="num">${n1(c.commandCenter)}</td><td class="num">${n1(c.sleeper)}</td><td class="num">${n1(c.actual)}</td></tr>`).join('\n')
  const caseTable = (cs: Results['cases']['wins'], caption: string) => `<div class="table-wrap"><table><caption>${caption}</caption><thead><tr><th scope="col">Player</th><th scope="col" class="num">Week</th><th scope="col" class="num">Command Center</th><th scope="col" class="num">Sleeper</th><th scope="col" class="num">Scored</th></tr></thead><tbody>${caseRows(cs)}</tbody></table></div>`

  const noHist = r.noHistory.examples.slice(0, 5)
  const noHistTable = `<div class="table-wrap"><table><thead><tr><th scope="col">Player</th><th scope="col" class="num">Week</th><th scope="col" class="num">Before</th><th scope="col" class="num">Tuned</th><th scope="col" class="num">Sleeper</th><th scope="col" class="num">Scored</th></tr></thead><tbody>
${noHist.map((c) => `<tr><th scope="row">${esc(c.name)} <span class="pos">${c.position}</span></th><td class="num">W${c.week}</td><td class="num">${n1(c.shipping)}</td><td class="num">${n1(c.tuned)}</td><td class="num">${n1(c.sleeper)}</td><td class="num">${n1(c.actual)}</td></tr>`).join('\n')}
</tbody></table></div>`

  const fdTable = `<div class="table-wrap"><table><thead><tr><th scope="col">First downs, ${fd.playerWeeks} player-weeks</th><th scope="col" class="num">Sleeper projected</th><th scope="col" class="num">Sleeper recorded</th><th scope="col" class="num">nflverse play-by-play</th></tr></thead><tbody>
${['Passing', 'Rushing', 'Receiving'].map((k, i) => `<tr><th scope="row">${k}</th><td class="num">${Math.round(fd.sleeperProjected[i]!).toLocaleString('en-US')}</td><td class="num">${fd.sleeperActual[i]!.toLocaleString('en-US')}</td><td class="num">${fd.nflverse[i]!.toLocaleString('en-US')}</td></tr>`).join('\n')}
</tbody></table></div>`

  const ranked = (rows: Row[], id: string) => [...rows].filter((x) => x.source !== 'hindsight').sort((a, b) => b.gainPerWeek - a.gainPerWeek).findIndex((x) => x.source === id) + 1
  const tunedBeatsSleeper = tunedLineup.gainPerWeek > sleeperLineup.gainPerWeek

  return `<title>Command Center Backtest ${r.meta.season}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Inter:wght@400;500;600&display=swap">
<style>
/* Layout: one reading column, figures and tables at full column width; the tuned engine is the only accented thing on the page. */
:root {
  --bg: #f7f8fa; --surface: #ffffff; --ink: #14171c; --ink-2: #4a505a; --ink-3: #6b717c;
  --rule: #dde1e7; --grid: #e7eaef; --accent: #2a78d6; --accent-wash: #e8f1fc;
  --ship: #9aa4b3; --neutral-mark: #c7ced8;
  --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a;
  --good: #0b7a3e; --bad: #b42318;
  --display: "Barlow Condensed", "Arial Narrow", "Helvetica Neue", sans-serif;
  --body: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #111316; --surface: #1a1c20; --ink: #eef0f3; --ink-2: #b9bec7; --ink-3: #8f95a0;
  --rule: #2c3037; --grid: #25292f; --accent: #3987e5; --accent-wash: #16253a;
  --ship: #6b7483; --neutral-mark: #3d434d;
  --s1: #3987e5; --s2: #d95926; --s3: #199e70; --good: #3ccf7f; --bad: #ff8a7a; color-scheme: dark; } }
:root[data-theme="dark"] {
  --bg: #111316; --surface: #1a1c20; --ink: #eef0f3; --ink-2: #b9bec7; --ink-3: #8f95a0;
  --rule: #2c3037; --grid: #25292f; --accent: #3987e5; --accent-wash: #16253a;
  --ship: #6b7483; --neutral-mark: #3d434d;
  --s1: #3987e5; --s2: #d95926; --s3: #199e70; --good: #3ccf7f; --bad: #ff8a7a; color-scheme: dark; }
body { background: var(--bg); color: var(--ink); font-family: var(--body); font-size: 15px; line-height: 1.6; }
main { max-width: 760px; margin: 0 auto; padding-block: 40px 72px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: grid; gap: 44px; }
section { display: grid; gap: 14px; min-width: 0; }
h1, h2 { font-family: var(--display); font-weight: 700; line-height: 1.05; text-wrap: balance; margin: 0; letter-spacing: 0.005em; }
h1 { font-size: clamp(2.2rem, 6vw, 3.1rem); }
h2 { font-size: 1.75rem; }
h3 { font-size: 1rem; margin: 6px 0 0; }
p { margin: 0; max-width: 66ch; }
.eyebrow { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-3); font-weight: 600; }
.lede { font-size: 1.08rem; color: var(--ink-2); }
.verdict { background: var(--surface); border: 1px solid var(--rule); border-radius: 10px; padding: 20px 22px; display: grid; gap: 10px; }
.verdict ul { margin: 0; padding-left: 1.1em; display: grid; gap: 8px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.tile { border-top: 3px solid var(--rule); padding-top: 10px; display: grid; gap: 2px; }
.tile.us { border-top-color: var(--accent); }
.tile b { font-family: var(--display); font-size: 2.1rem; line-height: 1; font-variant-numeric: tabular-nums; }
.tile span { font-size: 0.85rem; color: var(--ink-2); }
.table-wrap { overflow-x: auto; min-width: 0; }
table { border-collapse: collapse; width: 100%; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
caption { text-align: left; font-weight: 600; padding-bottom: 6px; color: var(--ink-2); font-size: 0.85rem; }
th, td { padding: 7px 10px; border-bottom: 1px solid var(--rule); text-align: left; vertical-align: top; }
thead th { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; }
tbody th { font-weight: 500; }
.num { text-align: right; white-space: nowrap; }
tr.us { background: var(--accent-wash); }
tr.us th { font-weight: 700; }
tr.ship th, tr.ship td { color: var(--ink-2); }
.pos { font-size: 0.72rem; color: var(--ink-3); letter-spacing: 0.04em; }
.note { font-size: 0.82rem; color: var(--ink-3); padding-top: 6px; }
.chart { margin: 0; display: grid; gap: 8px; }
.chart svg { width: 100%; height: auto; display: block; overflow: visible; }
figcaption { font-size: 0.82rem; color: var(--ink-3); }
.grid { stroke: var(--grid); stroke-width: 1; }
.baseline { stroke: var(--ink-3); stroke-width: 1; }
.tick { fill: var(--ink-3); font-size: 11px; font-family: var(--body); }
.axis-label { fill: var(--ink-2); font-size: 13px; font-family: var(--body); }
.axis-label.strong { fill: var(--ink); font-weight: 700; }
.value { fill: var(--ink); font-size: 12px; font-family: var(--body); font-variant-numeric: tabular-nums; }
.end-label { fill: var(--ink-2); font-size: 12px; font-family: var(--body); }
.line { fill: none; stroke-width: 2; stroke-linejoin: round; }
.line.s1 { stroke: var(--s1); } .line.s2 { stroke: var(--s2); } .line.s3 { stroke: var(--s3); }
.dot { stroke: var(--surface); stroke-width: 2; } .dot.s1 { fill: var(--s1); } .dot.s2 { fill: var(--s2); } .dot.s3 { fill: var(--s3); }
.legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 0.82rem; color: var(--ink-2); }
.sw { display: inline-block; width: 14px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 6px; }
.sw.s1 { background: var(--s1); } .sw.s2 { background: var(--s2); } .sw.s3 { background: var(--s3); }
.mark:focus { outline: none; } .mark:focus-visible rect { stroke: var(--accent); stroke-width: 2; }
.hit:hover, .hit:focus-visible { fill: var(--accent); fill-opacity: 0.06; }
#tip { position: fixed; pointer-events: none; background: var(--ink); color: var(--bg); font-size: 12px; padding: 6px 9px; border-radius: 6px; max-width: 280px; z-index: 5; line-height: 1.4; }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; }
.two > * { min-width: 0; }
code { font-size: 0.85em; background: var(--surface); border: 1px solid var(--rule); border-radius: 4px; padding: 1px 5px; }
.good { color: var(--good); } .bad { color: var(--bad); }
footer { font-size: 0.82rem; color: var(--ink-3); border-top: 1px solid var(--rule); padding-top: 16px; display: grid; gap: 6px; }
@media (prefers-reduced-motion: no-preference) { tr { transition: background 120ms; } }
</style>
<main>
<header style="display:grid;gap:12px">
  <div class="eyebrow">${esc(r.meta.league)} · ${r.meta.teams}-team superflex with IDP · ${r.meta.season} season</div>
  <h1>Your league’s scoring breaks Sleeper’s projections</h1>
  <p class="lede">We replayed the ${r.meta.season} season week by week, using only what was known before kickoff, and checked every projection against what players scored in this league’s settings. The clearest finding is about scoring, not about any one projection engine.</p>
</header>

<section class="verdict" aria-label="Summary">
  <div class="eyebrow">The short answer</div>
  <ul>
    <li><b>Sleeper’s projections run ${pctOver(cs.totals.sleeper, cs.totals.actual)} high in this league.</b> Per player and week, Sleeper projected ${n1(cs.totals.sleeper)} points; players scored ${n1(cs.totals.actual)}. Almost all of the gap is first downs, which this league pays for and Rotowire projects about ${fdRatio.toFixed(1)}× too many of.</li>
    <li><b>The Command Center corrects it.</b> Rescored with ratios learned on ${trainSpan}, Sleeper’s average miss on ${testSpan} falls from ${n2(cs.leagueTest.sleeper.mae)} to ${n2(cs.leagueTest.sleeperCalibrated.mae)} points. In standard PPR, where nothing is custom, the same rescoring changes nothing (${n2(cs.pprControl.sleeper.mae)} → ${n2(cs.pprControl.sleeperCalibrated.mae)}), so the gain comes from this league’s settings.${v ? ` The same ratios, frozen, held on the whole ${v.meta.season} season (${n2(vSleeper!.mae.estimate)} → ${n2(vCorrected!.mae.estimate)} on rostered players), and the correction now runs in the app.` : ''}</li>
    <li><b>It is a Sleeper problem, not every platform’s.</b> ESPN projects first downs at about the right rate; scored in this league’s settings it misses by ${n2(cs.leagueTest.espn.mae)}, level with the corrected Sleeper numbers.</li>
    <li><b>It fixes totals, not start/sit.</b> The inflation is spread fairly evenly, so the order of players barely moves and corrected lineups score the same as Sleeper’s. What changes is every number a manager reads as a total: matchup previews, win odds, flex choices across positions, trade values.</li>
    <li><b>The Command Center’s own projection engine is behind the platforms</b> at ordering players. Tuning closes much of the gap, mostly through betting lines, but nothing here beats Sleeper or ESPN at that job.${v ? ` The tuned settings held on ${v.meta.season} and are now the app’s engine.` : ''}</li>
  </ul>
</section>

<div class="tiles" role="list">
  <div class="tile us" role="listitem"><b>${pctOver(cs.totals.sleeper, cs.totals.actual)}</b><span>Sleeper’s projected points above what players scored, this league</span></div>
  <div class="tile us" role="listitem"><b>${n2(cs.leagueTest.sleeperCalibrated.mae)}</b><span>pts average miss after the Command Center’s correction (raw Sleeper ${n2(cs.leagueTest.sleeper.mae)})</span></div>
  <div class="tile" role="listitem"><b>${n2(cs.pprControl.sleeperCalibrated.mae - cs.pprControl.sleeper.mae)}</b><span>change from the same correction in standard PPR: the control</span></div>
  <div class="tile" role="listitem"><b>${n2(cs.leagueTest.espn.mae)}</b><span>pts average miss for ESPN in this league’s settings, uncorrected</span></div>
</div>

<section>
  <h2>Where the points go wrong</h2>
  <p>Every setting this league pays for, projected against what players recorded, in points per player and week. ${cs.playerWeeks.toLocaleString('en-US')} player-weeks: quarterbacks, running backs, receivers and tight ends who played and whom Sleeper projected 3+ points in PPR, weeks ${r.meta.trainWeeks[0]}–${r.meta.testWeeks.at(-1)}. The rows are ordered by how far Sleeper is off.</p>
  ${settingTable}
  <p>First downs are the story: Sleeper’s projections carry about ${(cs.settings.find((x) => x.key === 'pass_fd')!.sleeper / cs.settings.find((x) => x.key === 'pass_fd')!.actual).toFixed(1)}× the passing first downs players record, and the receiving and rushing rows are similar. Reception-length bonuses are inflated too. Sleeper also projects nothing at all for long-touchdown bonuses, which ESPN projects about right, so not every error runs in the same direction. ESPN has no projection for the settings marked “—”; together they were worth ${n2(cs.espnUnmapped.actualPoints)} points per player-week in what players actually scored.</p>
  ${fdTable}
  <p class="note">Sleeper’s recorded first downs run a little under nflverse’s play-by-play counts, but nowhere near enough to explain the gap. Recorded Sleeper stats are what this league’s matchups are scored with.</p>
</section>

<section>
  <h2>Check it in the Sleeper app</h2>
  <p>These numbers assume the Sleeper app shows projections scored from Rotowire’s lines in this league’s settings. That has not been checked against the app yet. Open week ${cs.spotCheck[0]?.week ?? ''} in the league and compare a few starters:</p>
  ${spotTable}
  <p class="note">If the app’s projected points match the “Sleeper, this league” column, the finding stands as written. If they match the PPR column, Sleeper is already scoring projections differently and this section needs to be redone.</p>
</section>

<section>
  <h2>How far this goes</h2>
  <p>This is one league, with unusually heavy custom scoring: a point per first down, reception-length and long-touchdown bonuses, and 6-point passing touchdowns. How much the correction is worth depends on how much a league pays for the stats Rotowire projects badly. A league that pays first downs will see most of this effect; a standard PPR league will see none. A second league with different settings would show where between those two most leagues fall.</p>
</section>

<section>
  <h2>The projection engine</h2>
  <p>The rest of this report tests the Command Center’s own projection engine against the platforms. It is a separate question from the scoring correction above.</p>
</section>

<section>
  <h2>How it was tested</h2>
  <p>Each week’s projection was rebuilt from the data that existed that morning: Sleeper stat lines, nflverse usage and expected points, the defense-vs-position table, replacement lines and the official injury report, all cut to the weeks before it. Nothing from that week or later leaked in.</p>
  <p>The tuning was done on ${trainSpan} only. The settings were then frozen and judged on ${testSpan}. Those weeks were used to judge two rounds of changes, so they are no longer untouched${v ? `; the check that counts is the ${v.meta.season} season below, which none of the tuning saw` : ': treat the tuned numbers as promising until they hold on another season'}. Every source played by the same rules: the same rosters, the same opponent scores, and the same pregame availability (a player Sleeper projected for 0 was treated as inactive for everyone).</p>
</section>

${validationSection}

<section>
  <h2>Setting lineups</h2>
  <p>For every team and every held-out week, each source set the best legal lineup from that team’s actual roster. IDP slots were left as the manager set them, the same for every source. The lineup was scored with Sleeper’s official points and played against the opponent’s real score.</p>
  ${lineupChart(lineups)}
  ${lineupTable(lineups)}
  <p class="note">${r.meta.teams * r.meta.testWeeks.length} team-weeks is a small sample: one bad Sunday moves these numbers by a point. The tuned engine ranks #${ranked(lineups, 'commandCenterTuned')} of ${lineups.length - 1} here; treat the gap to Sleeper as a tie, and the gap to the engine before tuning (${signed(tunedLineup.gainPerWeek - shipLineup.gainPerWeek)} a week) as real.</p>
</section>

<section>
  <h2>Ranking players</h2>
  <p>Lineups and waivers come down to ordering players within a position. Rank correlation measures that, from 0 (random) to 1 (perfect order), within each position and week. The pool is every quarterback, running back, receiver and tight end a manager would weigh: rostered in the league or projected 3+ points, with a week he didn’t play counted as zero.</p>
  <div class="two">
    ${rankingTable(lr, `League scoring, ${testSpan}`)}
    ${rankingTable(pr, `Standard PPR, ${testSpan}`)}
  </div>
  ${rankingTable(defense, `Team defenses, league scoring, ${testSpan}`)}
  <p>Team defenses were the engine’s worst position before tuning. It projected them from raw season pace with no prior and no opponent, so hot starts carried over and defenses were ranked almost at random. Rating each week’s opponent by its betting-line implied total, and regressing toward the position average, moved its rank correlation from ${n2(defense.commandCenter!.rho)} to ${n2(defense.commandCenterTuned!.rho)}.</p>
</section>

<section>
  <h2>Close start/sit calls</h2>
  <p>Pairs of same-position players whose projections, averaged across sources, were within 3 points of each other: the decisions managers agonize over. Each source starts whichever it projects higher.</p>
  ${closeTable(r.test.closeCalls.results)}
  <p class="note">${r.test.closeCalls.pairs.toLocaleString('en-US')} pairs, ${testSpan}. Close calls are close to a coin flip for everyone; 50% is chance.</p>
</section>

<section>
  <h2>Waiver pickups</h2>
  <p>Each week and position, each source named its best player on no roster in the league. Points are what that player then scored.</p>
  ${waiverTable(r.test.waivers)}
  <p class="note">The Command Center’s pickups trail Sleeper’s here. A player with no games this season is projected low by design, so it finds breakouts a week late; Sleeper’s news-driven projections see a starter’s injury or a promotion before the box scores do.</p>
</section>


<section>
  <h2>The engine before tuning, all ${r.meta.trainWeeks.length + r.meta.testWeeks.length} weeks</h2>
  <p>The baseline: how the engine the app ran during this season compares with every outside source over weeks ${r.meta.trainWeeks[0]}–${r.meta.testWeeks.at(-1)}. No tuning is involved, so every week counts.</p>
  ${weekChart()}
  <div class="two">
    <div><h3>Standard PPR, rostered players</h3>${accuracyTable(seasonPPR)}</div>
    <div><h3>League scoring, rostered players</h3>${accuracyTable(season.accuracy.league.rostered)}</div>
  </div>
  <p>It beats last week’s points clearly, and season average narrowly. It loses to both platforms in PPR. In league scoring its smaller average miss is mostly Sleeper’s first-down inflation: Sleeper still orders players better.</p>
</section>

<section>
  <h2>What tuning changed</h2>
  ${knobs}
  <p class="note">${r.tuning.tried} settings were evaluated on ${trainSpan}, one change at a time from the settings before tuning until nothing improved. The replacement-line prior was not allowed to reach zero, so a rostered player with no games still gets a number. ${v ? `After the ${v.meta.season} check these became the app’s engine on iOS, macOS and the web, with three exceptions: last season is not kept as an in-season prior (it lost a little in both seasons), kickers keep the whole replacement line (the smaller prior was tuned on QB, RB, WR and TE and left kickers about 15 points a week low), and so does every player when a league has no expected-points data.` : 'These are experiments until they are ported to the iOS and macOS engine and confirmed on another season.'}</p>
  ${noHistTable}
  <p class="note">The players the engine before tuning over-projected most: no games this season, no last season, and a replacement line set by starters.</p>
</section>

<section>
  <h2>The hybrid</h2>
  <p>For each position, the hybrid uses whichever of two sources ranked it better on ${trainSpan}: Sleeper’s projection rescored for this league, or the tuned Command Center. The choice was fixed before any held-out week was scored.</p>
  <div class="table-wrap"><table><thead><tr><th scope="col">Position</th><th scope="col">Hybrid uses</th></tr></thead><tbody>
${Object.entries(r.hybrid).map(([pos, src]) => `<tr><th scope="row">${pos}</th><td>${esc(label(src as string))}</td></tr>`).join('\n')}
  </tbody></table></div>
  <p>On ${testSpan} it ranked players at ${n2(lr.hybrid!.rho)} against ${n2(lr.sleeperCalibrated!.rho)} for rescored Sleeper alone, so the per-position choices did not hold up out of sample. Its value is the rescoring underneath it.${v ? ` On ${v.meta.season} the tight-end choice failed too (${n2(v.byPosition.league.TE!.commandCenterTuned!.rho)} against ${n2(v.byPosition.league.TE!.sleeperCalibrated!.rho)}), so the hybrid did not ship.` : ''}</p>
</section>

<section>
  <h2>What each change is worth</h2>
  <p>The tuned settings with one change switched back to its value before tuning, scored on ${testSpan} in league scoring. A drop from the first row means the change was helping.</p>
  <div class="table-wrap"><table><thead><tr><th scope="col">Settings</th><th scope="col" class="num">Player rank corr.</th><th scope="col" class="num">Defense rank corr.</th><th scope="col" class="num">Lineup pts/week</th></tr></thead><tbody>
${r.test.ablation.map((a, i) => `<tr${i === 0 ? ' class="us"' : ''}><th scope="row">${esc(a.change)}</th><td class="num">${n2(a.skill.rho)}</td><td class="num">${n2(a.defense.rho)}</td><td class="num">${signed(a.lineupGain)}</td></tr>`).join('\n')}
  </tbody></table></div>
  <p class="note">Lineup points are against what managers set. The last two “also” rows are changes tuning turned down on ${trainSpan}.</p>
</section>

<section>
  <h2>Biggest wins and misses</h2>
  <div class="two">
    ${caseTable(r.cases.wins, `Tuned engine closest vs. Sleeper, ${testSpan}`)}
    ${caseTable(r.cases.misses, `Tuned engine furthest vs. Sleeper, ${testSpan}`)}
  </div>
  <p>The biggest misses are proven players having a big week after a slow start. Keeping last season as a prior was meant to help with those; the table above shows how much it did on these weeks.</p>
</section>

<footer>
  <div>Snapshot ${esc(r.meta.snapshotAt ?? '')}, engine at commit <code>${esc(r.meta.commit)}</code>. Excluded: ${esc(r.meta.excludedWeeks)}</div>
  <div>Sources: Sleeper projections (Rotowire) and stat lines; ESPN projections, its stat ids mapped to Sleeper’s keys and scored like every other source (skill positions only; ESPN is left out of full-lineup tests because its kicker and defense stats aren’t mapped); nflverse weekly stats, usage, injury report and closing betting lines. Average-miss ranges are 95% block-bootstrap intervals over weeks.</div>
  <div>Reproduce: <code>npm run backtest:fetch</code> then <code>npm run backtest</code>${v ? `; the ${v.meta.season} check, <code>npm run backtest:fetch -- --season=${v.meta.season} --weeks=1-17</code> then <code>npm run backtest:validate</code>` : ''}.</div>
</footer>
</main>
<div id="tip" hidden></div>
<script>
(() => {
  const tip = document.getElementById('tip');
  const show = (el, x, y) => { tip.textContent = el.dataset.tip; tip.hidden = false; const w = tip.offsetWidth; tip.style.left = Math.min(x + 12, innerWidth - w - 12) + 'px'; tip.style.top = (y + 14) + 'px'; };
  document.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointermove', (e) => show(el, e.clientX, e.clientY));
    el.addEventListener('pointerleave', () => { tip.hidden = true; });
    el.addEventListener('focus', () => { const b = el.getBoundingClientRect(); show(el, b.left + b.width / 2, b.top); });
    el.addEventListener('blur', () => { tip.hidden = true; });
  });
})();
</script>
`
}
