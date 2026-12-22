/**
 * Permisos del panel por rol.
 *  - admin: todo.
 *  - comercial: cotizaciones, ventas, clientes, pagos, facturación, correos al cliente, diseño FV, metas.
 *  - compras: "Por comprar", proveedores, disponibilidad, bodegas, envíos y guías.
 * Lo que no está en ninguna lista queda solo para el admin.
 */

/** Etapas que maneja Compras (el resto de etapas son de Comercial). */
export const ETAPAS_COMPRAS = new Set([
  'disponibilidad',
  'compra_proveedor',
  'confirmacion_envio',
  'coordinacion_envio',
  'guia',
  'entrega',
  'logistica',
]);

const AMBOS = ['list', 'get', 'yo', 'save', 'etapa', 'correo', 'envia-estado', 'envia-tarifa', 'envia-cajas', 'resena'];

const COMERCIAL = [
  ...AMBOS,
  'inicio',
  'metas',
  'cot-list',
  'cot-get',
  'cot-pdf',
  'cot-numero',
  'cot-save',
  'cot-pdf-borrar',
  'cot-importar-tienda',
  'cot-estado',
  'cot-seguimiento',
  'cot-enviar',
  'compra-confirmada',
  'pago',
  'pago-borrar',
  'alegra-borrador',
  'alegra-emitir',
  'alegra-sync',
  'alegra-pendientes',
  'factura-auto',
  'pasar-compras',
  'encuestas',
  'encuesta-accion',
  'fv-list',
  'fv-get',
  'fv-save',
  'fv-del',
  'fv-datos',
  'correo-libre',
];

const COMPRAS = [
  ...AMBOS,
  'compras',
  'equipos',
  'oc-numero',
  'compra',
  'item-proveedor',
  'disp-info',
  'prov-consultado',
  'prov-confirmar',
  'item-bodega',
  'prov-catalogo',
  'prov-catalogos',
  'prov-alternativas',
  'prov-contactos',
  'bodegas',
  'envia-cotizar',
  'envia-guia',
  'envia-sucursales',
  'envia-guias',
  'envia-recogida',
  'envia-revision',
  'envia-tickets',
  'envia-anular',
  'envia-rastrear',
  'logistica',
  'correo-despacho',
];

/**
 * A nombre de quién está una cotización: 'comercial' (la registró Comercial, en un chat de Claude a su nombre o en el
 * panel), 'web' (página web), 'whatsapp' (bot) o 'admin' (todo lo demás).
 */
export function cotANombreDe(c) {
  if (c?.responsable === 'comercial') return 'comercial';
  if (c?.origen === 'web') return 'web';
  if (c?.origen === 'whatsapp') return 'whatsapp';
  return 'admin';
}
/** Comercial solo ve y trabaja las cotizaciones a su nombre. */
export function cotDeRol(rol, c) {
  return rol !== 'comercial' || cotANombreDe(c) === 'comercial';
}

const PERMITIDAS = { comercial: new Set(COMERCIAL), compras: new Set(COMPRAS) };

/** ¿Puede este rol usar la operación? */
export function puede(rol, op) {
  if (rol === 'admin') return true;
  return Boolean(PERMITIDAS[rol]?.has(op));
}

/** ¿Puede este rol cambiar esta etapa del expediente? */
export function puedeEtapa(rol, key) {
  if (rol === 'admin') return true;
  const deCompras = ETAPAS_COMPRAS.has(String(key || ''));
  return rol === 'compras' ? deCompras : rol === 'comercial' ? !deCompras : false;
}

const CAMPOS_COMPRA_ITEM = ['proveedor', 'costoUnit', 'codigoProveedor', 'bodega', 'compra', 'agotadoEn', 'consultadoAt'];
const CAMPOS_VENTA_ITEM = ['nombre', 'sku', 'cantidad', 'precioUnit'];

/**
 * Filtra un "save" de expediente según el rol, conservando lo que ese rol no maneja.
 * Comercial no toca costos ni proveedores; Compras no toca precios, cliente, pagos ni facturación.
 * @returns {{ ok: true, body: object } | { ok: false, error: string }}
 */
export function filtrarGuardado(rol, body, prev) {
  if (rol === 'admin') return { ok: true, body };
  if (!prev) {
    if (rol === 'comercial') return { ok: true, body: sinCamposCompra(body) };
    return { ok: false, error: 'Compras no puede crear ventas nuevas.' };
  }
  const prevItems = Array.isArray(prev.items) ? prev.items : [];
  if (rol === 'comercial') {
    const out = sinCamposCompra(body);
    if (Array.isArray(body.items)) {
      // Cada equipo conserva el costo y proveedor que ya tenía (se busca por nombre/SKU; si no, por posición).
      const usados = new Set();
      const buscar = (it, i) => {
        const clave = (x) => `${String(x.sku || '').trim()}|${String(x.nombre || '').trim().toLowerCase()}`;
        let j = prevItems.findIndex((p, k) => !usados.has(k) && clave(p) === clave(it));
        if (j < 0 && prevItems[i] && !usados.has(i) && String(prevItems[i].nombre || '').trim().toLowerCase() === String(it.nombre || '').trim().toLowerCase()) j = i;
        if (j < 0) return {};
        usados.add(j);
        return prevItems[j];
      };
      out.items = body.items.map((it, i) => {
        const p = buscar(it, i);
        const r = { ...it };
        for (const k of CAMPOS_COMPRA_ITEM) {
          if (p[k] !== undefined) r[k] = p[k];
          else delete r[k];
        }
        return r;
      });
    }
    return { ok: true, body: out };
  }
  if (rol === 'compras') {
    const out = { id: body.id };
    if (body.envio) out.envio = body.envio;
    if (body.notas !== undefined) out.notas = body.notas;
    if (body.correosActivos !== undefined) out.correosActivos = body.correosActivos;
    if (Array.isArray(body.items)) {
      // Mismos equipos y cantidades; Compras solo cambia proveedor, costo, código y bodega.
      out.items = prevItems.map((p, i) => {
        const it = body.items[i] || {};
        const r = { ...p };
        for (const k of ['proveedor', 'costoUnit', 'codigoProveedor', 'bodega']) if (it[k] !== undefined) r[k] = it[k];
        for (const k of CAMPOS_VENTA_ITEM) r[k] = p[k];
        return r;
      });
    }
    return { ok: true, body: out };
  }
  return { ok: false, error: 'No autorizado.' };
}

function sinCamposCompra(body) {
  const out = { ...body };
  delete out.costosAdicionales;
  return out;
}

/** Lo que ve cada rol de un expediente: Comercial no ve costos de proveedor ni margen. */
export function vistaExpediente(rol, e) {
  if (!e || rol === 'admin' || rol === 'compras') return e;
  const items = (e.items || []).map((it) => {
    const r = { ...it };
    delete r.costoUnit;
    delete r.codigoProveedor;
    return r;
  });
  const resumen = e.resumen ? { ...e.resumen } : e.resumen;
  if (resumen) {
    delete resumen.costo;
    delete resumen.margen;
    delete resumen.margenPct;
  }
  return { ...e, items, resumen, costosAdicionales: undefined };
}
