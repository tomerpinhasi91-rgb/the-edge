// Server logic with every outside service faked — no keys or network needed.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const api = (f) => path.join(__dirname, '../../api', f)

test('contact waterfall: finds, matches, verifies and respects credit caps', async () => {
  const shared = require(api('_shared.js')); const auth = require(api('_auth.js'))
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
  assert.equal(res.b.people.find(p => p.name === 'Bob Lee').verification, 'valid')
  assert.equal(res.b.used.finder, 1)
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
  assert.deepEqual(calls, ['api.hunter.io/v2/email-finder', 'api.lusha.com/v2/person', 'api.hunter.io/v2/email-verifier'])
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

test('ABN Lookup: parses the real JSONP replies, prefers the right state, and reports problems', async () => {
  const shared = require(api('_shared.js'))
  const urls = []
  let mode = 'ok'
  shared.request = async (host, p) => {
    urls.push(p)
    if (mode === 'badguid') return { ok: true, status: 200, data: { raw: 'cb({"Message":"The GUID entered is not recognised as a Registered Party","Names":[]})' } }
    if (p.includes('MatchingNames')) return { ok: true, status: 200, data: { raw: 'cb({"Message":"","Names":[{"Abn":"11111111111","AbnStatus":"0000000001","IsCurrent":true,"Name":"RIVALEA (AUSTRALIA) PTY LTD","NameType":"Entity Name","Postcode":"2646","Score":95,"State":"NSW"},{"Abn":"22222222222","IsCurrent":true,"Name":"RIVALEA WA","Postcode":"6000","Score":92,"State":"WA"}]})' } }
    if (p.includes('AbnDetails') && p.includes('22222222222')) return { ok: true, status: 200, data: { raw: 'cb({"Abn":"22222222222","AbnStatus":"Active","AddressPostcode":"6000","AddressState":"WA","BusinessName":[],"EntityName":"RIVALEA WA PTY LTD","EntityTypeName":"Australian Private Company","Gst":"2000-07-01","Message":""})' } }
    return { ok: true, status: 200, data: { raw: 'cb({"Message":"Search text is not a valid ABN"})' } }
  }
  process.env.ABN_GUID = ' "5c29e65e-1c8f-4a5f-881b-f6f28933d7d1" \n'
  delete require.cache[api('_r_abn.js')]
  const { lookupByName } = require(api('_r_abn.js'))
  const r = await lookupByName('Rivalea', 'Perth WA')
  assert.equal(r.result.abn, '22 222 222 222')          // WA match preferred for a Perth search
  assert.equal(r.result.entityName, 'RIVALEA WA PTY LTD')
  assert.equal(r.result.status, 'Active')
  assert.match(urls[0], /guid=5c29e65e-1c8f-4a5f-881b-f6f28933d7d1$/) // stray quotes/spaces stripped
  mode = 'badguid'
  const bad = await lookupByName('Rivalea', 'WA')
  assert.equal(bad.result, null)
  assert.match(bad.message, /GUID entered is not recognised/)
})
