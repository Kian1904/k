import 'dotenv/config';
const key = process.env.OPENROUTER_API_KEY;
const models = [
  'z-ai/glm-5.3:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'scaledown/toolcall:free',
  'scaledown/toolcall-fast:free',
  'recursive/flint-v1.1:free',
  'liquid/lfm-3-1.7b:free',
  'openrouter/free',
  'google/gemma-3-12b-it:free',
];
for (const m of models) {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://github.com/Kian1904/k',
        'X-Title': 'k',
      },
      body: JSON.stringify({
        model: m,
        messages: [{ role: 'user', content: 'say hi' }],
        max_tokens: 60,
        stream: false,
      }),
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    if (res.ok) {
      let out = '';
      let reason = '';
      try {
        const j = JSON.parse(text);
        out = j.choices?.[0]?.message?.content ?? '';
        reason = j.choices?.[0]?.message?.reasoning ?? '';
      } catch { out = text.slice(0, 60); }
      console.error(
        `OK      | ${m} | "${String(out).replace(/\n/g, ' ').slice(0, 45)}" reason_len=${String(reason).length}`,
      );
    } else {
      let msg = text.slice(0, 130);
      try { msg = JSON.parse(text).error?.message ?? msg; } catch {}
      console.error(`FAIL    | ${m} | ${res.status} ${String(msg).replace(/\n/g, ' ').slice(0, 85)}`);
    }
  } catch (e) {
    console.error(`EXCEPT  | ${m} | ${e.message.slice(0, 70)}`);
  }
}
process.exit(0);
