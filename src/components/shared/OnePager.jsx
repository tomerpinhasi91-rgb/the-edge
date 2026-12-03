// "📄 One-pager" — turns everything on a deal or lead (opportunity, signals, RFQ notes, activities,
// contacts, checklist) plus the rep's profile into a customer-ready one-page summary.
// Opens as an editable, printable page: click any text to change it, then Print → Save as PDF.
import { useState } from 'react'
import { useApp } from '../../lib/context'
import { callAI, extractJSON } from '../../lib/ai'
import { loadProfile } from '../../lib/helpers'
import { isDemoUser, delay } from '../../lib/demo'
import Modal from '../ui/Modal'
import Spinner from '../ui/Spinner'

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const money = (v) => { const n = Number(String(v || '').replace(/[^0-9.]/g, '')); return n ? '$' + n.toLocaleString('en-AU') : '' }

function dealContext(a, contactName, focus) {
  const lines = [
    `Customer: ${a.name}`, a.industry && `Industry: ${a.industry}`, a.location && `Location: ${a.location}`,
    a.opportunity && `Opportunity: ${a.opportunity}`, a.dealValue && `Deal value: ${money(a.dealValue)}`,
    a.timeline && `Timeline: ${a.timeline}`, a.competitors && `Competitors: ${a.competitors}`,
    a.strategy && `Win strategy: ${a.strategy}`, a.description && `About the customer: ${a.description}`,
    contactName && `Prepared for: ${contactName}`, focus && `Rep's focus for this page: ${focus}`,
  ]
  const sig = (a.signals || []).slice(-6).map(s => `- ${s.title}: ${(s.body || '').slice(0, 200)}`)
  if (sig.length) lines.push('Signals:\n' + sig.join('\n'))
  const acts = (a.activities || []).slice(-6).map(x => `- [${x.type || 'note'} ${x.date || ''}] ${x.title || ''}: ${(x.notes || '').slice(0, 300)}`)
  if (acts.length) lines.push('Recent activities (includes RFQ analysis and call notes):\n' + acts.join('\n'))
  const chk = (a.checklist || []).slice(0, 10).map(c => `- ${c.done ? '[done]' : '[open]'} ${c.text}`)
  if (chk.length) lines.push('Requirements / checklist:\n' + chk.join('\n'))
  const con = (a.contacts || []).slice(0, 6).map(c => `- ${c.name}${c.title ? ', ' + c.title : ''}${c.role ? ' (' + c.role + ')' : ''}`)
  if (con.length) lines.push('Customer contacts:\n' + con.join('\n'))
  if (a.notes) lines.push('Rep notes:\n' + String(a.notes).slice(0, 1500))
  return lines.filter(Boolean).join('\n')
}

function repContext(p) {
  if (!p) return 'Rep profile: not filled in.'
  return [
    p.company && `Seller company: ${p.company}`, p.whatYouSell && `What the seller offers: ${p.whatYouSell}`,
    p.referenceCustomers && `Reference customers (may be named as proof): ${p.referenceCustomers}`,
    p.territory && `Territory: ${p.territory}`,
  ].filter(Boolean).join('\n')
}

// Demo accounts never call the API — build a simple page straight from the data
function basicPage(a, p) {
  return {
    headline: `${a.opportunity || 'Proposed solution'} for ${a.name}`,
    subheadline: [a.industry, a.location].filter(Boolean).join(' · '),
    challenge: (a.signals || []).slice(0, 3).map(s => s.title),
    solution: [{ title: a.opportunity || 'Recommended solution', detail: a.strategy || 'Configured to your line, product and throughput requirements.' }],
    outcomes: ['Higher, more consistent throughput', 'Less manual handling', 'Local commissioning and support'],
    why_us: p?.referenceCustomers ? [`Trusted by ${p.referenceCustomers}`] : ['Local team, local support'],
    investment: money(a.dealValue) || 'To be confirmed after site assessment',
    next_steps: [{ step: 'Confirm requirements and site visit', owner: 'Both', when: 'Next 2 weeks' }],
    open_questions: [],
  }
}

function printableHtml(page, a, p) {
  const list = (arr) => (arr || []).map(x => `<li>${esc(x)}</li>`).join('')
  const sol = (page.solution || []).map(s => `<div class="sol"><b>${esc(s.title)}</b><div>${esc(s.detail)}</div></div>`).join('')
  const steps = (page.next_steps || []).map(s => `<tr><td>${esc(s.step)}</td><td>${esc(s.owner)}</td><td>${esc(s.when)}</td></tr>`).join('')
  const rep = [[p?.firstName, p?.lastName].filter(Boolean).join(' '), p?.jobTitle, p?.mobile].filter(Boolean).map(esc).join(' · ')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(a.name)} — one-pager</title>
<style>
  @page { size: A4; margin: 14mm }
  body { font-family: Arial, Helvetica, sans-serif; color: #1f2937; max-width: 800px; margin: 0 auto; padding: 24px; font-size: 13px; line-height: 1.45 }
  .bar { display:flex; justify-content:space-between; align-items:center; border-bottom: 3px solid #0F6E56; padding-bottom: 10px; margin-bottom: 16px }
  .co { font-weight: 800; font-size: 15px; color: #0F6E56 } .for { font-size: 12px; color: #6b7280 }
  h1 { font-size: 22px; margin: 0 0 4px } .sub { color:#6b7280; margin-bottom: 16px }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #0F6E56; margin: 16px 0 6px }
  .grid { display:grid; grid-template-columns: 1fr 1fr; gap: 0 24px } ul { margin: 0; padding-left: 18px } li { margin-bottom: 3px }
  .sol { border-left: 3px solid #1D9E75; padding: 4px 10px; margin-bottom: 6px; background:#f6faf8 }
  .inv { font-size: 16px; font-weight: 800 } table { width:100%; border-collapse: collapse } td { border-bottom: 1px solid #e5e5e5; padding: 5px 4px; vertical-align: top }
  .foot { margin-top: 20px; font-size: 11px; color:#6b7280; border-top: 1px solid #e5e5e5; padding-top: 8px }
  .tools { position: fixed; top: 10px; right: 10px; display:flex; gap: 6px } .tools button { background:#0F6E56; color:#fff; border:0; border-radius:6px; padding:8px 12px; font-weight:600; cursor:pointer }
  .hint { position: fixed; top: 14px; left: 10px; font-size: 11px; color:#9ca3af }
  [contenteditable]:focus { outline: 2px dashed #9FE1CB }
  @media print { .tools, .hint { display:none } body { padding: 0 } }
</style></head><body>
<div class="hint">Click any text to edit it</div>
<div class="tools"><button onclick="window.print()">Print / Save as PDF</button></div>
<div contenteditable="true">
  <div class="bar"><div class="co">${esc(p?.company || '')}</div><div class="for">Prepared for ${esc(a.name)} · ${new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
  <h1>${esc(page.headline)}</h1><div class="sub">${esc(page.subheadline || '')}</div>
  <div class="grid">
    <div><h2>Your challenge</h2><ul>${list(page.challenge)}</ul></div>
    <div><h2>Outcomes for ${esc(a.name)}</h2><ul>${list(page.outcomes)}</ul></div>
  </div>
  <h2>Proposed solution</h2>${sol}
  <div class="grid">
    <div><h2>Why ${esc(p?.company || 'us')}</h2><ul>${list(page.why_us)}</ul></div>
    <div><h2>Investment</h2><div class="inv">${esc(page.investment)}</div></div>
  </div>
  ${steps ? `<h2>Next steps</h2><table>${steps}</table>` : ''}
  <div class="foot">${rep}${rep ? ' · ' : ''}${esc(p?.company || '')}</div>
</div></body></html>`
}

export default function OnePager({ account }) {
  const { user, saveAccount, showToast } = useApp()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [page, setPage] = useState(null)
  const [contact, setContact] = useState(account.contact || (account.contacts || [])[0]?.name || '')
  const [focus, setFocus] = useState('')
  const profile = user ? loadProfile(user.id) : null

  const generate = async () => {
    setLoading(true); setPage(null)
    try {
      if (isDemoUser(user)) { await delay(1200); setPage(basicPage(account, profile)); setLoading(false); return }
      const system = `You write customer-facing one-page proposals for B2B equipment sales. Use ONLY the facts provided.
Return ONLY a JSON object, no markdown:
{"headline":"benefit-led headline naming the customer","subheadline":"one line","challenge":["3 bullets: the customer's situation and pain, in their terms"],"solution":[{"title":"short","detail":"1-2 sentences"}],"outcomes":["3 bullets: concrete results the customer gets"],"why_us":["3 bullets"],"investment":"string","next_steps":[{"step":"","owner":"Customer|${profile?.company || 'Us'}|Both","when":""}],"open_questions":["facts the rep should confirm before sending"]}
Rules:
- Never invent numbers, prices, specs, throughput, dates or customer names. Only use figures that appear in the data.
- Investment: use the deal value if given, otherwise "To be confirmed after site assessment".
- Only name reference customers listed in the seller profile.
- 2-3 solution items, 3-4 next steps. Plain, confident Australian business English. No hype words.
- Anything important that is missing goes into open_questions, not into the page.`
      const raw = await callAI(system, [{ role: 'user', content: repContext(profile) + '\n\n' + dealContext(account, contact, focus) }], 2000)
      const parsed = extractJSON(raw)
      if (!parsed || !parsed.headline) throw new Error('Could not build the one-pager — try again')
      setPage(parsed)
    } catch (e) { showToast(e.message, 'error') }
    setLoading(false)
  }

  const openPrintable = () => {
    const w = window.open('', '_blank')
    if (!w) return showToast('Allow pop-ups to open the printable page', 'error')
    w.document.write(printableHtml(page, account, profile))
    w.document.close()
  }

  const saveToNotes = async () => {
    const text = [`ONE-PAGER (${new Date().toISOString().split('T')[0]}): ${page.headline}`,
      'Challenge: ' + (page.challenge || []).join('; '),
      'Solution: ' + (page.solution || []).map(s => s.title + ' — ' + s.detail).join('; '),
      'Outcomes: ' + (page.outcomes || []).join('; '),
      'Investment: ' + page.investment,
      'Next steps: ' + (page.next_steps || []).map(s => `${s.step} (${s.owner}, ${s.when})`).join('; ')].join('\n')
    await saveAccount({ ...account, notes: account.notes ? account.notes + '\n\n---\n\n' + text : text })
    showToast('Saved to notes', 'success')
  }

  return (
    <>
      <button className="btn btn-secondary btn-sm" style={{ fontSize: 12 }} onClick={() => setOpen(true)}>📄 One-pager</button>
      {open && (
        <Modal title={`Customer one-pager — ${account.name}`} onClose={() => setOpen(false)}
          footer={page
            ? <><button className="btn btn-secondary" onClick={saveToNotes}>Save to notes</button><button className="btn btn-secondary" onClick={generate} disabled={loading}>Regenerate</button><button className="btn btn-primary" onClick={openPrintable}>Open printable / PDF</button></>
            : <button className="btn btn-primary" onClick={generate} disabled={loading}>{loading ? <><Spinner /> Writing…</> : 'Generate one-pager'}</button>}>
          {!page && (
            <div className="form-grid">
              <div className="form-group"><label className="form-label">Prepared for</label>
                <select className="form-input" value={contact} onChange={e => setContact(e.target.value)}>
                  <option value="">— No specific person —</option>
                  {(account.contacts || []).map(c => <option key={c.id || c.name} value={c.name}>{c.name}{c.title ? ' · ' + c.title : ''}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ gridColumn: '1 / -1' }}><label className="form-label">Anything to focus on? (optional)</label>
                <textarea className="form-input" rows={3} value={focus} onChange={e => setFocus(e.target.value)} placeholder="e.g. lead with the labour saving on the tray-seal line; mention local commissioning" />
              </div>
              <div style={{ gridColumn: '1 / -1', fontSize: 12, color: '#6b7280' }}>
                Built from this {account._type === 'lead' ? 'lead' : 'deal'}'s opportunity, signals, RFQ notes, activities and contacts, plus your Profile. It only uses facts already in the app — no made-up numbers.
                {!profile?.company && <div style={{ color: '#BA7517', marginTop: 4 }}>Tip: fill in your company and reference customers in Profile for a stronger page.</div>}
              </div>
            </div>
          )}
          {page && (
            <div style={{ fontSize: 13, lineHeight: 1.5 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{page.headline}</div>
              <div style={{ color: '#6b7280', marginBottom: 10 }}>{page.subheadline}</div>
              <div style={{ fontWeight: 600, color: '#0F6E56', fontSize: 12, textTransform: 'uppercase' }}>Challenge</div>
              <ul style={{ margin: '4px 0 10px', paddingLeft: 18 }}>{(page.challenge || []).map((x, i) => <li key={i}>{x}</li>)}</ul>
              <div style={{ fontWeight: 600, color: '#0F6E56', fontSize: 12, textTransform: 'uppercase' }}>Solution</div>
              {(page.solution || []).map((s, i) => <div key={i} style={{ margin: '4px 0' }}><b>{s.title}</b> — {s.detail}</div>)}
              <div style={{ fontWeight: 600, color: '#0F6E56', fontSize: 12, textTransform: 'uppercase', marginTop: 8 }}>Investment</div>
              <div>{page.investment}</div>
              {(page.open_questions || []).length > 0 && (
                <div style={{ marginTop: 12, background: '#FAEEDA', borderRadius: 8, padding: '8px 12px' }}>
                  <div style={{ fontWeight: 600, color: '#BA7517', fontSize: 12 }}>Confirm before sending</div>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{page.open_questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
