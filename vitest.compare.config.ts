// The core-decision comparison (tests/compare): run by scripts/compare-core.mjs,
// never by `npm test` — it needs recorded Sleeper stats and the generated
// nflverse weekstats files.
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: { '@core': src('core'), '@data': src('data'), '@models': src('models'), '@ui': src('ui') },
  },
  test: { include: ['tests/compare/**/*.compare.ts'], environment: 'node', testTimeout: 600_000 },
})
