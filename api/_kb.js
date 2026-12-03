// Product knowledge base: brochures, spec sheets, price lists the rep uploads.
// Text is extracted in the browser; here we store it in chunks and search it by keywords.
const { integrationsGet, integrationsPut, integrationsDelete } = require('./_shared')

const CHUNK = 1400
const MAX_CHARS = 400000
const MAX_DOCS = 30

const STOP = new Set('the a an and or of for to in on at by with from is are was were be been this that these those it its as can will our your we you they their which what how per not but all any into than then there also more most such may'.split(' '))
const terms = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9.\s/-]/g, ' ').split(/\s+/).map(w => w.replace(/^[.\-/]+|[.\-/]+$/g, '')).filter(w => w && (w.length > 1 || /\d/.test(w)) && !STOP.has(w))

// Split on paragraph boundaries where possible so specs stay together
function chunkText(text) {
  const clean = String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_CHARS)
  const paras = clean.split(/\n\n+/)
  const out = []
  let cur = ''
  for (const p of paras) {
    if ((cur + '\n\n' + p).length > CHUNK && cur) { out.push(cur); cur = '' }
    if (p.length > CHUNK) { for (let i = 0; i < p.length; i += CHUNK) out.push(p.slice(i, i + CHUNK)); continue }
    cur = cur ? cur + '\n\n' + p : p
  }
  if (cur) out.push(cur)
  return out
}

async function listDocs(userId) {
  const rows = await integrationsGet(userId, 'kb')
  return rows.map(r => ({ id: r.key, title: r.data.title, chars: r.data.chars, chunks: (r.data.chunks || []).length, uploadedAt: r.data.uploadedAt }))
    .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)))
}

async function addDoc(userId, { title, text }) {
  const existing = await integrationsGet(userId, 'kb')
  if (existing.length >= MAX_DOCS) throw new Error(`You can store up to ${MAX_DOCS} documents — delete one first`)
  const chunks = chunkText(text)
  if (!chunks.length) throw new Error('No text found in that file. If it is a scanned PDF, it has no readable text.')
  const id = 'doc_' + Date.now().toString(36)
  const r = await integrationsPut(userId, 'kb', id, { title: String(title || 'Untitled').slice(0, 120), chars: chunks.join('').length, chunks, uploadedAt: new Date().toISOString() })
  if (!r.ok) throw new Error('Could not save — has supabase-integrations.sql been run?')
  return { id, chunks: chunks.length }
}

const deleteDoc = (userId, id) => integrationsDelete(userId, 'kb', id)

// Keyword search (BM25-style) across all of the user's documents
async function searchDocs(userId, query, limit = 5) {
  const rows = await integrationsGet(userId, 'kb')
  const all = []
  for (const r of rows) (r.data.chunks || []).forEach((c, i) => all.push({ title: r.data.title, text: c, i, toks: terms(r.data.title + ' ' + c) }))
  if (!all.length) return { results: [], docs: 0 }
  const q = [...new Set(terms(query))]
  if (!q.length) return { results: [], docs: rows.length }
  const N = all.length
  const avg = all.reduce((n, c) => n + c.toks.length, 0) / N
  const df = {}
  for (const t of q) df[t] = all.filter(c => c.toks.includes(t)).length
  const scored = all.map(c => {
    let s = 0
    for (const t of q) {
      if (!df[t]) continue
      const tf = c.toks.filter(x => x === t).length
      if (!tf) continue
      const idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5))
      s += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * c.toks.length / avg))
    }
    return { ...c, score: s }
  }).filter(c => c.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
  return { results: scored.map(c => ({ document: c.title, part: c.i + 1, text: c.text })), docs: rows.length }
}

module.exports = { listDocs, addDoc, deleteDoc, searchDocs, chunkText }
