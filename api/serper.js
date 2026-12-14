const https = require('https');

function httpsPost(url, headers, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const urlObj = new URL(url);
    const options = {
      hostname: urlObj.hostname,
      path: urlObj.pathname,
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(data) }
    };
    const req = https.request(options, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try { resolve({ ok: res.statusCode < 400, status: res.statusCode, data: JSON.parse(raw) }); }
        catch(e) { resolve({ ok: false, status: res.statusCode, data: { error: raw } }); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  res.setHeader('Access-Control-Allow-Origin', '*');

  const API_KEY = process.env.SERPER_API_KEY;
  const { tavilySearch } = require('./_shared');
  // Serper out of credits / not set: answer the same search from Tavily (same result shape)
  const fallback = async (q, opts, why) => {
    const [organic, news] = await Promise.all([
      tavilySearch(q, { num: opts.num || 8 }),
      opts.webOnly ? Promise.resolve([]) : tavilySearch(q, { topic: 'news', tbs: 'qdr:m6', num: 5 }),
    ]);
    if (!organic.length && !news.length && why) return res.status(502).json({ error: why });
    return res.status(200).json({ organic, news, knowledgeGraph: null, answerBox: null, peopleAlsoAsk: [], via: 'tavily' });
  };
  if (!API_KEY) { if (req.body && req.body.type !== 'maps' && req.body.query) return fallback(req.body.query, req.body, 'SERPER_API_KEY not configured'); return res.status(500).json({ error: 'SERPER_API_KEY not configured' }); }

  const { query, num, gl, hl, dateRestrict, type, webOnly } = req.body || {};
  if (!query) return res.status(400).json({ error: 'query required' });

  const headers = { 'Content-Type': 'application/json', 'X-API-KEY': API_KEY };

  // Maps search — returns real businesses with addresses, ratings, websites
  if (type === 'maps') {
    try {
      const mapsRes = await httpsPost('https://google.serper.dev/maps', headers, {
        q: query, gl: gl || 'au', hl: hl || 'en', num: num || 10
      });
      if (!mapsRes.ok) return res.status(mapsRes.status).json({ error: 'Google Maps search unavailable (' + (mapsRes.data?.message || 'Serper ' + mapsRes.status) + ') — top up Serper credits' });
      return res.status(200).json({ places: mapsRes.data.places || [] });
    } catch(err) {
      console.error('Serper maps error:', err);
      return res.status(500).json({ error: err.message });
    }
  }

  // Web search: no date restriction — company profiles, products, history are all relevant
  // News only: restrict to past 6 months so signals stay fresh
  const searchBody = { q: query, gl: gl || 'au', hl: hl || 'en', num: num || 8 };
  const newsBody   = { q: query, gl: 'au', hl: 'en', num: 5, tbs: 'qdr:m6' };

  try {
    // webOnly: prospect finding only needs web results — skipping news halves the credits used
    const [searchRes, newsRes] = await Promise.all([
      httpsPost('https://google.serper.dev/search', headers, searchBody),
      webOnly ? Promise.resolve({ ok: true, data: { news: [] } }) : httpsPost('https://google.serper.dev/news', headers, newsBody)
    ]);

    if (!searchRes.ok) return fallback(query, { num, webOnly }, searchRes.data?.message || 'Serper error');

    return res.status(200).json({
      organic:        searchRes.data.organic        || [],
      knowledgeGraph: searchRes.data.knowledgeGraph || null,
      answerBox:      searchRes.data.answerBox      || null,
      news:           newsRes.ok ? (newsRes.data.news || []) : [],
      peopleAlsoAsk:  searchRes.data.peopleAlsoAsk  || []
    });
  } catch(err) {
    console.error('Serper proxy error:', err);
    return res.status(500).json({ error: err.message });
  }
};
