// Error monitoring with Sentry — only switches on when VITE_SENTRY_DSN is set in Vercel.
// Loaded lazily so it adds nothing to the app when it is off.
let sentry = null

export const initMonitoring = (user) => {
  const dsn = import.meta.env.VITE_SENTRY_DSN
  if (!dsn || sentry) return
  import('@sentry/react').then(S => {
    S.init({ dsn, environment: import.meta.env.MODE, tracesSampleRate: 0, release: import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA || undefined })
    sentry = S
    if (user) S.setUser({ id: user.id, email: user.email })
    for (const e of pending.splice(0)) S.captureException(e.error, { extra: e.extra })
  }).catch(() => {})
}

const pending = []
export const reportError = (error, extra) => {
  if (sentry) sentry.captureException(error, { extra })
  else if (import.meta.env.VITE_SENTRY_DSN && pending.length < 20) pending.push({ error, extra })
}

// Catch errors outside React too (failed API calls that throw, async bugs)
if (typeof window !== 'undefined') {
  window.addEventListener('error', (e) => reportError(e.error || new Error(e.message)))
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason instanceof Error ? e.reason : new Error(String(e.reason))))
}
