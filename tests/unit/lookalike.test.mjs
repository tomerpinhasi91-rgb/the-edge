import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWinProfile, scoreLookalike } from '../../src/lib/lookalike.js'

const wins = [
  { _type: 'account', stage: 'won', name: 'Baiada', industry: 'Poultry processing', description: 'Chicken processor tray sealing lines', location: 'Perth WA' },
  { _type: 'account', stage: 'won', name: 'Hilton Food', industry: 'Meat processing', description: 'Retail ready meat packing, tray sealing', location: 'Adelaide SA' },
  { _type: 'account', stage: 'lost', name: 'Soft Co', industry: 'Software' },
]

test('needs at least two reference deals', () => {
  assert.equal(buildWinProfile([wins[0]]), null)
})
test('a meat processor in WA scores higher than a software firm', () => {
  const p = buildWinProfile(wins)
  const meat = scoreLookalike({ name: 'Golden West', industry: 'Meat processing', description: 'smallgoods, tray sealing', location: 'WA' }, p)
  const soft = scoreLookalike({ name: 'Cloudy', industry: 'Software', description: 'SaaS platform', location: 'NSW' }, p)
  assert.ok(meat.score > soft.score, `${meat.score} should beat ${soft.score}`)
  assert.ok(meat.sameState)
})
