// "Find decision-makers" — one click runs the contact waterfall for this company:
// LinkedIn names → Hunter emails → verification, then merges results into the contact list.
import { useState } from 'react'
import { uid } from '../../lib/supabase'
import { findDecisionMakers, findMobiles, findEmailFor } from '../../lib/ai'
import { isDemoUser, getDemoKey, DEMO_EMAILS, delay } from '../../lib/demo'
import { useApp } from '../../lib/context'
import Spinner from '../ui/Spinner'
import Modal from '../ui/Modal'

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim()

export const guessRole = (title = '') => {
  const t = title.toLowerCase()
  if (/(ceo|chief executive|managing director|owner|founder|general manager|\bgm\b|cfo|finance director)/.test(t)) return 'Economic Buyer'
  if (/(engineer|maintenance|technical|automation|projects)/.test(t)) return 'Technical Buyer'
  if (/(operations|production|plant|site manager|factory)/.test(t)) return 'Champion'
  if (/(procurement|purchasing|buyer|supply)/.test(t)) return 'Influencer'
  return 'Influencer'
}

export const STATUS_LABEL = {
  valid: { text: '✓ Verified', color: '#0F6E56' },
  'high-confidence': { text: '✓ High confidence', color: '#0F6E56' },
  accept_all: { text: '~ Catch-all domain', color: '#BA7517' },
  unknown: { text: '? Unverified', color: '#9ca3af' },
  invalid: { text: '✗ Invalid', color: '#A32D2D' },
  webmail: { text: '~ Personal email', color: '#BA7517' },
  pattern: { text: '~ Pattern guess', color: '#BA7517' },
  disposable: { text: '✗ Disposable', color: '#A32D2D' },
}

// Merge waterfall people into an existing contacts array
export const mergeContacts = (contacts = [], people = []) => {
  let added = 0, updated = 0
  const out = contacts.map(c => ({ ...c }))
  for (const p of people) {
    if (p.verification === 'invalid') continue
    const i = out.findIndex(c => norm(c.name) === norm(p.name))
    if (i >= 0) {
      const c = out[i]
      const sig = (x) => [x.title || '', x.linkedin || '', x.email || '', x.emailStatus || '', x.phone || ''].join('|')
      const before = sig(c)
      out[i] = {
        ...c,
        title: c.title || p.title || '',
        linkedin: c.linkedin || p.linkedin || '',
        email: c.email || p.email || '',
        phone: c.phone || p.phone || '',
        emailConfidence: c.email ? c.emailConfidence : (p.confidence || 0),
        emailStatus: c.email && c.email !== p.email ? c.emailStatus : (p.verification || c.emailStatus || ''),
      }
      if (sig(out[i]) !== before) updated++
    } else {
      out.push({ id: uid(), name: p.name, title: p.title || '', role: guessRole(p.title), email: p.email || '', emailConfidence: p.confidence || 0, emailStatus: p.verification || '', phone: p.phone || '', linkedin: p.linkedin || '', notes: 'Found via ' + (p.source || 'search') })
      added++
    }
  }
  return { contacts: out, added, updated }
}

export default function ContactWaterfall({ account, save, showToast }) {
  const { user } = useApp()
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [mobileBusy, setMobileBusy] = useState('')

  const getEmail = async (person) => {
    setMobileBusy(person.name + ':e')
    try {
      const domain = String(account.website || result?.domain || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
      const r = await findEmailFor(domain, { name: person.name, title: person.title })
      const found = (r.people || [])[0]
      if (!found || !found.email) { showToast('No email found for ' + person.name, 'error'); setMobileBusy(''); return }
      const merged = mergeContacts(account.contacts || [], [found])
      await save({ contacts: merged.contacts })
      setResult(prev => ({ ...prev, people: (prev.people || []).map(p => p.name === person.name ? { ...p, ...found } : p) }))
      showToast(person.name + ': ' + found.email, 'success')
    } catch (e) { showToast(e.message, 'error') }
    setMobileBusy('')
  }

  const getMobile = async (person) => {
    setMobileBusy(person.name)
    try {
      const domain = String(account.website || result?.domain || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
      const r = await findMobiles(domain, [{ name: person.name, title: person.title, email: person.email }])
      const found = (r.people || [])[0]
      if (!found || !found.phone) { showToast('No mobile found for ' + person.name, 'error'); setMobileBusy(''); return }
      const merged = mergeContacts(account.contacts || [], [found])
      await save({ contacts: merged.contacts })
      setResult(prev => ({ ...prev, people: (prev.people || []).map(p => p.name === person.name ? { ...p, phone: found.phone, phoneType: found.phoneType } : p) }))
      showToast(person.name + ': ' + found.phone, 'success')
    } catch (e) { showToast(e.message, 'error') }
    setMobileBusy('')
  }

  const run = async () => {
    setLoading(true); setResult(null)
    try {
      let data
      if (isDemoUser(user)) {
        await delay(1400)
        const key = getDemoKey(account.name)
        const match = Object.keys(DEMO_EMAILS).find(k => key.includes(k) || k.includes(key))
        const emails = match ? DEMO_EMAILS[match].emails : []
        data = { domain: match ? DEMO_EMAILS[match].org : '', pattern: match ? DEMO_EMAILS[match].pattern : '', used: { finder: 0, verify: 0 },
          people: emails.map(e => ({ name: e.first_name + ' ' + e.last_name, title: e.position || '', email: e.value, confidence: e.confidence, verification: e.confidence >= 90 ? 'high-confidence' : 'unknown', source: 'Hunter' })) }
      } else {
        const domain = String(account.website || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
        const people = (account.contacts || []).filter(c => !c.email).map(c => ({ name: c.name, title: c.title, linkedin: c.linkedin }))
        data = await findDecisionMakers(account.name, domain, people, true)
      }
      const merged = mergeContacts(account.contacts || [], data.people || [])
      if (merged.added || merged.updated) await save({ contacts: merged.contacts, ...(data.domain && !account.website ? { website: 'https://' + data.domain } : {}) })
      setResult({ ...data, added: merged.added, updated: merged.updated })
      showToast(merged.added || merged.updated ? `${merged.added} new contact${merged.added === 1 ? '' : 's'}, ${merged.updated} updated` : 'No new decision-makers found', merged.added || merged.updated ? 'success' : 'error')
    } catch (e) {
      showToast(e.message, 'error')
    }
    setLoading(false)
  }

  return (
    <>
      <button className="btn btn-secondary btn-sm" onClick={run} disabled={loading} title="Finds decision-makers on LinkedIn, gets their emails from Hunter and verifies them. Uses a few Hunter credits.">
        {loading ? <><Spinner dark /> Finding…</> : '✨ Find decision-makers'}
      </button>
      {result && (
        <Modal title={'Decision-makers' + (result.domain ? ' · ' + result.domain : '')} onClose={() => setResult(null)}
          footer={<button className="btn btn-primary" onClick={() => setResult(null)}>Done</button>}>
          {result.pattern && <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>Email pattern: {result.pattern}@{result.domain}</div>}
          {(result.people || []).length === 0 && <div style={{ fontSize: 13, color: '#9ca3af' }}>Nobody found. Add the company website (Edit) and try again.</div>}
          {(result.people || []).map((p, i) => {
            const st = STATUS_LABEL[p.verification] || null
            return (
              <div key={i} style={{ padding: '8px 0', borderTop: i ? '0.5px solid #f3f3f3' : 'none', fontSize: 13 }}>
                <div style={{ fontWeight: 600 }}>{p.name} <span style={{ fontWeight: 400, color: '#6b7280' }}>{p.title}</span></div>
                {p.email ? <div style={{ color: '#185FA5' }}>{p.email} {st && <span style={{ color: st.color, marginLeft: 6, fontSize: 12 }}>{st.text}</span>}</div>
                  : <div style={{ color: '#9ca3af', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>No email found
                      {result.providers?.lusha && <button className="btn btn-secondary btn-sm" style={{ fontSize: 11 }} disabled={mobileBusy === p.name + ':e'} onClick={() => getEmail(p)} title="Tries Lusha for this person's work email (about 2 Lusha credits)">{mobileBusy === p.name + ':e' ? 'Looking up…' : '✉ Try Lusha'}</button>}
                    </div>}
                {p.phone
                  ? <div style={{ color: '#0F6E56' }}>📞 <a href={'tel:' + p.phone} style={{ color: '#0F6E56' }}>{p.phone}</a>{p.phoneType ? <span style={{ color: '#9ca3af', fontSize: 11 }}> · {p.phoneType}</span> : null}</div>
                  : result.providers?.lusha && <button className="btn btn-secondary btn-sm" style={{ fontSize: 11, marginTop: 4 }} disabled={mobileBusy === p.name} onClick={() => getMobile(p)} title="Looks up this person's mobile with Lusha (uses about 7 Lusha credits)">{mobileBusy === p.name ? 'Looking up…' : '📞 Get mobile'}</button>}
              </div>
            )
          })}
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 8 }}>Added {result.added}, updated {result.updated}{result.used ? ` · ${result.used.cached ? 'reused saved results · ' : ''}${result.used.patternGuesses ? result.used.patternGuesses + ' from the email pattern (free) · ' : ''}paid lookups: ${(result.used.domainSearch || 0) + (result.used.finder || 0) + (result.used.prospeo || 0)}, checks: ${result.used.verify || 0}` : ''}{result.credits && typeof result.credits.hunter === 'number' ? ` · Hunter credits left: ${result.credits.hunter}` : ''}</div>
        </Modal>
      )}
    </>
  )
}
