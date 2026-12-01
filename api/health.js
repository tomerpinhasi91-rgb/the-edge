const https = require('https');

function call(path, method, headers, bodyStr) {
  return new Promise((resolve) => {
    const h = { ...headers };
    if (bodyStr) h['Content-Length'] = Buffer.byteLength(bodyStr);
    const req = https.request({ hostname: 'api.anthropic.com', path, method, headers: h }, (r) => {
      let raw = '';
      r.on('data', c => raw += c);
      r.on('end', () => resolve({ status: r.statusCode, body: raw.slice(0, 400) }));
    });
    req.on('error', e => resolve({ status: 0, body: e.message }));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

module.exports = async function handler(req, res) {
  const key = process.env.ANTHROPIC_API_KEY || '';
  const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' };
  const out = {
    keyPresent: !!key,
    keyLength: key.length,
    keyStart: key.slice(0, 7),
    keyHasWhitespace: key !== key.trim() || /\s/.test(key),
  };
  out.listModels = await call('/v1/models', 'GET', headers);
  const models = ['claude-sonnet-5-5', 'claude-sonnet-4-5', 'claude-haiku-4-5'];
  out.tests = {};
  for (const m of models) {
    out.tests[m] = await call('/v1/messages', 'POST', headers, JSON.stringify({ model: m, max_tokens: 5, messages: [{ role: 'user', content: 'Say OK' }] }));
  }
  res.setHeader('Content-Type', 'application/json');
  res.status(200).send(JSON.stringify(out, null, 2));
};
