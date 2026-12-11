/**
 * Router único para endpoints de pedidos del carrito (plan Hobby de Vercel: máx. 12 funciones).
 * URLs públicas (vercel.json rewrites):
 *   POST /api/register-checkout   → ?accion=register
 *   GET  /api/orders-search        → ?accion=search
 *   POST /api/addi-confirm-order   → ?accion=addi-confirm
 *   GET  /api/order-pdf            → ?accion=order-pdf
 *   POST /api/checkout?accion=precio-carrito (total esperado, solo lectura)
 *   GET|POST /api/seguimiento      → ?accion=seguimiento (compras en tienda y proyectos)
 *   POST /api/sumas-checkout       → ?accion=sumas-checkout (crédito SUMAS: crea transacción)
 *   GET  /api/sumas-status         → ?accion=sumas-status   (estado real en SUMAS)
 *   POST /api/sumas-webhook        → ?accion=sumas-webhook  (notificación firmada SUMAS)
 *   GET|POST /api/lead-calculadora → ?accion=lead-calculadora (leads de la calculadora solar)
 */
import registerCheckout from './_lib/handlers/register-checkout.js';
import ordersSearch from './_lib/handlers/orders-search.js';
import addiConfirmOrder from './_lib/handlers/addi-confirm-order.js';
import orderPdf from './_lib/handlers/order-pdf.js';
import orderStatus from './_lib/handlers/order-status.js';
import seguimiento from './_lib/handlers/seguimiento.js';
import encuesta from './_lib/handlers/encuesta.js';
import precioCarrito from './_lib/handlers/precio-carrito.js';
import leadCalculadora from './_lib/handlers/lead-calculadora.js';
import { sumasCheckout, sumasStatus, sumasWebhook } from './_lib/handlers/sumas.js';

const HANDLERS = {
  register: registerCheckout,
  search: ordersSearch,
  'addi-confirm': addiConfirmOrder,
  'order-pdf': orderPdf,
  'order-status': orderStatus,
  seguimiento,
  encuesta,
  'precio-carrito': precioCarrito,
  'sumas-checkout': sumasCheckout,
  'sumas-status': sumasStatus,
  'sumas-webhook': sumasWebhook,
  'lead-calculadora': leadCalculadora,
};

export default async function handler(req, res) {
  let accion = '';
  try {
    accion = new URL(req.url || '/', 'http://localhost').searchParams.get('accion') || '';
  } catch {
    /* ignore */
  }
  if (!accion && req.query) accion = String(req.query.accion || '');
  const fn = HANDLERS[accion];
  if (!fn) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ ok: false, error: 'accion_desconocida' }));
  }
  return fn(req, res);
}
