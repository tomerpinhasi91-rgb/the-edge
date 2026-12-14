// Shared server helpers. Files starting with _ are not exposed as routes on Vercel.
const https = require('https')

const SUPABASE_HOST = 'gevhkkgywtdqppsqnhqq.supabase.co'

// Generic JSON request over https (no reliance on global fetch)
function request(hostname, path, { method = 'GET', headers = {}, body = null, timeoutMs = 25000 } = {}) {
  return new Promise((resolve) => {
    const bodyStr = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body))
    const h = { ...headers }
    if (bodyStr) { h['Content-Type'] = h['Content-Type'] || 'application/json'; h['Content-Length'] = Buffer.byteLength(bodyStr) }
    const req = https.request({ hostname, path, method, headers: h }, (res) => {
      let raw = ''
      res.on('data', c => raw += c)
      res.on('end', () => {
        let data = null
        try { data = raw ? JSON.parse(raw) : null } catch (e) { data = { raw: raw.slice(0, 200000) } }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data })
      })
    })
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')) })
    req.on('error', (e) => resolve({ ok: false, status: 0, data: { error: e.message } }))
    if (bodyStr) req.write(bodyStr)
    req.end()
  })
}

// ── Serper (Google) ─────────────────────────────────────────────
// kind: 'search' | 'news'. tbs: 'qdr:d' day, 'qdr:w' week, 'qdr:m' month
// Google search via Serper; if Serper fails (e.g. out of credits) the same search goes to Tavily,
// returned in Serper's shape so callers don't need to care which one answered.
let lastSerperError = ''
async function serper(q, { kind = 'search', num = 8, tbs } = {}) {
  const key = process.env.SERPER_API_KEY
  if (key) {
    const body = { q, gl: 'au', hl: 'en', num }
    if (tbs) body.tbs = tbs
    const r = await module.exports.request('google.serper.dev', '/' + kind, { method: 'POST', headers: { 'X-API-KEY': key }, body })
    if (r.ok && r.data) { lastSerperError = ''; return kind === 'news' ? (r.data.news || []) : (r.data.organic || []) }
    lastSerperError = (r.data && r.data.message) || ('HTTP ' + r.status)
  }
  if (kind !== 'search' && kind !== 'news') return [] // Maps / places have no fallback
  return tavilySearch(q, { topic: kind === 'news' ? 'news' : 'general', tbs, num })
}

// Tavily in Serper's result shape. Google operators are translated: site:x → include_domains,
// -site:x → exclude_domains, qdr:m → time_range month.
const TBS_RANGE = { 'qdr:d': 'day', 'qdr:w': 'week', 'qdr:m': 'month', 'qdr:m6': 'year', 'qdr:y': 'year' }
async function tavilySearch(q, { topic = 'general', tbs, num = 8 } = {}) {
  const key = process.env.TAVILY_API_KEY
  if (!key) return []
  const include = [], exclude = []
  let query = String(q || '')
    .replace(/(^|\s)-site:(\S+)/g, (_, sp, d) => { exclude.push(d); return sp })
    .replace(/(^|[\s(])site:(\S+?)(?=[\s)]|$)/g, (_, sp, d) => { include.push(d.replace(/\/.*$/, '')); return sp })
    .replace(/\(\s*(OR\s*)*\)/g, ' ').replace(/^\s*OR\s+|\s+OR\s*$/g, ' ').replace(/-filetype:\S+/g, ' ')
    .replace(/\s+/g, ' ').trim()
  const body = { query: query || q, topic, max_results: Math.min(20, num || 8), search_depth: 'basic' }
  if (include.length) body.include_domains = [...new Set(include)].slice(0, 20)
  if (exclude.length) body.exclude_domains = [...new Set(exclude)].slice(0, 20)
  if (tbs && TBS_RANGE[tbs]) body.time_range = TBS_RANGE[tbs]
  if (topic === 'general') body.country = 'australia'
  const r = await module.exports.request('api.tavily.com', '/search', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body, timeoutMs: 20000 })
  if (!r.ok || !r.data) return []
  return (r.data.results || []).map(x => ({ title: x.title || '', link: x.url || '', snippet: String(x.content || '').slice(0, 300), date: x.published_date || '', source: 'Tavily' }))
}
const serperStatus = () => lastSerperError

// ── Anthropic ───────────────────────────────────────────────────
// Tries each model in turn; a 404 means that model name was retired, so move on.
const FAST_MODELS = () => [process.env.NIGHTLY_MODEL, 'claude-haiku-4-5', 'claude-haiku-5-5', 'claude-sonnet-5-5'].filter(Boolean)
const SMART_MODELS = () => [process.env.ANTHROPIC_MODEL, 'claude-sonnet-5-5', 'claude-haiku-4-5'].filter(Boolean)

async function claude(system, userText, { maxTokens = 2000, smart = false } = {}) {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error('ANTHROPIC_API_KEY not configured')
  const models = smart ? SMART_MODELS() : FAST_MODELS()
  let last = null
  for (const model of models) {
    last = await request('api.anthropic.com', '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: userText }] },
      timeoutMs: 45000
    })
    if (last.status !== 404) break
  }
  if (!last.ok) throw new Error('Anthropic ' + last.status + ': ' + JSON.stringify(last.data).slice(0, 200))
  return (last.data.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
}

// Pull a JSON array (or object) out of a model reply, tolerating fences and cut-off endings
function parseJSON(raw, wantArray = true) {
  if (!raw) return null
  const clean = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
  try { return JSON.parse(clean) } catch (e) {}
  const open = wantArray ? '[' : '{', close = wantArray ? ']' : '}'
  const s = clean.indexOf(open), e = clean.lastIndexOf(close)
  if (s !== -1 && e > s) { try { return JSON.parse(clean.slice(s, e + 1)) } catch (err) {} }
  // Cut-off reply: keep every complete object we can find
  if (wantArray) {
    const objs = []; let depth = 0, start = -1, inStr = false, esc = false
    for (let i = 0; i < clean.length; i++) {
      const c = clean[i]
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
      if (c === '"') inStr = true
      else if (c === '{') { if (depth === 0) start = i; depth++ }
      else if (c === '}') { depth--; if (depth === 0 && start !== -1) { try { objs.push(JSON.parse(clean.slice(start, i + 1))) } catch (err) {} start = -1 } }
    }
    // Objects nested inside a top-level object are not wanted — only top-level array items
    return objs.length ? objs : null
  }
  return null
}

// ── Supabase (service role, bypasses RLS) ───────────────────────
function sbHeaders() {
  const k = process.env.SUPABASE_SERVICE_KEY
  return { Authorization: 'Bearer ' + k, apikey: k }
}
async function sbGet(path) {
  return request(SUPABASE_HOST, path, { headers: sbHeaders() })
}
async function sbPatch(path, body) {
  return request(SUPABASE_HOST, path, { method: 'PATCH', headers: { ...sbHeaders(), Prefer: 'return=minimal' }, body })
}
async function sbAdminUsers() {
  const r = await request(SUPABASE_HOST, '/auth/v1/admin/users?per_page=500&page=1', { headers: sbHeaders() })
  return (r.ok && r.data && r.data.users) || []
}
async function sbUpdateUserMeta(userId, userMetadata) {
  return request(SUPABASE_HOST, '/auth/v1/admin/users/' + userId, { method: 'PUT', headers: sbHeaders(), body: { user_metadata: userMetadata } })
}

// ── Private integrations table (see supabase-integrations.sql) ──
const enc = encodeURIComponent
async function integrationsGet(userId, provider) {
  const r = await sbGet('/rest/v1/integrations?select=*&provider=eq.' + enc(provider) + (userId ? '&user_id=eq.' + enc(userId) : ''))
  return r.ok && Array.isArray(r.data) ? r.data : []
}
async function integrationsPut(userId, provider, key, data) {
  return request(SUPABASE_HOST, '/rest/v1/integrations?on_conflict=user_id,provider,key', {
    method: 'POST', headers: { ...sbHeaders(), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: { user_id: userId, provider, key: key || '', data, updated_at: new Date().toISOString() }
  })
}
async function integrationsDelete(userId, provider, key) {
  return request(SUPABASE_HOST, '/rest/v1/integrations?user_id=eq.' + enc(userId) + '&provider=eq.' + enc(provider) + (key != null ? '&key=eq.' + enc(key) : ''), { method: 'DELETE', headers: sbHeaders() })
}

// Signed, expiring tokens (used for the Outlook sign-in round trip)
const crypto = require('crypto')
const signSecret = () => process.env.OAUTH_STATE_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_KEY || 'dev'
function signState(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 15 * 60 * 1000 })).toString('base64url')
  const sig = crypto.createHmac('sha256', signSecret()).update(body).digest('base64url')
  return body + '.' + sig
}
function verifyState(token) {
  const [body, sig] = String(token || '').split('.')
  if (!body || !sig) return null
  const expected = crypto.createHmac('sha256', signSecret()).update(body).digest('base64url')
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null } catch (e) { return null }
}

// ── Email (Resend) ──────────────────────────────────────────────
async function sendEmail(to, subject, html) {
  const key = process.env.RESEND_API_KEY
  if (!key) return { ok: false, skipped: 'RESEND_API_KEY not set' }
  const from = process.env.RESEND_FROM || 'The Edge <onboarding@resend.dev>'
  const r = await request('api.resend.com', '/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: { from, to: [to], subject, html } })
  return { ok: r.ok, status: r.status, error: r.ok ? null : r.data }
}

// Run async tasks with a concurrency limit and a time budget
async function pool(items, limit, worker, deadline) {
  const results = new Array(items.length)
  let next = 0
  const run = async () => {
    while (next < items.length) {
      if (deadline && Date.now() > deadline) return
      const i = next++
      try { results[i] = await worker(items[i], i) } catch (e) { results[i] = { error: e.message } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return results
}

const todayAU = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Perth' }) // YYYY-MM-DD

const uid = () => require('crypto').randomUUID()

module.exports = {
  tavilySearch, serperStatus, request, serper, claude, parseJSON, sbGet, sbPatch, sbAdminUsers, sbUpdateUserMeta, sendEmail, pool, todayAU, uid, integrationsGet, integrationsPut, integrationsDelete, signState, verifyState, SUPABASE_HOST }
