// Profile → Product knowledge: upload brochures, spec sheets and price lists so the assistant can
// answer product questions from your own documents.
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../../lib/context'
import { listProductDocs, addProductDoc, deleteProductDoc } from '../../lib/chat'
import { isDemoUser } from '../../lib/demo'
import Spinner from '../ui/Spinner'

export default function ProductKnowledgeCard() {
  const { user, showToast } = useApp()
  const [docs, setDocs] = useState([])
  const [busy, setBusy] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [paste, setPaste] = useState({ title: '', text: '' })
  const fileRef = useRef(null)
  const demo = isDemoUser(user)

  const refresh = () => listProductDocs().then(setDocs).catch(() => {})
  useEffect(() => { if (!demo) refresh() }, [])

  const onFiles = async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    for (const f of files) {
      try {
        let text = ''
        if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
          const { pdfToText } = await import('../../lib/pdftext')
          text = await pdfToText(f, (i, n) => setBusy(`Reading ${f.name} — page ${i} of ${n}`))
        } else if (/\.(txt|md|csv)$/i.test(f.name) || f.type.startsWith('text/')) {
          setBusy('Reading ' + f.name); text = await f.text()
        } else { showToast(f.name + ': use PDF or text files (for Word, save as PDF first)', 'error'); continue }
        setBusy('Saving ' + f.name)
        const r = await addProductDoc(f.name.replace(/\.[^.]+$/, ''), text)
        showToast(`${f.name} added (${r.chunks} sections)`, 'success')
      } catch (err) { showToast(f.name + ': ' + err.message, 'error') }
    }
    setBusy(''); refresh()
  }

  const savePaste = async () => {
    if (!paste.title.trim() || paste.text.trim().length < 20) return showToast('Add a title and some text', 'error')
    setBusy('Saving')
    try { await addProductDoc(paste.title.trim(), paste.text); setPaste({ title: '', text: '' }); setPasteOpen(false); showToast('Added', 'success') } catch (e) { showToast(e.message, 'error') }
    setBusy(''); refresh()
  }

  const remove = async (d) => {
    if (!window.confirm('Remove ' + d.title + '?')) return
    await deleteProductDoc(d.id).catch(() => {}); refresh()
  }

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="card-title">📚 Product knowledge</div>
      <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 10, lineHeight: 1.5 }}>
        Upload your brochures, spec sheets and price lists. Then ask the assistant things like "Which tray sealer does 40 packs a minute?" or "Compare our VFFS with Ulma" — it answers from these documents and tells you which one it used. Private to your account.
      </div>
      {demo ? <div style={{ fontSize: 12, color: '#9ca3af' }}>Not available in the demo account.</div> : (
        <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => fileRef.current?.click()}>+ Upload PDF or text</button>
            <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => setPasteOpen(v => !v)}>Paste text</button>
            <input ref={fileRef} type="file" multiple accept=".pdf,.txt,.md,.csv,application/pdf,text/*" style={{ display: 'none' }} onChange={onFiles} />
          </div>
          {busy && <div style={{ fontSize: 12, color: '#6b7280', display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}><Spinner dark /> {busy}</div>}
          {pasteOpen && (
            <div style={{ marginBottom: 10 }}>
              <input className="form-input" style={{ marginBottom: 6 }} placeholder="Title, e.g. TS-400 tray sealer specs" value={paste.title} onChange={e => setPaste(p => ({ ...p, title: e.target.value }))} />
              <textarea className="form-input" rows={5} placeholder="Paste product details, specs, price list…" value={paste.text} onChange={e => setPaste(p => ({ ...p, text: e.target.value }))} />
              <button className="btn btn-primary btn-sm" style={{ marginTop: 6 }} onClick={savePaste} disabled={!!busy}>Save</button>
            </div>
          )}
          {docs.length === 0 && !busy && <div style={{ fontSize: 12, color: '#9ca3af' }}>No documents yet.</div>}
          {docs.map(d => (
            <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '0.5px solid #f3f3f3', fontSize: 13 }}>
              <span>📄</span><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.title}</span>
              <span style={{ fontSize: 11, color: '#9ca3af' }}>{Math.round((d.chars || 0) / 1000)}k chars</span>
              <button className="btn btn-secondary btn-sm" style={{ fontSize: 10, padding: '2px 7px' }} onClick={() => remove(d)}>Remove</button>
            </div>
          ))}
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>Scanned PDFs (pictures of pages) have no readable text — use the original PDF or paste the text.</div>
        </>
      )}
    </div>
  )
}
