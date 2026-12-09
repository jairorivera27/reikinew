/**
 * Webhook Addi: notifica estado de la solicitud de crédito.
 * POST /api/addi-webhook
 *
 * Body típico: { orderId, status, applicationId }
 * status: APPROVED | COMPLETED | REJECTED | DECLINED | ABANDONED | PENDING
 */
import { timingSafeEqual } from 'node:crypto';
import { readJsonBody } from './_lib/addi.js';
import { markCheckoutPaidFromAddi } from './_lib/checkout-notify.js';
import { patchCheckoutOrder, getCheckoutOrder } from './_lib/checkout-order-store.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ ok: false, error: 'Solo se admite POST.' }));
  }

  // Token: addi-checkout lo pone en el callbackUrl (?t=). Con token incorrecto → 401.
  // Sin ADDI_WEBHOOK_TOKEN configurado el aviso se acepta, pero el pedido queda "revisar" (no pagado).
  const expectedToken = String(process.env.ADDI_WEBHOOK_TOKEN || '').trim();
  let verificado = false;
  if (expectedToken) {
    const t = new URL(req.url || '/', 'http://localhost').searchParams.get('t') || '';
    const a = Buffer.from(String(t));
    const b = Buffer.from(expectedToken);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      console.warn('[addi-webhook] token inválido');
      res.statusCode = 401;
      return res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
    }
    verificado = true;
  } else {
    console.error('[addi-webhook] ADDI_WEBHOOK_TOKEN no configurado: el aviso no se puede verificar');
  }

  try {
    const body = await readJsonBody(req);
    const orderId = String(body.orderId || body.order_id || '').trim();
    const status = String(body.status || '').trim().toUpperCase();
    const applicationId = String(body.applicationId || body.application_id || '').trim();

    const approvedAmount = Number(body.approvedAmount ?? body.approved_amount ?? 0) || 0;
    console.log('[addi-webhook]', { orderId, status, applicationId, approvedAmount, verificado });

    let notifyResult = null;
    if (orderId && (status === 'APPROVED' || status === 'COMPLETED')) {
      notifyResult = await markCheckoutPaidFromAddi(orderId, { status, applicationId, approvedAmount, verificado });
    } else if (orderId && status && verificado) {
      const prev = await getCheckoutOrder(orderId);
      const prevSt = String(prev?.status || '').toLowerCase();
      if (prev && !['approved', 'completed', 'revisar'].includes(prevSt)) {
        await patchCheckoutOrder(orderId, {
          status: status.toLowerCase(),
          addiApplicationId: applicationId || prev.addiApplicationId,
        });
      }
    }

    console.log('[addi-webhook] resultado aviso', notifyResult);
    // Addi espera HTTP 200 con el mismo cuerpo que envió; si no, reintenta / marca fallo.
    res.statusCode = 200;
    return res.end(JSON.stringify(body));
  } catch (err) {
    console.error('[addi-webhook]', err);
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: false, error: 'parse_error' }));
  }
}
