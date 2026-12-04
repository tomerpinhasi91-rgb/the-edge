// Guards against a key file being overwritten with an older, smaller version (what happened on Dec 1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8')

const MUST_HAVE = {
  'src/views/LeadRoomView.jsx': ['te_last_research', 'StakeholderCard', 'findDecisionMakers', 'TriggerWatch', 'serperMapsSearch', 'guessCompanySite', 'ColdEmailPanel'],
  'src/lib/ai.js': ['repairJSON', 'authedPost', 'DEFAULT_MODEL'],
  'src/views/AdminView.jsx': ['adminFetch', 'NightlySweepCard', 'ServiceHealthCard'],
  'api/admin-data.js': ['requireAdmin'],
  'api/_gym.js': ['PERSONAS', 'DIFFICULTY', 'methodBrief', 'objections', 'modelAnswer'],
  'src/views/SalesGymView.jsx': ['ProgressChart', 'Scorecard', 'showModel', 'retry', 'sayBuyer'],
  'api/_chat.js': ['propose_actions', 'get_account', 'web_search', 'search_products', 'practicePrompt'],
  'src/components/ui/ChatBot.jsx': ['ActionCard', 'startListening', 'PRACTICE_SCENARIOS', 'loadChatHistory'],
  'api/admin-users.js': ['requireAdmin'],
  'api/_r_health.js': ['requireAdmin'],
}
for (const [file, markers] of Object.entries(MUST_HAVE)) {
  test(`${file} still has its features`, () => {
    const src = read(file)
    for (const mk of markers) assert.ok(src.includes(mk), `${file} is missing "${mk}" — was it overwritten with an old copy?`)
  })
}
test('Lead Room has not shrunk to an old version', () => {
  assert.ok(read('src/views/LeadRoomView.jsx').split('\n').length > 1400)
})
test('no retired model names left in the app', () => {
  assert.ok(!read('src/lib/ai.js').includes("|| 'claude-sonnet-4-5'"))
})
