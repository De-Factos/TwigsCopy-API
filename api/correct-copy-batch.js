async function parseBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); }
    });
  });
}

function withCORS(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
}
function localRewrite({ role, text = '' }) {
  let s = (text || '').trim().replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1');
  if (role === 'title') {
    s = s.replace(/\b(please|kindly)\b/gi,'').replace(/\b(your|the)\b\s+/gi,'').replace(/\bnow\b/gi,'').trim();
  } else if (s) {
    s = s.charAt(0).toUpperCase()+s.slice(1);
    if (!/[.!?]$/.test(s)) s += '.';
  }
  return s || text || '';
}

async function callOpenAI(texts) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return texts.map(t => localRewrite({ role: t.role, text: t.text }));

  // Sequential (simple & safe). Can increase later.
  const out = [];
  for (const t of texts) {
    const prompt = `Rewrite UI text.

Role: ${t.role||'title'}
Length: ${t.lenMode||'Crisp'}
Tone: ${t.tone||'Professional'}
Context title: ${t.titleText||''}

Original:
${t.text}

Rules:
- Plain language, active voice, present tense.
- Labels are noun phrases; buttons use verbs.
- Helper covers one idea; tooltips are brief.
- Keep meaning; avoid marketing fluff.
- Use sentence case.

Return only the rewritten text.`;

    try {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          messages: [
            { role: 'system', content: 'You are a senior UX writer following Carbon-like UI copy patterns.' },
            { role: 'user', content: prompt }
          ]
        })
      });
      if (!resp.ok) { out.push(localRewrite({ role: t.role, text: t.text })); continue; }
      const data = await resp.json();
      out.push(data?.choices?.[0]?.message?.content?.trim() || localRewrite({ role: t.role, text: t.text }));
    } catch {
      out.push(localRewrite({ role: t.role, text: t.text }));
    }
  }
  return out;
}

export default async function handler(req, res) {
  withCORS(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  const body = await parseBody(req);
  const frames = Array.isArray(body?.frames) ? body.frames : null;
  if (!frames || frames.length === 0) { res.status(400).json({ error: 'frames[] required' }); return; }
  if (frames.length > 50) { res.status(413).json({ error: 'Too many frames (max 50)' }); return; }

  const items = frames.map((f, i) => ({
    id: f?.id ?? `row-${i+1}`,
    role: f?.role ?? 'title',
    text: f?.text ?? f?.original ?? f?.content ?? f?.value ?? '',
    lenMode: f?.lenMode ?? 'Crisp',
    tone: f?.tone ?? 'Professional',
    titleText: f?.titleText ?? ''
  }));

  const results = await callOpenAI(items);
  const out = items.map((it, idx) => ({
    id: it.id,
    originalText: it.text,
    correctedText: results[idx],
    suggested: results[idx]       // alias for future clients
  }));

  res.status(200).json({
    results: out,
    frames: out,                   // alias
    count: out.length,
    timestamp: new Date().toISOString()
  });
}
