/**
 * Número de pedido: se genera solo cuando Comercial termina su parte y la venta pasa a Compras y logística.
 * Lleva el mismo consecutivo de la cotización: CT-271026-006 → PED-271026-006.
 * Comercial sigue viendo el número de cotización; Compras ve el número de pedido.
 */

/** Etapas de Comercial que deben estar cerradas (hechas o "No aplica") para pasar la venta a Compras. */
export const ANTES_DE_COMPRAS = {
  tienda: ['datos_facturacion', 'verificacion_pago', 'factura'],
  proyecto: ['contrato', 'polizas', 'datos_facturacion', 'anticipo', 'visita_tecnica'],
};
const DE_COMPRAS = new Set(['disponibilidad', 'compra_proveedor', 'confirmacion_envio', 'coordinacion_envio', 'guia', 'entrega', 'logistica']);
const cerrada = (e) => e.estado === 'hecho' || e.estado === 'no_aplica';

/** Número que le corresponde a la venta, esté o no en Compras. */
export function numeroDePedido(exp) {
  const n = String(exp?.cotizacion?.numero || '').trim();
  const web = /^pedido web\s+(.+)$/i.exec(n);
  if (web) return `PED-WEB-${web[1].replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase()}`;
  const base = n || String(exp?.id || '');
  return `PED-${base.replace(/^[A-Za-z]{1,5}[-\s]*(?=\d)/, '').replace(/\s+/g, '-')}`.slice(0, 40);
}

/** Etapas de Comercial que faltan para pasar a Compras: [{ key, label }]. */
export function faltaParaCompras(exp) {
  const keys = ANTES_DE_COMPRAS[exp?.tipo] || ANTES_DE_COMPRAS.tienda;
  return (exp?.etapas || []).filter((e) => keys.includes(e.key) && !cerrada(e)).map((e) => ({ key: e.key, label: e.label }));
}

/** Pedido de la venta ({ numero, at }) o null si todavía está en Comercial. Las ventas que Compras ya venía trabajando cuentan como pasadas. */
export function pedidoDe(exp) {
  if (!exp) return null;
  if (exp.pedido?.numero) return exp.pedido;
  if (exp.estado === 'cancelado') return null;
  const enMarcha = (exp.etapas || []).some((e) => DE_COMPRAS.has(e.key) && (e.estado === 'hecho' || e.estado === 'en_curso'));
  if (!enMarcha && faltaParaCompras(exp).length) return null;
  return { numero: numeroDePedido(exp), at: null };
}

/** Número para mostrar en guías, avisos y mensajes de logística. */
export function refPedido(exp) {
  return pedidoDe(exp)?.numero || exp?.cotizacion?.numero || exp?.id || '';
}
