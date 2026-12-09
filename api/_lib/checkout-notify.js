/**
 * Aviso al dueño cuando un checkout (carrito) queda pagado / aprobado.
 * Incluye ficha completa del formulario (celular destacado).
 */
import {
  getCheckoutOrder,
  patchCheckoutOrder,
  saveCheckoutOrder,
  cleanDoc,
} from './checkout-order-store.js';
import { notifyOwner, getWhatsAppConfig, formatPhoneCO, parsePhoneCo } from './whatsapp.js';

function formatCop(n) {
  const v = Math.round(Number(n) || 0);
  return v > 0 ? '$ ' + v.toLocaleString('es-CO') : '—';
}

function itemsSummary(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return '(sin detalle de productos)';
  return list
    .slice(0, 12)
    .map((it) => {
      const qty = it.quantity || 1;
      const name = it.name || it.title || it.sku || 'Producto';
      const price = it.unitPrice != null ? ` ${formatCop(it.unitPrice)}` : '';
      return `• ${qty}× ${name}${price}`;
    })
    .join('\n');
}

function formatPhoneDisplay(phone) {
  const dig = parsePhoneCo(phone) || String(phone || '').replace(/\D/g, '');
  if (!dig) return 'NO DEJÓ CELULAR';
  try {
    return formatPhoneCO(dig);
  } catch {
    return dig;
  }
}

export function formatCheckoutOwnerMessage(order, { unverified = false, revisar = false, motivo = '' } = {}) {
  const gw = String(order.gateway || '').toUpperCase();
  const head = revisar
    ? `⚠️ PAGO ${gw} RECIBIDO — REVISAR ANTES DE DESPACHAR\nMotivo: ${motivo || 'monto no verificado'}\n` +
      (order.paidAmount ? `Cobrado por ${gw}: ${formatCop(order.paidAmount)}\n` : '')
    : unverified
      ? `⏳ Cliente volvió de ${gw} (revisa estado en portal)\n`
      : `✅ PAGO CONFIRMADO ${gw}\n`;
  const addr = order.shippingAddress || {};
  const line = [addr.lineOne || addr.address, addr.city, addr.department]
    .filter(Boolean)
    .join(', ');
  const phoneLine = formatPhoneDisplay(order.client?.phone);

  return (
    head +
    `\n📱 CELULAR: ${phoneLine}\n` +
    `Cliente: ${order.client?.fullName || '—'}\n` +
    `Cédula: ${order.client?.idNumber || '—'}\n` +
    `Correo: ${order.client?.email || '—'}\n` +
    (line ? `Envío: ${line}\n` : '') +
    `Pedido: ${order.orderId || order.reference || '—'}\n` +
    `Total: ${formatCop(order.totalAmount)} (NO incluye envío: cotizar flete)\n` +
    `Productos:\n${itemsSummary(order.items)}\n` +
    (order.wompiTransactionId ? `Tx Wompi: ${order.wompiTransactionId}\n` : '') +
    (order.addiApplicationId ? `Addi app: ${order.addiApplicationId}\n` : '') +
    (order.sumasNut
      ? `SUMAS NUT: ${order.sumasNut}` +
        (order.sumasInstallments ? ` · ${order.sumasInstallments} cuotas` : '') +
        (order.sumasCreditNumber ? ` · crédito ${order.sumasCreditNumber}` : '') +
        '\n'
      : '')
  ).trim();
}

async function notifyOrder(order, flagField = 'ownerNotified', opts = {}) {
  if (!order || order[flagField]) return false;
  const cfg = getWhatsAppConfig();
  const addr = order.shippingAddress || {};
  const phoneDisp = formatPhoneDisplay(order.client?.phone);
  let result = null;
  try {
    result = await notifyOwner(formatCheckoutOwnerMessage(order, opts), cfg, {
      titulo: opts.revisar
        ? `REVISAR pago ${String(order.gateway || '').toUpperCase()} - ${phoneDisp}`
        : opts.unverified
          ? `${String(order.gateway || 'addi').toUpperCase()} pendiente - ${phoneDisp}`
          : `Pago ${String(order.gateway || '').toUpperCase()} ${formatCop(order.totalAmount)} - ${phoneDisp}`,
      nombre: order.client?.fullName || 'Cliente',
      ciudad: addr.city || phoneDisp,
    });
  } catch (err) {
    console.error('[checkout-notify] notifyOwner lanzó error', err?.message || err);
  }
  const delivered = Boolean(result?.ok && result?.method !== 'log');
  if (delivered) {
    await patchCheckoutOrder(order.orderId, { [flagField]: true });
  } else {
    console.error('[checkout-notify] AVISO NO ENTREGADO al WhatsApp del dueño', {
      orderId: order.orderId,
      results: result?.results,
    });
    await patchCheckoutOrder(order.orderId, {
      lastNotifyError: JSON.stringify(result?.results || []).slice(0, 500),
    });
  }
  return delivered;
}

function pickWompiCustomer(tx) {
  const cd = tx.customer_data || tx.customer || {};
  return {
    fullName: cd.full_name || cd.fullName || cd.name || '',
    email: cd.email || '',
    phone: cd.phone_number || cd.phone || cd.phoneNumber || '',
  };
}

function normalizeClient(client = {}) {
  return {
    fullName: String(client.fullName || client.nombre || '').trim(),
    email: String(client.email || client.correo || '')
      .trim()
      .toLowerCase(),
    phone: String(client.phone || client.cellphone || client.celular || '').trim(),
    idNumber: cleanDoc(client.idNumber || client.document),
    idType: String(client.idType || 'CC'),
  };
}

function normalizeItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map((it, idx) => ({
    sku: it.sku || it.id || `item-${idx}`,
    name: it.name || it.title || 'Producto',
    quantity: Math.max(1, parseInt(it.quantity, 10) || 1),
    unitPrice: Math.round(Number(it.unitPrice ?? it.price) || 0) || undefined,
  }));
}

function normalizeShipping(ship) {
  if (!ship || typeof ship !== 'object') return null;
  return {
    lineOne: String(ship.lineOne || ship.addressLine || ship.address || '').trim(),
    city: String(ship.city || '').trim(),
    department: String(ship.department || '').trim(),
  };
}

/** Estados que un dato del navegador nunca puede cambiar. */
const ESTADOS_FINALES = new Set(['approved', 'completed', 'rejected', 'declined', 'revisar']);
/** Únicos estados que puede proponer el navegador (no verificado). */
const ESTADOS_NAVEGADOR = new Set(['pending', 'pending_verify']);

/**
 * Crea o completa el pedido.
 * - trusted=true: solo para confirmaciones verificadas con la pasarela (webhook firmado / API).
 * - trusted=false (datos del navegador): nunca marca pagado, nunca baja un pedido ya resuelto
 *   y no reemplaza total ni productos ya registrados.
 */
export async function upsertCheckoutSnapshot(input = {}, { trusted = false } = {}) {
  const orderId = String(input.orderId || input.reference || '').trim();
  if (!orderId) throw new Error('orderId obligatorio');

  const clientIn = normalizeClient(input.client || {});
  const itemsIn = normalizeItems(input.items);
  const shipIn = normalizeShipping(input.shippingAddress);
  const prev = await getCheckoutOrder(orderId);
  const statusIn = String(input.status || '').toLowerCase().trim();
  const extra = {};
  if (input.paidAmount != null) extra.paidAmount = Math.round(Number(input.paidAmount) || 0);
  if (input.revisarMotivo) extra.revisarMotivo = String(input.revisarMotivo).slice(0, 300);

  if (!prev) {
    return saveCheckoutOrder({
      orderId,
      reference: orderId,
      gateway: String(input.gateway || 'wompi').toLowerCase(),
      status: trusted ? statusIn || 'pending' : ESTADOS_NAVEGADOR.has(statusIn) ? statusIn : 'pending',
      totalAmount: Math.round(Number(input.totalAmount) || 0),
      items: itemsIn,
      client: clientIn,
      shippingAddress: shipIn,
      wompiTransactionId: input.wompiTransactionId || null,
      addiApplicationId: input.addiApplicationId || null,
      paidAt: trusted ? input.paidAt || null : null,
      createdAt: input.createdAt || new Date().toISOString(),
      ...extra,
    });
  }

  const prevStatus = String(prev.status || 'pending').toLowerCase();
  let status = prevStatus;
  if (trusted && statusIn) status = statusIn;
  else if (!trusted && !ESTADOS_FINALES.has(prevStatus) && ESTADOS_NAVEGADOR.has(statusIn)) status = statusIn;

  const prevTotal = Math.round(Number(prev.totalAmount) || 0);
  const inTotal = Math.round(Number(input.totalAmount) || 0);
  const totalAmount = trusted ? inTotal || prevTotal : prevTotal || inTotal;
  const prevItems = Array.isArray(prev.items) ? prev.items : [];
  const items = !trusted && prevItems.length ? prevItems : itemsIn.length ? itemsIn : prevItems;

  const mergedClient = {
    fullName: clientIn.fullName || prev.client?.fullName || '',
    email: clientIn.email || prev.client?.email || '',
    phone: clientIn.phone || prev.client?.phone || '',
    idNumber: clientIn.idNumber || prev.client?.idNumber || '',
    idType: clientIn.idType || prev.client?.idType || 'CC',
  };

  return patchCheckoutOrder(orderId, {
    gateway: prev.gateway || input.gateway,
    status,
    totalAmount,
    items,
    client: mergedClient,
    shippingAddress: prev.shippingAddress?.lineOne || prev.shippingAddress?.city ? prev.shippingAddress : shipIn,
    wompiTransactionId: (trusted ? input.wompiTransactionId : null) || prev.wompiTransactionId || input.wompiTransactionId || null,
    addiApplicationId: (trusted ? input.addiApplicationId : null) || prev.addiApplicationId || input.addiApplicationId || null,
    paidAt: (trusted ? input.paidAt : null) || prev.paidAt || null,
    ...(trusted ? extra : {}),
  });
}

/**
 * Pago confirmado → expediente de venta de una vez (correo de compra confirmada al cliente,
 * equipos en "Por comprar" y borrador de factura). Idempotente: si ya existe, no hace nada.
 */
export async function crearExpedienteSiPagado(order) {
  const st = String(order?.status || '').toLowerCase();
  if (!order?.orderId || st !== 'approved') return null;
  try {
    const { expedienteDesdePedido, facturaAuto } = await import('./seguimiento.js');
    const exp = await expedienteDesdePedido(order);
    if (exp) await facturaAuto(exp, 'tienda web').catch(() => null);
    return exp;
  } catch (err) {
    console.error('[checkout] no se pudo crear el expediente', order.orderId, err?.message || err);
    return null;
  }
}

/**
 * ¿El monto cobrado coincide con lo que debía pagar el pedido?
 * Usa los totales calculados en el servidor al registrar el pedido (precios del catálogo).
 * @returns {{ ok: boolean, motivo?: string }}
 */
export function verificarMontoPedido(prev, pagado) {
  const p = Math.round(Number(pagado) || 0);
  if (!prev) return { ok: false, motivo: 'El pedido no quedó registrado antes del pago.' };
  if (!prev.precioVerificable) {
    const nv = Array.isArray(prev.productosNoVerificables) ? prev.productosNoVerificables.join(', ') : '';
    return { ok: false, motivo: `No se pudo verificar el precio de: ${nv || 'algunos productos'}.` };
  }
  const totales = Array.isArray(prev.totalesEsperados) ? prev.totalesEsperados : [];
  if (totales.some((t) => Math.abs(p - Math.round(Number(t) || 0)) <= 1)) return { ok: true };
  return {
    ok: false,
    motivo: `Se cobró ${formatCop(p)} pero según el catálogo debía ser ${totales.map(formatCop).join(' o ')}.`,
  };
}

export async function markCheckoutPaidFromWompi(tx, snapshot = {}) {
  const status = String(tx?.status || '').toUpperCase();
  if (status !== 'APPROVED') return { ok: false, reason: 'not_approved' };

  const reference = String(tx.reference || snapshot.orderId || snapshot.reference || '').trim();
  if (!reference) return { ok: false, reason: 'no_reference' };
  if (/^cot-/i.test(reference)) return { ok: false, reason: 'cotizacion_ref' };

  const prev = await getCheckoutOrder(reference);
  const prevStatus = String(prev?.status || '').toLowerCase();
  if (prevStatus === 'approved' || prevStatus === 'revisar') {
    // Ya resuelto (webhook y regreso del cliente llegan ambos): solo reintenta el aviso.
    const notified = await notifyOrder(prev, 'ownerNotified', {
      revisar: prevStatus === 'revisar',
      motivo: prev.revisarMotivo,
    });
    await crearExpedienteSiPagado(prev);
    return { ok: true, orderId: reference, notified, already: true, phone: prev?.client?.phone || null };
  }

  const pagado = Math.round(Number(tx.amount_in_cents ?? tx.amountInCents) / 100) || 0;
  const moneda = String(tx.currency || 'COP').toUpperCase();
  let check = verificarMontoPedido(prev, pagado);
  if (moneda !== 'COP') check = { ok: false, motivo: `Moneda inesperada: ${moneda}.` };

  const fromTx = pickWompiCustomer(tx);
  const clientSnap = normalizeClient(snapshot.client || {});
  const order = await upsertCheckoutSnapshot(
    {
      orderId: reference,
      gateway: 'wompi',
      status: check.ok ? 'approved' : 'revisar',
      revisarMotivo: check.ok ? undefined : check.motivo,
      // El total del pedido no se reemplaza con lo cobrado: se guarda aparte.
      totalAmount: prev?.totalAmount || pagado,
      paidAmount: pagado,
      items: prev ? undefined : snapshot.items,
      client: {
        fullName: clientSnap.fullName || fromTx.fullName,
        email: clientSnap.email || fromTx.email,
        phone: clientSnap.phone || fromTx.phone,
        idNumber: clientSnap.idNumber,
      },
      shippingAddress: snapshot.shippingAddress,
      wompiTransactionId: String(tx.id || '').trim() || null,
      paidAt: new Date().toISOString(),
    },
    { trusted: true }
  );

  if (!check.ok) console.warn('[checkout] pago Wompi a revisar', { orderId: reference, motivo: check.motivo });
  const notified = await notifyOrder(order, 'ownerNotified', { revisar: !check.ok, motivo: check.motivo });
  if (check.ok) await crearExpedienteSiPagado(order);
  return { ok: true, orderId: reference, notified, revisar: !check.ok, phone: order?.client?.phone || null };
}

/** Wompi informó que la transacción NO se completó (DECLINED / VOIDED / ERROR). */
export async function markCheckoutFailedFromWompi(tx) {
  const reference = String(tx?.reference || '').trim();
  if (!reference || /^cot-/i.test(reference)) return { ok: false, reason: 'sin_pedido' };
  const prev = await getCheckoutOrder(reference);
  if (!prev) return { ok: false, reason: 'order_not_found' };
  const prevStatus = String(prev.status || '').toLowerCase();
  if (prevStatus === 'approved' || prevStatus === 'revisar') return { ok: false, reason: 'ya_resuelto' };
  await patchCheckoutOrder(reference, {
    status: 'rejected',
    wompiStatus: String(tx.status || '').toUpperCase(),
    wompiTransactionId: String(tx.id || '').trim() || prev.wompiTransactionId || null,
  });
  return { ok: true, orderId: reference };
}

const ADDI_OK = new Set(['APPROVED', 'COMPLETED']);

/**
 * Addi confirmó el crédito (webhook). meta.verificado=false cuando el webhook llegó sin el token
 * secreto: en ese caso el pedido queda "revisar" en vez de pagado.
 */
export async function markCheckoutPaidFromAddi(orderId, meta = {}) {
  const id = String(orderId || '').trim();
  const status = String(meta.status || '').toUpperCase();
  if (!id) return { ok: false, reason: 'no_order_id' };
  if (!ADDI_OK.has(status)) return { ok: false, reason: 'not_approved', status };

  const prev = await getCheckoutOrder(id);
  if (!prev) return { ok: false, reason: 'order_not_found' };
  const prevStatus = String(prev.status || '').toLowerCase();
  if (prevStatus === 'approved' || prevStatus === 'revisar') {
    const notified = await notifyOrder(prev, 'ownerNotified', { revisar: prevStatus === 'revisar', motivo: prev.revisarMotivo });
    await crearExpedienteSiPagado(prev);
    return { ok: true, orderId: id, notified, already: true, phone: prev.client?.phone || null };
  }

  // El monto que se envió a Addi lo fijó el servidor al crear la solicitud (prev.totalAmount).
  const aprobado = Math.round(Number(meta.approvedAmount) || 0);
  let check = verificarMontoPedido(prev, prev.totalAmount);
  if (check.ok && aprobado > 0 && Math.abs(aprobado - Math.round(Number(prev.totalAmount) || 0)) > 1) {
    check = { ok: false, motivo: `Addi aprobó ${formatCop(aprobado)} y el pedido era de ${formatCop(prev.totalAmount)}.` };
  }
  if (meta.verificado === false) {
    check = { ok: false, motivo: 'Aviso de Addi sin token de seguridad (falta ADDI_WEBHOOK_TOKEN en Vercel). Confirma la aprobación en el portal de Addi.' };
  }

  const order = await upsertCheckoutSnapshot(
    {
      orderId: id,
      gateway: 'addi',
      status: check.ok ? 'approved' : 'revisar',
      revisarMotivo: check.ok ? undefined : check.motivo,
      totalAmount: prev.totalAmount,
      paidAmount: aprobado || prev.totalAmount,
      addiApplicationId: meta.applicationId || null,
      paidAt: new Date().toISOString(),
    },
    { trusted: true }
  );

  if (!check.ok) console.warn('[checkout] pago Addi a revisar', { orderId: id, motivo: check.motivo });
  const notified = await notifyOrder(order, 'ownerNotified', { revisar: !check.ok, motivo: check.motivo });
  if (check.ok) await crearExpedienteSiPagado(order);
  return { ok: true, orderId: id, notified, revisar: !check.ok, phone: order?.client?.phone || null };
}

/**
 * SUMAS confirmó (vía API de estado con mTLS, nunca solo por el payload del webhook) que el crédito quedó aprobado.
 * Igual que Addi: el monto lo fijó el servidor al crear la solicitud y se compara contra el catálogo.
 */
export async function markCheckoutPaidFromSumas(orderId, meta = {}) {
  const id = String(orderId || '').trim();
  if (!id) return { ok: false, reason: 'no_order_id' };
  if (String(meta.status || '').toLowerCase() !== 'approved') {
    return { ok: false, reason: 'not_approved', status: meta.status };
  }

  const prev = await getCheckoutOrder(id);
  if (!prev) return { ok: false, reason: 'order_not_found' };
  const prevStatus = String(prev.status || '').toLowerCase();
  if (prevStatus === 'approved' || prevStatus === 'completed' || prevStatus === 'revisar') {
    const notified = await notifyOrder(prev, 'ownerNotified', { revisar: prevStatus === 'revisar', motivo: prev.revisarMotivo });
    await crearExpedienteSiPagado(prev);
    return { ok: true, orderId: id, notified, already: true, phone: prev.client?.phone || null };
  }

  const aprobado = Math.round(Number(meta.amount) || 0);
  let check = verificarMontoPedido(prev, prev.totalAmount);
  if (check.ok && aprobado > 0 && Math.abs(aprobado - Math.round(Number(prev.totalAmount) || 0)) > 1) {
    check = { ok: false, motivo: `SUMAS aprobó ${formatCop(aprobado)} y el pedido era de ${formatCop(prev.totalAmount)}.` };
  }

  const order = await upsertCheckoutSnapshot(
    {
      orderId: id,
      gateway: 'sumas',
      status: check.ok ? 'approved' : 'revisar',
      revisarMotivo: check.ok ? undefined : check.motivo,
      totalAmount: prev.totalAmount,
      paidAmount: aprobado || prev.totalAmount,
      paidAt: new Date().toISOString(),
    },
    { trusted: true }
  );
  await patchCheckoutOrder(id, {
    sumasNut: meta.nut || prev.sumasNut || null,
    sumasCreditNumber: meta.creditNumberSumas || prev.sumasCreditNumber || null,
    sumasInstallments: meta.installments || prev.sumasInstallments || null,
  });

  if (!check.ok) console.warn('[checkout] pago SUMAS a revisar', { orderId: id, motivo: check.motivo });
  const notified = await notifyOrder(order, 'ownerNotified', { revisar: !check.ok, motivo: check.motivo });
  if (check.ok) await crearExpedienteSiPagado(order);
  return { ok: true, orderId: id, notified, revisar: !check.ok, phone: order?.client?.phone || null };
}

/**
 * Cliente vuelve de Addi. Solo completa datos del formulario en un pedido que YA existe
 * (creado por addi-checkout); nunca lo marca como pagado: eso lo hace el webhook de Addi.
 */
export async function notifyAddiReturnUnverified(orderId, snapshot = {}) {
  const id = String(orderId || '').trim();
  if (!id) return { ok: false, reason: 'no_order_id' };
  const prev = await getCheckoutOrder(id);
  if (!prev) return { ok: false, reason: 'order_not_found' };

  const order = await upsertCheckoutSnapshot({
    orderId: id,
    gateway: 'addi',
    status: 'pending',
    client: snapshot.client,
    shippingAddress: snapshot.shippingAddress,
  });

  const st = String(order.status || '').toLowerCase();
  if (st === 'approved' || st === 'completed' || st === 'revisar') {
    return { ok: true, orderId: id, alreadyResolved: true, phone: order.client?.phone };
  }

  const notified = await notifyOrder(order, 'ownerNotifiedReturn', { unverified: true });
  return { ok: true, orderId: id, notified, unverified: true, phone: order.client?.phone };
}

/**
 * Cliente vuelve de Wompi con APPROVED en UI.
 * Si no hay WOMPI_PRIVATE_KEY en el servidor, igual avisamos con el formulario
 * (el pedido idealmente ya existe por /api/register-checkout).
 */
export async function notifyWompiReturnUnverified(snapshot = {}) {
  const orderId = String(snapshot.orderId || snapshot.reference || '').trim();
  if (!orderId) return { ok: false, reason: 'no_order_id' };

  const phone = String(snapshot.client?.phone || '').trim();
  const name = String(snapshot.client?.fullName || '').trim();
  if (!phone && !name) return { ok: false, reason: 'no_client' };
  if (!(await getCheckoutOrder(orderId))) return { ok: false, reason: 'order_not_found' };

  const order = await upsertCheckoutSnapshot({
    orderId,
    gateway: 'wompi',
    status: 'pending_verify',
    totalAmount: snapshot.totalAmount,
    items: snapshot.items,
    client: snapshot.client,
    shippingAddress: snapshot.shippingAddress,
    wompiTransactionId: snapshot.wompiTransactionId || null,
  });

  if (order.ownerNotified) {
    return { ok: true, orderId, already: true, phone: order.client?.phone };
  }

  const notified = await notifyOrder(order, 'ownerNotifiedReturn', { unverified: true });
  return { ok: true, orderId, notified, unverified: true, phone: order.client?.phone };
}
