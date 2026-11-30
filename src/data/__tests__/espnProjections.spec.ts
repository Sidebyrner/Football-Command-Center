import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ESPNClient, decodeESPNProjections } from '@data/ESPNClient'
import { StubTransport } from '../../../tests/stubTransport'

/** A trimmed slice of the real 2026 week-5 `kona_player_info` pool: Gibbs, Texans D/ST, and a player with no projection. */
const fixture = readFileSync(new URL('./fixtures/espn-kona-week5.json', import.meta.url), 'utf8')

describe('decodeESPNProjections', () => {
  const rows = decodeESPNProjections(JSON.parse(fixture), 2026, 5)

  it('keeps only the single-week projection (source 1, split 1) for that period and season', () => {
    const gibbs = rows.find((r) => r.espnId === '4429795')!
    expect(gibbs.appliedTotal).toBeCloseTo(27.0008, 3) // not the 37.7 actual, the season aggregates, or 2025's week 5
    expect(gibbs.stats['24']).toBeCloseTo(97.05, 2)
    expect(gibbs.stats['53']).toBeCloseTo(4.854, 3)
    expect(gibbs).toMatchObject({ name: 'Jahmyr Gibbs', position: 'RB', team: 'DET', proTeamId: 8, season: 2026, week: 5 })
    expect(gibbs.sleeperId).toBeUndefined() // joined later via player-ids.json
  })

  it('gives a team defense its Sleeper id (the abbreviation)', () => {
    const dst = rows.find((r) => r.espnId === '-16034')!
    expect(dst).toMatchObject({ sleeperId: 'HOU', team: 'HOU', position: 'DEF' })
    expect(Object.keys(dst.stats).length).toBeGreaterThan(0)
  })

  it('drops players with no projection for the week', () => {
    expect(rows).toHaveLength(2)
  })

  it('a malformed player costs that row, not the week', () => {
    const json = JSON.parse(fixture)
    json.players.push({ id: 1 }, 'junk', { player: { id: 2, stats: 'nope' } })
    expect(decodeESPNProjections(json, 2026, 5)).toHaveLength(2)
  })
})

describe('ESPNClient.espnProjections', () => {
  it('asks the public PPR pool for the week with an X-Fantasy-Filter, no cookies', async () => {
    const t = new StubTransport().json('/leaguedefaults/3', fixture)
    const rows = await new ESPNClient({ transport: t }).espnProjections(2026, 5)
    expect(rows).toHaveLength(2)
    const url = new URL(t.urls[0]!)
    expect(url.pathname).toBe('/apis/v3/games/ffl/seasons/2026/segments/0/leaguedefaults/3')
    expect(url.searchParams.get('scoringPeriodId')).toBe('5')
    expect(url.searchParams.get('view')).toBe('kona_player_info')
    const filter = JSON.parse(t.header('x-fantasy-filter', 0)!)
    expect(filter.players.filterStatsForCurrentSeasonScoringPeriodId.value).toEqual([5])
    expect(t.header('cookie', 0)).toBeUndefined()
  })
})
