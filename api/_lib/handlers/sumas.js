/**
 * SUMAS Pay (Payment Transfer Flow) — vía router api/checkout.js (plan Hobby: máx. 12 funciones).
 *
 *   POST /api/sumas-checkout  → ?accion=sumas-checkout  crea pedido + transacción, devuelve redirectUrl
 *   GET  /api/sumas-status    → ?accion=sumas-status    ?nut=&orderId=  consulta estado real en SUMAS
 *   POST /api/sumas-webhook   → ?accion=sumas-webhook   notificación firmada de SUMAS
 *
 * Regla de seguridad: un pedido solo se marca pagado si la API de estado de SUMAS dice
 * `approved` y el monto coincide con el pedido. Ni el regreso del cliente ni el webhook bastan solos.
 */
import { readJsonBody } from '../addi.js';
import { autorizado } from '../admin-auth.js';
import { saveCheckoutOrder, getCheckoutOrder, patchCheckoutOrder } from '../checkout-order-store.js';
import { markCheckoutPaidFromSumas } from '../checkout-notify.js';
import { datosVerificacion } from '../precio-servidor.js';
import {
  getSumasConfig,
  isSumasConfigured,
  createSumasTransaction,
  getSumasTransactionStatus,
  verifySumasSignature,
  sumasFriendlyError,
  nutFromOrderId,
} from '../sumas.js';

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

function cleanPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('57') && d.length > 10) d = d.slice(2);
  return d.slice(0, 10);
}

/** Busca el pedido por orderId o por NUT (el NUT es el orderId limpio). */
async function findOrder({ orderId, nut }) {
  if (orderId) {
    const o = await getCheckoutOrder(orderId);
    if (o) return o;
  }
  if (nut) return getCheckoutOrder(nut);
  return null;
}

/**
 * Consulta SUMAS y, si está aprobado y el monto cuadra, marca el pedido como pagado.
 * @returns {Promise<{status:string, orderId:string|null, notified?:boolean, reason?:string}>}
 */
async function reconcile({ nut, orderId }) {
  const order = await findOrder({ orderId, nut });
  const realNut = nut || order?.sumasNut || (orderId ? nutFromOrderId(orderId) : '');
  if (!realNut) return { status: 'unknown', orderId: order?.orderId || null, reason: 'sin_nut' };

  const st = await getSumasTransactionStatus(realNut);
  if (!order) return { status: st.status, orderId: null, reason: 'pedido_no_encontrado' };

  if (st.status === 'approved') {
    const r = await markCheckoutPaidFromSumas(order.orderId, {
      status: 'approved',
      amount: st.amount,
      nut: realNut,
      creditNumberSumas: st.creditNumberSumas,
      installments: st.installments,
    });
    return { status: r.revisar ? 'revisar' : 'approved', orderId: order.orderId, notified: r.notified };
  }

  if (st.status === 'rejected' && !['approved', 'completed', 'revisar'].includes(String(order.status || '').toLowerCase())) {
    await patchCheckoutOrder(order.orderId, { status: 'rejected' });
  }
  return { status: st.status, orderId: order.orderId };
}

export async function sumasCheckout(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Solo POST.' });
  // Mientras SUMAS no esté activado para clientes, solo el panel (sesión de administrador) puede iniciar un crédito de prueba.
  if (String(process.env.SUMAS_ENABLED || '').trim() !== '1' && !(await autorizado(req))) {
    return send(res, 404, { ok: false, code: 'SUMAS_DISABLED', error: 'SUMAS no está disponible en este momento.' });
  }
  if (!isSumasConfigured()) {
    return send(res, 503, { ok: false, code: 'SUMAS_NOT_CONFIGURED', error: 'SUMAS no está disponible en este momento.' });
  }

  try {
    const cfg = getSumasConfig();
    const body = await readJsonBody(req);
    const orderId = String(body.orderId || '').trim();
    const totalAmount = Math.round(Number(body.totalAmount));
    const items = Array.isArray(body.items) ? body.items : [];
    const c = body.client || {};
    const idNumber = String(c.idNumber || '').replace(/\D/g, '');
    const phone = cleanPhone(c.phone);
    const installments = parseInt(body.installments, 10);

    if (!orderId || nutFromOrderId(orderId) !== orderId) return send(res, 400, { ok: false, error: 'Pedido inválido.' });
    if (!Number.isFinite(totalAmount) || totalAmount < 1000) return send(res, 400, { ok: false, error: 'Total inválido.' });
    if (totalAmount < cfg.montoMin || totalAmount > cfg.montoMax) {
      const fmt = (n) => '$' + n.toLocaleString('es-CO');
      return send(res, 400, {
        ok: false,
        code: 3001,
        error: `SUMAS financia compras entre ${fmt(cfg.montoMin)} y ${fmt(cfg.montoMax)}. Ajusta tu carrito o paga con otro medio.`,
      });
    }
    if (!items.length) return send(res, 400, { ok: false, error: 'El carrito está vacío.' });
    if (idNumber.length < 5) return send(res, 400, { ok: false, error: 'Ingresa tu cédula para pagar con SUMAS.' });
    if (phone.length !== 10) return send(res, 400, { ok: false, error: 'Ingresa un celular de 10 dígitos.' });
    if (!cfg.cuotas.includes(installments)) return send(res, 400, { ok: false, error: 'Elige un número de cuotas válido.' });

    const existing = await getCheckoutOrder(orderId);
    if (existing && ['approved', 'completed', 'revisar'].includes(String(existing.status || '').toLowerCase())) {
      return send(res, 409, { ok: false, code: 'ORDER_LOCKED', error: 'Este pedido ya fue pagado.' });
    }

    await saveCheckoutOrder({
      orderId,
      reference: orderId,
      gateway: 'sumas',
      status: 'pending',
      totalAmount,
      items: items.map((it, idx) => ({
        sku: it.sku || it.id || `item-${idx}`,
        name: it.name || it.title,
        quantity: it.quantity || 1,
        unitPrice: it.unitPrice || it.price,
      })),
      client: {
        fullName: String(c.fullName || '').trim(),
        email: String(c.email || '').trim().toLowerCase(),
        phone,
        idNumber,
        idType: 'CC',
      },
      shippingAddress: body.shippingAddress || null,
      ...datosVerificacion(items),
    });

    const callbackUrl = `${cfg.siteUrl.replace(/\/$/, '')}/respuesta-pago?gateway=sumas&orderId=${encodeURIComponent(orderId)}`;
    const tx = await createSumasTransaction({
      orderId,
      amount: totalAmount,
      customerId: idNumber,
      phone,
      installments,
      callbackUrl,
      extra: { orderId },
    });

    await patchCheckoutOrder(orderId, {
      sumasNut: tx.nut,
      sumasTraceId: tx.traceId,
      sumasInstallments: installments,
      ...(tx.ok ? {} : { status: 'failed', sumasNote: `${tx.messageCode || tx.status}: ${tx.messageDetail || ''}`.slice(0, 200) }),
    });

    if (!tx.ok) {
      console.warn('[sumas-checkout] rechazo', { orderId, status: tx.status, code: tx.messageCode, detail: tx.messageDetail });
      return send(res, tx.status >= 500 ? 502 : 400, {
        ok: false,
        code: tx.messageCode,
        error: sumasFriendlyError(tx.messageCode, tx.messageDetail),
      });
    }

    return send(res, 200, { ok: true, redirectUrl: tx.redirectUrl, orderId, environment: cfg.isProd ? 'production' : 'qa' });
  } catch (err) {
    console.error('[sumas-checkout]', err);
    return send(res, 500, { ok: false, error: 'No pudimos conectar con SUMAS. Intenta de nuevo o paga con otro medio.' });
  }
}

export async function sumasStatus(req, res) {
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Solo GET.' });
  try {
    const q = new URL(req.url || '/', 'http://localhost').searchParams;
    const nut = nutFromOrderId(q.get('nut') || '');
    const orderId = String(q.get('orderId') || '').trim().slice(0, 120);
    if (!nut && !orderId) return send(res, 400, { ok: false, error: 'Falta nut u orderId.' });
    const r = await reconcile({ nut, orderId });
    return send(res, 200, { ok: true, status: r.status, orderId: r.orderId });
  } catch (err) {
    console.error('[sumas-status]', err);
    return send(res, 502, { ok: false, status: 'unknown', error: 'No se pudo consultar SUMAS.' });
  }
}

export async function sumasWebhook(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Solo POST.' });
  let body = {};
  try {
    body = await readJsonBody(req);
  } catch {
    return send(res, 400, { ok: false, error: 'json_invalido' });
  }

  const sig = req.headers['x-sumas-signature'];
  const check = verifySumasSignature(body, sig);
  if (check === 'invalid') {
    console.warn('[sumas-webhook] firma inválida', { nut: body?.nut, attempt: req.headers['x-sumas-attempt'] });
    return send(res, 401, { ok: false, error: 'firma_invalida' });
  }
  if (check === 'no_secret') console.warn('[sumas-webhook] SUMAS_WEBHOOK_SECRET no definido: se confía solo en la API de estado.');

  const nut = nutFromOrderId(body?.nut || '');
  if (!nut) return send(res, 200, { ok: true, ignored: 'sin_nut' });

  try {
    // El payload solo dispara la consulta; el estado real se toma de la API de SUMAS.
    const r = await reconcile({ nut });
    console.log('[sumas-webhook]', { nut, payloadStatus: body?.status, real: r.status, orderId: r.orderId, notified: r.notified });
    return send(res, 200, { ok: true });
  } catch (err) {
    console.error('[sumas-webhook]', err);
    // 5xx → SUMAS reintenta (1 min, 5 min, 30 min, 2 h).
    return send(res, 503, { ok: false, error: 'reintentar' });
  }
}
