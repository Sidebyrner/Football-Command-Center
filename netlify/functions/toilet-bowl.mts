// The Toilet Bowl hub's server, backed by Netlify Blobs. The logic lives in
// netlify/lib/toiletBowl.ts so the Vite dev server can run the same handler.
//
// Environment (Site settings → Environment variables):
//   TOILET_BOWL_SECRET       signs managers' sign-in links (required)
//   TOILET_BOWL_ADMIN_TOKEN  unlocks the admin panel
//   RESEND_API_KEY           sends sign-in emails through Resend
//   TOILET_BOWL_FROM         sender, e.g. "Toilet Bowl <bowl@connorbyrne.net>"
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
      secret: process.env.TOILET_BOWL_SECRET ?? '',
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
