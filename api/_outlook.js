// Microsoft 365 / Outlook via Microsoft Graph. Files starting with _ are not routes.
// Needs an app registration in Azure (Entra ID): MS_CLIENT_ID, MS_CLIENT_SECRET in Vercel.
// Works with work/school (Microsoft 365) and personal (outlook.com) accounts.
const { request, integrationsGet, integrationsPut } = require('./_shared')

const APP_URL = process.env.APP_URL || 'https://the-edge-b2b.vercel.app'
const TENANT = process.env.MS_TENANT || 'common'
const SCOPES = 'offline_access openid email User.Read Mail.Send Mail.Read Calendars.Read'
const REDIRECT = () => (process.env.MS_REDIRECT_URI || APP_URL + '/api/outlook-callback')

const configured = () => !!(process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET)

function authUrl(state) {
  const q = new URLSearchParams({
    client_id: process.env.MS_CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT(),
    response_mode: 'query', scope: SCOPES, state, prompt: 'select_account'
  })
  return `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize?${q}`
}

async function tokenRequest(params) {
  const body = new URLSearchParams({ client_id: process.env.MS_CLIENT_ID, client_secret: process.env.MS_CLIENT_SECRET, scope: SCOPES, ...params }).toString()
  const r = await request('login.microsoftonline.com', `/${TENANT}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body
  })
  if (!r.ok) throw new Error('Microsoft sign-in failed: ' + ((r.data && (r.data.error_description || r.data.error)) || r.status))
  return r.data
}

const exchangeCode = (code) => tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT() })

// Returns a fresh access token for the user (refreshing and re-saving the refresh token)
async function accessTokenFor(userId) {
  const rows = await integrationsGet(userId, 'outlook')
  const row = rows[0]
  if (!row || !row.data || !row.data.refresh_token) return null
  const d = row.data
  if (d.access_token && d.expires_at && d.expires_at > Date.now() + 60000) return d.access_token
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: d.refresh_token })
  await integrationsPut(userId, 'outlook', '', { ...d, access_token: t.access_token, refresh_token: t.refresh_token || d.refresh_token, expires_at: Date.now() + (t.expires_in || 3600) * 1000 })
  return t.access_token
}

async function graph(token, method, path, body, extraHeaders = {}) {
  const r = await request('graph.microsoft.com', '/v1.0' + path, {
    method, body, headers: { Authorization: 'Bearer ' + token, ...extraHeaders }, timeoutMs: 20000
  })
  if (!r.ok && r.status !== 202) throw new Error('Outlook ' + r.status + ': ' + ((r.data && r.data.error && r.data.error.message) || ''))
  return r.data
}

async function sendMail(token, { to, subject, body, cc }) {
  const toList = String(to || '').split(/[;,]/).map(s => s.trim()).filter(Boolean)
  if (!toList.length) throw new Error('Add a recipient email')
  return graph(token, 'POST', '/me/sendMail', {
    message: {
      subject: subject || '',
      body: { contentType: 'Text', content: body || '' },
      toRecipients: toList.map(a => ({ emailAddress: { address: a } })),
      ccRecipients: String(cc || '').split(/[;,]/).map(s => s.trim()).filter(Boolean).map(a => ({ emailAddress: { address: a } })),
    },
    saveToSentItems: true
  })
}

// Meetings between now and +days, in Perth time
async function calendar(token, days = 1) {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const end = new Date(start.getTime() + days * 86400000)
  const q = new URLSearchParams({
    startDateTime: start.toISOString(), endDateTime: end.toISOString(),
    $select: 'subject,start,end,location,attendees,organizer,webLink', $orderby: 'start/dateTime', $top: '25'
  })
  const d = await graph(token, 'GET', '/me/calendarView?' + q, null, { Prefer: 'outlook.timezone="W. Australia Standard Time"' })
  return (d.value || []).map(e => ({
    subject: e.subject, start: e.start && e.start.dateTime, end: e.end && e.end.dateTime,
    location: e.location && e.location.displayName, webLink: e.webLink,
    attendees: (e.attendees || []).map(a => ({ name: a.emailAddress && a.emailAddress.name, email: (a.emailAddress && a.emailAddress.address || '').toLowerCase() }))
  }))
}

// Inbox messages received since `sinceIso`
async function inboxSince(token, sinceIso) {
  const q = new URLSearchParams({
    $filter: `receivedDateTime ge ${sinceIso}`, $select: 'id,subject,bodyPreview,receivedDateTime,from,webLink',
    $orderby: 'receivedDateTime desc', $top: '50'
  })
  const d = await graph(token, 'GET', '/me/mailFolders/inbox/messages?' + q)
  return (d.value || []).map(m => ({
    id: m.id, subject: m.subject, preview: (m.bodyPreview || '').slice(0, 400), received: m.receivedDateTime, webLink: m.webLink,
    fromEmail: (m.from && m.from.emailAddress && m.from.emailAddress.address || '').toLowerCase(),
    fromName: m.from && m.from.emailAddress && m.from.emailAddress.name
  }))
}

// Match meetings / emails to the user's accounts by contact email or company domain
const domainOf = (s) => String(s || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/@]/).pop().split('/')[0]
const PUBLIC_DOMAINS = new Set(['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'bigpond.com', 'icloud.com', 'live.com', 'live.com.au', 'hotmail.com.au', 'yahoo.com.au', 'optusnet.com.au'])
function accountMatcher(accounts) {
  const byEmail = new Map(), byDomain = new Map()
  for (const a of accounts) {
    const dom = a.website ? domainOf(a.website) : ''
    if (dom && !PUBLIC_DOMAINS.has(dom)) byDomain.set(dom, a)
    for (const c of (a.contacts || [])) {
      if (c.email) {
        byEmail.set(c.email.toLowerCase(), a)
        const cd = c.email.toLowerCase().split('@')[1]
        if (cd && !PUBLIC_DOMAINS.has(cd) && !byDomain.has(cd)) byDomain.set(cd, a)
      }
    }
  }
  return (email) => {
    const e = String(email || '').toLowerCase()
    return byEmail.get(e) || byDomain.get(e.split('@')[1]) || null
  }
}

module.exports = { configured, authUrl, exchangeCode, accessTokenFor, sendMail, calendar, inboxSince, accountMatcher, graph, APP_URL }
