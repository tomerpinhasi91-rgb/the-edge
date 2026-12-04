// Sales Gym end to end with Supabase and /api faked.
import { test, expect } from '@playwright/test'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const REP = { id: '00000000-0000-0000-0000-000000000004', email: 'rep@company.com', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} }
const JWT = b64({ alg: 'HS256' }) + '.' + b64({ sub: REP.id, email: REP.email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s'
const ROWS = [{ id: 1, user_id: REP.id, updated_at: '2026-12-01', data: { id: 'd1', _type: 'account', name: 'Summit Packaging', stage: 'proposal', contacts: [{ id: 'c1', name: 'Alicia Drummond', title: 'COO' }], activities: [] } }]

async function setup(page, viewport) {
  if (viewport) await page.setViewportSize(viewport)
  const calls = []
  let methods = []
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: REP } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: REP }))
  await page.route('**/*.supabase.co/rest/v1/accounts**', r => r.fulfill({ json: ROWS }))
  await page.route('**/api/**', r => r.fulfill({ json: {} }))
  await page.route('**/api/gym', r => {
    const b = r.request().postDataJSON()
    calls.push(b)
    if (b.action === 'methods') return r.fulfill({ json: { items: methods } })
    if (b.action === 'save_methods') { methods = b.items.map((m, i) => ({ ...m, id: m.id || 'm' + i })); return r.fulfill({ json: { items: methods } }) }
    if (b.action === 'turn') {
      if (!b.messages.length) return r.fulfill({ json: { buyer: 'Honestly, Multivac quoted us 15% less.', coach: null } })
      return r.fulfill({ json: { buyer: 'Fine, but my CFO only sees the price.', coach: 'Good question. Now quantify downtime.', flag: 'You said 60 packs/min — the brochure says up to 40', ended: false } })
    }
    if (b.action === 'model') return r.fulfill({ json: { answer: 'Fair to compare — what does their quote include for commissioning?', why: 'Clarify before you defend.' } })
    if (b.action === 'score') return r.fulfill({ json: { id: 'g1', label: 'Objection drill · Summit Packaging', card: { overall: 7, summary: 'Solid.', scores: { listening: 8, questioning: 7, value: 6, objection_handling: 7, next_step: 5 }, strengths: ['Asked before pitching'], improve: ['Close on a date'], best_moment: 'What does their quote include?', next_drill: { scenario: 'closing', persona: 'owner', difficulty: 'realistic', why: 'Next step was weakest' } } } })
    if (b.action === 'history') return r.fulfill({ json: { sessions: [
      { id: 'g0', date: '2026-12-01T10:00:00Z', label: 'Cold call', setup: { difficulty: 'tough' }, card: { overall: 5, scores: { listening: 5, next_step: 3 } } },
      { id: 'g1', date: '2026-12-04T10:00:00Z', label: 'Objection drill', setup: { difficulty: 'realistic', method: 'Edelman method' }, card: { overall: 7, scores: { listening: 8, next_step: 5 }, next_drill: { scenario: 'closing', persona: 'owner', difficulty: 'realistic' } } }] } })
    if (b.action === 'objections') return r.fulfill({ json: { items: [{ objection: 'Too expensive compared to Multivac', category: 'price', count: 3, accounts: ['Summit Packaging'] }] } })
    return r.fulfill({ json: {} })
  })
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  await page.goto('/')
  await page.evaluate((id) => { localStorage.clear(); localStorage.setItem('te_view', 'gym'); localStorage.setItem('te_onboarded_' + id, '1'); localStorage.setItem('te_briefing_' + new Date().toISOString().split('T')[0] + '_' + id, '1') }, REP.id)
  await page.goto('/')
  await page.fill('input[type="email"]', REP.email); await page.fill('input[type="password"]', 'x'); await page.keyboard.press('Enter')
  await expect(page.getByText('Practise real conversations. Get coached.')).toBeVisible({ timeout: 15000 })
  return calls
}

test('full session: real account, coach + claim flag, model answer, retry, score, progress, objections, methods', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  const calls = await setup(page)
  // add a coaching method first
  await page.getByRole('button', { name: '📘 Coaching method' }).click()
  await page.getByRole('button', { name: '+ Add a method' }).click()
  await page.getByPlaceholder('Name, e.g. Edelman method').fill('Edelman method')
  await page.locator('textarea[dir="auto"]').fill('1. להקשיב יותר מלדבר\n2. Always close on a dated next step')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('📘 Edelman method')).toBeVisible()
  // set up a rehearsal
  await page.getByRole('button', { name: '🥊 Practice' }).click()
  await page.getByRole('button', { name: /Maintenance engineer/ }).click()
  await page.getByRole('button', { name: /^Tough/ }).click()
  await page.locator('select').first().selectOption('Summit Packaging')
  await page.locator('select').nth(1).selectOption('Alicia Drummond')
  await page.locator('select').filter({ hasText: 'General coaching' }).selectOption({ label: 'Method: Edelman method' })
  await page.getByRole('button', { name: '▶ Start practice' }).click()
  await expect(page.getByText('Multivac quoted us 15% less.')).toBeVisible({ timeout: 10000 })
  const first = calls.find(c => c.action === 'turn')
  expect(first.setup).toMatchObject({ persona: 'engineer', difficulty: 'tough', account: 'Summit Packaging', contact: 'Alicia Drummond' })
  expect(first.setup.method.name).toBe('Edelman method')
  await page.getByPlaceholder('Your answer to the buyer…').fill('Our TS-400 does 60 packs a minute.')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('my CFO only sees the price')).toBeVisible({ timeout: 10000 })
  await expect(page.getByText(/brochure says up to 40/)).toBeVisible()
  await expect(page.getByText('Good question. Now quantify downtime.')).toBeVisible()
  await page.getByRole('button', { name: /model answer/ }).click()
  await expect(page.getByText(/what does their quote include for commissioning/)).toBeVisible()
  await page.screenshot({ path: 'test-results/gym-session.png', fullPage: true })
  // try again puts my answer back in the box and removes the buyer's reply
  await page.getByRole('button', { name: /Try my last answer again/ }).click()
  await expect(page.getByPlaceholder('Your answer to the buyer…')).toHaveValue('Our TS-400 does 60 packs a minute.')
  await expect(page.getByText('my CFO only sees the price')).toHaveCount(0)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('my CFO only sees the price')).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: 'End & score' }).click()
  await expect(page.getByText('7', { exact: true }).first()).toBeVisible({ timeout: 10000 })
  await expect(page.getByText(/Next drill: Asking for the order/)).toBeVisible()
  await page.screenshot({ path: 'test-results/gym-score.png', fullPage: true })
  // progress + objections
  await page.getByRole('button', { name: '📈 Progress' }).click()
  await expect(page.getByText('Weakest area:')).toBeVisible({ timeout: 10000 })
  await expect(page.getByLabel('Overall score trend')).toBeVisible()
  await page.getByRole('button', { name: '🗂️ Real objections' }).click()
  await expect(page.getByText('“Too expensive compared to Multivac”')).toBeVisible({ timeout: 10000 })
  expect(errors, errors.join('\n')).toEqual([])
})

test('Sales Gym works on a phone and is in the bottom menu', async ({ page }) => {
  await setup(page, { width: 390, height: 844 })
  await expect(page.locator('.mobile-nav').getByText('Gym')).toBeVisible()
  await page.getByRole('button', { name: '▶ Start practice' }).click()
  await expect(page.getByText('Multivac quoted us 15% less.')).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/gym-phone.png' })
})
