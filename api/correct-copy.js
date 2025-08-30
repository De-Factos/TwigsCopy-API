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

async function callOpenAI({ role, text, lenMode, tone, titleText }) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return localRewrite({ role, text });

  const prompt = `Rewrite UI text.

Role: ${role||'title'}
Length: ${lenMode||'Crisp'}
Tone: ${tone||'Professional'}
Context title: ${titleText||''}

Original:
${text}

Rules:
- Plain language, active voice, present tense.
- Labels are noun phrases; buttons use verbs.
- Helper covers one idea; tooltips are brief.
- Keep meaning; avoid marketing fluff.
- Use sentence case.

Return only the rewritten text.`;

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
  if (!resp.ok) return localRewrite({ role, text });
  const data = await resp.json();
  const out = data?.choices?.[0]?.message?.content?.trim();
  return out || localRewrite({ role, text });
}

export default async function handler(req, res) {
  withCORS(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  const body = await parseBody(req);
  const id = body.id ?? 'row-1';
  const role = body.role ?? 'title';
  const text = body.text ?? body.original ?? body.content ?? body.value ?? '';
  const lenMode = body.lenMode ?? 'Crisp';
  const tone = body.tone ?? 'Professional';
  const titleText = body.titleText ?? '';

  if (!text || !text.trim()) { res.status(400).json({ error: 'Text is required' }); return; }

  try {
    const suggested = await callOpenAI({ role, text, lenMode, tone, titleText });
    res.status(200).json({
      id,
      suggested,
      originalText: text,
      correctedText: suggested,   // alias for your existing client
      timestamp: new Date().toISOString()
    });
  } catch (e) {
    res.status(200).json({
      id,
      suggested: localRewrite({ role, text }),
      originalText: text,
      correctedText: localRewrite({ role, text }),
      timestamp: new Date().toISOString(),
      note: 'Fallback local rewrite'
    });
  }
}
