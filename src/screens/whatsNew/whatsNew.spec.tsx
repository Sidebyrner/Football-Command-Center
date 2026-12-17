import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { InMemoryKeyValueStorage } from '@models/workspaces/KeyValueStorage'
import { CURRENT_ANNOUNCEMENT, PROJECTION_RETUNE, WhatsNewStore } from '@models/whatsNew/WhatsNew'
import { renderScreen } from '../../../tests/renderScreen'
import { SettingsScreen } from '../settings/SettingsScreen'
import { WhatsNewContent } from './WhatsNewSheet'

describe('What’s new', () => {
  it('shows once to someone who already uses the app', () => {
    const storage = new InMemoryKeyValueStorage()
    const store = new WhatsNewStore(storage)
    store.arrive(true)
    expect(store.isOpen).toBe(true)
    store.dismiss()
    expect(store.isOpen).toBe(false)
    const again = new WhatsNewStore(storage)
    again.arrive(true)
    expect(again.isOpen).toBe(false)
  })

  it('never shows to a first-time visitor, who starts on the new projections', () => {
    const storage = new InMemoryKeyValueStorage()
    new WhatsNewStore(storage).arrive(false)
    const later = new WhatsNewStore(storage)
    later.arrive(true)
    expect(later.isOpen).toBe(false)
  })

  it('a new announcement id shows again', () => {
    const storage = new InMemoryKeyValueStorage()
    const first = new WhatsNewStore(storage)
    first.arrive(true)
    first.dismiss()
    const next = new WhatsNewStore(storage, { ...CURRENT_ANNOUNCEMENT, id: 'next' })
    next.arrive(true)
    expect(next.isOpen).toBe(true)
  })

  it('renders every item and the caveat', () => {
    const html = renderToString(<WhatsNewContent announcement={CURRENT_ANNOUNCEMENT} />)
    expect(html).toContain(CURRENT_ANNOUNCEMENT.title)
    for (const item of CURRENT_ANNOUNCEMENT.items) expect(html).toContain(item.title)
    expect(html).toContain('Market › Planning › Waivers')
  })

  it('Settings offers it again', async () => {
    const html = await renderScreen(SettingsScreen, '/settings')
    expect(html).toContain('What’s new')
    expect(html).toContain('Read what changed')
  })

  /** The copy quotes the 2025 check; keep it honest if the report is regenerated. */
  it('quotes the numbers in reports/validation-2025.json', () => {
    const v = JSON.parse(readFileSync(join(process.cwd(), 'reports/validation-2025.json'), 'utf8'))
    const miss = (id: string) => v.accuracy.league.sources.find((s: { source: string }) => s.source === id).mae.estimate
    const text = PROJECTION_RETUNE.items.map((i) => i.body).join(' ') + PROJECTION_RETUNE.footnote
    const before = v.lineups.find((x: { source: string }) => x.source === 'commandCenter').gainPerWeek
    expect(text).toContain(`from ${miss('sleeper').toFixed(1)} to ${miss('sleeperCalibrated').toFixed(1)}`)
    expect(text).toContain(`${v.ranking.league.commandCenter.rho.toFixed(2)} → ${v.shipped.skill.rho.toFixed(2)}`)
    expect(text).toContain(`${v.defense.commandCenter.rho.toFixed(2)} → ${v.shipped.defense.rho.toFixed(2)}`)
    expect(text).toContain(`about ${(v.shipped.lineupGain - before).toFixed(1)} more points a week`)
    expect(text).toContain(`${v.accuracy.league.n.toLocaleString('en-US')} rostered player-weeks`)
    expect(text).toContain(`${v.meta.teams}-team league`)
  })
})
