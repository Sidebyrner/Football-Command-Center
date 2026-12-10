import { describe, expect, it } from 'vitest'
import { renderScreen, demoServices } from '../../../tests/renderScreen'
import { playerLookupMatches } from '@models/workspaces/PlayerLookup'
import { PlayerFinder } from './PlayerFinder'

describe('PlayerFinder (⌘K)', () => {
  it('opens ready to search the loaded league', async () => {
    const html = await renderScreen(() => <PlayerFinder onClose={() => {}} />)
    expect(html).toContain('Find a player')
    expect(html).toContain('role="combobox"')
    expect(html).toContain('placeholder="Name or team"')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('↑↓ to move, Return to open.')
  })

  it('finds rostered and free-agent players alike', async () => {
    const context = (await demoServices()).dashboard.context
    expect(context).toBeDefined()
    const names = playerLookupMatches('kelce', context!, [], 8).map((p) => p.name)
    expect(names).toContain('Travis Kelce')
  })
})
