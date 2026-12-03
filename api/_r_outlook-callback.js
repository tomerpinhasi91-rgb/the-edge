// Microsoft redirects here after the user signs in. We swap the one-time code for tokens,
// store them privately (integrations table) and send the user back to the app.
const { verifyState, integrationsPut } = require('./_shared')
const ol = require('./_outlook')

module.exports = async function handler(req, res) {
  const back = (status, msg) => {
    const url = ol.APP_URL + '/?outlook=' + status + (msg ? '&msg=' + encodeURIComponent(msg.slice(0, 160)) : '')
    res.writeHead(302, { Location: url }); res.end()
  }
  const { code, state, error, error_description } = req.query || {}
  if (error) return back('error', error_description || error)
  const st = verifyState(state)
  if (!st || !st.u) return back('error', 'Sign-in link expired — try Connect again')
  if (!code) return back('error', 'No code from Microsoft')
  try {
    const t = await ol.exchangeCode(code)
    let email = ''
    try { const me = await ol.graph(t.access_token, 'GET', '/me?$select=mail,userPrincipalName'); email = me.mail || me.userPrincipalName || '' } catch (e) {}
    const r = await integrationsPut(st.u, 'outlook', '', {
      refresh_token: t.refresh_token, access_token: t.access_token,
      expires_at: Date.now() + (t.expires_in || 3600) * 1000, email, connected_at: new Date().toISOString()
    })
    if (!r.ok) return back('error', 'Could not save the connection — has supabase-integrations.sql been run?')
    return back('connected')
  } catch (e) {
    return back('error', e.message)
  }
}
