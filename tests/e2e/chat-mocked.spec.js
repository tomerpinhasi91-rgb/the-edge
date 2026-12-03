// The smarter assistant, clicked through in a real browser with Supabase and /api faked.
import { test, expect } from '@playwright/test'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const REP = { id: '00000000-0000-0000-0000-000000000002', email: 'rep@company.com', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} }
const JWT = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: REP.id, email: REP.email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.sig'
const ROWS = [{ id: 7, user_id: REP.id, updated_at: '2026-12-01T00:00:00Z', data: { id: 'deal-7', _type: 'account', name: 'Summit Packaging', stage: 'proposal', contacts: [{ id: 'c1', name: 'Alicia Drummond', email: 'alicia@summit.com.au' }], activities: [], reminders: [] } }]

async function setup(page, { chat, kb } = {}) {
  const writes = []
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: REP } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: REP }))
  await page.route('**/*.supabase.co/rest/v1/accounts**', r => {
    if (r.request().method() === 'GET') return r.fulfill({ json: ROWS })
    writes.push(r.request().postDataJSON()); return r.fulfill({ status: 204, body: '' })
  })
  await page.route('**/api/**', r => r.fulfill({ json: { isAdmin: false, configured: false, connected: false } }))
  await page.route('**/api/chat', r => chat ? chat(r) : r.fulfill({ json: { messages: [] } }))
  await page.route('**/api/kb', r => kb ? kb(r) : r.fulfill({ json: { docs: [] } }))
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  await page.goto('/')
  await page.evaluate((id) => { localStorage.clear(); localStorage.setItem('te_view', 'leadroom'); localStorage.setItem('te_onboarded_' + id, '1') }, REP.id)
  await page.goto('/')
  await page.fill('input[type="email"]', REP.email)
  await page.fill('input[type="password"]', 'x')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Lead Room').filter({ visible: true }).first()).toBeVisible({ timeout: 15000 })
  return writes
}

test('assistant prepares a logged call + reminder, and Confirm saves them to the deal', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  const writes = await setup(page, {
    chat: r => {
      const body = r.request().postDataJSON()
      if (body.action === 'history') return r.fulfill({ json: { messages: [] } })
      return r.fulfill({ json: { reply: "I've prepared the call log and a reminder for Friday — tap Confirm.", actions: [
        { _id: 'a1', type: 'log_activity', accountId: 'deal-7', accountName: 'Summit Packaging', summary: 'Log call with Alicia Drummond', activity_type: 'call', title: 'Tray sealer quote discussion', date: '2026-12-03', notes: 'Wants pricing on TS-400', next: 'Send quote' },
        { _id: 'a2', type: 'add_reminder', accountId: 'deal-7', accountName: 'Summit Packaging', summary: 'Remind: send quote', date: '2026-12-05', notes: 'Send TS-400 quote to Alicia' },
        { _id: 'a3', type: 'draft_email', accountId: 'deal-7', accountName: 'Summit Packaging', summary: 'Email to Alicia', to: 'alicia@summit.com.au', subject: 'TS-400 quote', body: 'Hi Alicia,\n\nAs discussed...' }
      ], sources: [{ title: 'Summit expands', url: 'https://example.com/n' }] } })
    }
  })
  await page.locator('button[title="Edge Assistant"]').click()
  await page.getByPlaceholder(/say what to log/).fill('Log a call with Alicia at Summit, follow up Friday')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Log call with Alicia Drummond')).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('TS-400 quote', { exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/chat-actions.png' })
  await page.getByRole('button', { name: '✓ Confirm' }).first().click()
  await expect(page.getByText(/Activity logged on Summit Packaging/)).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: '✓ Confirm' }).first().click()
  await expect(page.getByText(/Reminder set for 2026-12-05/)).toBeVisible({ timeout: 10000 })
  const saved = writes.map(w => w.data)
  expect(saved.some(d => (d.activities || []).some(a => a.title === 'Tray sealer quote discussion'))).toBeTruthy()
  // second confirm must keep the first change (no stale overwrite)
  const last = saved[saved.length - 1]
  expect((last.reminders || []).length).toBe(1)
  expect((last.activities || []).length).toBe(1)
  expect(errors, errors.join('\n')).toEqual([])
})

test('chat history loads, and practice mode shows buyer and coach', async ({ page }) => {
  await setup(page, {
    chat: r => {
      const body = r.request().postDataJSON()
      if (body.action === 'history') return r.fulfill({ json: { messages: [{ role: 'user', content: 'What about Rivalea?' }, { role: 'assistant', content: 'Rivalea is waiting on the RFQ.' }] } })
      if (body.mode === 'practice') return r.fulfill({ json: { reply: body.messages.length ? 'BUYER: Still too pricey.\nCOACH: Anchor on downtime cost.' : 'BUYER: Your price is 15% higher than the other quote.', actions: [] } })
      return r.fulfill({ json: { reply: 'ok', actions: [] } })
    }
  })
  await page.locator('button[title="Edge Assistant"]').click()
  await expect(page.getByText('Rivalea is waiting on the RFQ.')).toBeVisible({ timeout: 10000 })
  await expect(page.getByText(/Earlier conversation/)).toBeVisible()
  await page.locator('button[title="Practise handling an objection"]').click()
  await page.getByRole('button', { name: 'Your price is too high' }).click()
  await expect(page.getByText(/15% higher/)).toBeVisible({ timeout: 10000 })
  await page.getByPlaceholder(/Your answer to the buyer/).fill('Think about lifetime cost')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Anchor on downtime cost.')).toBeVisible({ timeout: 10000 })
  await page.screenshot({ path: 'test-results/chat-practice.png' })
})

test('product knowledge: a real PDF is read in the browser and its text is saved', async ({ page }) => {
  let added = null
  await setup(page, { kb: r => {
    const body = r.request().postDataJSON()
    if (body.action === 'add') { added = body; return r.fulfill({ json: { id: 'doc1', chunks: 1 } }) }
    return r.fulfill({ json: { docs: added ? [{ id: 'doc1', title: added.title, chars: added.text.length }] : [] } })
  } })
  await page.getByText('My profile').first().click()
  await expect(page.getByText('📚 Product knowledge')).toBeVisible({ timeout: 10000 })
  await page.locator('input[type="file"][accept*="pdf"]').setInputFiles('tests/fixtures/brochure.pdf')
  await expect(page.getByText('brochure', { exact: true })).toBeVisible({ timeout: 20000 })
  expect(added.text).toContain('40 packs per minute')
  expect(added.text).toContain('FW-200 Flow Wrapper')
})

test('chat fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await setup(page)
  await page.locator('button[title="Edge Assistant"]').click()
  await expect(page.getByText('What should I focus on today?')).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(500)
  const box = await page.locator('.edge-chat-panel').boundingBox()
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await page.screenshot({ path: 'test-results/chat-phone.png' })
})
