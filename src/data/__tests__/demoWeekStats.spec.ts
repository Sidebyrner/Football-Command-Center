import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { demoBundle, makeDemoServices } from '../demo'
import { StaticResources } from '../StaticDataStore'
import { makeResponse, type HTTPRequest, type HTTPTransport } from '../transport'

const root = join(__dirname, '..', '..', '..')

/** Serves files from public/, as the site does. */
class PublicFolder implements HTTPTransport {
  readonly urls: string[] = []
  async send(request: HTTPRequest) {
    this.urls.push(request.url)
    try { return makeResponse(200, readFileSync(join(root, 'public', request.url.replace(/^\//, '')), 'utf8')) } catch { return makeResponse(404, '') }
  }
}

describe('the demo league', () => {
  it('scores from nflverse lines whatever the build profile, with no Sleeper stats route', () => {
    const demo = makeDemoServices({}, 0)
    expect(demo.sources.weekStats).toBe('nflverse')
  })

  it('reads its week stats from the copy shipped under demo/, other files from data/', async () => {
    const t = new PublicFolder()
    const bundle = demoBundle(t, '/')
    const week = (await bundle(StaticResources.weekStats(2025, 3))) as { lines: unknown[] }
    expect(week.lines.length).toBeGreaterThan(500)
    await bundle(StaticResources.schedule(2025))
    expect(t.urls).toEqual(['/demo/weekstats/2025-wk3.json', '/data/schedule-2025.json'])
  })

  it('never ships a result from after the demo\'s frozen Sunday', () => {
    const wk7 = JSON.parse(readFileSync(join(root, 'public', 'demo', 'weekstats', '2025-wk7.json'), 'utf8')) as { lines: { team: string }[] }
    // Week 7 holds only the games played before 2025-10-19: a handful of teams, not the league.
    expect(new Set(wk7.lines.map((l) => l.team)).size).toBeLessThan(6)
  })

  it('pays for IDP stats in the league that starts IDP slots', () => {
    const routes = JSON.parse(readFileSync(join(root, 'public', 'demo', 'routes.json'), 'utf8')) as Record<string, string>
    const league = JSON.parse(routes['/v1/league/L1']!) as { scoring_settings: Record<string, number> }
    expect(league.scoring_settings.idp_tkl_solo).toBe(1)
    expect(league.scoring_settings.idp_sack).toBe(4)
  })
})
