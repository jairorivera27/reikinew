/**
 * GET /resena[?id=<venta>&t=<firma>&via=correo|encuesta|whatsapp|recordatorio|guia]
 * Lleva al cliente a la ventana de reseñas de Google. El destino es siempre el configurado (nunca viene en la URL).
 */
import { enlaceGoogle } from '../resenas.js';
import { firmaValida } from '../encuestas.js';
import { marcarResenaAbierta } from '../seguimiento.js';

/** Los correos y WhatsApp abren los enlaces solos para la vista previa: eso no cuenta como que el cliente entró. */
const ROBOT = /bot|crawl|spider|preview|whatsapp|facebookexternalhit|scan|proxy|curl|wget|python|headless/i;

export default async function resena(req, res) {
  const q = new URL(req.url || '/', 'http://localhost').searchParams;
  const id = String(q.get('id') || '').slice(0, 60);
  const t = String(q.get('t') || '').slice(0, 60);
  const via = String(q.get('via') || '').replace(/[^a-z]/g, '').slice(0, 20);
  const destino = enlaceGoogle();
  if (destino && req.method === 'GET' && id && firmaValida(id, t) && !ROBOT.test(String(req.headers['user-agent'] || ''))) {
    await marcarResenaAbierta(id, via).catch((err) => console.warn('[resena] marcar', err?.message || err));
  }
  res.statusCode = 302;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Location', destino || 'https://www.reikisolar.com.co/');
  return res.end();
}
