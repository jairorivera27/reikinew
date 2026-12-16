/**
 * Simulador del bot para pruebas (solo en despliegues de PREVIEW y con BOT_SIM_TOKEN).
 * GET /api/whatsapp-webhook?simular=1&t=TOKEN&u=cliente1&msg=Hola   (o &btn=menu_asesor, &reset=1)
 * No envía nada a WhatsApp, CallMeBot ni Sheets: devuelve en JSON lo que el bot habría enviado.
 * Las herramientas que crean documentos (PDF, link de pago) quedan simuladas.
 */
import crypto from 'node:crypto';
import { waCapture } from './whatsapp.js';

function tokenOk(given) {
  const expected = String(process.env.BOT_SIM_TOKEN || '').trim();
  const g = String(given || '').trim();
  if (expected.length < 16 || g.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(g), Buffer.from(expected));
}

export function isSimuladorRequest(q) {
  return q.get('simular') === '1';
}

/** @param {URLSearchParams} q */
export async function handleSimulador(q, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.VERCEL_ENV !== 'preview' || !tokenOk(q.get('t'))) {
    res.statusCode = 404;
    return res.end(JSON.stringify({ ok: false }));
  }
  const user = String(q.get('u') || 'prueba').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'prueba';
  const from = `sim-${user}`;

  if (q.get('reset') === '1') {
    const { resetSession } = await import('./whatsapp-session.js');
    const { clearAiPause } = await import('./whatsapp-ai.js');
    const { clearCart } = await import('./whatsapp-cart.js');
    await resetSession(from);
    await clearAiPause(from);
    await clearCart(from);
    return res.end(JSON.stringify({ ok: true, reset: from }));
  }

  const { handleIncomingMessage } = await import('./whatsapp-bot.js');
  const store = [];
  store.simulacion = true;
  const t0 = Date.now();
  let error = null;
  try {
    await waCapture.run(store, () =>
      handleIncomingMessage({
        from,
        rawType: q.get('btn') ? 'interactive' : 'text',
        text: String(q.get('msg') || '').slice(0, 1000),
        buttonId: q.get('btn') || undefined,
      })
    );
  } catch (err) {
    error = String(err?.message || err);
  }
  return res.end(JSON.stringify({ ok: !error, error, ms: Date.now() - t0, enviados: store }, null, 1));
}
