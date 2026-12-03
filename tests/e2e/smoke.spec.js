import { test, expect } from '@playwright/test'

// 1. The app loads and shows the sign-in screen without crashing
test('app loads to the sign-in screen with no errors', async ({ page }) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  await expect(page.locator('input[type="email"]')).toBeVisible()
  await expect(page.locator('input[type="password"]')).toBeVisible()
  expect(errors, errors.join('\n')).toEqual([])
})

// 2. With the demo login (GitHub secrets DEMO_EMAIL / DEMO_PASSWORD), the Lead Room works end to end
test('demo account: Lead Room research shows insights and contacts', async ({ page }) => {
  test.skip(!process.env.DEMO_EMAIL, 'DEMO_EMAIL secret not set')
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  await page.fill('input[type="email"]', process.env.DEMO_EMAIL)
  await page.fill('input[type="password"]', process.env.DEMO_PASSWORD)
  await page.keyboard.press('Enter')
  await page.getByText('Lead Room').first().waitFor({ timeout: 20000 })
  await page.evaluate(() => { localStorage.setItem('te_view', 'leadroom') })
  await page.goto('/')
  await page.getByRole('button', { name: /Research/ }).first().click()
  await page.getByPlaceholder(/Company name/i).first().fill('Rivalea Foods')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/Peter Nguyen/).first()).toBeVisible({ timeout: 20000 })
  await expect(page.getByRole('button', { name: /Triggers/ }).first()).toBeVisible()
  expect(errors, errors.join('\n')).toEqual([])
})

// 3. Installed-app basics: manifest, icons and the offline screen
test('app is installable and shows an offline screen with no connection', async ({ page, context }) => {
  const m = await (await page.request.get('/manifest.json')).json()
  expect(m.display).toBe('standalone')
  expect(m.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable')).toBeTruthy()
  for (const i of m.icons) expect((await page.request.get(i.src)).status()).toBe(200)
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(() => true), null, { timeout: 15000 })
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload() // now controlled by the service worker
  await context.setOffline(true)
  await page.reload().catch(() => {})
  await expect(page.getByText("You're offline")).toBeVisible({ timeout: 10000 })
  await context.setOffline(false)
})
