// Server logic with every outside service faked — no keys or network needed.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const api = (f) => path.join(__dirname, '../../api', f)

test('contact waterfall: finds, matches, verifies and respects credit caps', async () => {
  const shared = require(api('_shared.js')); const auth = require(api('_auth.js'))
  shared.sbGet = async () => ({ ok: true, data: [] }); shared.integrationsPut = async () => ({ ok: true })
  auth.requireUser = async () => ({ id: 'u1' })
  shared.serper = async () => [
    { title: 'Jane Smith - Operations Manager - Acme Foods | LinkedIn', link: 'https://au.linkedin.com/in/jane', snippet: 'Acme Foods' },
    { title: 'Random Person - CEO - Other Co | LinkedIn', link: 'https://linkedin.com/in/r', snippet: 'Other Co' }]
  shared.request = async (host, p) => {
    if (p.startsWith('/v2/domain-search')) return { ok: true, data: { data: { domain: 'acme.com.au', pattern: '{first}', emails: [{ first_name: 'Jane', last_name: 'Smith', value: 'jane@acme.com.au', confidence: 95 }] } } }
    if (p.startsWith('/v2/email-finder')) return { ok: true, data: { data: { email: 'bob@acme.com.au', score: 80 } } }
    if (p.startsWith('/v2/email-verifier')) return { ok: true, data: { data: { status: 'valid', score: 93 } } }
    return { ok: false }
  }
  process.env.HUNTER_API_KEY = 'x'
  delete require.cache[api('_r_contacts-waterfall.js')]
  const handler = require(api('_r_contacts-waterfall.js'))
  const res = { setHeader() {}, status(c) { this.c = c; return this }, json(b) { this.b = b; return this }, end() { return this } }
  await handler({ method: 'POST', headers: {}, body: { company: 'Acme Foods', people: [{ name: 'Bob Lee' }], maxFinder: 1 } }, res)
  assert.equal(res.c, 200)
  const names = res.b.people.map(p => p.name)
  assert.ok(names.includes('Jane Smith') && names.includes('Bob Lee') && !names.includes('Random Person'))
  // Hunter gave the pattern {first}, so Bob gets a free pattern guess (then verified) instead of a paid find
  const bob = res.b.people.find(p => p.name === 'Bob Lee')
  assert.equal(bob.email, 'bob@acme.com.au'); assert.equal(bob.verification, 'valid')
  assert.equal(res.b.used.finder, 0)
})

test('trigger scan keeps only valid, named triggers and ranks approvals first', async () => {
  const shared = require(api('_shared.js'))
  shared.serper = async () => [{ title: 'x', link: 'u' }]
  shared.claude = async () => '[{"company":"A","trigger":"grant","title":"g","body":"b","action":"a"},{"company":"B","trigger":"approval","title":"DA","body":"b","action":"a"},{"company":"C","trigger":"nonsense","title":"t"}'
  delete require.cache[api('_triggers.js')]
  const { runTriggerScan } = require(api('_triggers.js'))
  const r = await runTriggerScan({ territory: 'WA, SA' })
  assert.deepEqual(r.items.map(i => i.company), ['B', 'A'])
})

test('nightly job refuses callers without the cron secret', async () => {
  process.env.CRON_SECRET = 's'; process.env.SUPABASE_SERVICE_KEY = 'k'
  const auth = require(api('_auth.js')); auth.requireAdmin = async (req, res) => { res.status(401).json({ error: 'no' }); return null }
  delete require.cache[api('cron-nightly.js')]
  const handler = require(api('cron-nightly.js'))
  const res = { setHeader() {}, status(c) { this.c = c; return this }, json(b) { this.b = b; return this }, end() { return this } }
  await handler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, res)
  assert.equal(res.c, 401)
})

test('signed state tokens cannot be forged', () => {
  const { signState, verifyState } = require(api('_shared.js'))
  const t = signState({ u: 'abc' })
  assert.equal(verifyState(t).u, 'abc')
  assert.equal(verifyState(t.slice(0, -2) + 'xx'), null)
})

test('mobile lookup (Lusha) picks a mobile and only runs for the chosen person', async () => {
  const shared = require(api('_shared.js')); const auth = require(api('_auth.js'))
  auth.requireUser = async () => ({ id: 'u1' })
  const calls = []
  shared.request = async (host, p) => {
    calls.push(host)
    if (host === 'api.lusha.com') return { ok: true, data: { contact: { data: { phoneNumbers: [{ number: '+61 8 1111 1111', phoneType: 'Phone' }, { number: '+61 400 000 000', phoneType: 'Mobile' }], emailAddresses: [] } } } }
    return { ok: false }
  }
  process.env.LUSHA_API_KEY = 'l'
  delete require.cache[api('_r_contacts-waterfall.js')]
  const handler = require(api('_r_contacts-waterfall.js'))
  const res = { setHeader() {}, status(c) { this.c = c; return this }, json(b) { this.b = b; return this }, end() { return this } }
  await handler({ method: 'POST', headers: {}, body: { phonesOnly: true, domain: 'https://www.acme.com.au', people: [{ name: 'Jane Smith' }] } }, res)
  assert.equal(res.c, 200)
  assert.equal(res.b.people[0].phone, '+61 400 000 000')
  assert.deepEqual(calls, ['api.lusha.com'])
})

test('email lookup for one person: Hunter first, falls back to Lusha, then verifies', async () => {
  const shared = require(api('_shared.js')); const auth = require(api('_auth.js'))
  shared.sbGet = async () => ({ ok: true, data: [] }); shared.integrationsPut = async () => ({ ok: true }); delete process.env.PROSPEO_API_KEY
  auth.requireUser = async () => ({ id: 'u1' })
  const calls = []
  shared.request = async (host, p) => {
    calls.push(host + p.split('?')[0])
    if (p.startsWith('/v2/email-finder')) return { ok: true, data: { data: { email: null } } }
    if (host === 'api.lusha.com') return { ok: true, data: { contact: { data: { emailAddresses: [{ email: 'kim@acme.com.au', emailType: 'work' }], phoneNumbers: [] } } } }
    if (p.startsWith('/v2/email-verifier')) return { ok: true, data: { data: { status: 'valid', score: 94 } } }
    return { ok: false }
  }
  process.env.HUNTER_API_KEY = 'h'; process.env.LUSHA_API_KEY = 'l'
  delete require.cache[api('_r_contacts-waterfall.js')]
  const handler = require(api('_r_contacts-waterfall.js'))
  const res = { setHeader() {}, status(c) { this.c = c; return this }, json(b) { this.b = b; return this }, end() { return this } }
  await handler({ method: 'POST', headers: {}, body: { emailOnly: true, domain: 'acme.com.au', people: [{ name: 'Kim Ng' }] } }, res)
  assert.equal(res.c, 200)
  assert.equal(res.b.people[0].email, 'kim@acme.com.au')
  assert.equal(res.b.people[0].verification, 'valid')
  assert.deepEqual(calls, ['api.hunter.io/v2/account', 'api.hunter.io/v2/email-finder', 'api.lusha.com/v2/person', 'api.hunter.io/v2/email-verifier'])
})

test('chat: looks up the account, proposes a confirmable action, never writes itself', async () => {
  const shared = require(api('_shared.js'))
  const sent = []
  let step = 0
  shared.sbGet = async () => ({ ok: true, data: [{ id: 1, data: { id: 'acc-1', _type: 'account', name: 'Rivalea Foods', stage: 'proposal', contacts: [{ name: 'Peter Nguyen', title: 'Engineering Manager' }], activities: [{ date: '2026-11-20', type: 'call', title: 'Intro' }] } }] })
  shared.sbPatch = async () => { throw new Error('chat must not write accounts') }
  shared.integrationsGet = async () => []
  shared.request = async (host, p, o) => {
    sent.push(o.body)
    step++
    if (step === 1) return { ok: true, status: 200, data: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'get_account', input: { account: 'rivalea' } }] } }
    if (step === 2) return { ok: true, status: 200, data: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'propose_actions', input: { actions: [
      { type: 'log_activity', account: 'acc-1', summary: 'Log call with Peter', activity_type: 'call', title: 'Tray sealer follow-up', date: '2026-12-03', next: 'Send quote' },
      { type: 'add_reminder', account: 'Rivalea', summary: 'Remind: send quote Fri', date: '2026-12-05', note: 'Send quote' },
      { type: 'update_stage', account: 'Nope Pty', summary: 'x', stage: 'won' }] } }] } }
    return { ok: true, status: 200, data: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Prepared — tap Confirm.' }], usage: { input_tokens: 10, output_tokens: 5 } } }
  }
  process.env.ANTHROPIC_API_KEY = 'k'
  delete require.cache[api('_chat.js')]
  const chat = require(api('_chat.js'))
  const out = await chat.chatTurn({ userId: 'u1', messages: [{ role: 'user', content: 'Log a call with Peter at Rivalea, follow up Friday' }] })
  assert.equal(out.reply, 'Prepared — tap Confirm.')
  assert.equal(out.actions.length, 3)
  assert.equal(out.actions[0].accountId, 'acc-1')
  assert.equal(out.actions[1].accountName, 'Rivalea Foods')
  assert.ok(out.actions[2].error, 'unknown account is flagged, not applied')
  // the pipeline and today's date are in the prompt; the tool result was fed back
  assert.match(sent[0].system, /Rivalea Foods/)
  assert.match(sent[0].system, /TODAY: \w+day \d{4}-\d{2}-\d{2}/)
  assert.match(JSON.stringify(sent[1].messages), /Peter Nguyen/)
})

test('product knowledge: chunks documents and finds the right spec', async () => {
  const { chunkText } = require(api('_kb.js'))
  const shared = require(api('_shared.js'))
  const text = 'Tray Sealer TS-400\n\nSpeed: up to 40 packs per minute with MAP.\n\n' + 'Filler text about service. '.repeat(80) + '\n\nFlow wrapper FW-200\n\nSpeed: 120 packs per minute, film width 600mm.'
  shared.integrationsGet = async () => [{ key: 'd1', data: { title: 'Select brochure', chunks: chunkText(text) } }]
  delete require.cache[api('_kb.js')]
  const kb = require(api('_kb.js'))
  const r = await kb.searchDocs('u1', 'flow wrapper speed packs per minute')
  assert.match(r.results[0].text, /FW-200/)
})

test('ABN Lookup: picks the active company, not a cancelled sole trader in the rep\'s state (Stella Foods case)', async () => {
  const shared = require(api('_shared.js'))
  const urls = []
  let mode = 'ok'
  const DETAILS = {
    '25116982330': { Abn: '25116982330', AbnStatus: 'Cancelled', AddressState: 'WA', AddressPostcode: '6003', EntityName: 'CHRETIEN, MAGALI MARIE ANDREA', EntityTypeName: 'Individual/Sole Trader', BusinessName: ['STELLA FOODS'], Message: '' },
    '99888777666': { Abn: '99888777666', AbnStatus: 'Active', AddressState: 'NSW', AddressPostcode: '2250', EntityName: 'STELLA FOODS AUSTRALIA PTY LTD', EntityTypeName: 'Australian Private Company', BusinessName: [], Message: '' },
  }
  shared.request = async (host, p) => {
    urls.push(p)
    if (mode === 'badguid') return { ok: true, status: 200, data: { raw: 'cb({"Message":"The GUID entered is not recognised as a Registered Party","Names":[]})' } }
    if (p.includes('MatchingNames')) return { ok: true, status: 200, data: { raw: 'cb(' + JSON.stringify({ Message: '', Names: [
      { Abn: '25116982330', IsCurrent: true, Name: 'STELLA FOODS', NameType: 'Business Name', Postcode: '6003', Score: 100, State: 'WA' },
      { Abn: '99888777666', IsCurrent: true, Name: 'STELLA FOODS AUSTRALIA PTY LTD', NameType: 'Entity Name', Postcode: '2250', Score: 98, State: 'NSW' },
    ] }) + ')' } }
    const abn = (p.match(/abn=(\d+)/) || [])[1]
    return { ok: true, status: 200, data: { raw: 'cb(' + JSON.stringify(DETAILS[abn] || { Message: 'not found' }) + ')' } }
  }
  process.env.ABN_GUID = ' "5c29e65e-1c8f-4a5f-881b-f6f28933d7d1" \n'
  delete require.cache[api('_r_abn.js')]
  const { lookupByName } = require(api('_r_abn.js'))
  // The rep is in WA, but the company is in Erina NSW — the company's location is what's passed now
  const r = await lookupByName('Stella Foods Australia Pty Ltd', 'Erina, NSW, Australia')
  assert.equal(r.result.entityName, 'STELLA FOODS AUSTRALIA PTY LTD')
  assert.equal(r.result.status, 'Active')
  // Even if WA were passed, a cancelled sole trader must never be shown as the company's ABN
  const r2 = await lookupByName('Stella Foods', 'Perth WA')
  assert.equal(r2.result.entityName, 'STELLA FOODS AUSTRALIA PTY LTD')
  assert.match(urls[0], /guid=5c29e65e-1c8f-4a5f-881b-f6f28933d7d1$/)
  mode = 'badguid'
  const bad = await lookupByName('Stella Foods', 'NSW')
  assert.equal(bad.result, null)
  assert.match(bad.message, /GUID entered is not recognised/)
})

test('ABN Lookup: says so when only a cancelled ABN exists', async () => {
  const shared = require(api('_shared.js'))
  shared.request = async (host, p) => p.includes('MatchingNames')
    ? { ok: true, status: 200, data: { raw: 'cb({"Message":"","Names":[{"Abn":"11111111111","IsCurrent":true,"Name":"OLD MEATS PTY LTD","NameType":"Entity Name","Score":100,"State":"WA"}]})' } }
    : { ok: true, status: 200, data: { raw: 'cb({"Abn":"11111111111","AbnStatus":"Cancelled","EntityName":"OLD MEATS PTY LTD","BusinessName":[],"Message":""})' } }
  delete require.cache[api('_r_abn.js')]
  const { lookupByName } = require(api('_r_abn.js'))
  const r = await lookupByName('Old Meats', 'WA')
  assert.equal(r.result, null)
  assert.match(r.message, /only a cancelled ABN/)
})

test('Sales Gym: buyer turn with coach + claim flag, method applied, scorecard saved', async () => {
  const shared = require(api('_shared.js'))
  const sent = [], saved = []
  shared.sbGet = async () => ({ ok: true, data: [{ id: 1, data: { id: 'd1', _type: 'account', name: 'Summit Packaging', opportunity: 'Tray sealer line', contacts: [{ name: 'Alicia Drummond', title: 'COO' }], activities: [{ date: '2026-11-20', title: 'Call', notes: 'Alicia said the price is too high compared to Multivac' }] } }] })
  shared.integrationsGet = async (u, prov) => prov === 'kb' ? [{ key: 'd', data: { title: 'TS-400 brochure', chunks: ['TS-400 tray sealer speed up to 40 packs per minute'] } }] : []
  shared.integrationsPut = async (u, prov, key, data) => { saved.push({ prov, key, data }); return { ok: true } }
  shared.request = async (host, p, o) => {
    sent.push(o.body)
    const sys = o.body.system || ''
    if (sys.includes('Score this role-play')) return { ok: true, status: 200, data: { content: [{ type: 'text', text: '{"overall":6,"scores":{"listening":7,"questioning":5,"value":6,"objection_handling":6,"next_step":4,"method_fit":5},"summary":"ok","strengths":["a"],"improve":["b"],"weakest_area":"next_step","next_drill":{"scenario":"closing","persona":"owner","difficulty":"realistic","why":"x"}}' }] } }
    return { ok: true, status: 200, data: { content: [{ type: 'text', text: '```json\n{"buyer":"60 a minute? Multivac told us 45 max.","coach":"Good confidence, wrong number — anchor on the brochure figure.","flag":"You said 60 packs/min — the TS-400 brochure says up to 40","ended":false}\n```' }] } }
  }
  process.env.ANTHROPIC_API_KEY = 'k'
  for (const f of ['_chat.js', '_kb.js', '_gym.js']) delete require.cache[api(f)]
  const gym = require(api('_gym.js'))
  const setup = { persona: 'engineer', difficulty: 'tough', scenario: 'objection', objection: 'Too expensive', account: 'Summit', contact: 'Alicia Drummond', coaching: 'each', method: { name: 'Edelman method', text: 'עקרון 1: להקשיב יותר מלדבר. Principle 2: always close on a dated next step.' } }
  const msgs = [{ role: 'assistant', content: 'Your price is too high.' }, { role: 'user', content: 'Our TS-400 does 60 packs a minute, so it pays for itself.' }]
  const t = await gym.turn({ userId: 'u1', setup, messages: msgs })
  assert.match(t.buyer, /Multivac/)
  assert.match(t.flag, /40/)
  assert.ok(t.coach)
  const sys = sent[0].system
  assert.match(sys, /Alicia Drummond/)              // rehearsing the real contact
  assert.match(sys, /up to 40 packs/)                // grounded in the uploaded brochure
  assert.match(sys, /Edelman method/)                // coaching method applied
  assert.match(sys, /Tough/)
  const card = await gym.score({ userId: 'u1', setup, messages: msgs })
  assert.equal(card.card.overall, 6)
  const s = saved.find(x => x.prov === 'gym' && x.key.startsWith('gym_'))
  assert.equal(s.data.setup.method, 'Edelman method')
  assert.match(s.data.label, /Objection drill: Too expensive · Summit Packaging/)
  // "coach at the end" mode returns no tip during the session
  const quiet = await gym.turn({ userId: 'u1', setup: { ...setup, coaching: 'end' }, messages: msgs })
  assert.equal(quiet.coach, null)
})

test('trigger scan searches trade magazines and LinkedIn, and reads roundup articles in full', async () => {
  const shared = require(api('_shared.js'))
  const asked = []; let prompt = ''
  shared.serper = async (q) => { asked.push(q); return /packagingnews/.test(q) ? [{ title: 'More than $1 billion: the year in plant investment', link: 'https://www.packagingnews.com.au/x' }] : [] }
  shared.claude = async (sys, user) => { prompt = user; return '[{"company":"Safcol","trigger":"expansion","title":"$80M Edinburgh","body":"b","action":"a","source_url":"https://www.packagingnews.com.au/x","in_territory":true},{"company":"Mars","trigger":"investment","title":"pouch","body":"b","action":"a","in_territory":false}]' }
  const site = require(api('_r_read-site.js')); site.readSite = async () => ({ text: 'Safcol $80M Edinburgh SA. Tip Top $130M Canning Vale WA.' })
  delete require.cache[api('_triggers.js')]
  const { runTriggerScan } = require(api('_triggers.js'))
  const r = await runTriggerScan({ territory: 'WA & SA' })
  assert.ok(asked.some(q => q.includes('site:linkedin.com/posts')))
  assert.ok(asked.some(q => q.includes('site:packagingnews.com.au')))
  assert.ok(asked.some(q => q.includes('site:businessnews.com.au') && q.includes('site:indaily.com.au')))
  assert.match(prompt, /Full articles:[\s\S]*Tip Top \$130M/)
  assert.deepEqual(r.items.map(i => i.company), ['Safcol', 'Mars']) // territory first
  assert.equal(r.items[0].source_name, 'Packaging News')
})

test('article reader: LinkedIn link it cannot read asks for the pasted text; pasted text is used', async () => {
  const shared = require(api('_shared.js'))
  shared.claude = async () => '[{"company":"Tip Top","trigger":"expansion","title":"new line","body":"b","action":"a","in_territory":true}]'
  const site = require(api('_r_read-site.js')); site.readSite = async () => ({ text: '' })
  delete require.cache[api('_triggers.js')]
  const { extractFromArticle, sourceOf } = require(api('_triggers.js'))
  const miss = await extractFromArticle({}, { url: 'https://www.linkedin.com/posts/abc' })
  assert.match(miss.error, /LinkedIn/)
  const hit = await extractFromArticle({}, { url: 'https://www.linkedin.com/posts/abc', text: 'Proud to announce our new high-speed bread line is commissioned at Canning Vale after a year of work by the team.' })
  assert.equal(hit.items[0].company, 'Tip Top')
  assert.equal(hit.items[0].source_name, 'LinkedIn')
  assert.equal(sourceOf('https://www.foodmag.com.au/a'), 'Food & Beverage Industry News')
})

test('search falls back to Tavily when Serper is out of credits, translating site: filters', async () => {
  delete require.cache[api('_shared.js')]
  const shared = require(api('_shared.js')) // fresh copy: earlier tests replaced serper with a fake
  const realReq = shared.request; const sent = []
  shared.request = async (h, p, o) => { sent.push({ h, body: o.body }); return h.includes('serper') ? { ok: false, status: 400, data: { message: 'Not enough credits' } } : { ok: true, data: { results: [{ title: 'Plant upgrade', url: 'https://www.packagingnews.com.au/a', content: 'x', published_date: '2026-12-01' }] } } }
  process.env.SERPER_API_KEY = 's'; process.env.TAVILY_API_KEY = 't'
  const r = await shared.serper('(site:packagingnews.com.au OR site:foodmag.com.au) investment -site:gov.au', { kind: 'news', tbs: 'qdr:m' })
  shared.request = realReq
  assert.equal(r[0].link, 'https://www.packagingnews.com.au/a')
  const tv = sent.find(x => x.h === 'api.tavily.com').body
  assert.deepEqual(tv.include_domains, ['packagingnews.com.au', 'foodmag.com.au'])
  assert.deepEqual(tv.exclude_domains, ['gov.au'])
  assert.equal(tv.time_range, 'month'); assert.equal(tv.topic, 'news')
  assert.equal(tv.query, 'investment')
  assert.match(shared.serperStatus(), /Not enough credits/)
})

test('contact waterfall saves credits: cache, free count check, 3-email domain search, pattern guesses, Prospeo before Hunter', async () => {
  const shared = require(api('_shared.js')); const auth = require(api('_auth.js'))
  auth.requireUser = async () => ({ id: 'u1' })
  const store = {}; const calls = []
  shared.sbGet = async (p) => { const k = decodeURIComponent(p.split('&key=eq.')[1] || ''); return { ok: true, data: store[k] ? [{ data: store[k], updated_at: new Date().toISOString() }] : [] } }
  shared.integrationsPut = async (u, prov, k, d) => { store[k] = d; return { ok: true } }
  shared.serper = async () => [{ title: 'Jane Smith - Operations Manager - Acme Foods | LinkedIn', link: 'https://au.linkedin.com/in/jane', snippet: 'Acme Foods' }, { title: 'Bob Lee - Plant Manager - Acme Foods | LinkedIn', link: 'https://au.linkedin.com/in/bob', snippet: 'Acme Foods' }]
  shared.request = async (host, p, o) => {
    calls.push(host + p.split('?')[0])
    if (p.startsWith('/v2/account')) return { ok: true, data: { data: { requests: { credits: { used: 10, available: 50 } } } } }
    if (p.startsWith('/v2/email-count')) return { ok: true, data: { data: { total: 12 } } }
    if (p.startsWith('/v2/domain-search')) { assert.match(p, /limit=3/); assert.match(p, /seniority=senior,executive/); return { ok: true, data: { data: { domain: 'acme.com.au', pattern: '{first}.{last}', emails: [] } } } }
    if (p.startsWith('/v2/email-verifier')) return { ok: true, data: { data: { status: 'valid', score: 92 } } }
    return { ok: false }
  }
  process.env.HUNTER_API_KEY = 'h'; process.env.PROSPEO_API_KEY = 'p'; delete process.env.APOLLO_API_KEY; delete process.env.LUSHA_API_KEY
  delete require.cache[api('_r_contacts-waterfall.js')]
  const handler = require(api('_r_contacts-waterfall.js'))
  const mk = () => ({ setHeader() {}, status(c) { this.c = c; return this }, json(b) { this.b = b; return this }, end() { return this } })
  const res = mk()
  await handler({ method: 'POST', headers: {}, body: { company: 'Acme Foods', domain: 'acme.com.au', maxFinder: 2, maxVerify: 1 } }, res)
  assert.equal(res.c, 200)
  const jane = res.b.people.find(p => p.name === 'Jane Smith'), bob = res.b.people.find(p => p.name === 'Bob Lee')
  assert.equal(jane.email, 'jane.smith@acme.com.au'); assert.equal(bob.email, 'bob.lee@acme.com.au')
  assert.equal(res.b.used.finder, 0); assert.equal(res.b.used.prospeo, 0) // pattern covered everyone — no paid finds
  assert.equal(res.b.used.verify, 1)
  assert.ok(!calls.includes('api.hunter.io/v2/email-finder'))
  // Second research of the same company: domain search comes from the cache
  calls.length = 0
  const res2 = mk()
  await handler({ method: 'POST', headers: {}, body: { company: 'Acme Foods', domain: 'acme.com.au', maxVerify: 0 } }, res2)
  assert.ok(!calls.some(c => c.includes('domain-search') || c.includes('email-count')))
  assert.ok(res2.b.used.cached >= 1)
  // One person on demand: Prospeo verified hit → Hunter never called, result cached
  calls.length = 0
  shared.request = async (host, p) => { calls.push(host + p.split('?')[0]); if (host === 'api.prospeo.io') return { ok: true, data: { person: { email: { email: 'kim.ng@acme.com.au', status: 'VERIFIED' } } } }; if (p.startsWith('/v2/account')) return { ok: true, data: { data: { requests: { credits: { used: 10, available: 50 } } } } }; return { ok: false } }
  delete require.cache[api('_r_contacts-waterfall.js')]
  const h2 = require(api('_r_contacts-waterfall.js'))
  const res3 = mk()
  await h2({ method: 'POST', headers: {}, body: { emailOnly: true, domain: 'acme.com.au', people: [{ name: 'Kim Ng' }] } }, res3)
  assert.equal(res3.b.people[0].email, 'kim.ng@acme.com.au'); assert.equal(res3.b.people[0].verification, 'valid')
  assert.deepEqual(calls.filter(c => !c.includes('/v2/account')), ['api.prospeo.io/enrich-person'])
  const res4 = mk(); calls.length = 0
  await h2({ method: 'POST', headers: {}, body: { emailOnly: true, domain: 'acme.com.au', people: [{ name: 'Kim Ng' }] } }, res4)
  assert.equal(res4.b.used.cached, 1); assert.deepEqual(calls, [])
})

test('Hunter is skipped when its credits are nearly used up', async () => {
  const shared = require(api('_shared.js')); const auth = require(api('_auth.js'))
  auth.requireUser = async () => ({ id: 'u2' })
  shared.sbGet = async () => ({ ok: true, data: [] }); shared.integrationsPut = async () => ({ ok: true })
  const calls = []
  shared.request = async (host, p) => { calls.push(p.split('?')[0]); if (p.startsWith('/v2/account')) return { ok: true, data: { data: { requests: { credits: { used: 49, available: 50 } } } } }; return { ok: false } }
  delete process.env.PROSPEO_API_KEY; delete process.env.LUSHA_API_KEY
  delete require.cache[api('_r_contacts-waterfall.js')]
  const handler = require(api('_r_contacts-waterfall.js'))
  const res = { setHeader() {}, status(c) { this.c = c; return this }, json(b) { this.b = b; return this }, end() { return this } }
  await handler({ method: 'POST', headers: {}, body: { emailOnly: true, domain: 'acme.com.au', people: [{ name: 'Kim Ng' }] } }, res)
  assert.deepEqual(calls, ['/v2/account'])
  assert.equal(res.b.credits.hunter, 1)
})
