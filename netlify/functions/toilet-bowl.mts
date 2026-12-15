// The Toilet Bowl hub's server, backed by Netlify Blobs. The logic lives in
// netlify/lib/toiletBowl.ts so the Vite dev server can run the same handler.
//
// Needs no setup: the server makes its own signing secret on first use and
// the first commissioner sets a password on the page. Optional environment
// (Site settings → Environment variables):
//   TOILET_BOWL_SECRET       overrides the stored signing secret
//   TOILET_BOWL_ADMIN_TOKEN  overrides the password set on the page
//   RESEND_API_KEY           sends sign-in emails through Resend
//   TOILET_BOWL_FROM         sender, e.g. "Toilet Bowl <bowl@your-verified-domain>"
//   TOILET_BOWL_LEAGUE_ID    optional; defaults to Whack-A-Mole
import { getStore } from '@netlify/blobs'
import { handleBowl } from '../lib/toiletBowl'

export default async (request: Request) => {
  const blobs = getStore({ name: 'toilet-bowl', consistency: 'strong' })
  return handleBowl(request, {
    store: {
      get: (key) => blobs.get(key, { type: 'json' }),
      set: (key, value) => blobs.setJSON(key, value),
    },
    env: {
      secret: process.env.TOILET_BOWL_SECRET,
      adminToken: process.env.TOILET_BOWL_ADMIN_TOKEN,
      resendKey: process.env.RESEND_API_KEY,
      fromEmail: process.env.TOILET_BOWL_FROM,
      siteURL: process.env.URL ?? new URL(request.url).origin,
      leagueID: process.env.TOILET_BOWL_LEAGUE_ID,
    },
    fetch,
    now: Date.now,
  })
}

export const config = { path: '/.netlify/functions/toilet-bowl' }
