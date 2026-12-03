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
