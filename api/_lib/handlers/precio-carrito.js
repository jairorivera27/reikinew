/**
 * POST /api/checkout?accion=precio-carrito
 * Body: { items: [{ sku|id|slug, quantity }] }
 * Solo lectura: devuelve el total que el servidor espera cobrar (precios del catálogo + IVA).
 * Los precios ya son públicos en la tienda; no guarda nada.
 */
import { readJsonBody } from '../addi.js';
import { totalEsperadoCarrito } from '../precio-servidor.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ ok: false, error: 'Solo POST.' }));
  }
  try {
    const body = await readJsonBody(req);
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 60);
    const r = totalEsperadoCarrito(items);
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: r.ok, totales: r.totales, desconocidos: r.desconocidos }));
  } catch (err) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ ok: false, error: 'json_invalido' }));
  }
}
