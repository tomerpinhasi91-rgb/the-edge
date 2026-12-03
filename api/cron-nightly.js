// Nightly sweep — runs on the server every night via Vercel Cron (see vercel.json), so it works
// even when nobody has the app open.
//   • Re-sweeps each user's open deals and top leads for new signals and saves them to Supabase
//   • Runs a buying-trigger scan of each user's territory (needs a saved Profile)
//   • Emails a morning briefing to users who switched it on in Profile
// Can also be started by an admin from Admin → Diagnostics → "Run nightly sweep now".
const { requireAdmin, isCron } = require('./_auth')
const { serper, claude, parseJSON, sbGet, sbPatch, sbAdminUsers, sbUpdateUserMeta, sendEmail, pool, todayAU, uid } = require('./_shared')
const { runTriggerScan, accountSweepQuery } = require('./_triggers')

const APP_URL = process.env.APP_URL || 'https://the-edge-b2b.vercel.app'
const PER_USER = parseInt(process.env.NIGHTLY_PER_USER || '6', 10)
const BUDGET_MS = parseInt(process.env.NIGHTLY_BUDGET_SECONDS || '48', 10) * 1000

const isDuplicate = (title, existing) => {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(w => w.length > 3)
  const words = new Set(norm(title))
  if (!words.size) return true
  return existing.some(t => { const tw = norm(t); if (!tw.length) return false; return tw.filter(w => words.has(w)).length / Math.min(words.size, tw.length) >= 0.5 })
}

async function sweepAccount(row, today) {
  const acc = row.data || {}
  const news = await serper(accountSweepQuery(acc), { kind: 'news', num: 6, tbs: 'qdr:w' })
  if (!news.length) return { id: row.id, added: [] }
  const existing = (acc.signals || []).map(s => s.title)
  const context = news.slice(0, 5).map(n => `[${n.date || 'recent'}] ${n.title}: ${(n.snippet || '').slice(0, 220)} (url:${n.link})`).join('\n')
  const system = `B2B sales analyst doing a nightly signal check on one company. Return ONLY a JSON array, no markdown:
[{"priority":"urgent"|"watch"|"intel"|"grant","title":"one line","body":"2 sentences with specific facts","action":"one next step","source_url":"url from the data or empty string"}]
Rules: max 2 items. Only news that is clearly about ${acc.name}${acc.location ? ' (' + acc.location + ')' : ''} — skip other companies with similar names.
Only genuinely NEW developments — skip anything matching these known signals: ${existing.slice(-10).join(' | ') || 'none'}.
If nothing new and relevant, return [].`
  const raw = await claude(system, 'Search data:\n' + context, { maxTokens: 1200 })
  const parsed = parseJSON(raw, true) || []
  const fresh = parsed.filter(s => s && s.title && !isDuplicate(s.title, existing)).slice(0, 2)
  if (!fresh.length) return { id: row.id, added: [] }
  const stamped = fresh.map(s => ({ ...s, id: uid(), date: today, source: 'Nightly sweep', _overnight: today }))
  const data = { ...acc, signals: [...(acc.signals || []), ...stamped] }
  const r = await sbPatch('/rest/v1/accounts?id=eq.' + row.id, { data, updated_at: new Date().toISOString() })
  return { id: row.id, name: acc.name, type: acc._type, accountId: acc.id, added: r.ok ? stamped : [], error: r.ok ? null : 'save failed ' + r.status }
}

const COLORS = { urgent: '#A32D2D', watch: '#BA7517', intel: '#185FA5', grant: '#0F6E56' }
const esc = (s) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function briefingHtml(name, signalGroups, triggers) {
  const sig = signalGroups.map(g => `
    <div style="margin:0 0 14px">
      <div style="font-weight:700;font-size:14px;color:#1f2937">${esc(g.name)} <span style="font-weight:400;color:#9ca3af;font-size:12px">${g.type === 'lead' ? 'Lead' : 'Deal'}</span></div>
      ${g.added.map(s => `<div style="border-left:3px solid ${COLORS[s.priority] || '#9ca3af'};padding:6px 10px;margin-top:6px;background:#fff">
        <div style="font-size:13px;font-weight:600;color:${COLORS[s.priority] || '#374151'}">${esc(s.title)}</div>
        <div style="font-size:12px;color:#374151;margin:3px 0">${esc(s.body)}</div>
        <div style="font-size:12px;color:#0F6E56;font-weight:600">→ ${esc(s.action)}</div>
        ${s.source_url ? `<a href="${esc(s.source_url)}" style="font-size:11px;color:#185FA5">Source</a>` : ''}
      </div>`).join('')}
    </div>`).join('')
  const trg = triggers.map(t => `
    <div style="padding:8px 10px;margin-top:6px;background:#fff;border:1px solid #e5e5e5;border-radius:8px">
      <div style="font-size:11px;color:#BA7517;font-weight:700;text-transform:uppercase">${esc(t.trigger_label)}</div>
      <div style="font-size:13px;font-weight:700;color:#1f2937">${esc(t.company)} — ${esc(t.title)}</div>
      <div style="font-size:12px;color:#374151;margin:3px 0">${esc(t.why_it_matters || t.body)}</div>
      <div style="font-size:12px;color:#0F6E56;font-weight:600">→ ${esc(t.action)}</div>
      ${t.source_url ? `<a href="${esc(t.source_url)}" style="font-size:11px;color:#185FA5">Source</a>` : ''}
    </div>`).join('')
  const total = signalGroups.reduce((n, g) => n + g.added.length, 0)
  return `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:600px;padding:20px;background:#f6f7f6;border-radius:12px">
    <div style="font-size:20px;font-weight:800;color:#0F6E56">Good morning${name ? ', ' + esc(name) : ''} ☀️</div>
    <div style="font-size:13px;color:#6b7280;margin:2px 0 16px">${total} new signal${total === 1 ? '' : 's'} on your accounts${triggers.length ? ' · ' + triggers.length + ' new buying trigger' + (triggers.length === 1 ? '' : 's') + ' in your territory' : ''}</div>
    ${sig ? `<div style="font-size:12px;font-weight:700;color:#6b7280;text-transform:uppercase;margin-bottom:6px">Your accounts</div>${sig}` : ''}
    ${trg ? `<div style="font-size:12px;font-weight:700;color:#6b7280;text-transform:uppercase;margin:16px 0 0">⚡ New companies showing buying triggers</div>${trg}` : ''}
    <div style="margin-top:18px"><a href="${APP_URL}" style="background:#0F6E56;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600">Open the edge →</a></div>
    <div style="margin-top:12px;font-size:11px;color:#9ca3af">Turn this email off in the edge → Profile → Morning briefing email.</div>
  </div>`
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()

  // Vercel Cron (GET with CRON_SECRET) or a signed-in admin (manual run)
  if (!isCron(req)) { if (!(await requireAdmin(req, res))) return }
  if (!process.env.SUPABASE_SERVICE_KEY) return res.status(500).json({ error: 'SUPABASE_SERVICE_KEY not configured' })

  const started = Date.now()
  const deadline = started + BUDGET_MS
  const today = todayAU()

  try {
    const [rowsRes, users] = await Promise.all([
      sbGet('/rest/v1/accounts?select=id,user_id,data,updated_at&order=updated_at.desc&limit=5000'),
      sbAdminUsers()
    ])
    const rows = (rowsRes.ok && Array.isArray(rowsRes.data)) ? rowsRes.data : []
    const userById = Object.fromEntries(users.map(u => [u.id, u]))

    // Pick what to sweep per user: open deals first, then the highest-scored leads
    const byUser = {}
    for (const r of rows) {
      const d = r.data || {}
      if (!d.name || ['won', 'lost'].includes(d.stage)) continue
      if (d.signals && d.signals.some(s => s._overnight === today && s.source === 'Nightly sweep')) continue // already done today
      ;(byUser[r.user_id] = byUser[r.user_id] || []).push(r)
    }
    const sweepRows = []
    for (const uidKey of Object.keys(byUser)) {
      const list = byUser[uidKey]
      const deals = list.filter(r => (r.data._type || 'account') === 'account')
      const leads = list.filter(r => r.data._type === 'lead').sort((a, b) => (b.data.score || 0) - (a.data.score || 0))
      sweepRows.push(...[...deals, ...leads].slice(0, PER_USER))
    }

    // Trigger scans for users with a saved profile
    const triggerUsers = users.filter(u => u.user_metadata && u.user_metadata.te_profile && u.user_metadata.te_profile.triggerWatch !== false)

    const tasks = [
      ...triggerUsers.map(u => ({ kind: 'trigger', user: u })),
      ...sweepRows.map(r => ({ kind: 'sweep', row: r })),
    ]

    const results = await pool(tasks, 6, async (t) => {
      if (t.kind === 'sweep') return { ...(await sweepAccount(t.row, today)), userId: t.row.user_id, kind: 'sweep' }
      const meta = t.user.user_metadata || {}
      const exclude = (byUser[t.user.id] || []).map(r => r.data.name)
      const scan = await runTriggerScan(meta.te_profile, { exclude })
      const stored = { date: today, items: scan.items }
      await sbUpdateUserMeta(t.user.id, { ...meta, te_triggers: stored })
      return { kind: 'trigger', userId: t.user.id, items: scan.items }
    }, deadline)

    // Group and email
    const perUser = {}
    results.forEach((r, i) => {
      if (!r || r.error && !r.kind) return
      const userId = r.userId || (tasks[i].row && tasks[i].row.user_id) || (tasks[i].user && tasks[i].user.id)
      const p = (perUser[userId] = perUser[userId] || { signals: [], triggers: [] })
      if (r.kind === 'sweep' && r.added && r.added.length) p.signals.push(r)
      if (r.kind === 'trigger') p.triggers = r.items || []
    })

    const emails = []
    for (const [userId, p] of Object.entries(perUser)) {
      const u = userById[userId]
      const prof = (u && u.user_metadata && u.user_metadata.te_profile) || {}
      if (!u || !u.email || !prof.briefingEmail) continue
      if (!p.signals.length && !p.triggers.length) continue
      const total = p.signals.reduce((n, g) => n + g.added.length, 0)
      const subject = `☀️ ${total} new signal${total === 1 ? '' : 's'}${p.triggers.length ? ' + ' + p.triggers.length + ' buying triggers' : ''} — your morning briefing`
      const sent = await sendEmail(u.email, subject, briefingHtml(prof.firstName, p.signals, p.triggers))
      emails.push({ to: u.email, ok: sent.ok, error: sent.error || sent.skipped || null })
    }

    const summary = {
      date: today,
      seconds: Math.round((Date.now() - started) / 1000),
      accountsSwept: results.filter(r => r && r.kind === 'sweep').length,
      accountsPlanned: sweepRows.length,
      newSignals: results.filter(r => r && r.kind === 'sweep').reduce((n, r) => n + (r.added ? r.added.length : 0), 0),
      triggerScans: results.filter(r => r && r.kind === 'trigger').length,
      ranOutOfTime: results.filter(r => r === undefined).length,
      emails,
    }
    console.log('Nightly sweep:', JSON.stringify(summary))
    return res.status(200).json(summary)
  } catch (e) {
    console.error('Nightly sweep error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
