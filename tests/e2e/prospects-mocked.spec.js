// Prospect Finder must return real companies, not government pages, directories or reports.
// Uses the actual junk Google returns for "ready meals manufacturers Perth".
import { test, expect } from '@playwright/test'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const REP = { id: '00000000-0000-0000-0000-000000000003', email: 'rep@company.com', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} }
const JWT = b64({ alg: 'HS256' }) + '.' + b64({ sub: REP.id, email: REP.email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s'

const JUNK = [
  { title: 'Catering — Business Listings', link: 'https://bassendean.wa.gov.au/listings/business/catering' },
  { title: 'Thriving Australian Food Manufacturing Opportunity', link: 'https://commercialrealestate.com.au/business-for-sale/thriving-australian-food-manufacturing-opportunity-wa' },
  { title: 'Western Australian Exporter Directory', link: 'https://www.wa.gov.au/system/files/2021-11/Western%20Australian%20Exporter%20Directory.pdf' },
  { title: 'Food and beverage service provider directory', link: 'https://www.agric.wa.gov.au/food-beverages/search-food-and-beverage-professional-service-provider-directory?page=35' },
  { title: 'Food Manufacturing Companies in Western Australia, Australia', link: 'https://www.dnb.com/business-directory/company-information.food_manufacturing.au.western_australia.html' },
  { title: 'Top 10 ready meal companies in Australia 2026', link: 'https://www.somefoodblog.com.au/top-10-ready-meal-companies' },
  { title: 'Ready meals market report — IBISWorld', link: 'https://www.ibisworld.com/au/industry/ready-meals/' },
  { title: 'CSIRO food innovation centre', link: 'https://www.csiro.au/en/work-with-us/industries/food' },
]
const GOOD = [
  { title: 'Fresh Fields Kitchen Pty Ltd | Ready meal manufacturer', link: 'https://www.freshfieldskitchen.com.au/', snippet: 'We manufacture chilled ready meals for retail and food service from our Canning Vale facility.' },
  { title: 'Perth Meal Co — About us', link: 'https://perthmealco.com.au/about-us', snippet: 'Family-owned producer of frozen ready meals in Welshpool WA.' },
]
const PLACES = [
  { title: 'Golden Spoon Foods', category: 'Food manufacturer', address: 'Malaga WA', website: 'https://goldenspoonfoods.com.au' },
  { title: 'The Corner Café', category: 'Cafe', address: 'Subiaco WA', website: 'https://cornercafe.com.au' },
]

test('Prospect Finder filters out government, directories and reports, and AI drops the café', async ({ page }) => {
  let aiPrompt = ''
  await page.route('**/*.supabase.co/auth/v1/token**', r => r.fulfill({ json: { access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: REP } }))
  await page.route('**/*.supabase.co/auth/v1/user**', r => r.fulfill({ json: REP }))
  await page.route('**/*.supabase.co/rest/v1/accounts**', r => r.fulfill({ json: [] }))
  await page.route('**/api/**', r => r.fulfill({ json: {} }))
  await page.route('**/api/serper', r => {
    const b = r.request().postDataJSON()
    if (b.type === 'maps') return r.fulfill({ json: { places: PLACES } })
    expect(b.webOnly).toBe(true)
    expect(b.query).toContain('-site:gov.au')
    expect(b.query).not.toMatch(/20\d\d/) // no year padding
    return r.fulfill({ json: { organic: [...JUNK, ...GOOD], news: [] } })
  })
  await page.route('**/api/generate', r => {
    const b = r.request().postDataJSON()
    aiPrompt = b.messages[0].content
    const lines = aiPrompt.split('\n').filter(Boolean)
    const verdicts = lines.map(l => { const i = Number(l.split('.')[0]); return /Café|Cafe/.test(l) ? { i, keep: false, why: 'café, not a manufacturer' } : { i, keep: true, name: l.split('. ')[1].split(' | ')[0], what: 'Makes ready meals' } })
    return r.fulfill({ json: { content: [{ type: 'text', text: JSON.stringify(verdicts) }], usage: { input_tokens: 1, output_tokens: 1 } } })
  })
  await page.route(/posthog/, r => r.fulfill({ json: {} }))
  await page.goto('/')
  await page.evaluate((id) => { localStorage.clear(); localStorage.setItem('te_view', 'leadroom'); localStorage.setItem('te_onboarded_' + id, '1'); localStorage.setItem('te_briefing_' + new Date().toISOString().split('T')[0] + '_' + id, '1') }, REP.id)
  await page.goto('/')
  await page.fill('input[type="email"]', REP.email); await page.fill('input[type="password"]', 'x'); await page.keyboard.press('Enter')
  await page.getByRole('button', { name: /Prospects/ }).filter({ visible: true }).first().click()
  await page.getByPlaceholder(/potato chip manufacturers/).fill('ready meals manufacturers')
  await page.getByPlaceholder(/Location e.g./).first().fill('Perth WA')
  await page.getByRole('button', { name: 'Find companies' }).click()
  await expect(page.getByText(/Found 3 companies/)).toBeVisible({ timeout: 15000 })
  await expect(page.getByText(/9 non-company results filtered out/)).toBeVisible()
  for (const n of ['Golden Spoon Foods', 'Fresh Fields Kitchen', 'Perth Meal Co']) await expect(page.getByText(n).first()).toBeVisible()
  for (const n of ['Corner Café', 'Exporter Directory', 'Dun', 'IBISWorld', 'CSIRO', 'Top 10', 'Thriving Australian']) await expect(page.getByText(n, { exact: false })).toHaveCount(0)
  // junk never even reaches the AI check
  expect(aiPrompt).not.toMatch(/dnb|gov\.au|ibisworld|csiro/i)
  await page.getByRole('button', { name: /filtered out/ }).click()
  await expect(page.getByText('café, not a manufacturer')).toBeVisible()
  await page.screenshot({ path: 'test-results/prospects.png', fullPage: true })
})
