/**
 * Page-view and event counting for the public site — off unless the build
 * names an endpoint. Cookieless and anonymous: no identifier is stored or
 * sent, only the event name, the page path and the referrer. The payload is
 * the Plausible events API's (`{ name, url, domain, referrer, props }`), so a
 * Plausible-compatible service works as is.
 *
 *   VITE_ANALYTICS_ENDPOINT  e.g. https://plausible.io/api/event
 *   VITE_ANALYTICS_DOMAIN    the site as registered with the service
 *
 * The privacy page reads `analyticsEnabled` and describes it when it is on.
 */

type Env = Record<string, string | undefined>
const env = ((import.meta as { env?: Env }).env ?? {}) as Env
const endpoint = env.VITE_ANALYTICS_ENDPOINT
const domain = env.VITE_ANALYTICS_DOMAIN

export const analyticsEnabled = Boolean(endpoint && domain)

/** The events the waitlist test reads. */
export type AnalyticsEvent = 'pageview' | 'demo_open' | 'waitlist_submit' | 'stream_view'

export function track(name: AnalyticsEvent, props?: Record<string, string>): void {
  if (!analyticsEnabled || typeof window === 'undefined') return
  // Respect a browser's Do Not Track and Global Privacy Control signals.
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string }
  if (nav.doNotTrack === '1' || nav.globalPrivacyControl === true) return
  const body = JSON.stringify({
    name, url: `${location.origin}${location.pathname}`, domain, referrer: document.referrer || null, ...(props ? { props } : {}),
  })
  try {
    const sent = navigator.sendBeacon?.(endpoint!, new Blob([body], { type: 'text/plain' }))
    if (!sent) fetch(endpoint!, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {})
  } catch { /* counting never breaks the page */ }
}
