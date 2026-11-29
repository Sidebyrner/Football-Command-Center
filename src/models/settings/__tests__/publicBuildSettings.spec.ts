import { describe, expect, it } from 'vitest'
import { InMemorySecretStore } from '@data/secretStore'
import { InMemorySettingsStore, makeAppSettings } from '../AppSettings'
import { SettingsModel } from '../SettingsModel'
import { makeHarness, standardTransport } from '../../../../tests/appHarness'
import { CURRENT_SOURCES, PUBLIC_SOURCES } from '../../../config/dataSources'
import { sourceLabels } from '../../../config/sourceLabels'

const espnSetup = () => makeAppSettings({ provider: 'espn', leagueID: '123456', rosterID: 4, sleeperUsername: 'someone', accentTheme: 'teal' })

/** A saved ESPN setup in a build without ESPN, and the labels each build shows. */
describe('public build settings', () => {
  it('moves a saved ESPN setup to Sleeper and asks for a league again', () => {
    const { sleeper } = makeHarness(standardTransport())
    const store = new InMemorySettingsStore(espnSetup())
    const model = new SettingsModel(sleeper, store, new InMemorySecretStore(), { sources: PUBLIC_SOURCES })
    const saved = store.load()
    expect(saved.provider).toBe('sleeper')
    expect(saved.leagueID).toBeUndefined()
    expect(saved.rosterID).toBeUndefined()
    expect(saved.sleeperUsername).toBe('someone')
    expect(saved.accentTheme).toBe('teal')
    expect(model.settings.provider).toBe('sleeper')
    expect(model.stage).not.toMatch(/ESPN/)
  })

  it('leaves an ESPN setup alone where ESPN is offered', () => {
    const { sleeper } = makeHarness(standardTransport())
    const store = new InMemorySettingsStore(espnSetup())
    new SettingsModel(sleeper, store, new InMemorySecretStore(), { sources: CURRENT_SOURCES })
    expect(store.load().provider).toBe('espn')
    expect(store.load().leagueID).toBe('123456')
  })

  it('names the projection and the stat lines after what the build reads', () => {
    expect(sourceLabels(CURRENT_SOURCES)).toMatchObject({ ownProjection: false, projectedShort: 'Rotowire via Sleeper', linesOwner: "Sleeper's" })
    expect(sourceLabels(PUBLIC_SOURCES)).toMatchObject({ ownProjection: true, projectedShort: 'Command Center projection', linesOwner: "nflverse's" })
  })
})
