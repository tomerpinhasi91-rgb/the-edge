// Trade-press / LinkedIn signal reader: paste a link (or share one in from the phone) → every
// project in the article, territory ones first, matched to accounts you already have.
import { test, expect } from '@playwright/test'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const REP = { id: '00000000-0000-0000-0000-000000000004', email: 'rep@company.com', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} }
const JWT = b64({ alg: 'HS256' }) + '.' + b64({ sub: REP.id, email: REP.email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s'
const URL = 'https://www.packagingnews.com.au/manufacturing-today/more-than-1-billion-the-year-in-plant-investment'
const ACCOUNT = { id: 'a1', user_id: REP.id, data: { id: 'a1', _type: 'account', name: 'Safcol Australia', stage: 'Discovery', signals: [], contacts: [], activities: [] } }
const ITEMS = [
  { company: 'Tip Top (George Weston Foods)', trigger: 'expansion', trigger_label: 'New plant / expansion', weight: 3, title: '$130M Canning Vale bakery rebuild', body: 'New bread line.', action: 'Call the project engineer', location: 'Canning Vale WA', in_territory: true, source_name: 'Packaging News', source_url: URL },
  { company: 'Safcol', trigger: 'expansion', trigger_label: 'New plant / expansion', weight: 3, title: '$80M Edinburgh seafood facility', body: 'Replaces Elizabeth.', action: 'Ask who owns packaging scope', location: 'Edinburgh SA', in_territory: true, source_name: 'Packaging News', source_url: URL },
  { company: 'Mars Petcare', trigger: 'investment', trigger_label: 'Capex / automation investment', weight: 3, title: '$112.6M pouch facility', body: 'Wodonga.', action: 'Pass on', location: 'Wodonga VIC', in_territory: false, source_name: 'Packaging News', source_url: URL },
]

async function setup(page, { onRead, onSave } = {}) {
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: REP } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: REP }))
  await page.route('**/*.supabase.co/rest/v1/accounts**', r => {
    if (r.request().method() !== 'GET') { onSave && onSave(r.request().postDataJSON()); return r.fulfill({ json: [] }) }
    return r.fulfill({ json: [ACCOUNT] })
  })
  await page.route('**/api/**', r => r.fulfill({ json: {} }))
  await page.route('**/api/triggers', r => {
    const b = r.request().postDataJSON()
    if (b.action === 'read') { onRead && onRead(b); return r.fulfill({ json: { title: 'More than $1 billion: the year in plant investment', items: ITEMS } }) }
    return r.fulfill({ json: { items: [] } })
  })
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  await page.goto('/')
  await page.evaluate((id) => { localStorage.clear(); localStorage.setItem('te_view', 'leadroom'); localStorage.setItem('te_onboarded_' + id, '1'); localStorage.setItem('te_briefing_' + new Date().toISOString().split('T')[0] + '_' + id, '1') }, REP.id)
}
const login = async (page) => { await page.fill('input[type="email"]', REP.email); await page.fill('input[type="password"]', 'x'); await page.keyboard.press('Enter') }

test('pasting a trade-magazine link pulls out every project and matches your accounts', async ({ page }) => {
  let sent = null, saved = null
  await setup(page, { onRead: b => { sent = b }, onSave: b => { saved = b } })
  await page.goto('/'); await login(page)
  await page.getByRole('button', { name: /Triggers/ }).first().click()
  await page.getByLabel('Article link').fill(URL)
  await page.getByRole('button', { name: 'Find signals' }).click()
  await expect(page.getByText(/2 in your territory, 1 elsewhere/)).toBeVisible({ timeout: 10000 })
  expect(sent.url).toBe(URL)
  await expect(page.getByText('📰 Packaging News').first()).toBeVisible()
  await expect(page.getByText('Mars Petcare')).toHaveCount(0) // outside territory is folded away
  await page.getByRole('button', { name: /Show 1 outside your territory/ }).click()
  await expect(page.getByText('Mars Petcare')).toBeVisible()
  // Safcol is already an account → offer to add the signal to it rather than a new lead
  await page.getByRole('button', { name: /\+ Add to Safcol Australia/ }).first().click()
  await expect(page.getByText('Added to Safcol Australia')).toBeVisible()
  const row = Array.isArray(saved) ? saved[0] : saved
  expect(JSON.stringify(row)).toContain('$80M Edinburgh seafood facility')
  await page.screenshot({ path: 'test-results/signals-reader.png', fullPage: true })
  // Territory ones are kept with the trigger list for next time
  const kept = await page.evaluate((id) => JSON.parse(localStorage.getItem('te_triggers_' + id)), REP.id)
  expect(kept.items.map(i => i.company)).toEqual(['Tip Top (George Weston Foods)', 'Safcol'])
})

test('sharing a LinkedIn post into the app opens Triggers and reads it', async ({ page }) => {
  let sent = null
  await setup(page, { onRead: b => { sent = b } })
  await page.goto('/'); await login(page)
  await expect(page.getByRole('button', { name: /Triggers/ }).first()).toBeVisible()
  const text = 'Proud to announce our new high-speed bread line is now commissioned at Canning Vale! Huge effort from the whole engineering team over the last 12 months to get this over the line. https://www.linkedin.com/posts/someone_activity-123'
  await page.goto('/?share_text=' + encodeURIComponent(text))
  await expect(page.getByText(/2 in your territory/)).toBeVisible({ timeout: 10000 })
  expect(sent.url).toBe('https://www.linkedin.com/posts/someone_activity-123')
  expect(sent.text).toContain('commissioned at Canning Vale')
})

test('morning card shows territory triggers and a daily drill — no generic AI priorities', async ({ page }) => {
  let aiCalls = 0, gymStarted = false
  await setup(page)
  await page.route('**/api/generate', r => { aiCalls++; return r.fulfill({ json: {} }) })
  await page.route('**/api/gym', r => {
    const b = r.request().postDataJSON()
    if (b.action === 'history') return r.fulfill({ json: { sessions: [{ id: 'gym_1', date: '2026-12-08', card: { scores: { listening: 8, next_step: 4 }, next_drill: { scenario: 'closing', persona: 'owner', difficulty: 'realistic' } } }] } })
    if (b.action === 'methods') return r.fulfill({ json: { items: [{ name: 'My method', text: '1. Always confirm the pain in the buyer\'s own words before pitching anything.' }] } })
    if (b.action === 'turn') { gymStarted = true; return r.fulfill({ json: { buyer: 'So what are you proposing?', coach: null } }) }
    return r.fulfill({ json: {} })
  })
  await page.evaluate((id) => {
    localStorage.removeItem('te_briefing_' + new Date().toISOString().split('T')[0] + '_' + id)
    localStorage.setItem('te_triggers_' + id, JSON.stringify({ at: new Date().toISOString(), items: [
      { company: 'Tip Top', trigger: 'expansion', title: '$130M bakery rebuild', location: 'Canning Vale WA', in_territory: true },
      { company: 'Mars Petcare', trigger: 'investment', title: 'pouch facility', in_territory: false }] }))
  }, REP.id)
  await page.goto('/'); await login(page)
  await expect(page.getByText(/Buying triggers in your territory/)).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('Tip Top')).toBeVisible()
  await expect(page.getByText('Mars Petcare')).toHaveCount(0)
  await expect(page.getByText(/confirm the pain in the buyer's own words/)).toBeVisible()
  await expect(page.getByText(/weakest area is Next step/)).toBeVisible()
  await expect(page.getByText("Today's priorities")).toHaveCount(0)
  await page.screenshot({ path: 'test-results/morning-card.png' })
  expect(aiCalls).toBe(0)
  await page.getByRole('button', { name: 'Start drill →' }).click()
  await expect.poll(() => gymStarted, { timeout: 8000 }).toBe(true)
})
