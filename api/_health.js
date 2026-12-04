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
      if (!r.ok) throw new Error('HTTP ' + r.status); return 'ok'
    }),
    check('Hunter (emails)', async () => {
      if (!process.env.HUNTER_API_KEY) throw new Error('HUNTER_API_KEY not set')
      const r = await request('api.hunter.io', '/v2/account?api_key=' + process.env.HUNTER_API_KEY)
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const s = r.data && r.data.data && r.data.data.requests && r.data.data.requests.searches
      return s ? `${s.used}/${s.available} searches used this month` : 'ok'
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
