// Full click-through of the app as the demo user, with Supabase and the /api endpoints faked.
// Needs no keys or network, so it runs on every push and catches broken screens before they go live.
import { test, expect } from '@playwright/test'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const USER = { id: '00000000-0000-0000-0000-000000000001', email: 'demo@theedge.app', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const JWT = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: USER.id, email: USER.email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.sig'

const ROWS = [
  { id: 1, user_id: USER.id, updated_at: '2026-12-01T00:00:00Z', data: { id: 'deal-1', _type: 'account', name: 'Summit Packaging', industry: 'Food manufacturing', location: 'Perth WA', stage: 'proposal', opportunity: 'Tray sealer line', dealValue: '180000', contact: 'Alicia Drummond',
    contacts: [{ id: 'c1', name: 'Alicia Drummond', title: 'COO', role: 'Champion', email: 'alicia@summit.com.au' }], signals: [{ id: 's1', priority: 'urgent', title: 'New line approved', body: 'b', action: 'a' }], activities: [], checklist: [] } },
  { id: 2, user_id: USER.id, updated_at: '2026-12-01T00:00:00Z', data: { id: 'lead-1', _type: 'lead', name: 'Harvest Ridge Foods', industry: 'Fresh produce', location: 'Adelaide SA', signals: [], contacts: [] } },
]

async function mockBackend(page) {
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: USER } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: USER }))
  await page.route('**/*.supabase.co/rest/v1/accounts**', r => r.request().method() === 'GET' ? r.fulfill({ json: ROWS }) : r.fulfill({ status: 201, json: [{ id: 99 }] }))
  await page.route('**/api/**', r => r.fulfill({ json: { isAdmin: false, configured: false, connected: false } }))
  await page.route(/posthog|i\.posthog/, r => r.fulfill({ json: {} }))
}

async function signIn(page) {
  await mockBackend(page)
  await page.goto('/')
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('te_view', 'leadroom'); localStorage.setItem('te_onboarded_00000000-0000-0000-0000-000000000001', '1') })
  await page.goto('/')
  await page.fill('input[type="email"]', 'demo@theedge.app')
  await page.fill('input[type="password"]', 'x')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Lead Room').first()).toBeVisible({ timeout: 15000 })
}

test('Lead Room research shows insights and contacts, and remembers the last search', async ({ page }) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await signIn(page)
  await page.getByRole('button', { name: /Research/ }).first().click()
  await page.getByPlaceholder(/Company name/i).first().fill('Rivalea Foods')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Peter Nguyen').first()).toBeVisible({ timeout: 15000 })
  await expect(page.getByText(/JBS capital program/).first()).toBeVisible()
  await page.screenshot({ path: 'test-results/research.png', fullPage: true })
  // Leave and come back: the last search must still be there
  await page.getByRole('button', { name: /Prospects/ }).first().click()
  await page.getByRole('button', { name: /Research/ }).first().click()
  await expect(page.getByText('Peter Nguyen').first()).toBeVisible()
  expect(errors, errors.join('\n')).toEqual([])
})

test('Trigger watch shows buying triggers', async ({ page }) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await signIn(page)
  await page.getByRole('button', { name: /Triggers/ }).first().click()
  await expect(page.getByText('Golden West Smallgoods').first()).toBeVisible({ timeout: 10000 })
  await page.screenshot({ path: 'test-results/triggers.png', fullPage: true })
  expect(errors, errors.join('\n')).toEqual([])
})

test('Deal page: contacts finder, one-pager and profile connections render', async ({ page }) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await signIn(page)
  await page.getByText('Summit Packaging').first().click()
  await expect(page.getByRole('button', { name: /One-pager/ })).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: /One-pager/ }).click()
  await page.getByRole('button', { name: /Generate one-pager/ }).click()
  await expect(page.getByText(/Tray sealer line for Summit Packaging/)).toBeVisible({ timeout: 10000 })
  await page.screenshot({ path: 'test-results/onepager.png', fullPage: true })
  await page.keyboard.press('Escape')
  await page.locator('.modal-overlay').click({ position: { x: 5, y: 5 } }).catch(() => {})
  await page.getByRole('button', { name: /^Contacts$/ }).first().click()
  await expect(page.getByRole('button', { name: /Find decision-makers/ })).toBeVisible()
  expect(errors, errors.join('\n')).toEqual([])
})

test('Printable one-pager and Profile connections render', async ({ page }) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await signIn(page)
  await page.getByText('Summit Packaging').first().click()
  await page.getByRole('button', { name: /One-pager/ }).click()
  await page.getByRole('button', { name: /Generate one-pager/ }).click()
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: /Open printable/ }).click()])
  await expect(popup.getByText('Print / Save as PDF')).toBeVisible()
  await popup.screenshot({ path: 'test-results/printable.png', fullPage: true })
  await popup.close()
  await page.locator('.modal-overlay').click({ position: { x: 5, y: 5 } })
  await page.getByText('My profile').first().click()
  await expect(page.getByText('Connections').first()).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('Overnight monitoring').first()).toBeVisible()
  await page.getByText('Connections').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/profile.png' })
  expect(errors, errors.join('\n')).toEqual([])
})

test('Trigger scan results are kept after leaving the tab and reloading', async ({ page }) => {
  // A normal (non-demo) rep, so the real saved results are shown rather than demo data
  const REP = { ...USER, email: 'rep@company.com' }
  await mockBackend(page)
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: REP } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: REP }))
  await page.goto('/')
  await page.evaluate(() => {
    localStorage.clear(); localStorage.setItem('te_view', 'leadroom'); localStorage.setItem('te_onboarded_00000000-0000-0000-0000-000000000001', '1')
    localStorage.setItem('te_triggers_00000000-0000-0000-0000-000000000001', JSON.stringify({ date: '2026-12-03', at: '2026-12-03T06:00:00Z', items: [{ company: 'Kept Co', trigger: 'grant', trigger_label: 'Grant / funding', title: 'Saved result', body: 'b', action: 'a' }] }))
  })
  await page.goto('/')
  await page.fill('input[type="email"]', REP.email)
  await page.fill('input[type="password"]', 'x')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: /Triggers/ }).first().click()
  await expect(page.getByText('Kept Co').first()).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: /Prospects/ }).first().click()
  await page.getByRole('button', { name: /Triggers/ }).first().click()
  await expect(page.getByText('Kept Co').first()).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: /Triggers/ }).first().click()
  await expect(page.getByText('Kept Co').first()).toBeVisible({ timeout: 10000 })
})

test('Contact cards show Get email / Get mobile when the providers are set up', async ({ page }) => {
  await signIn(page)
  await page.route('**/api/contacts-waterfall', r => r.fulfill({ json: { providers: { hunter: true, lusha: true } } }))
  await page.getByText('Summit Packaging').first().click()
  await page.getByRole('button', { name: /^Contacts$/ }).first().click()
  // Alicia already has an email, so only the mobile lookup is offered
  await expect(page.getByRole('button', { name: /Get mobile/ })).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('button', { name: /Get email/ })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/contact-card.png' })
})
