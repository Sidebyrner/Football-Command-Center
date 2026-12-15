import { describe, expect, it } from 'vitest'
import { handleBowl, type BowlStore } from '../toiletBowl'

// The self-setup path: no Netlify variables, a secret made on first use, and
// a commissioner password set once from the page. None of these calls reach
// Sleeper, so fetch is a stub that fails loudly if anything tries.

function memoryStore(): BowlStore & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get<T>(key: string) { return (data[key] ?? null) as T | null },
    async set(key: string, value: unknown) { data[key] = structuredClone(value) },
  }
}

const deps = (store: BowlStore, env: Record<string, string> = {}) => ({
  store,
  env: { siteURL: 'https://example.test', ...env },
  fetch: (() => { throw new Error('no network in this test') }) as unknown as typeof fetch,
  now: () => 0,
})

const post = (op: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://example.test/.netlify/functions/toilet-bowl?op=${op}`, { method: 'POST', body: JSON.stringify(body), headers })

describe('Toilet Bowl self-setup', () => {
  it('makes and keeps its own signing secret', async () => {
    const store = memoryStore()
    await handleBowl(post('setup', { password: 'short' }), deps(store))
    const first = (store.data.auth as { secret: string }).secret
    expect(first.length).toBeGreaterThan(30)
    await handleBowl(post('setup', { password: 'short' }), deps(store))
    expect((store.data.auth as { secret: string }).secret).toBe(first)
  })

  it('lets the first commissioner set a password, once', async () => {
    const store = memoryStore()
    expect((await handleBowl(post('setup', { password: 'short' }), deps(store))).status).toBe(400)
    expect((await handleBowl(post('setup', { password: 'flush-the-loser' }), deps(store))).status).toBe(200)
    expect((await handleBowl(post('setup', { password: 'someone-else-1' }), deps(store))).status).toBe(409)
    // Only a hash is stored, never the password.
    expect(JSON.stringify(store.data)).not.toContain('flush-the-loser')
  })

  it('accepts the password for admin actions and refuses anything else', async () => {
    const store = memoryStore()
    await handleBowl(post('setup', { password: 'flush-the-loser' }), deps(store))
    const ok = await handleBowl(post('admin', { action: 'setVoid', isVoid: true }, { 'x-bowl-admin': 'flush-the-loser' }), deps(store))
    expect(ok.status).toBe(200)
    expect((store.data.config as { isVoid: boolean }).isVoid).toBe(true)
    const wrong = await handleBowl(post('admin', { action: 'setVoid', isVoid: false }, { 'x-bowl-admin': 'guess-guess' }), deps(store))
    expect(wrong.status).toBe(403)
    const none = await handleBowl(post('admin', { action: 'setVoid', isVoid: false }), deps(store))
    expect(none.status).toBe(403)
  })

  it('closes page setup when the admin token comes from the environment', async () => {
    const store = memoryStore()
    const env = { adminToken: 'from-netlify' }
    expect((await handleBowl(post('setup', { password: 'flush-the-loser' }), deps(store, env))).status).toBe(409)
    const ok = await handleBowl(post('admin', { action: 'setVoid', isVoid: true }, { 'x-bowl-admin': 'from-netlify' }), deps(store, env))
    expect(ok.status).toBe(200)
  })
})
