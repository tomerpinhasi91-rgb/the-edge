// Checks every outside service the app depends on. Used by Admin → Diagnostics and by the
// nightly job, which emails/pushes the admins when something breaks (e.g. a retired AI model).
const { request, claude } = require('./_shared')

async function check(name, fn) {
  const t = Date.now()
  try { const detail = await fn(); return { name, ok: true, ms: Date.now() - t, detail: detail || '' } }
  catch (e) { return { name, ok: false, ms: Date.now() - t, detail: e.message.slice(0, 200) } }
}

async function runHealthChecks() {
  return Promise.all([
    check('Anthropic (AI)', async () => { const r = await claude('Reply with OK only.', 'OK?', { maxTokens: 5, smart: true }); if (!r) throw new Error('empty reply'); return 'replied' }),
    check('Anthropic fast model', async () => { await claude('Reply with OK only.', 'OK?', { maxTokens: 5 }); return 'replied' }),
    check('Serper (Google)', async () => {
      if (!process.env.SERPER_API_KEY) throw new Error('SERPER_API_KEY not set')
      const r = await request('google.serper.dev', '/search', { method: 'POST', headers: { 'X-API-KEY': process.env.SERPER_API_KEY }, body: { q: 'test', num: 1 } })
      if (!r.ok) throw new Error((r.status === 400 || r.status === 403 ? 'Out of credits? ' : '') + ((r.data && r.data.message) || 'HTTP ' + r.status) + (process.env.TAVILY_API_KEY ? ' — searches are going to Tavily instead' : ''))
      return 'ok'
    }),
    check('Hunter (emails)', async () => {
      if (!process.env.HUNTER_API_KEY) throw new Error('HUNTER_API_KEY not set')
      const r = await request('api.hunter.io', '/v2/account?api_key=' + process.env.HUNTER_API_KEY)
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const rq = r.data && r.data.data && r.data.data.requests
      const s = rq && (rq.credits || rq.searches)
      if (!s) return 'ok'
      const left = Math.max(0, Math.round(s.available - s.used))
      if (left < 3) throw new Error(`Credits used up (${s.used}/${s.available}) — resets next month; Prospeo/pattern guesses still work`)
      return `${left} of ${s.available} credits left this month`
    }),
    ...(process.env.ABN_GUID ? [check('ABN Lookup', async () => {
      const r = await require('./_r_abn').lookupByName('Woolworths Group', 'NSW')
      if (!r.result) throw new Error(r.message || 'no result')
      return 'found ' + r.result.entityName + ' (' + r.result.status + ')'
    })] : []),
    check('Tavily (search)', async () => {
      if (!process.env.TAVILY_API_KEY) throw new Error('TAVILY_API_KEY not set')
      const r = await request('api.tavily.com', '/search', { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.TAVILY_API_KEY }, body: { query: 'test', max_results: 1 } })
      if (!r.ok) throw new Error('HTTP ' + r.status); return 'ok'
    }),
  ])
}

module.exports = { runHealthChecks }
