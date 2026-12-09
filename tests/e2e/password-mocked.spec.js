// Forgot password: email a reset link; opening it lets you choose a new password
import { test, expect } from '@playwright/test'
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const REP = { id: '00000000-0000-0000-0000-000000000005', email: 'rep@company.com', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} }
const JWT = b64({ alg: 'HS256' }) + '.' + b64({ sub: REP.id, email: REP.email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s'

test('forgot password sends a reset email', async ({ page }) => {
  let sent = null
  await page.route('**/*.supabase.co/auth/v1/recover**', r => { sent = r.request().postDataJSON(); return r.fulfill({ json: {} }) })
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await page.fill('input[type="email"]', REP.email)
  await page.getByRole('button', { name: 'Email me a reset link' }).click()
  await expect(page.getByText(/we sent a reset link to/)).toBeVisible()
  expect(sent.email).toBe(REP.email)
})

test('opening the reset link asks for a new password and saves it', async ({ page }) => {
  let newPw = null
  await page.route('**/*.supabase.co/auth/v1/user**', r => {
    if (r.request().method() === 'PUT') { newPw = r.request().postDataJSON().password; return r.fulfill({ json: REP }) }
    return r.fulfill({ json: REP })
  })
  await page.route('**/*.supabase.co/rest/v1/**', r => r.fulfill({ json: [] }))
  await page.route('**/api/**', r => r.fulfill({ json: {} }))
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  const exp = Math.floor(Date.now() / 1000) + 3600
  await page.goto(`/#access_token=${JWT}&expires_at=${exp}&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery`)
  await expect(page.getByText('Choose a new password')).toBeVisible({ timeout: 10000 })
  await page.getByLabel('New password', { exact: true }).fill('short')
  await page.getByLabel('Repeat new password').fill('short')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByText(/at least 8/)).toBeVisible()
  await page.getByLabel('New password', { exact: true }).fill('NewPass123!')
  await page.getByLabel('Repeat new password').fill('NewPass123!')
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page.getByText('Password changed ✅')).toBeVisible()
  expect(newPw).toBe('NewPass123!')
})
