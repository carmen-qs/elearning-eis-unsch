// LLM simulado compatible con OpenAI (solo para pruebas locales; perfil `llm-stub` de docker compose).
// Responde en español SOLO con los fragmentos recibidos y citando [mm:ss]; sin fragmentos útiles, el mensaje de "no se trató".
import http from 'node:http';
const NOT_COVERED = 'Ese tema no se trató en esta clase. Prueba reformular la pregunta o revisa otras clases del curso.';
const STOP = new Set('que qué como cómo para por con una uno los las del de la el en y es se un al lo su sus cual cuál'.split(' '));
const words = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]{3,}/g)?.filter((w) => !STOP.has(w)) ?? [];
function sentences(t) { return t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean); }
function answer(user) {
  const frags = [...user.matchAll(/^\[(\d{2,}:\d{2})-\d{2,}:\d{2}\] (.*)$/gm)].map((m) => ({ at: m[1], text: m[2] }));
  const q = /<pregunta>\n([\s\S]*?)\n<\/pregunta>/.exec(user)?.[1] ?? '';
  if (!frags.length) return NOT_COVERED;
  const qw = new Set(words(q));
  // Elige la oración de cada fragmento que más palabras de la pregunta comparte.
  const picks = frags.slice(0, 3).map((f) => {
    const best = sentences(f.text).map((s) => ({ s, n: words(s).filter((w) => qw.has(w)).length })).sort((a, b) => b.n - a.n)[0];
    return { at: f.at, s: best?.s ?? f.text, n: best?.n ?? 0 };
  });
  if (picks.every((p) => p.n === 0)) return NOT_COVERED;
  const used = picks.filter((p) => p.n > 0).slice(0, 2);
  const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1).replace(/[.]$/, '');
  let out = `Según la clase, ${lower(used[0].s)} [${used[0].at}].`;
  if (used[1]) out += `\n\nAdemás, ${lower(used[1].s)} [${used[1].at}].`;
  out += `\n\nSi quieres repasarlo, toca el minuto citado y el video se mueve a ese punto.`;
  return out;
}
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404).end(); return; }
    const user = JSON.parse(body).messages.find((m) => m.role === 'user')?.content ?? '';
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const piece of answer(user).split(/(?<=\s)/)) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
      await new Promise((r) => setTimeout(r, 35));
    }
    res.end('data: [DONE]\n\n');
  });
}).listen(4010, () => console.log('llm-stub en 4010'));
