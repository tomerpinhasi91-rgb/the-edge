// Small "✉ Get email" / "📞 Get mobile" buttons for one contact. Each click looks up only that person,
// so credits are spent only when you ask. Results are saved straight onto the contact.
import { useEffect, useState } from 'react'
import { findEmailFor, findMobiles, contactProviders } from '../../lib/ai'
import { STATUS_LABEL } from './ContactWaterfall'

const domainOf = (acc) => String((acc && acc.website) || '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]

export const useProviders = () => {
  const [p, setP] = useState({})
  useEffect(() => { let on = true; contactProviders().then(v => on && setP(v || {})); return () => { on = false } }, [])
  return p
}

// onFound(updates) merges into the contact, e.g. { email, emailConfidence, emailStatus } or { phone }
export default function ContactLookup({ account, contact, onFound, showToast, providers, size = 10 }) {
  const [busy, setBusy] = useState('')
  const domain = domainOf(account)
  const needName = !(String(contact.name || '').trim().split(/\s+/).length >= 2)

  const getEmail = async () => {
    if (!domain) return showToast("Add the company's website first (Edit), so we know their email domain", 'error')
    setBusy('email')
    try {
      const r = await findEmailFor(domain, { name: contact.name, title: contact.title })
      const p = (r.people || [])[0] || {}
      if (!p.email) showToast('No email found for ' + contact.name, 'error')
      else {
        await onFound({ email: p.email, emailConfidence: p.confidence || 0, emailStatus: p.verification || '', ...(p.phone && !contact.phone ? { phone: p.phone } : {}) })
        const st = STATUS_LABEL[p.verification]
        showToast(contact.name + ': ' + p.email + (st ? ' · ' + st.text : ''), 'success')
      }
    } catch (e) { showToast(e.message, 'error') }
    setBusy('')
  }

  const getMobile = async () => {
    if (!domain) return showToast("Add the company's website first (Edit), so Lusha knows which company", 'error')
    setBusy('phone')
    try {
      const r = await findMobiles(domain, [{ name: contact.name, title: contact.title, email: contact.email }])
      const p = (r.people || [])[0] || {}
      if (!p.phone) showToast('No mobile found for ' + contact.name, 'error')
      else { await onFound({ phone: p.phone, ...(p.email && !contact.email ? { email: p.email } : {}) }); showToast(contact.name + ': ' + p.phone, 'success') }
    } catch (e) { showToast(e.message, 'error') }
    setBusy('')
  }

  if (needName) return null
  const btn = { fontSize: size, padding: '2px 8px' }
  return (
    <>
      {!contact.email && (providers.hunter || providers.lusha) && (
        <button className="btn btn-secondary btn-sm" style={btn} onClick={getEmail} disabled={!!busy} title="Finds and verifies this person's work email (Hunter, then Lusha)">{busy === 'email' ? 'Finding…' : '✉ Get email'}</button>
      )}
      {!contact.phone && providers.lusha && (
        <button className="btn btn-secondary btn-sm" style={btn} onClick={getMobile} disabled={!!busy} title="Looks up this person's mobile with Lusha (about 7 Lusha credits)">{busy === 'phone' ? 'Looking up…' : '📞 Get mobile'}</button>
      )}
    </>
  )
}
