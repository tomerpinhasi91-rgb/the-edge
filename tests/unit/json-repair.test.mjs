// The AI sometimes stops mid-reply. extractJSON must rescue what it can instead of failing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../../src/lib/ai.js', import.meta.url), 'utf8')
const fn = src.slice(src.indexOf('export const extractJSON'), src.indexOf('export const extractSignals'))
const m = {}
new Function('m', fn.replace(/export const (\w+) =/g, 'var $1 = m.$1 ='))(m)

test('parses clean and fenced JSON', () => {
  assert.deepEqual(m.extractJSON('{"name":"X"}'), { name: 'X' })
  assert.deepEqual(m.extractJSON('```json\n{"a":[1,2]}\n```'), { a: [1, 2] })
})
test('rescues a reply that was cut off', () => {
  const r = m.extractJSON('{"name":"Acme","signals":[{"title":"A"},{"title":"B"}],"stakeholders":[{"name":"Jane","position":"CE')
  assert.equal(r.name, 'Acme')
  assert.equal(r.signals.length, 2)
})
test('handles quotes inside strings', () => {
  assert.equal(m.extractJSON('{"name":"He said \\"hi\\"","b":["x","y').name, 'He said "hi"')
})
test('returns null for non-JSON', () => { assert.equal(m.extractJSON('no json here'), null) })
