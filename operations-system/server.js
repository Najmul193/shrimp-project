// Sundarban Blue Seafoods operations system: web server and AI endpoints.
const http = require('http');
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const { matchStatedTotal } = require('./rules');

const PORT = process.env.PORT || 3000;
const MODEL = 'claude-opus-5-5';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const LOCAL_MODEL = process.env.LOCAL_MODEL || 'qwen3:8b';
let client = null;
try { client = new Anthropic(); } catch { client = null; } // no credentials: rule-based fallback below

async function askClaude(system, user, maxTokens = 2000) {
  if (!client) throw new Error('no credentials');
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') throw new Error('refused');
  return res.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
}

// Local model on this Mac through Ollama. json=true asks Ollama for a JSON-only reply.
async function askOllama(system, user, json = false) {
  const r = await fetch(OLLAMA_URL + '/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: LOCAL_MODEL, stream: false, think: false, ...(json ? { format: 'json' } : {}),
      options: { temperature: 0.2, num_ctx: 8192 },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error('local model returned ' + r.status);
  const out = (await r.json()).message?.content?.trim();
  if (!out) throw new Error('local model gave no answer');
  return out;
}

const ASK_SYSTEM = 'You are the operations assistant of Sundarban Blue Seafoods Ltd., a shrimp processor and exporter in Khulna, Bangladesh. Answer the Managing Director in short, plain sentences or a short bullet list, using ONLY the JSON data given. Always name the order, lot, room, vendor or approval IDs you refer to, with figures and units. If the data does not answer the question, say so. Do not invent data.';

const PO_SYSTEM = `You read purchase-order emails sent to a Bangladeshi shrimp exporter and return ONLY a JSON object, no prose:
{"buyer": string, "country": string, "buyerPo": string, "species": string, "form": "HLSO"|"HOSO"|"PD"|"PUD"|"PDTO"|"Other",
 "freezing": "Block"|"IQF"|"Semi-IQF"|"Unknown", "glazePct": number|null, "branding": string,
 "lines": [{"grade": string, "kg": number}], "lots": [{"lot": number, "kg": number, "shipBy": "YYYY-MM-DD"|null}],
 "destinationPort": string|null, "priceNotes": string|null, "missing": [string]}
Convert tonnes to kg. If grades are not split, divide the total equally. List anything a sales executive must still ask the buyer in "missing".`;

// shortcut: regex parser used only when Claude is unavailable; good enough for demo emails, not real ones.
function fallbackParse(email) {
  const t = email.replace(/\s+/g, ' ');
  const tonnes = parseFloat((t.match(/(\d+(?:\.\d+)?)\s*(?:tonnes|tons|t|mt)\b/i) || [])[1] || 0);
  const grades = [...new Set((t.match(/\b\d{1,2}\/\d{1,2}\b/g) || []))];
  const lotsN = parseInt((t.match(/(\d+|two|three)\s+(?:lots|shipments)/i) || [])[1]?.replace(/two/i, '2').replace(/three/i, '3') || 1, 10);
  const kg = tonnes * 1000;
  const g = grades.length ? grades : ['16/20', '21/25', '26/30'];
  const form = (t.match(/\b(HLSO|HOSO|PDTO|PUD|PD)\b/i) || [])[1] || (/headless shell-on/i.test(t) ? 'HLSO' : 'Other');
  return {
    buyer: (t.match(/(?:from|regards,?)\s+([A-Z][\w&.\- ]{2,40}?(?:BV|NV|Ltd|GmbH|SA|Inc|Co\.?))/) || [])[1] || 'Unknown buyer',
    country: (t.match(/\b(Belgium|Netherlands|Germany|Japan|USA|United States|France|UK)\b/i) || [])[1] || '',
    buyerPo: (t.match(/\bPO[\s#:-]*([A-Z0-9-]{3,})/i) || [])[1] || '',
    species: /black tiger|monodon/i.test(t) ? 'Black Tiger (P. monodon)' : 'Shrimp',
    form: form.toUpperCase(),
    freezing: /block/i.test(t) ? 'Block' : /IQF/i.test(t) ? 'IQF' : 'Unknown',
    glazePct: parseFloat((t.match(/(\d{1,2})\s*%\s*glaze/i) || [])[1]) || null,
    branding: /own brand|branded|their brand|our brand/i.test(t) ? "Buyer's own branded cartons" : 'Not stated',
    lines: g.map(gr => ({ grade: gr, kg: Math.round(kg / g.length) })),
    lots: Array.from({ length: lotsN }, (_, i) => ({ lot: i + 1, kg: Math.round(kg / lotsN), shipBy: null })),
    destinationPort: (t.match(/\b(Antwerp|Rotterdam|Hamburg|Tokyo|Yokohama|New York|Los Angeles)\b/i) || [])[1] || null,
    priceNotes: null,
    missing: ['Price per grade', 'Exact ship-by dates', 'Glaze %', 'Payment terms'].filter(m => !t.toLowerCase().includes(m.split(' ')[0].toLowerCase())),
  };
}

function fallbackAnswer(q, s) {
  const atRisk = (s.orders || []).filter(o => o.risk);
  const hot = (s.rooms || []).filter(r => r.tempStatus !== 'Normal');
  const rejected = (s.lots || []).filter(l => l.status === 'Rejected');
  return `Summary from system rules:\n- Orders at risk: ${atRisk.map(o => o.id).join(', ') || 'none'}\n- Cold rooms out of limits: ${hot.map(r => `${r.id} (${r.lastTemp}°C)`).join(', ') || 'none'}\n- Rejected lots: ${rejected.map(l => `${l.id} from ${l.vendor}`).join(', ') || 'none'}`;
}

const fallbackLabel = () => 'System rules (AI service unavailable)';

function json(res, code, body) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); }
function readBody(req) {
  return new Promise((ok, bad) => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch (e) { bad(e); } }); });
}

const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/rules.js': 'rules.js' };

http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && STATIC[req.url]) {
      const f = STATIC[req.url];
      res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(__dirname, f)).pipe(res);
    }
    if (req.method === 'POST' && req.url === '/api/ai/parse-po') {
      const { email = '' } = await readBody(req);
      if (!email.trim()) return json(res, 400, { error: 'Paste the buyer email first.' });
      try {
        const text = await askClaude(PO_SYSTEM, email);
        const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
        return json(res, 200, { source: 'Claude (' + MODEL + ')', data: matchStatedTotal(data, email) });
      } catch {
        try {
          const text = await askOllama(PO_SYSTEM, email, true);
          return json(res, 200, { source: 'Local AI (' + LOCAL_MODEL + ')', data: matchStatedTotal(JSON.parse(text), email) });
        } catch {
          return json(res, 200, { source: fallbackLabel(), data: fallbackParse(email) });
        }
      }
    }
    if (req.method === 'POST' && req.url === '/api/ai/ask') {
      const { question = '', state = {} } = await readBody(req);
      try {
        const text = await askOllama(ASK_SYSTEM, `DATA:\n${JSON.stringify(state)}\n\nQUESTION: ${question}`);
        return json(res, 200, { source: 'Local AI (' + LOCAL_MODEL + ', on this computer)', answer: text });
      } catch {
        return json(res, 200, { source: fallbackLabel(), answer: fallbackAnswer(question, state) });
      }
    }
    json(res, 404, { error: 'Not found' });
  } catch (e) {
    json(res, 500, { error: e.message });
  }
}).listen(PORT, () => console.log(`Sundarban Blue Seafoods operations system: http://localhost:${PORT}  (Ask AI: ${LOCAL_MODEL} via Ollama)`));

