/**
 * Every colour that can be text reads at 4.5:1 or better (WCAG AA for small
 * text) where the app puts it, in light and dark. Values come from
 * tokens.css itself, so a change there is checked here.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCENT_THEMES, ACCENT_THEME_COLORS } from '@models/settings/AppSettings'
import { contrast, contrastRGB, flatten, mix } from './contrast'

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')

function block(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`No ${selector} block in tokens.css`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}

/** A token's value; a missing token fails the test rather than reading as undefined. */
type Tokens = (name: string) => string
const reader = (values: Map<string, string>): Tokens => (name) => {
  const value = values.get(name)
  if (value === undefined) throw new Error(`No token --${name}`)
  return value
}

const light = reader(block('.fcc'))
const dark = reader(new Map([...block('.fcc'), ...block(".fcc[data-theme='dark']")]))
const AA = 4.5

const TEXT_HUES = ['accent', 'hue-board', 'hue-team', 'hue-lineup', 'hue-market',
  'pos-qb', 'pos-rb', 'pos-wr', 'pos-te', 'pos-k', 'pos-def', 'pos-lb', 'pos-dl', 'pos-db', 'start', 'caution', 'sit']

describe.each([['light', light, 0.2], ['dark', dark, 0.16]] as const)('%s tokens', (_, t, heroTint) => {
  it.each(['text', 'text-2', 'text-3'])('%s reads on a card and the page', (name) => {
    expect(contrast(t(name), t('card')), `${name} on card`).toBeGreaterThanOrEqual(AA)
    expect(contrast(t(name), t('page')), `${name} on page`).toBeGreaterThanOrEqual(AA)
  })

  it.each(TEXT_HUES)('%s reads as text on a card, the page, its chip and a hero', (name) => {
    const card = flatten(t('card'), t('card'))
    const fg = flatten(t(name), t('card'))
    expect(contrast(t(name), t('card')), 'card').toBeGreaterThanOrEqual(AA)
    expect(contrast(t(name), t('page')), 'page').toBeGreaterThanOrEqual(AA)
    // PositionChip and friends: the colour on 16% of itself.
    expect(contrastRGB(fg, mix(fg, card, 0.16)), 'chip').toBeGreaterThanOrEqual(AA)
    // A hero's overline sits on the strong end of its gradient (components.css).
    expect(contrastRGB(fg, mix(fg, card, heroTint)), 'hero').toBeGreaterThanOrEqual(AA)
  })

  it.each(['accent', 'start', 'caution', 'sit'])('on-fill text reads on %s', (name) => {
    expect(contrast(t('on-fill'), t(name))).toBeGreaterThanOrEqual(AA)
  })
})

describe('accent themes', () => {
  it.each(ACCENT_THEMES)('%s reads as text and as a fill in both appearances', (theme) => {
    for (const [mode, t] of [['light', light], ['dark', dark]] as const) {
      const color = ACCENT_THEME_COLORS[theme][mode]
      expect(contrast(color, t('card')), `${mode} on card`).toBeGreaterThanOrEqual(AA)
      expect(contrast(color, t('page')), `${mode} on page`).toBeGreaterThanOrEqual(AA)
      expect(contrast(t('on-fill'), color), `${mode} label on fill`).toBeGreaterThanOrEqual(AA)
    }
  })

  it('the default accent in tokens.css matches the indigo theme', () => {
    expect(light('accent').toLowerCase()).toBe(ACCENT_THEME_COLORS.indigo.light.toLowerCase())
    expect(dark('accent').toLowerCase()).toBe(ACCENT_THEME_COLORS.indigo.dark.toLowerCase())
  })
})
