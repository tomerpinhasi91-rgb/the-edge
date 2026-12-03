import { test, expect } from '@playwright/test'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const mk = (email, id) => ({ id, email, aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} })
const DEMO = mk('demo@theedge.app', '00000000-0000-0000-0000-000000000001')
const REP = mk('rep@company.com', '00000000-0000-0000-0000-000000000002')
const jwt = (u) => b64({ alg: 'HS256' }) + '.' + b64({ sub: u.id, email: u.email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s'
const ROWS = (uid) => [
  { id: 1, user_id: uid, updated_at: '2026-12-01', data: { id: 'd1', _type: 'account', name: 'Summit Packaging', industry: 'Food manufacturing', location: 'Perth WA', stage: 'proposal', dealValue: '180000', contacts: [{ id: 'c1', name: 'Alicia Drummond', title: 'COO', email: 'alicia@summit.com.au' }], activities: [{ date: new Date().toISOString().slice(0, 10), type: 'call', title: 'Intro' }] } },
  { id: 2, user_id: uid, updated_at: '2026-12-01', data: { id: 'l1', _type: 'lead', name: 'Harvest Ridge Foods', industry: 'Fresh produce', location: 'Adelaide SA', activities: [{ date: new Date().toISOString().slice(0, 10), type: 'note', title: 'Saved' }] } },
]

async function signIn(page, user, extra) {
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: jwt(user), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: user }))
  await page.route('**/*.supabase.co/rest/v1/accounts**', r => r.fulfill({ json: ROWS(user.id) }))
  await page.route('**/api/**', r => r.fulfill({ json: { isAdmin: false, configured: false, connected: false } }))
  if (extra) await extra(page)
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  await page.goto('/')
  await page.evaluate((id) => {
    localStorage.clear(); localStorage.setItem('te_view', 'leadroom'); localStorage.setItem('te_onboarded_' + id, '1')
    localStorage.setItem('te_briefing_' + new Date().toISOString().split('T')[0] + '_' + id, '1')
    sessionStorage.setItem('te_nudge_' + id, '1')
  }, user.id)
  await page.goto('/')
  await page.fill('input[type="email"]', user.email)
  await page.fill('input[type="password"]', 'x')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Lead Room').filter({ visible: true }).first()).toBeVisible({ timeout: 15000 })
}

test('research', async ({ page }) => {
  await signIn(page, DEMO)
  await page.getByRole('button', { name: /Research/ }).filter({ visible: true }).first().click()
  await page.getByPlaceholder(/Company name/i).first().fill('Rivalea Foods')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/JBS capital program/).first()).toBeVisible({ timeout: 15000 })
  await page.getByText(/KEY SIGNALS|Key signals/).first().scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, -120)
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'public/screens/research.png' })
})

test('triggers', async ({ page }) => {
  await signIn(page, DEMO)
  await page.getByRole('button', { name: /Triggers/ }).filter({ visible: true }).first().click()
  await expect(page.getByText('Golden West Smallgoods').first()).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'public/screens/triggers.png' })
})

test('assistant', async ({ page }) => {
  await signIn(page, REP, async (p) => {
    await p.route('**/api/chat', r => {
      const b = r.request().postDataJSON()
      if (b.action === 'history') return r.fulfill({ json: { messages: [] } })
      return r.fulfill({ json: { reply: "Done — I've prepared the call log and a reminder for Friday. Tap Confirm.", actions: [
        { _id: 'a1', type: 'log_activity', accountId: 'd1', accountName: 'Summit Packaging', summary: 'Log call with Alicia Drummond', date: '2026-12-03', notes: 'Wants pricing on the tray sealer line', next: 'Send quote' },
        { _id: 'a2', type: 'add_reminder', accountId: 'd1', accountName: 'Summit Packaging', summary: 'Remind: send quote to Alicia', date: '2026-12-05' }] } })
    })
  })
  await page.locator('button[title="Edge Assistant"]').click()
  await page.getByPlaceholder(/say what to log/).fill('Log a call with Alicia at Summit — she wants pricing on the tray sealer line. Follow up Friday.')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Log call with Alicia Drummond')).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'public/screens/assistant.png' })
})
