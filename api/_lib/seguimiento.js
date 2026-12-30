/**
 * Seguimiento de ventas aprobadas: "Compras en tienda" y "Proyectos" (instalaciones).
 * Cada expediente guarda cliente, ítems con proveedor, pagos, envío, factura y etapas.
 * Persistencia: Upstash Redis (sin vencimiento) + memoria de proceso como respaldo.
 */
import { getRedis, waKey } from './whatsapp-redis.js';
import { proveedorDeItem } from './proveedores.js';
import { correoLibre, correoPorEtapa } from './correos.js';
import { numeroDePedido, pedidoDe, refPedido } from './pedido.js';
import { listRecentCheckoutOrders } from './checkout-order-store.js';
import { ajustarPlantillaFactura, asegurarContacto, crearBorrador, leerFactura, registrarPago, repararUnidadesFactura, urlFactura } from './alegra.js';

const memExp = globalThis.__reikiSegExp || new Map();
globalThis.__reikiSegExp = memExp;

const IDX_KEY = waKey('segidx', 'all');

export const ESTADOS_ETAPA = ['pendiente', 'en_curso', 'hecho', 'no_aplica'];

/** Etapas por tipo. `ayuda` = qué hay que hacer para cerrarla. */
export const PLANTILLAS = {
  tienda: [
    { key: 'datos_facturacion', label: 'Datos del cliente para facturar', ayuda: 'Nombre o razón social, cédula/NIT, RUT si es empresa, correo para la factura electrónica, celular y dirección de entrega.' },
    { key: 'verificacion_pago', label: 'Verificación de pagos', ayuda: 'Confirmar que el dinero llegó a la cuenta (Wompi, Addi y SUMAS se confirman solos; transferencias y consignaciones se revisan en el banco).' },
    { key: 'factura', label: 'Facturación electrónica', ayuda: 'Con los datos completos y el pago verificado, la prefactura se crea sola en Alegra; revísala y emítela a la DIAN con el botón del panel. Se envía sola al correo del cliente.' },
    { key: 'disponibilidad', label: 'Disponibilidad de los equipos', ayuda: 'Confirmar existencias con el proveedor de cada equipo antes de comprar.' },
    { key: 'compra_proveedor', label: 'Compra a proveedores', ayuda: 'Pedir y pagar los equipos a cada proveedor; guardar su factura o remisión.' },
    { key: 'confirmacion_envio', label: 'Confirmación del envío con el cliente', ayuda: 'Confirmar dirección, ciudad, quién recibe, horario y valor del flete.' },
    { key: 'coordinacion_envio', label: 'Coordinación del envío', ayuda: 'Acordar con el proveedor o la transportadora el despacho (directo del proveedor o desde bodega).' },
    { key: 'guia', label: 'Envío del número de guía', ayuda: 'Enviar al cliente la transportadora y el número de guía.' },
    { key: 'entrega', label: 'Entrega', ayuda: 'Confirmar con el cliente que recibió completo y en buen estado.' },
  ],
  proyecto: [
    { key: 'contrato', label: 'Aprobación y firma del contrato', ayuda: 'Cotización aprobada, contrato de suministro e instalación firmado por ambas partes.' },
    { key: 'polizas', label: 'Pólizas del contrato', ayuda: 'Solo si el contrato las exige (cumplimiento, anticipo, calidad). Si no, dejar en "No aplica".', estadoInicial: 'no_aplica' },
    { key: 'datos_facturacion', label: 'Datos del cliente para facturar', ayuda: 'Cédula/NIT, RUT, correo de facturación, dirección del predio y número de cuenta o contrato del operador de red.' },
    { key: 'anticipo', label: 'Verificación del anticipo', ayuda: 'Confirmar en el banco el pago del anticipo pactado (p. ej. 60 %).' },
    { key: 'visita_tecnica', label: 'Visita técnica e ingeniería de detalle', ayuda: 'Verificar tensión de red, estado de la cubierta, punto de conexión, recorridos de cable; ajustar diseño y diagrama unifilar.' },
    { key: 'solicitud_or', label: 'Solicitud de conexión ante el operador de red', ayuda: 'Radicar la solicitud AGPE (formulario, unifilar, fichas técnicas) ante EPM, Afinia, Emcali u otro operador.' },
    { key: 'disponibilidad', label: 'Disponibilidad de los equipos', ayuda: 'Confirmar existencias de paneles, inversor, baterías y protecciones con cada proveedor.' },
    { key: 'compra_proveedor', label: 'Compra de equipos a proveedores', ayuda: 'Pedir y pagar equipos, estructura y materiales eléctricos.' },
    { key: 'logistica', label: 'Despacho de equipos a la obra', ayuda: 'Coordinar transporte de equipos y materiales al sitio y confirmar recepción completa.' },
    { key: 'programacion', label: 'Programación de cuadrilla', ayuda: 'Fecha de instalación acordada con el cliente, cuadrilla, herramientas, alturas y viáticos.' },
    { key: 'instalacion', label: 'Instalación', ayuda: 'Estructura, paneles, inversor, protecciones DC/AC, tablero, cableado y puesta a tierra.' },
    { key: 'puesta_marcha', label: 'Puesta en marcha y pruebas', ayuda: 'Pruebas de strings y aislamiento, configuración del inversor y del monitoreo en la app del cliente.' },
    { key: 'pago_instalacion', label: 'Verificación del pago contra instalación', ayuda: 'Confirmar el pago pactado al terminar la instalación (p. ej. 30 %).' },
    { key: 'retie', label: 'Inspección y dictamen RETIE', ayuda: 'Programar al inspector, corregir observaciones y obtener el dictamen.' },
    { key: 'legalizacion', label: 'Legalización AGPE ante el operador', ayuda: 'Entrega del dictamen, cambio o programación del medidor bidireccional y visita del operador de red.' },
    { key: 'pago_final', label: 'Verificación del pago final', ayuda: 'Confirmar el saldo final (p. ej. 10 % contra legalización).' },
    { key: 'factura', label: 'Generación de la factura', ayuda: 'Emitir la factura electrónica y enviarla al correo de facturación.' },
    { key: 'entrega_final', label: 'Entrega final al cliente', ayuda: 'Manuales, garantías, acta de entrega y capacitación de uso y monitoreo.' },
  ],
};

function nowIso() {
  return new Date().toISOString();
}

function todayCompact() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }).replace(/-/g, '');
}

function rid(n = 4) {
  return Math.random().toString(36).slice(2, 2 + n);
}

function str(v, max = 400) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0;
  const n = Number(String(v || '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function expKey(id) {
  return waKey('seg', id);
}

function orderLinkKey(orderId) {
  return waKey('segorder', orderId);
}

function etapasIniciales(tipo) {
  return (PLANTILLAS[tipo] || PLANTILLAS.tienda).map((p) => ({
    key: p.key,
    label: p.label,
    estado: p.estadoInicial || 'pendiente',
    fecha: null,
    nota: '',
  }));
}

function normItem(it) {
  const nombre = str(it.nombre || it.name || it.title, 300);
  const sku = str(it.sku || it.slug || it.id, 200);
  const prov = proveedorDeItem({ sku, name: nombre });
  const proveedor = str(it.proveedor, 80) || prov.proveedor;
  return {
    nombre,
    sku,
    cantidad: Math.max(1, num(it.cantidad ?? it.quantity ?? 1)),
    precioUnit: num(it.precioUnit ?? it.unitPrice ?? it.precio ?? it.price),
    costoUnit: num(it.costoUnit ?? it.costo ?? 0),
    proveedor,
    codigoProveedor: str(it.codigoProveedor, 80) || prov.codigoProveedor || '',
    disponibilidad: str(it.disponibilidad, 120),
    bodega: str(it.bodega, 40),
    consultadoAt: str(it.consultadoAt, 30),
    agotadoEn: Array.isArray(it.agotadoEn) ? [...new Set(it.agotadoEn.map((x) => str(x, 80)).filter(Boolean))].slice(0, 10) : [],
    compra: normCompra(it.compra),
  };
}

export const ESTADOS_COMPRA = ['por_pedir', 'pedido', 'recibido', 'no_aplica'];

/** Estado de compra de un equipo al proveedor (lo marca el equipo en "Por comprar"). */
function normCompra(c) {
  if (!c || typeof c !== 'object' || !ESTADOS_COMPRA.includes(c.estado)) return undefined;
  return {
    estado: c.estado,
    nota: str(c.nota, 200),
    fecha: str(c.fecha, 30) || nowIso(),
    pedidoAt: str(c.pedidoAt, 30) || (['pedido', 'recibido'].includes(c.estado) ? nowIso() : ''),
    recibidoAt: str(c.recibidoAt, 30) || (c.estado === 'recibido' ? nowIso() : ''),
  };
}

function normPago(p) {
  return {
    id: str(p.id, 20) || rid(6),
    fecha: str(p.fecha, 30) || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
    monto: num(p.monto),
    medio: str(p.medio, 60) || 'transferencia',
    referencia: str(p.referencia, 120),
    estado: p.estado === 'verificado' ? 'verificado' : 'por_verificar',
    nota: str(p.nota, 300),
    creadoAt: str(p.creadoAt, 30) || nowIso(),
    verificadoAt: p.estado === 'verificado' ? str(p.verificadoAt, 30) || nowIso() : '',
  };
}

/** Totales de pago y siguiente paso (no se guardan, se calculan). */
export function resumen(exp) {
  const total = num(exp.total) || (exp.items || []).reduce((a, it) => a + it.precioUnit * it.cantidad, 0);
  const pagos = exp.pagos || [];
  const pagado = pagos.filter((p) => p.estado === 'verificado').reduce((a, p) => a + p.monto, 0);
  const porVerificar = pagos.filter((p) => p.estado !== 'verificado').reduce((a, p) => a + p.monto, 0);
  const saldo = Math.max(0, total - pagado);
  let estadoPago = 'sin_pago';
  if (total > 0 && pagado >= total) estadoPago = 'completo';
  else if (pagado > 0) estadoPago = 'parcial';
  if (estadoPago !== 'completo' && porVerificar > 0) estadoPago = estadoPago === 'sin_pago' ? 'por_verificar' : 'parcial_por_verificar';

  const etapas = exp.etapas || [];
  const activas = etapas.filter((e) => e.estado !== 'no_aplica');
  const hechas = activas.filter((e) => e.estado === 'hecho').length;
  const siguiente = etapas.find((e) => e.estado === 'en_curso') || etapas.find((e) => e.estado === 'pendiente') || null;
  const plantilla = (PLANTILLAS[exp.tipo] || []).find((p) => siguiente && p.key === siguiente.key);

  const proveedores = {};
  (exp.items || []).forEach((it) => {
    const p = it.proveedor || 'Por confirmar';
    (proveedores[p] = proveedores[p] || []).push(`${it.cantidad} × ${it.nombre}`);
  });

  const costoEquipos = (exp.items || []).reduce((a, it) => a + (it.costoUnit || 0) * it.cantidad, 0);
  const costo = costoEquipos + num(exp.costosAdicionales);
  const conCosto = (exp.items || []).length > 0 && (exp.items || []).every((it) => it.costoUnit > 0);
  return {
    total,
    costo,
    margen: conCosto && total ? total - costo : null,
    margenPct: conCosto && total ? Math.round(((total - costo) / total) * 1000) / 10 : null,
    pagado,
    porVerificar,
    saldo,
    estadoPago,
    avance: activas.length ? Math.round((hechas / activas.length) * 100) : 0,
    hechas,
    totalEtapas: activas.length,
    siguiente: siguiente
      ? { key: siguiente.key, label: siguiente.label, estado: siguiente.estado, ayuda: plantilla ? plantilla.ayuda : '' }
      : null,
    proveedores,
  };
}

function ordenarEtapas(exp) {
  const orden = (PLANTILLAS[exp.tipo] || []).map((p) => p.key);
  if (!orden.length || !Array.isArray(exp.etapas)) return;
  const pos = (k) => (orden.indexOf(k) < 0 ? 999 : orden.indexOf(k));
  exp.etapas = exp.etapas.map((e, i) => [e, i]).sort((a, b) => pos(a[0].key) - pos(b[0].key) || a[1] - b[1]).map((x) => x[0]);
  const plant = Object.fromEntries((PLANTILLAS[exp.tipo] || []).map((p) => [p.key, p.label]));
  exp.etapas.forEach((e) => { if (plant[e.key]) e.label = plant[e.key]; });
}

/** Marca automáticamente lo que se puede deducir sin pisar lo que el equipo cambió a mano. */
function autoEtapas(exp) {
  ordenarEtapas(exp);
  const r = resumen(exp);
  const set = (key, estado, nota) => {
    const e = exp.etapas.find((x) => x.key === key);
    if (e && (e.estado === 'pendiente' || (estado === 'hecho' && e.estado === 'en_curso'))) {
      e.estado = estado;
      e.fecha = nowIso();
      if (nota && !e.nota) e.nota = nota;
    }
  };
  const c = exp.cliente || {};
  // Datos del cliente completos → etapa cerrada (en tienda también se necesita la dirección de entrega)
  const datosOk = c.nombre && c.documento && /@/.test(c.correo || '') && c.celular && (exp.tipo === 'proyecto' || (c.direccion && /,/.test(c.ciudad || '')));
  if (datosOk) set('datos_facturacion', 'hecho', 'Datos del cliente completos.');
  // Disponibilidad: todos los equipos con bodega de recogida confirmada (o ya pedidos al proveedor)
  const equipos = (exp.items || []).filter((it) => it.compra?.estado !== 'no_aplica' && it.sku !== 'ENVIO' && !/env[ií]o/i.test(it.nombre || ''));
  if (equipos.length && equipos.every((it) => it.bodega || ['pedido', 'recibido'].includes(it.compra?.estado))) set('disponibilidad', 'hecho', 'Disponibilidad confirmada: cada equipo tiene bodega de recogida.');
  if (exp.tipo === 'proyecto' && r.pagado > 0) set('anticipo', 'hecho', `Anticipo verificado: $${Math.round(r.pagado).toLocaleString('es-CO')}.`);
  if (exp.tipo === 'tienda' && r.estadoPago === 'completo') set('verificacion_pago', 'hecho', 'Pago total verificado.');
  if (exp.envio && exp.envio.guia) set('guia', 'en_curso', `Guía ${exp.envio.guia} registrada; falta avisar al cliente.`);
  if (exp.factura && exp.factura.numero) set('factura', 'hecho', `Factura ${exp.factura.numero}.`);
}

function pushHist(exp, by, texto) {
  exp.historial = [{ at: nowIso(), by: str(by, 40) || 'panel', texto: str(texto, 300) }, ...(exp.historial || [])].slice(0, 80);
}

async function persist(exp) {
  exp.updatedAt = nowIso();
  // Comercial terminó su parte: la venta pasa a Compras con su número de pedido (una sola vez)
  if (!exp.pedido?.numero) {
    const p = pedidoDe(exp);
    if (p) {
      exp.pedido = { numero: p.numero, at: nowIso() };
      pushHist(exp, 'sistema', `Pedido ${p.numero} generado: la venta pasa a Compras y logística.`);
    }
  }
  memExp.set(exp.id, exp);
  const redis = getRedis();
  if (redis) {
    await redis.set(expKey(exp.id), exp);
    await redis.sadd(IDX_KEY, exp.id);
  }
  return exp;
}

export async function getExpediente(id) {
  const k = str(id, 60);
  if (!k) return null;
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.get(expKey(k));
      if (raw) {
        const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
        memExp.set(k, v);
        return v;
      }
    } catch (err) {
      console.warn('[seguimiento] get', err?.message || err);
    }
  }
  return memExp.get(k) || null;
}

export async function listExpedientes() {
  const redis = getRedis();
  let ids = [];
  if (redis) {
    try {
      ids = (await redis.smembers(IDX_KEY)) || [];
    } catch (err) {
      console.warn('[seguimiento] smembers', err?.message || err);
    }
  }
  if (!ids.length) ids = Array.from(memExp.keys());
  const out = [];
  if (redis && ids.length) {
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const lote = ids.slice(i, i + 100);
        const vals = await redis.mget(...lote.map(expKey));
        vals.forEach((raw, j) => {
          if (!raw) return;
          const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
          memExp.set(lote[j], v);
          out.push(v);
        });
      }
      out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return out;
    } catch (err) {
      console.warn('[seguimiento] mget', err?.message || err);
      out.length = 0;
    }
  }
  for (const id of ids) {
    const e = await getExpediente(id);
    if (e) out.push(e);
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return out;
}

/**
 * Crea o actualiza. Campos aceptados: tipo, titulo, cliente, cotizacion, total, items, pagos,
 * condicionesPago, envio, factura, notas, estado, orderId, origen.
 */
export async function saveExpediente(input = {}, by = 'panel') {
  const prev = input.id ? await getExpediente(input.id) : null;
  const tipo = prev ? prev.tipo : input.tipo === 'proyecto' ? 'proyecto' : 'tienda';
  const exp = prev
    ? { ...prev }
    : {
        id: `${tipo === 'proyecto' ? 'P' : 'T'}-${todayCompact()}-${rid(4)}`,
        tipo,
        etapas: etapasIniciales(tipo),
        pagos: [],
        items: [],
        historial: [],
        estado: 'activo',
        notificado: false,
        origen: str(input.origen, 30) || 'panel',
        createdAt: nowIso(),
      };

  if (input.titulo !== undefined) exp.titulo = str(input.titulo, 200);
  const correoAntes = String(exp.cliente?.correo || '');
  if (input.cliente) {
    const c = input.cliente;
    exp.cliente = {
      ...(exp.cliente || {}),
      ...Object.fromEntries(
        ['nombre', 'documento', 'tipoDoc', 'ciudad', 'direccion', 'celular', 'correo', 'contacto']
          .filter((f) => c[f] !== undefined)
          .map((f) => [f, str(c[f], 200)])
      ),
    };
  }
  if (input.cotizacion) {
    exp.cotizacion = { ...(exp.cotizacion || {}), numero: str(input.cotizacion.numero ?? exp.cotizacion?.numero, 60), fecha: str(input.cotizacion.fecha ?? exp.cotizacion?.fecha, 30), url: str(input.cotizacion.url ?? exp.cotizacion?.url, 500) };
  }
  if (input.total !== undefined) exp.total = num(input.total);
  if (Array.isArray(input.items)) exp.items = input.items.map(normItem).filter((i) => i.nombre);
  if (Array.isArray(input.pagos)) exp.pagos = input.pagos.map(normPago).filter((p) => p.monto > 0);
  if (input.condicionesPago !== undefined) exp.condicionesPago = str(input.condicionesPago, 120);
  if (input.envio) exp.envio = { ...(exp.envio || {}), ...Object.fromEntries(['transportadora', 'guia', 'fechaDespacho', 'destino', 'valorFlete'].filter((f) => input.envio[f] !== undefined).map((f) => [f, str(input.envio[f], 120)])) };
  if (input.factura) exp.factura = { ...(exp.factura || {}), numero: str(input.factura.numero ?? exp.factura?.numero, 60), fecha: str(input.factura.fecha ?? exp.factura?.fecha, 30) };
  if (input.notas !== undefined) exp.notas = str(input.notas, 2000);
  if (input.fechaAprobacion) exp.fechaAprobacion = str(input.fechaAprobacion, 30);
  if (input.costosAdicionales !== undefined) exp.costosAdicionales = num(input.costosAdicionales);
  if (input.estado && ['activo', 'cerrado', 'cancelado'].includes(input.estado)) exp.estado = input.estado;
  if (input.orderId) exp.orderId = str(input.orderId, 80);
  if (!exp.titulo) exp.titulo = exp.cliente?.nombre || exp.cotizacion?.numero || exp.id;

  if (input.correosActivos !== undefined) exp.correosActivos = Boolean(input.correosActivos);
  if (input.compraConfirmadaOmitida !== undefined) exp.compraConfirmadaOmitida = Boolean(input.compraConfirmadaOmitida);

  const antes = snapshot(exp);
  autoEtapas(exp);
  pushHist(exp, by, prev ? 'Expediente actualizado.' : `Expediente creado (${tipo === 'proyecto' ? 'proyecto' : 'compra en tienda'}).`);
  if (!input._sinCorreoInicial && !input._sinCorreos) await notificarCambios(exp, antes, by);
  if (!input._sinCorreos && prev && !EMAIL_OK.test(correoAntes) && EMAIL_OK.test(String(exp.cliente?.correo || ''))) await reintentarSinCorreo(exp, by);
  const guardado = await persist(exp);
  return (await facturaAuto(guardado, by)) || guardado;
}

export async function updateEtapa(id, key, { estado, nota, fechaCliente } = {}, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const e = (exp.etapas || []).find((x) => x.key === key);
  if (!e) throw new Error('etapa_desconocida');
  const antes = snapshot(exp);
  if (fechaCliente !== undefined) e.fechaCliente = str(fechaCliente, 10);
  if (estado) {
    if (!ESTADOS_ETAPA.includes(estado)) throw new Error('estado_invalido');
    if (e.estado !== estado) {
      e.estado = estado;
      e.fecha = nowIso();
    }
  }
  if (nota !== undefined) e.nota = str(nota, 600);
  pushHist(exp, by, `Etapa "${e.label}" → ${e.estado}${nota ? `: ${str(nota, 120)}` : ''}`);
  // Si solo se agregó la fecha a una etapa ya marcada, reintenta su correo
  if (fechaCliente && !estado) antes[e.key] = '';
  await notificarCambios(exp, antes, by);
  return persist(exp);
}

/** Comercial pasa la venta a Compras antes de cerrar todas sus etapas (p. ej. la factura se emite después). */
export async function pasarACompras(id, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  if (exp.estado !== 'activo') throw new Error('La venta no está activa.');
  if (!exp.pedido?.numero) {
    exp.pedido = { numero: numeroDePedido(exp), at: nowIso(), por: str(by, 40) };
    pushHist(exp, by, `Pedido ${exp.pedido.numero} generado: se pasó a Compras y logística antes de cerrar todas las etapas de Comercial.`);
  }
  return persist(exp);
}

/** Reintenta el correo de una etapa en su estado actual (p. ej. tras completar el correo del cliente). */
export async function reenviarCorreo(id, key, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const e = (exp.etapas || []).find((x) => x.key === key);
  if (!e) throw new Error('etapa_desconocida');
  const r = await correoPorEtapa(exp, e, resumen(exp));
  if (!r) throw new Error('esta etapa no envía correo en su estado actual');
  pushHist(exp, by, r.enviado ? `Correo enviado al cliente: "${r.asunto}"` : `Correo no enviado (${e.label}): ${r.motivo}`);
  return persist(exp);
}

function snapshot(exp) {
  return Object.fromEntries((exp.etapas || []).map((e) => [e.key, e.estado]));
}

async function notificarCambios(exp, antes, by) {
  const r = resumen(exp);
  for (const e of exp.etapas || []) {
    if (antes[e.key] === e.estado) continue;
    try {
      const out = await correoPorEtapa(exp, e, r);
      if (out && out.motivo !== 'ya se había enviado') {
        pushHist(exp, by, out.enviado ? `Correo enviado al cliente: "${out.asunto}"` : `Correo no enviado (${e.label}): ${out.motivo}`);
      }
    } catch (err) {
      console.warn('[seguimiento] correo', err?.message || err);
    }
  }
}

export async function addPago(id, pago, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const p = normPago(pago || {});
  if (!p.monto) throw new Error('monto_obligatorio');
  const i = (exp.pagos || []).findIndex((x) => x.id === p.id);
  if (i >= 0) exp.pagos[i] = p;
  else exp.pagos = [...(exp.pagos || []), p];
  const antes = snapshot(exp);
  autoEtapas(exp);
  await notificarCambios(exp, antes, by);
  pushHist(exp, by, `Pago ${p.estado === 'verificado' ? 'verificado' : 'por verificar'}: $${p.monto.toLocaleString('es-CO')} (${p.medio}).`);
  let out = await persist(exp);
  out = (await facturaAuto(out, by)) || out;
  // Factura ya emitida en Alegra: el pago verificado se registra allá de una vez.
  if (p.estado === 'verificado' && out.factura?.alegraId && out.factura?.numero) {
    try {
      const s = await sincronizarFacturaAlegra(id, by);
      if (s?.exp) return s.exp;
    } catch (err) {
      console.warn('[seguimiento] pago → Alegra', err?.message || err);
    }
  }
  return out;
}

/** Elimina un pago mal digitado. Si con eso la venta deja de estar pagada, reabre la verificación de pagos. */
export async function borrarPago(id, pagoId, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const p = (exp.pagos || []).find((x) => x.id === String(pagoId));
  if (!p) return exp;
  exp.pagos = exp.pagos.filter((x) => x.id !== p.id);
  pushHist(exp, by, `Pago eliminado: $${Number(p.monto).toLocaleString('es-CO')} (${p.medio}${p.referencia ? ' · ' + p.referencia : ''}, ${p.fecha}).`);
  const r = resumen(exp);
  for (const k of ['verificacion_pago', 'anticipo']) {
    const et = (exp.etapas || []).find((x) => x.key === k);
    const sigue = k === 'anticipo' ? r.pagado > 0 : r.estadoPago === 'completo';
    if (et && et.estado === 'hecho' && !sigue) {
      et.estado = 'pendiente';
      et.nota = `Reabierta: se eliminó un pago de $${Number(p.monto).toLocaleString('es-CO')}.`;
    }
  }
  if (exp.factura?.alegraPagoId && p.estado === 'verificado')
    pushHist(exp, by, 'Ojo: los pagos de esta venta ya estaban registrados en Alegra; revisa allá el recibo de caja.');
  return persist(exp);
}

/** Revisa en Alegra las prefacturas del panel: si ya se emitieron, guarda el número y registra los pagos verificados. */
export async function sincronizarPendientesAlegra(by = 'claude') {
  const todos = await listExpedientes();
  const res = [];
  for (const e of todos) {
    const f = e.factura || {};
    if (!f.alegraId || e.estado === 'cancelado') continue;
    const r = resumen(e);
    const pendiente = !f.numero || (f.alegraEstado !== 'closed' && r.pagado > 0);
    if (!pendiente) continue;
    try {
      const s = await sincronizarFacturaAlegra(e.id, by);
      res.push({ id: e.id, numero: s?.factura?.numero || '', emitida: Boolean(s?.factura?.emitida), pago: s?.pago || null });
    } catch (err) {
      res.push({ id: e.id, error: String(err?.message || err).slice(0, 200) });
    }
  }
  return res;
}

/** Medio de pago del pedido web según la pasarela que lo aprobó. */
function medioPasarela(order) {
  const g = String(order?.gateway || '').toLowerCase();
  if (g === 'addi') return 'Addi';
  if (g === 'sumas') return 'SUMAS';
  return 'Wompi';
}

/** Referencia de la pasarela para conciliar (transacción Wompi, solicitud Addi o crédito SUMAS). */
function referenciaPasarela(order) {
  return order.wompiTransactionId || order.addiApplicationId || order.sumasCreditNumber || order.sumasNut || order.orderId;
}

/** Pedido web aprobado (Wompi/Addi/SUMAS) → expediente de compra en tienda, una sola vez. */
export async function expedienteDesdePedido(order) {
  if (!order || !order.orderId) return null;
  const redis = getRedis();
  const link = orderLinkKey(order.orderId);
  if (redis) {
    const ya = await redis.get(link);
    if (ya) return null;
    const ok = await redis.set(link, 'creando', { nx: true, ex: 600 });
    if (!ok) return null;
  }
  const c = order.client || {};
  const dir = order.shippingAddress || {};
  // Pago en línea con el link de una cotización (orderId "COT041126004R3-…"): el pedido no trae ítems; se toman de la cotización.
  let cot = null;
  const m = /^(COT|CT)(\d{9})/i.exec(String(order.orderId));
  if (m) {
    try {
      const { getCotizacion } = await import('./cotizaciones.js');
      cot = (await getCotizacion(m[1].toUpperCase() + m[2])) || null;
    } catch (err) {
      console.warn('[seguimiento] cotización del pedido', err?.message || err);
    }
  }
  // Pago (total o parcial) de una cotización que ya tiene venta: se agrega como pago a esa venta, sin crear otra
  if (cot && cot.expedienteId && (await getExpediente(cot.expedienteId))) {
    const pagoWeb = {
      fecha: String(order.paidAt || order.updatedAt || order.createdAt || '').slice(0, 10),
      monto: order.totalAmount,
      medio: medioPasarela(order),
      referencia: referenciaPasarela(order),
      estado: 'verificado',
      nota: `Pago en línea (pedido ${order.orderId}). Aprobado por la pasarela.`,
    };
    const exp0 = await addPago(cot.expedienteId, pagoWeb, 'tienda web');
    if (redis) await redis.set(link, cot.expedienteId);
    return exp0;
  }
  const itemsPedido = (order.items || []).map((it) => ({ nombre: it.name, sku: it.sku, cantidad: it.quantity, precioUnit: it.unitPrice }));
  const itemsCot = cot
    ? (cot.items || []).map((it) => ({ nombre: it.nombre, sku: it.sku || (it.comprar === false && /env[ií]o/i.test(it.nombre) ? 'ENVIO' : ''), cantidad: it.cantidad, precioUnit: it.precioUnit, proveedor: it.proveedor, ...(it.comprar === false ? { compra: { estado: 'no_aplica' } } : {}) }))
    : [];
  const exp = await saveExpediente(
    {
      tipo: cot && cot.tipo === 'proyecto' ? 'proyecto' : 'tienda',
      origen: 'web',
      orderId: order.orderId,
      // Pedidos web viejos (más de 48 h): no mandar correos de etapas ya cumplidas al crearlos
      _sinCorreoInicial: Date.now() - (Date.parse(order.paidAt || order.updatedAt || order.createdAt || '') || 0) > 48 * 3600000,
      titulo: c.fullName || order.orderId,
      cliente: {
        nombre: c.fullName,
        documento: c.idNumber,
        tipoDoc: c.idType,
        celular: c.phone,
        correo: c.email,
        ciudad: [dir.city, dir.department].filter(Boolean).join(', '),
        direccion: dir.lineOne || dir.address || '',
      },
      cotizacion: cot ? { numero: cot.numero, fecha: String(order.createdAt || '').slice(0, 10), url: '' } : { numero: `Pedido web ${order.orderId}`, fecha: String(order.createdAt || '').slice(0, 10) },
      total: order.totalAmount,
      items: itemsPedido.length ? itemsPedido : itemsCot,
      ...(cot ? { notas: `Pagado en línea con el link de la ${cot.numero} (pedido ${order.orderId}).` } : {}),
      pagos: [
        {
          fecha: String(order.paidAt || order.updatedAt || order.createdAt || '').slice(0, 10),
          monto: order.totalAmount,
          medio: medioPasarela(order),
          referencia: referenciaPasarela(order),
          estado: 'verificado',
          nota: 'Aprobado por la pasarela.',
        },
      ],
    },
    'tienda web'
  );
  if (redis) await redis.set(link, exp.id);
  if (cot && !cot.expedienteId) {
    try {
      const { guardarCotizacion } = await import('./cotizaciones.js');
      await guardarCotizacion({ id: cot.id, expedienteId: exp.id }, 'tienda web');
    } catch (err) {
      console.warn('[seguimiento] enlazar cotización', err?.message || err);
    }
  }
  // Compra confirmada también para pedidos de la tienda en línea (no para pedidos viejos que se importan tarde)
  if (!(Date.now() - (Date.parse(order.paidAt || order.updatedAt || order.createdAt || '') || 0) > 48 * 3600000)) {
    try {
      await correoCompraConfirmada(exp.id, 'tienda web');
    } catch (err) {
      console.warn('[seguimiento] compra confirmada web', err?.message || err);
    }
    return (await getExpediente(exp.id)) || exp;
  }
  return exp;
}


/** Pedidos web aprobados de los últimos 30 días → expedientes de compra en tienda. */
export async function sincronizarPedidosWeb() {
  try {
    const orders = await listRecentCheckoutOrders(30);
    for (const o of orders) {
      if (String(o.status || '').toLowerCase() === 'approved') await expedienteDesdePedido(o);
    }
  } catch (err) {
    console.warn('[seguimiento] sync pedidos web', err?.message || err);
  }
}

/** Fecha en que se aprobó la venta (para métricas). */
export function fechaAprobacion(e) {
  return e.fechaAprobacion || e.createdAt;
}

/**
 * Cambia el estado de compra de varios equipos. cambios: [{ id, idx, estado, nota? }]
 * y ajusta las etapas "Disponibilidad" y "Compra a proveedores" de cada venta.
 */
export async function actualizarCompras(cambios = [], by = 'panel') {
  const porExp = new Map();
  for (const c of cambios) {
    if (!c || !c.id || !ESTADOS_COMPRA.includes(c.estado)) continue;
    if (!porExp.has(c.id)) porExp.set(c.id, []);
    porExp.get(c.id).push(c);
  }
  const salida = [];
  for (const [id, lista] of porExp) {
    const exp = await getExpediente(id);
    if (!exp) continue;
    const antes = Object.fromEntries((exp.etapas || []).map((e) => [e.key, e.estado]));
    const textos = [];
    for (const c of lista) {
      const it = (exp.items || [])[Number(c.idx)];
      if (!it) continue;
      const prev = it.compra || {};
      const ahora = nowIso();
      it.compra = {
        estado: c.estado,
        nota: c.nota !== undefined ? str(c.nota, 200) : prev.nota || '',
        fecha: ahora,
        pedidoAt: ['pedido', 'recibido'].includes(c.estado) ? prev.pedidoAt || ahora : '',
        recibidoAt: c.estado === 'recibido' ? prev.recibidoAt || ahora : '',
      };
      const txt = { por_pedir: 'por pedir', pedido: 'pedido al proveedor', recibido: 'recibido', no_aplica: 'no se compra' }[c.estado];
      textos.push(`${it.cantidad} × ${it.nombre}: ${txt}${it.compra.nota ? ` (${it.compra.nota})` : ''}`);
    }
    const aComprar = (exp.items || []).filter((it) => it.compra?.estado !== 'no_aplica');
    const set = (key, estado, nota) => {
      const e = (exp.etapas || []).find((x) => x.key === key);
      if (!e || e.estado === 'hecho' || e.estado === 'no_aplica' || e.estado === estado) return;
      if (estado === 'en_curso' && e.estado !== 'pendiente') return;
      e.estado = estado;
      e.fecha = nowIso();
      if (nota && !e.nota) e.nota = nota;
    };
    const algunoPedido = aComprar.some((it) => ['pedido', 'recibido'].includes(it.compra?.estado));
    if (algunoPedido) set('disponibilidad', 'hecho', 'Confirmada al pedir a los proveedores.');
    if (aComprar.length && aComprar.every((it) => it.compra?.estado === 'recibido')) set('compra_proveedor', 'hecho', 'Todos los equipos recibidos del proveedor.');
    else if (!aComprar.length && (exp.items || []).length) set('compra_proveedor', 'no_aplica');
    else if (algunoPedido) set('compra_proveedor', 'en_curso', 'Equipos pedidos a los proveedores.');
    pushHist(exp, by, `Compras: ${textos.join('; ')}`.slice(0, 300));
    await notificarCambios(exp, antes, by);
    salida.push(await persist(exp));
  }
  return salida;
}

/** Envía un correo redactado al cliente del expediente y lo deja en el historial. */
export async function enviarCorreoLibre(id, datos, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const r = await correoLibre(exp, datos);
  pushHist(exp, by, r.enviado ? `Correo enviado al cliente: "${r.asunto}"` : `Correo no enviado ("${r.asunto}"): ${r.motivo}`);
  const out = await persist(exp);
  return { exp: out, ...r };
}

const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const copTxt = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');

function docTxt(doc) {
  const d = String(doc || '').trim().replace(/^(nit|c\.?\s?c\.?|cc)\s*[:.]?\s*/i, '');
  if (!d) return '';
  const solo = d.replace(/\D/g, '');
  const esNit = /-/.test(d) || (/^9\d{8}/.test(solo) && solo.length <= 10);
  if (esNit) return `NIT ${d}`;
  return `C.C. ${Number(solo).toLocaleString('es-CO')}`;
}

/** Texto del correo "Compra confirmada" (tienda) o "Proyecto confirmado" (proyecto) al aceptar la cotización. */
export function textoCompraConfirmada(exp) {
  const r = resumen(exp);
  const cl = exp.cliente || {};
  const proyecto = exp.tipo === 'proyecto';
  const num = (exp.cotizacion && exp.cotizacion.numero) || exp.id;
  const segun = /^Pedido web/i.test(num) ? 'su pedido en nuestra tienda en línea' : `la cotización ${num}`;
  const empresa = /\b(s\.?\s?a\.?\s?s|ltda|s\.?a\.?|e\.?s\.?p|corporaci[oó]n|fundaci[oó]n|asociaci[oó]n|comunidad|cooperativa|inversiones|empresa)\b/i.test(cl.nombre || '') || /^9\d{8}/.test(String(cl.documento || '').replace(/\D/g, ''));
  const primer = empresa ? '' : String(cl.nombre || '').trim().split(/\s+/)[0] || '';
  const items = (exp.items || []).map((i) => `• ${i.cantidad} ${i.nombre}${Number(i.precioUnit) > 0 ? '' : ' (incluido sin costo)'}`);
  const pasos = [];
  if (r.estadoPago === 'completo') {
    // pagado
  } else if (r.pagado > 0) {
    pasos.push(`• Recibimos ${copTxt(r.pagado)}. El saldo pendiente es ${copTxt(r.saldo)}${exp.condicionesPago ? ` (${exp.condicionesPago})` : ''}; cuando lo pague, envíenos el comprobante por este medio o por WhatsApp al +57 300 405 2638.`);
  } else if (proyecto) {
    pasos.push(`• Para iniciar, por favor realice el anticipo acordado${exp.condicionesPago ? ` (${exp.condicionesPago})` : ''} y envíenos el comprobante por este medio o por WhatsApp al +57 300 405 2638.`);
  } else {
    pasos.push('• Para alistar su pedido, por favor realice el pago y envíenos el comprobante por este medio o por WhatsApp al +57 300 405 2638.');
  }
  if (proyecto) {
    pasos.push('• Le enviaremos el contrato para su firma y programaremos la visita técnica para confirmar las medidas y el punto de conexión.');
    pasos.push('• Con el anticipo compramos los equipos y le confirmamos la fecha de instalación.');
  } else {
    pasos.push('• Alistamos sus equipos y los despachamos desde Bogotá. Cuando salgan le enviaremos el número de guía de la transportadora para que pueda hacer seguimiento.');
  }
  if (cl.nombre && cl.documento) pasos.push(`• Su factura electrónica se emitirá a nombre de ${cl.nombre}, ${docTxt(cl.documento)}, y le llegará a este correo.`);
  else pasos.push('• Para emitir su factura electrónica, por favor envíenos su nombre completo o razón social y su número de cédula o NIT.');
  if (!proyecto) {
    if (cl.direccion) pasos.push(`• Por favor confírmenos la dirección de entrega: ${cl.direccion}${cl.ciudad ? `, ${cl.ciudad}` : ''}, y el nombre y teléfono de quien recibe.`);
    else pasos.push('• Por favor envíenos la dirección completa de entrega (ciudad y departamento) y el nombre y teléfono de quien recibe.');
  } else if (!cl.direccion) {
    pasos.push('• Por favor confírmenos la dirección exacta donde se hará la instalación.');
  }
  const inicio = proyecto
    ? `Le confirmamos que su proyecto${exp.titulo ? ` (${exp.titulo})` : ''} quedó aprobado según ${segun}. Muchas gracias por confiar en Reiki Energía Solar.`
    : r.estadoPago === 'completo'
      ? `Le confirmamos que recibimos su pago por ${copTxt(r.pagado)} y que su compra quedó confirmada según ${segun}. Muchas gracias por confiar en Reiki Energía Solar.`
      : `Le confirmamos que su compra quedó confirmada según ${segun}. Muchas gracias por confiar en Reiki Energía Solar.`;
  const cuerpo = [
    `Buen día${primer ? `, ${primer}` : ''}:`,
    '',
    inicio,
    '',
    proyecto ? 'Resumen del proyecto:' : 'Resumen de su pedido:',
    ...items,
    '',
    `${r.estadoPago === 'completo' ? 'Total pagado' : 'Total'}: ${copTxt(r.total)} (IVA incluido)`,
    '',
    'Próximos pasos:',
    ...pasos,
    '',
    ...(proyecto ? [] : ['Al recibir el envío, revise la caja frente a la transportadora antes de firmar. Si nota algún daño, déjelo anotado en la guía y escríbanos de inmediato.', '']),
    'Quedamos atentos a cualquier inquietud.',
    '',
    'Atentamente,',
    '',
    proyecto ? 'Equipo de Proyectos' : 'Equipo de Logística',
    'Reiki Energía Solar S.A.S. · NIT 901.942.389-1',
    '+57 300 405 2638 · info@reikisolar.com.co',
    'www.reikisolar.com.co',
  ].join('\n');
  const asunto = `${proyecto ? 'Proyecto confirmado' : 'Compra confirmada'} – Cotización ${num} | Reiki Energía Solar`;
  return { asunto, cuerpo };
}

/** Envía una sola vez el correo de compra/proyecto confirmado del expediente. */
export async function correoCompraConfirmada(id, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  if (exp.correosActivos === false) return { enviado: false, motivo: 'avisos desactivados para este cliente' };
  if ((exp.correos || []).some((c) => c.clave === 'compra_confirmada' && c.estado === 'enviado')) return { enviado: false, motivo: 'ya se había enviado', yaEnviado: true };
  const { asunto, cuerpo } = textoCompraConfirmada(exp);
  const r = await correoLibre(exp, { asunto, cuerpo, clave: 'compra_confirmada', etapa: exp.tipo === 'proyecto' ? 'Proyecto confirmado' : 'Compra confirmada' });
  pushHist(exp, by, r.enviado ? `Correo enviado al cliente: "${r.asunto}"` : `Correo no enviado ("${r.asunto}"): ${r.motivo}`);
  await persist(exp);
  return r;
}

/** Correo de despacho con el rótulo de la transportadora y la Guía de despacho de Reiki (vista previa si enviar=false). */
export async function enviarCorreoDespacho(id, enviar = true, by = 'panel', { soloGuia } = {}) {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const { correoDespacho } = await import('./correos.js');
  const r = await correoDespacho(exp, { enviar, soloGuia });
  if (enviar) {
    pushHist(exp, by, r.enviado ? `Correo de despacho con documentos enviado: "${r.asunto}" (${(r.adjuntos || []).join(', ')})` : `Correo de despacho no enviado: ${r.motivo}`);
    await persist(exp);
  }
  return r;
}

/** Al agregar el correo del cliente, envía los avisos que quedaron pendientes por falta de correo (solo de etapas que siguen en ese estado). */
async function reintentarSinCorreo(exp, by) {
  const r = resumen(exp);
  const correos = exp.correos || [];
  // Compra/proyecto confirmado que no salió porque al aceptar la cotización el cliente no tenía correo
  if ((exp.origen === 'cotizacion' || exp.origen === 'web') && !exp.compraConfirmadaOmitida && exp.correosActivos !== false && !correos.some((c) => c.clave === 'compra_confirmada' && c.estado === 'enviado')) {
    try {
      const { asunto, cuerpo } = textoCompraConfirmada(exp);
      const out = await correoLibre(exp, { asunto, cuerpo, clave: 'compra_confirmada', etapa: exp.tipo === 'proyecto' ? 'Proyecto confirmado' : 'Compra confirmada' });
      pushHist(exp, by, out.enviado ? `Correo enviado al cliente al registrar su correo: "${out.asunto}"` : `Correo no enviado ("${out.asunto}"): ${out.motivo}`);
    } catch (err) {
      console.warn('[seguimiento] compra confirmada al registrar correo', err?.message || err);
    }
  }
  for (const e of exp.etapas || []) {
    const clave = `${e.key}:${e.estado}`;
    const fallo = correos.some((c) => c.clave === clave && c.estado === 'no_enviado' && /no tiene correo/.test(c.motivo || ''));
    const yaEnviado = correos.some((c) => c.clave === clave && c.estado === 'enviado');
    if (!fallo || yaEnviado) continue;
    try {
      const out = await correoPorEtapa(exp, e, r);
      if (out) pushHist(exp, by, out.enviado ? `Correo enviado al cliente al registrar su correo: "${out.asunto}"` : `Correo no enviado (${e.label}): ${out.motivo}`);
    } catch (err) {
      console.warn('[seguimiento] reintento correo', err?.message || err);
    }
  }
}

/* ---------------- Factura en Alegra ---------------- */

/** Crea (o reutiliza) la prefactura en borrador en Alegra y devuelve el enlace para abrirla. */
export async function prepararFacturaAlegra(id, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const f = exp.factura || {};
  if (f.alegraId) {
    try {
      const actual = await leerFactura(f.alegraId);
      if (!actual.emitida && actual.estado !== 'void') {
        await asegurarContacto(exp).catch((err) => console.warn('[alegra] contacto', err?.message || err));
        const unidades = await repararUnidadesFactura(f.alegraId).catch((err) => [{ ok: false, error: err?.message || String(err) }]);
        const fallo = unidades.find((u) => !u.ok);
        if (fallo) throw new Error(`No se pudo poner la unidad de medida a un ítem en Alegra: ${fallo.error}`);
        // Si la venta cambió (precios, ítems) desde que se creó el borrador, se reescribe el mismo borrador.
        if (Math.abs((actual.total || 0) - resumen(exp).total) > 2) {
          const b = await crearBorrador(exp, f.alegraId);
          exp.factura = { ...f, alegraTotal: b.total, alegraActualizada: nowIso() };
          pushHist(exp, by, `Prefactura en Alegra actualizada con los datos de la venta: $${Math.round(b.total).toLocaleString('es-CO')}.`);
          await persist(exp);
          return { exp, url: urlFactura(f.alegraId), reutilizada: true, actualizada: true, factura: { ...actual, total: b.total }, unidades };
        }
        const plantilla = await ajustarPlantillaFactura(f.alegraId).catch((err) => ({ ok: false, error: err?.message || String(err) }));
        return { exp, url: urlFactura(f.alegraId), reutilizada: true, factura: actual, unidades, plantilla };
      }
      if (actual.emitida) return { exp: await sincronizarFacturaAlegra(id, by).then((r) => r.exp), url: urlFactura(f.alegraId), yaEmitida: true, factura: actual };
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }
  const b = await crearBorrador(exp);
  exp.factura = { ...f, alegraId: b.alegraId, alegraUrl: b.url, alegraEstado: 'draft', alegraTotal: b.total, alegraCreada: nowIso(), avisoAlegra: b.aviso || '', errorAuto: '' };
  if (b.aviso) pushHist(exp, by, `Alegra: ${b.aviso.slice(0, 200)}`);
  pushHist(
    exp,
    by,
    `Prefactura creada en Alegra (borrador, sin emitir) por $${Math.round(b.total).toLocaleString('es-CO')}` +
      (b.contacto.creado ? `; cliente creado en Alegra` : '') +
      (Math.abs(b.diferencia) > 2 ? `; OJO: difiere $${Math.round(b.diferencia).toLocaleString('es-CO')} del total de la venta` : '')
  );
  const e = (exp.etapas || []).find((x) => x.key === 'factura');
  if (e && e.estado === 'pendiente') {
    e.estado = 'en_curso';
    e.fecha = nowIso();
    if (!e.nota) e.nota = 'Prefactura en borrador en Alegra: revisar y emitir.';
  }
  await persist(exp);
  return { exp, url: b.url, borrador: b };
}

/** Respuesta del cliente a la encuesta de satisfacción (enlace firmado). */
export async function guardarEncuesta(id, body = {}) {
  const exp = await getExpediente(id);
  if (!exp) return null;
  if (exp.encuesta?.respuesta) throw new Error('Esta encuesta ya fue respondida. ¡Gracias!');
  const { normalizarRespuestas } = await import('./encuestas.js');
  const respuesta = normalizarRespuestas(exp.tipo, body);
  exp.encuesta = { ...(exp.encuesta || {}), respuesta, respondidaAt: nowIso() };
  pushHist(exp, 'cliente', `Respondió la encuesta de satisfacción: ${respuesta.nps}/10${respuesta.mejorar ? ` · Mejorar: ${respuesta.mejorar.slice(0, 120)}` : ''}`);
  return persist(exp);
}

/** El cliente abrió el enlace de la reseña de Google (solo se anota la primera vez). */
export async function marcarResenaAbierta(id, via = '') {
  const exp = await getExpediente(id);
  if (!exp || exp.resena?.abiertaAt) return null;
  exp.resena = { ...(exp.resena || {}), abiertaAt: nowIso(), via: str(via, 20) };
  pushHist(exp, 'cliente', 'Abrió el enlace para dejar la reseña en Google.');
  return persist(exp);
}

/** La asesora pidió la reseña por WhatsApp desde el panel. */
export async function marcarResenaWhatsapp(id, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  exp.resena = { ...(exp.resena || {}), whatsappAt: nowIso(), whatsappPor: str(by, 40) };
  pushHist(exp, by, 'Reseña de Google pedida por WhatsApp.');
  return persist(exp);
}

/** Recordatorio único de la reseña (lo corre la revisión programada de guías). */
export async function recordatoriosResena() {
  const { recordarResenas } = await import('./resenas.js');
  const { enviarRecordatorioResena } = await import('./correos.js');
  return recordarResenas({
    listar: listExpedientes,
    enviar: enviarRecordatorioResena,
    guardar: async (id, r) => {
      const exp = await getExpediente(id);
      if (!exp) return;
      // Se marca aunque falle: es un solo intento, para no insistirle a nadie.
      exp.resena = { ...(exp.resena || {}), recordatorioAt: nowIso(), recordatorioOk: !!r.enviado };
      exp.correos = [{ clave: 'resena:recordatorio', etapa: 'Recordatorio de reseña en Google', para: r.para || '', asunto: r.asunto || '', estado: r.enviado ? 'enviado' : 'no_enviado', motivo: r.motivo || '', at: nowIso() }, ...(exp.correos || [])].slice(0, 50);
      pushHist(exp, 'sistema', r.enviado ? 'Recordatorio de reseña en Google enviado al cliente.' : `Recordatorio de reseña no enviado: ${r.motivo}`);
      await persist(exp);
    },
  });
}

/** Encuesta desde el panel: reenviar al cliente o marcar que ya se contactó a un cliente insatisfecho. */
export async function accionEncuesta(id, accion, by = 'panel', nota = '') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  if (accion === 'contactado') {
    exp.encuesta = { ...(exp.encuesta || {}), contactadoAt: nowIso(), contactadoPor: str(by, 40), notaContacto: str(nota, 300) };
    pushHist(exp, by, `Cliente contactado por la encuesta${nota ? `: ${str(nota, 200)}` : ''}.`);
    await persist(exp);
    return { exp };
  }
  const { enviarEncuesta } = await import('./correos.js');
  const r = await enviarEncuesta(exp, { forzar: true });
  if (r.enviado) pushHist(exp, by, 'Encuesta de satisfacción enviada al cliente.');
  await persist(exp);
  return { exp, ...r };
}

/** ¿La venta ya puede facturarse? Datos completos + pago total verificado (tienda) y sin prefactura todavía. */
export function listaParaFacturar(exp) {
  if (!exp || exp.tipo !== 'tienda' || exp.estado !== 'activo') return false;
  const f = exp.factura || {};
  if (f.alegraId || f.numero) return false;
  const et = (k) => (exp.etapas || []).find((x) => x.key === k)?.estado;
  return et('datos_facturacion') === 'hecho' && resumen(exp).estadoPago === 'completo' && et('factura') !== 'no_aplica' && et('factura') !== 'hecho';
}

/** Crea sola la prefactura (borrador) en Alegra apenas la venta está lista para facturar. No emite a la DIAN. */
export async function facturaAuto(exp, by = 'panel') {
  try {
    if (!listaParaFacturar(exp)) return null;
    const { alegraConfigurado } = await import('./alegra.js');
    if (!alegraConfigurado()) return null;
    const r = await prepararFacturaAlegra(exp.id, by);
    return r?.exp || null;
  } catch (err) {
    const e2 = await getExpediente(exp.id);
    if (e2) {
      pushHist(e2, by, `No se pudo crear sola la prefactura en Alegra: ${String(err?.message || err).slice(0, 180)}`);
      e2.factura = { ...(e2.factura || {}), errorAuto: String(err?.message || err).slice(0, 200), errorAutoAt: nowIso() };
      await persist(e2);
      return e2;
    }
    return null;
  }
}

/** Prefacturas automáticas para todas las ventas listas (y reordena las etapas de las ventas activas). */
export async function facturasPendientesAuto(by = 'claude') {
  const res = [];
  for (const e of await listExpedientes()) {
    if (e.estado !== 'activo') continue;
    const antes = (e.etapas || []).map((x) => x.key + x.label).join();
    ordenarEtapas(e);
    if ((e.etapas || []).map((x) => x.key + x.label).join() !== antes) await persist(e);
    if (!listaParaFacturar(e)) continue;
    const r = await facturaAuto(e, by);
    const f = (r || e).factura || {};
    res.push({ id: e.id, cliente: e.cliente?.nombre, alegraId: f.alegraId || '', error: f.alegraId ? '' : f.errorAuto || '' });
  }
  return res;
}

/** Emite a la DIAN la prefactura de la venta (con fecha de hoy y los datos actuales) y la sincroniza. */
export async function emitirFacturaAlegra(id, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  if (exp.factura?.numero) throw new Error(`Esta venta ya tiene la factura ${exp.factura.numero}.`);
  let f = exp.factura || {};
  if (!f.alegraId) {
    const r = await prepararFacturaAlegra(id, by);
    f = r?.exp?.factura || {};
    if (!f.alegraId) throw new Error('No se pudo crear la prefactura en Alegra.');
  }
  const { emitirFactura } = await import('./alegra.js');
  const fresco = await getExpediente(id);
  await crearBorrador(fresco, f.alegraId); // fecha de hoy, contacto y valores actuales
  const r = await emitirFactura(f.alegraId);
  pushHist(fresco, by, 'Factura enviada a la DIAN desde el panel.');
  await persist(fresco);
  const s = await sincronizarFacturaAlegra(id, by);
  if (!s?.factura?.emitida) throw new Error(`Alegra no confirmó la emisión: ${String(r?.detalle || 'revisa la prefactura en Alegra').slice(0, 250)}`);
  return s;
}

/** Lee la factura en Alegra; si ya se emitió guarda el número (cierra la etapa y avisa al cliente) y registra el pago. */
export async function sincronizarFacturaAlegra(id, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const f = exp.factura || {};
  if (!f.alegraId) throw new Error('Esta venta no tiene prefactura en Alegra.');
  const a = await leerFactura(f.alegraId);
  const out = { factura: a, pago: null };
  if (!a.emitida) {
    exp.factura = { ...f, alegraEstado: a.estado };
    await persist(exp);
    return { exp, ...out };
  }
  const r = resumen(exp);
  let pago = null;
  // Lo verificado en el panel que todavía no está como pago en Alegra (sirve para pagos completos, abonos y saldos).
  const falta = Math.round(r.pagado - a.pagado);
  if (a.saldo > 0 && falta > 0) {
    try {
      pago = await registrarPago(a, exp, falta);
    } catch (err) {
      pushHist(exp, by, `No se pudo registrar el pago en Alegra: ${String(err.message).slice(0, 150)}`);
    }
  }
  const yaNumerada = f.numero === a.numero;
  const pagoIds = [...new Set([...(String(f.alegraPagoId || '').split(',').filter(Boolean)), ...a.pagoIds, ...(pago ? [pago.id] : [])])];
  await persist({ ...exp, factura: { ...f, alegraEstado: pago && a.saldo - pago.monto <= 0 ? 'closed' : a.estado, alegraDian: a.dian, alegraPagoId: pagoIds.join(',') } });
  const guardado = yaNumerada ? await getExpediente(id) : await saveExpediente({ id, factura: { numero: a.numero, fecha: a.fecha } }, by);
  if (!yaNumerada || pago)
    pushHist(guardado, by, yaNumerada ? `Pago de $${pago.monto.toLocaleString('es-CO')} registrado en Alegra (factura ${a.numero}).` : `Factura ${a.numero} emitida en Alegra${pago ? `; pago de $${pago.monto.toLocaleString('es-CO')} registrado en Alegra` : ''}.`);
  await persist(guardado);
  out.pago = pago;
  return { exp: guardado, ...out };
}

/* ---------------- Envíos con Envia.com ---------------- */
const NOMBRE_CARRIER = { coordinadora: 'Coordinadora', servientrega: 'Servientrega', interrapidisimo: 'Interrapidísimo', tcc: 'TCC', deprisa: 'Deprisa', noventa9minutos: '99 Minutos', mensajerosurbanos: 'Mensajeros Urbanos' };

async function datosEnvio(id, { bodegaId, paquetes }) {
  const envia = await import('./envia.js');
  const exp = await getExpediente(id);
  if (!exp) throw new Error('No existe la venta.');
  const bodegas = await envia.leerBodegas();
  const bodega = bodegas[bodegaId];
  if (!bodega) throw new Error('Escoge una bodega de despacho (o regístrala en "Bodegas de despacho").');
  const valor = resumen(exp).total;
  const cajas = (paquetes || []).map((p, i) => ({ ...p, valor: i === 0 ? p.valor || valor : p.valor || 0 }));
  return { envia, exp, bodega, origen: await envia.origenDe(bodega), destino: await envia.destinoDe(exp), paquetes: envia.paquetesEnvia(cajas) };
}

/** Cotiza el flete de la venta con las transportadoras de Envia. */
export async function cotizarEnvioVenta(id, datos) {
  const d = await datosEnvio(id, datos);
  return d.envia.cotizar({ origen: d.origen, destino: d.destino, paquetes: d.paquetes });
}

/** Bodega de recogida de un equipo: la asignada en "Por comprar" o, si no, la del mismo proveedor. */
export function bodegaDeItem(it, bodegas = {}) {
  if (it.bodega && bodegas[it.bodega]) return it.bodega;
  const n = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const prov = n(it.proveedor);
  if (!prov) return '';
  const ids = Object.keys(bodegas).filter((k) => n(bodegas[k].proveedor) === prov);
  return ids.length === 1 ? ids[0] : '';
}

/** Asigna (o quita) la bodega de recogida de un equipo de la venta. */
export async function asignarBodegaItem(id, idx, bodegaId, by = 'panel') {
  const exp = await getExpediente(id);
  const it = exp && (exp.items || [])[Number(idx)];
  if (!it) return null;
  it.bodega = str(bodegaId, 40);
  const { leerBodegas } = await import('./envia.js');
  const b = (await leerBodegas())[it.bodega];
  pushHist(exp, by, `${it.nombre}: recogida en ${b ? b.nombre : 'bodega por definir'}.`);
  autoEtapas(exp);
  return persist(exp);
}

/** Equipos pendientes de confirmar disponibilidad de un proveedor (sin bodega, no agotados allí, por comprar). */
function pendientesDe(exp, proveedor) {
  const n = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  return (exp.items || [])
    .map((it, idx) => ({ it, idx }))
    .filter(({ it }) => it.compra?.estado !== 'no_aplica' && it.sku !== 'ENVIO' && !/env[ií]o/i.test(it.nombre || '') && !it.bodega && !['pedido', 'recibido'].includes(it.compra?.estado))
    .filter(({ it }) => n(it.proveedor || 'Por confirmar') === n(proveedor) && !(it.agotadoEn || []).includes(it.proveedor));
}

/** Se le preguntó al proveedor por WhatsApp: guarda la hora para ver cuánto lleva sin responder. */
export async function marcarConsultaProveedor(id, proveedor, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const ps = pendientesDe(exp, proveedor);
  if (!ps.length) return exp;
  const t = nowIso();
  ps.forEach(({ it }) => (it.consultadoAt = t));
  const e = (exp.etapas || []).find((x) => x.key === 'disponibilidad');
  if (e && e.estado === 'pendiente') {
    e.estado = 'en_curso';
    e.fecha = t;
  }
  pushHist(exp, by, `Disponibilidad consultada a ${proveedor} (${ps.length} equipo${ps.length > 1 ? 's' : ''}).`);
  return persist(exp);
}

/** El proveedor confirmó que tiene todo: cada equipo pendiente queda con la bodega de ese proveedor. */
export async function confirmarProveedorTodo(id, proveedor, bodegaId, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const { leerBodegas } = await import('./envia.js');
  const bodegas = await leerBodegas();
  const ps = pendientesDe(exp, proveedor);
  if (!ps.length) return exp;
  const sinBodega = [];
  for (const { it } of ps) {
    const b = (bodegaId && bodegas[bodegaId] ? bodegaId : '') || bodegaDeItem(it, bodegas);
    if (b) it.bodega = b;
    else sinBodega.push(it.nombre);
  }
  if (sinBodega.length === ps.length) throw new Error(`${proveedor} no tiene una bodega registrada: escógela en cada equipo o regístrala en "Bodegas de despacho".`);
  pushHist(exp, by, `${proveedor} confirmó disponibilidad de ${ps.length - sinBodega.length} equipo(s).`);
  autoEtapas(exp);
  return persist(exp);
}

/**
 * Equipo agotado con su proveedor y cambio de proveedor.
 * { agotado:true } anota el proveedor actual como "agotado" (y quita la bodega); { proveedor } lo busca con otro.
 */
export async function proveedorItem(id, idx, { agotado, proveedor } = {}, by = 'panel') {
  const exp = await getExpediente(id);
  const it = exp && (exp.items || [])[Number(idx)];
  if (!it) return null;
  it.agotadoEn = Array.isArray(it.agotadoEn) ? it.agotadoEn : [];
  if (agotado) {
    const p = it.proveedor || 'Por confirmar';
    if (!it.agotadoEn.includes(p)) it.agotadoEn.push(p);
    it.bodega = '';
    it.disponibilidad = `Agotado en ${p}`;
    pushHist(exp, by, `${it.nombre}: agotado en ${p}. Se busca con otro proveedor.`);
  } else if (str(proveedor, 80)) {
    const antes = it.proveedor;
    it.proveedor = str(proveedor, 80);
    if (it.proveedor !== antes) it.codigoProveedor = '';
    it.bodega = '';
    it.disponibilidad = it.agotadoEn.includes(it.proveedor) ? `Agotado en ${it.proveedor}` : '';
    pushHist(exp, by, `${it.nombre}: proveedor cambiado de ${antes || 'por confirmar'} a ${it.proveedor}.`);
  } else return exp;
  autoEtapas(exp);
  return persist(exp);
}

/**
 * Completa los despachos con las guías "de caja" que Envia creó aparte (una por caja) y que antes no se guardaban:
 * misma transportadora y destinatario, creadas segundos después de la guía principal.
 */
export async function completarGuiasCajas(listaEnvia = [], by = 'claude') {
  const cambios = [];
  const todos = await listExpedientes();
  const vistas = new Set();
  for (const e0 of todos) {
    const ds = e0.envio?.despachos || [];
    if (!ds.length) continue;
    let tocado = false;
    for (const d of ds) {
      const base = listaEnvia.find((g) => String(g.tracking_number) === String(d.guia));
      if (!base) continue;
      const t0 = Date.parse(String(base.created_at).replace(' ', 'T'));
      const hermanas = listaEnvia
        .filter((g) => g.name === base.name && g.consignee_name === base.consignee_name && g.sender_name === base.sender_name && String(g.status) !== 'Canceled')
        .filter((g) => Math.abs(Date.parse(String(g.created_at).replace(' ', 'T')) - t0) <= 20000)
        .sort((a, b) => String(a.tracking_number).localeCompare(String(b.tracking_number)));
      if (hermanas.length <= 1) continue;
      d.guiasCajas = hermanas.map((g) => String(g.tracking_number));
      d.rotulos = hermanas.map((g) => g.label_file).filter(Boolean);
      d.costoFlete = Math.round(hermanas.reduce((a, g) => a + (Number(g.grand_total) || 0), 0));
      hermanas.forEach((g) => vistas.add(String(g.tracking_number)));
      tocado = true;
      cambios.push({ id: e0.id, guia: d.guia, cajas: d.guiasCajas, costo: d.costoFlete });
    }
    if (tocado) {
      const exp = await getExpediente(e0.id);
      exp.envio.despachos = ds;
      exp.envio.costoFlete = ds.reduce((a, x) => a + (x.costoFlete || 0), 0);
      pushHist(exp, by, `Guías por caja registradas: ${cambios.filter((c) => c.id === e0.id).map((c) => `${c.guia} → ${c.cajas.join(', ')}`).join(' · ')}.`);
      await persist(exp);
    }
  }
  // Guías de la cuenta que no están en ninguna venta (posibles duplicadas)
  const registradas = new Set(todos.flatMap((e) => (e.envio?.despachos || []).flatMap((d) => [String(d.guia), ...(d.guiasCajas || [])])));
  const sueltas = listaEnvia.filter((g) => !registradas.has(String(g.tracking_number)) && !vistas.has(String(g.tracking_number)) && String(g.status) !== 'Canceled');
  return { cambios, sueltas: sueltas.map((g) => ({ guia: g.tracking_number, carrier: g.name, creada: g.created_at, destinatario: g.consignee_name, origen: g.sender_name, total: g.grand_total })) };
}

/** Programa (o reprograma) la recogida de una guía ya comprada. */
export async function recogidaGuiaVenta(id, guia, { fecha, desde = 9, hasta = 16 } = {}, by = 'panel') {
  const exp = await getExpediente(id);
  const d = (exp?.envio?.despachos || []).find((x) => String(x.guia) === String(guia));
  if (!d) throw new Error('La guía no está en esta venta.');
  const envia = await import('./envia.js');
  const bodegas = await envia.leerBodegas();
  const bodega = bodegas[d.bodegaId];
  if (!bodega) throw new Error('La bodega de esta guía ya no existe.');
  const origen = await envia.origenDe(bodega);
  // Una sola recogida por bodega y día: incluir todas las guías pendientes de esa bodega (de todas las ventas)
  const pendientes = (await listExpedientes())
    .flatMap((e) => (e.envio?.despachos || []).map((x) => ({ ...x })))
    .filter((x) => x.bodegaId === d.bodegaId && x.carrier === d.carrier && (x.entorno || 'produccion') === 'produccion' && !x.entregado && !/transit|tr[aá]nsito|deliver|entreg/i.test(x.estado || ''));
  const guias = [...new Set([...(d.guiasCajas || [d.guia]), ...pendientes.flatMap((x) => x.guiasCajas || [x.guia])])];
  const peso = Math.max(d.peso || 1, pendientes.reduce((a, x) => a + (Number(x.peso) || 0), 0));
  let r;
  try {
    r = await envia.pedirRecogida({ origen, carrier: d.carrier, guias, fecha, desde, hasta, pesoTotal: peso, paquetes: guias.length, instrucciones: bodega.horario });
    r.guias = guias;
  } catch (err) {
    const m = String(err?.message || err);
    r = /already scheduled/i.test(m) ? { confirmacion: '', compartida: true, nota: 'Ya hay una recogida programada ese día en esta bodega; recoge todos los paquetes.' } : { error: m.slice(0, 200) };
  }
  d.recogida = r;
  pushHist(exp, by, r.error ? `Recogida de la guía ${guia} no programada: ${r.error}` : r.compartida ? `Guía ${guia}: ${r.nota}` : `Recogida de la guía ${guia} programada para ${fecha} ${desde}–${hasta} h${r.confirmacion ? ` (n.º ${r.confirmacion})` : ''}.`);
  await persist(exp);
  return r;
}

/** Anula una guía: la cancela en Envia (si se puede) y la quita de los despachos de la venta. */
export async function anularGuiaVenta(id, guia, { cancelarEnEnvia = true } = {}, by = 'panel') {
  const exp = await getExpediente(id);
  if (!exp) return null;
  const ds = exp.envio?.despachos || [];
  const d = ds.find((x) => String(x.guia) === String(guia));
  if (!d) throw new Error(`La guía ${guia} no está en esta venta.`);
  let cancel = null;
  if (cancelarEnEnvia) {
    const envia = await import('./envia.js');
    try {
      cancel = await envia.cancelarGuia(d.carrier || String(d.transportadora || '').toLowerCase(), d.guia);
    } catch (err) {
      cancel = { error: String(err?.message || err).slice(0, 300) };
    }
  }
  exp.envio.despachos = ds.filter((x) => x !== d);
  const r = resumenDespachos(exp);
  exp.envio.guia = r.guia;
  exp.envio.transportadora = r.transportadora;
  if (!exp.envio.despachos.length) {
    exp.envio.rotulo = '';
    exp.envio.trackUrl = '';
  }
  pushHist(exp, by, `Guía ${d.transportadora} ${d.guia} anulada (duplicada).${cancelarEnEnvia ? (cancel && !cancel.error ? ` Cancelada en Envia${cancel.balanceReturned ? ' y saldo devuelto' : ''}.` : ` No se pudo cancelar en Envia: ${cancel?.error || 'sin respuesta'}.`) : ''}`);
  await persist(exp);
  return { exp, cancel };
}

function resumenDespachos(exp) {
  const ds = exp.envio?.despachos || [];
  const ts = [...new Set(ds.map((x) => x.transportadora))];
  return { guia: ds.map((x) => x.guia).join(', '), transportadora: ts.join(' / ') };
}

/** Compra la guía de una bodega, pide la recogida y la agrega a los despachos de la venta (una guía por bodega). */
export async function despacharVentaEnvia(id, { bodegaId, paquetes, carrier, service, recogida, items, cerrarEtapas = true, forzar = false, sucursal = '', sucursalOrigen = '' } = {}, by = 'panel') {
  // Evitar guías duplicadas: si estos equipos ya tienen guía (doble clic, reintento tras un corte), no se compra otra
  const previo = await getExpediente(id);
  const pedidos = Array.isArray(items) ? items.map(Number) : [];
  const ya = (previo?.envio?.despachos || []).find((x) => (x.entorno || 'produccion') === 'produccion' && (pedidos.length ? (x.items || []).some((i) => pedidos.includes(Number(i))) : x.bodegaId === bodegaId));
  if (ya && !forzar) {
    throw new Error(`Estos equipos ya tienen la guía ${ya.transportadora} ${ya.guia} (${String(ya.fecha || '').slice(0, 10)}). Si de verdad necesitas otra, anula primero la anterior.`);
  }
  const d = await datosEnvio(id, { bodegaId, paquetes });
  // Referencia corta (máx. 20 caracteres): el número de cotización sin espacios o, si es más largo, el id de la venta
  const cot = String((d.exp.cotizacion && d.exp.cotizacion.numero) || '').replace(/\s+/g, '');
  const ref = cot && cot.length <= 20 ? cot : d.exp.id;
  const g = await d.envia.generarGuia({ origen: d.origen, destino: d.destino, paquetes: d.paquetes, carrier, service, referencia: ref, comentario: `Venta ${d.exp.id}`, sucursal, sucursalOrigen });
  let pickup = null;
  if (recogida && recogida.fecha) {
    try {
      const peso = d.paquetes.reduce((a, p) => a + p.weight * p.amount, 0);
      const n = d.paquetes.reduce((a, p) => a + p.amount, 0);
      pickup = await d.envia.pedirRecogida({ origen: d.origen, carrier: g.carrier, guias: g.guias || [g.guia], fecha: recogida.fecha, desde: recogida.desde, hasta: recogida.hasta, pesoTotal: peso, paquetes: n, instrucciones: d.bodega.horario });
    } catch (err) {
      const m = String(err?.message || err);
      // "Pickup already scheduled today": ya hay una recogida ese día en esa bodega y recoge todos los paquetes
      pickup = /already scheduled/i.test(m) ? { confirmacion: '', compartida: true, nota: 'Ya hay una recogida programada ese día en esta bodega; la transportadora recoge todos los paquetes en esa visita.' } : { error: m.slice(0, 200) };
    }
  }
  const transportadora = NOMBRE_CARRIER[String(g.carrier).toLowerCase()] || g.carrier;
  const entorno = d.envia.enviaEntorno();
  const exp = await getExpediente(id);
  const despacho = {
    bodegaId,
    bodega: d.bodega.nombre,
    transportadora,
    guia: g.guia,
    guiasCajas: g.guias && g.guias.length > 1 ? g.guias : undefined,
    rotulos: g.rotulos && g.rotulos.length > 1 ? g.rotulos : undefined,
    trackUrl: g.trackUrl,
    rotulo: g.label,
    costoFlete: g.precio,
    peso: Math.round(d.paquetes.reduce((a, p) => a + (Number(p.weight) || 0) * (Number(p.amount) || 1), 0) * 10) / 10,
    items: (Array.isArray(items) ? items : []).map(Number).filter((x) => Number.isInteger(x)),
    recogida: pickup,
    entorno,
    carrier: g.carrier,
    service: g.service,
    shipmentId: g.shipmentId,
    fecha: new Date().toISOString(),
  };
  const despachos = [...(exp.envio?.despachos || []), despacho];
  exp.envio = { ...(exp.envio || {}), despachos, envia: { entorno }, trackUrl: g.trackUrl, rotulo: g.label, bodega: d.bodega.nombre, fechaDespacho: new Date().toISOString().slice(0, 10), costoFlete: despachos.reduce((a, x) => a + (x.costoFlete || 0), 0) };
  Object.assign(exp.envio, resumenDespachos(exp));
  pushHist(exp, by, `Guía ${transportadora} ${g.guia}${g.guias && g.guias.length > 1 ? ` (+${g.guias.length - 1} guías de cajas: ${g.guias.slice(1).join(', ')})` : ''} comprada en Envia (${entorno}) por $${g.precio.toLocaleString('es-CO')} desde ${d.bodega.nombre}.${pickup ? (pickup.error ? ` Recogida no programada: ${pickup.error}` : pickup.compartida ? ` ${pickup.nota}` : ` Recogida ${recogida.fecha} ${recogida.desde || 9}–${recogida.hasta || 16} h${pickup.confirmacion ? ` (n.º ${pickup.confirmacion})` : ''}.`) : ''}`);
  const guiaYaHecha = (exp.etapas || []).some((x) => x.key === 'guia' && x.estado === 'hecho') || exp.tipo === 'proyecto';
  await persist(exp);
  // ¿Faltan bodegas por despachar? (equipos con bodega asignada o deducida que aún no tienen guía)
  const bodegas = await d.envia.leerBodegas();
  const pendientes = new Set(
    (exp.items || [])
      .filter((it) => it.compra?.estado !== 'no_aplica' && !/env[ií]o/i.test(it.nombre) && it.sku !== 'ENVIO')
      .map((it) => bodegaDeItem(it, bodegas))
      .filter(Boolean)
  );
  despachos.forEach((x) => pendientes.delete(x.bodegaId));
  let out = exp;
  if (cerrarEtapas && entorno === 'produccion' && !pendientes.size) {
    const r = resumenDespachos(exp);
    for (const k of ['disponibilidad', 'compra_proveedor', 'confirmacion_envio', 'coordinacion_envio']) {
      const et = (out.etapas || []).find((x) => x.key === k);
      if (et && et.estado !== 'hecho' && et.estado !== 'no_aplica') out = await updateEtapa(id, k, { estado: 'hecho', nota: `Despachado con ${r.transportadora} (guía ${r.guia}).` }, by);
    }
    out = await updateEtapa(id, 'guia', { estado: 'hecho', nota: `${r.transportadora} · guía ${r.guia}` }, by);
  }
  // Si la etapa de guía ya estaba cerrada (despacho adicional) o es un proyecto, el correo de la etapa no sale:
  // se envía el correo de despacho solo con esta guía y sus documentos.
  if (entorno === 'produccion' && exp.cliente?.celular && exp.correosActivos !== false) {
    try {
      const { avisoEnvioWhatsApp } = await import('./whatsapp.js');
      const out = await avisoEnvioWhatsApp({ celular: exp.cliente.celular, nombre: String(exp.cliente.nombre || '').split(' ')[0], pedido: refPedido(exp), novedad: `tu pedido está empacado y ya tiene guía de ${transportadora}. Te avisaremos por aquí cuando la transportadora lo recoja y en cada movimiento.`, guia: g.guia });
      const e3 = await getExpediente(id);
      pushHist(e3, by, out.ok ? `WhatsApp al cliente (${out.metodo}): guía ${g.guia} generada.` : `WhatsApp al cliente no enviado (guía ${g.guia}): ${out.motivo}`);
      await persist(e3);
    } catch (err) {
      console.warn('[seguimiento] whatsapp guía', err?.message || err);
    }
  }
  if (entorno === 'produccion' && guiaYaHecha) {
    try {
      await enviarCorreoDespacho(id, true, by, { soloGuia: g.guia });
    } catch (err) {
      console.warn('[seguimiento] correo despacho adicional', err?.message || err);
    }
  }
  return { exp: await getExpediente(id), guia: g, recogida: pickup, bodegasPendientes: [...pendientes] };
}

/** Consulta el estado de las guías en Envia; cuando todas están entregadas, cierra la etapa de entrega. */
export async function rastrearVentaEnvia(id, by = 'claude') {
  const exp = await getExpediente(id);
  const ds = exp?.envio?.despachos || [];
  if (!ds.length) return null;
  const envia = await import('./envia.js');
  const estados = await envia.rastrear(ds.map((x) => x.guia));
  for (const x of ds) {
    const t = estados.find((e) => e.guia === x.guia);
    if (t) {
      if (t.estado !== x.estado) x.estadoDesde = new Date().toISOString();
      Object.assign(x, { estado: t.estado, entregado: t.entregado, eventos: t.eventos });
    }
  }
  exp.envio = { ...exp.envio, despachos: ds, estadoEnvio: ds.map((x) => `${x.guia}: ${x.estado || 'sin datos'}`).join(' · '), rastreadoAt: new Date().toISOString() };
  await persist(exp);
  let out = exp;
  const todos = ds.every((x) => x.entregado);
  const et = (exp.etapas || []).find((x) => x.key === 'entrega');
  if (todos && et && et.estado !== 'hecho') out = await updateEtapa(id, 'entrega', { estado: 'hecho', nota: `Entregado según la transportadora (guía ${resumenDespachos(exp).guia}).` }, by);
  return { exp: out, rastreo: { entregado: todos, despachos: ds.map((x) => ({ guia: x.guia, estado: x.estado, entregado: x.entregado })) } };
}

/** Rastrea todas las ventas activas con guía de Envia sin entregar (para la revisión de cada 3 h). */
export async function rastrearEnviosPendientes(by = 'claude') {
  const todos = await listExpedientes();
  const res = [];
  for (const e of todos) {
    const et = (e.etapas || []).find((x) => x.key === 'entrega');
    if (e.estado !== 'activo' || !(e.envio?.despachos || []).length || (et && et.estado === 'hecho')) continue;
    try {
      const r = await rastrearVentaEnvia(e.id, by);
      res.push({ id: e.id, guia: e.envio.guia, estado: (r?.rastreo?.despachos || []).map((x) => x.estado).join(' · '), entregado: Boolean(r?.rastreo?.entregado) });
    } catch (err) {
      res.push({ id: e.id, guia: e.envio.guia, error: String(err?.message || err).slice(0, 160) });
    }
  }
  return res;
}

/**
 * Revisión de guías (cada 12 h): rastrea cada guía abierta, anota cuándo cambió de estado, avisa al cliente de los
 * cambios y, si la guía no se mueve en el tiempo prometido, abre (o insiste en) un reclamo en Envia.
 * - "Created" (sin recoger) más de 36 h después de creada → reclamo tipo 12 (guía creada sin movimiento) y aviso al cliente.
 * - En tránsito más de 5 días sin entregar → reclamo tipo 8 (paquete demorado) y aviso al cliente.
 * - Si ya hay reclamo abierto y pasaron más de 24 h, se agrega un comentario pidiendo respuesta.
 * Al cliente se le escribe solo cuando cambia el estado o al abrir un reclamo (máximo un aviso de demora cada 48 h).
 */
export async function revisarGuias(by = 'claude', { avisarClientes = true } = {}) {
  const envia = await import('./envia.js');
  const ahora = Date.now();
  const H = 3600000;
  const lista = [];
  let cuenta = [];
  try {
    const d = new Date();
    cuenta = await envia.guiasDelMes(d.getMonth() + 1, d.getFullYear());
    if (d.getDate() <= 10) {
      const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
      cuenta = cuenta.concat(await envia.guiasDelMes(p.getMonth() + 1, p.getFullYear()));
    }
  } catch {}
  const shipmentId = (g) => (cuenta.find((x) => String(x.tracking_number) === String(g)) || {}).id;
  let abiertos = [];
  try {
    abiertos = (await envia.ticketsCuenta()).filter((t) => ![2, 3, 7, 8].includes(Number(t.ticket_status_id)) && !/accept|declin|resolv|closed/i.test(String(t.ticket_status_name || '')));
  } catch {}
  const ticketDe = (g, tipo) => abiertos.find((t) => String(t.tracking_number) === String(g) && Number(t.ticket_type_id) === Number(tipo));
  const etiqueta = (st) => {
    const t = String(st || '').toLowerCase();
    if (/deliver|entreg/.test(t) && !/out for|reparto/.test(t)) return 'entregado';
    if (/out for delivery|reparto|en distribuci|on route/.test(t)) return 'en_reparto';
    if (/exception|novedad|incident|return|devoluci|failed/.test(t)) return 'novedad';
    if (/created|creada|pending|alistamiento/.test(t)) return 'sin_recoger';
    if (/shipped|transit|picked|recolect|camino|route|out for/.test(t)) return 'en_camino';
    if (/cancel/.test(t)) return 'cancelado';
    return 'otro';
  };
  for (const e0 of await listExpedientes()) {
    const ds0 = (e0.envio?.despachos || []).filter((x) => (x.entorno || 'produccion') === 'produccion');
    if (e0.estado !== 'activo' || !ds0.length) continue;
    const exp = await getExpediente(e0.id);
    const ds = exp.envio.despachos;
    let estados = [];
    try {
      estados = await envia.rastrear(ds.map((x) => x.guia));
    } catch (err) {
      lista.push({ id: exp.id, error: String(err?.message || err).slice(0, 160) });
      continue;
    }
    const avisos = [];
    const wa = [];
    for (const d of ds) {
      if ((d.entorno || 'produccion') !== 'produccion' || d.entregado) continue;
      const t = estados.find((x) => x.guia === String(d.guia));
      if (!t) continue;
      // Se compara con el último estado que se le comunicó al cliente (la revisión de cada 3 h también actualiza "estado")
      const antes = etiqueta(d.estadoAvisado || 'Created');
      const ahoraEt = etiqueta(t.estado);
      if (t.estado !== d.estado || !d.estadoDesde) d.estadoDesde = t.estado !== d.estado ? new Date().toISOString() : d.estadoDesde || d.fecha || new Date().toISOString();
      Object.assign(d, { estado: t.estado, entregado: t.entregado, eventos: t.eventos, revisadoAt: new Date().toISOString() });
      const r = { id: exp.id, cliente: exp.cliente?.nombre, guia: d.guia, estado: t.estado, accion: '' };
      if (avisarClientes) d.estadoAvisado = t.estado;
      // Cambio de estado → avisar al cliente
      const TXT = {
        en_camino: `La transportadora (${d.transportadora}) ya recogió tu pedido y va en camino.`,
        en_reparto: 'Tu pedido ya está en la ciudad de destino y salió a reparto: la transportadora te contactará para entregarlo.',
        entregado: 'La transportadora reporta tu pedido como entregado. ¡Gracias por tu compra!',
        novedad: `La transportadora reportó una novedad con tu envío (${t.estado}). Ya la estamos revisando y te contactaremos.`,
      };
      if (ahoraEt !== antes && TXT[ahoraEt]) {
        avisos.push(`${TXT[ahoraEt]} Guía ${d.guia}: ${d.trackUrl || `https://envia.com/rastreo?label=${d.guia}&cntry_code=co`}`);
        wa.push({ novedad: TXT[ahoraEt], guia: d.guia });
        r.accion = 'cliente avisado del cambio de estado';
      }
      // Sin movimiento en el tiempo prometido → reclamo
      const creada = Date.parse(d.fecha || '') || ahora;
      const desde = Date.parse(d.estadoDesde) || ahora;
      let tipo = 0;
      let motivo = '';
      if (ahoraEt === 'sin_recoger' && ahora - creada > 36 * H) {
        tipo = 12;
        motivo = `La guía ${d.guia} fue creada el ${new Date(creada).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })} y la transportadora no ha pasado a recogerla (sigue en "alistamiento del cliente"). Los paquetes están listos y rotulados en la bodega de origen. Solicitamos la recogida inmediata y confirmación de fecha y hora.`;
      } else if (ahoraEt === 'en_camino' && ahora - desde > 5 * 24 * H) {
        tipo = 8;
        motivo = `La guía ${d.guia} está en tránsito desde hace más de 5 días sin entregarse. Solicitamos fecha de entrega y la causa de la demora.`;
      }
      if (tipo) {
        const firma = ' Reiki Energía Solar SAS, NIT 901942389, tel. 300 405 2638.';
        const existente = ticketDe(d.guia, tipo);
        if ((!d.reclamo || d.reclamo.tipo !== tipo || !d.reclamo.id) && existente) {
          d.reclamo = { tipo, id: existente.id, abierto: existente.created_at, ultimo: existente.updated_at || existente.created_at, estado: existente.ticket_status_name };
        }
        if (d.reclamo) d.reclamo.estado = (ticketDe(d.guia, tipo) || {}).ticket_status_name || d.reclamo.estado;
        if (!d.reclamo || d.reclamo.tipo !== tipo) {
          try {
            const tk = await envia.crearTicket({ tipo, shipmentId: shipmentId(d.guia), guia: d.guia, comentario: motivo + firma });
            d.reclamo = { tipo, id: tk?.id || null, abierto: new Date().toISOString(), ultimo: new Date().toISOString() };
            r.accion = `reclamo abierto en Envia (n.º ${tk?.id || '—'})`;
          } catch (err) {
            const m = String(err?.message || err);
            d.reclamo = { tipo, id: null, abierto: new Date().toISOString(), ultimo: new Date().toISOString(), nota: m.slice(0, 160) };
            r.accion = /409|already|exist/i.test(m) ? 'ya había un reclamo abierto en Envia' : `no se pudo abrir el reclamo: ${m.slice(0, 120)}`;
          }
        } else if (d.reclamo.id && ahora - (Date.parse(d.reclamo.ultimo) || 0) > 24 * H) {
          try {
            await envia.comentarTicket(d.reclamo.id, `Seguimos sin respuesta ni movimiento de la guía ${d.guia}. Por favor escalar con la transportadora.${firma}`);
            d.reclamo.ultimo = new Date().toISOString();
            r.accion = `se insistió en el reclamo n.º ${d.reclamo.id}`;
          } catch (err) {
            r.accion = `no se pudo comentar el reclamo: ${String(err?.message || err).slice(0, 120)}`;
          }
        } else r.accion = r.accion || `reclamo n.º ${d.reclamo.id || '—'} abierto, esperando respuesta`;
        // Aviso de demora al cliente (máximo cada 48 h)
        if (!d.avisoDemora || ahora - (Date.parse(d.avisoDemora) || 0) > 48 * H) {
          avisos.push(
            tipo === 12
              ? `Tu pedido (guía ${d.guia}, ${d.transportadora}) presenta un retraso por parte de la transportadora: todavía no registra movimiento en el rastreo. Ya abrimos un reclamo formal y estamos encima para que salga lo antes posible. Te avisaremos apenas registre movimiento.`
              : `Tu envío (guía ${d.guia}, ${d.transportadora}) está tardando más de lo previsto en llegar. Abrimos un reclamo con la transportadora para acelerar la entrega y te mantendremos al tanto.`,
          );
          d.avisoDemora = new Date().toISOString();
          wa.push({ novedad: tipo === 12 ? 'presenta un retraso por parte de la transportadora y aún no registra movimiento. Ya abrimos un reclamo formal y estamos encima para que salga lo antes posible.' : 'está tardando más de lo previsto en llegar. Abrimos un reclamo con la transportadora para acelerar la entrega.', guia: d.guia });
        }
      }
      lista.push(r);
    }
    exp.envio = { ...exp.envio, despachos: ds, rastreadoAt: new Date().toISOString(), estadoEnvio: ds.map((x) => `${x.guia}: ${x.estado || 'sin datos'}`).join(' · ') };
    if (avisos.length && avisarClientes && exp.cliente?.correo && exp.correosActivos !== false) {
      try {
        const out = await correoLibre(exp, {
          asunto: `Estado de tu envío — ${exp.cotizacion?.numero || exp.id}`,
          cuerpo: ['Te compartimos el estado de tu pedido:', '', ...avisos, '', 'Cualquier inquietud, escríbenos al WhatsApp 324 573 7413.'].join('\n'),
          clave: `envio:estado:${new Date().toISOString().slice(0, 13)}`,
          etapa: 'Estado del envío',
        });
        pushHist(exp, by, out.enviado ? `Correo de estado del envío al cliente: ${avisos.length} novedad(es).` : `Correo de estado del envío no enviado: ${out.motivo}`);
      } catch (err) {
        console.warn('[seguimiento] aviso estado envío', err?.message || err);
      }
    }
    if (wa.length && avisarClientes && exp.cliente?.celular && exp.correosActivos !== false) {
      for (const w of wa) {
        try {
          const { avisoEnvioWhatsApp } = await import('./whatsapp.js');
          const out = await avisoEnvioWhatsApp({ celular: exp.cliente.celular, nombre: String(exp.cliente.nombre || '').split(' ')[0], pedido: refPedido(exp), novedad: w.novedad, guia: w.guia });
          pushHist(exp, by, out.ok ? `WhatsApp al cliente (${out.metodo}) · guía ${w.guia}: ${w.novedad}` : `WhatsApp al cliente no enviado (guía ${w.guia}): ${out.motivo}`);
        } catch (err) {
          console.warn('[seguimiento] whatsapp envío', err?.message || err);
        }
      }
    }
    await persist(exp);
    const et = (exp.etapas || []).find((x) => x.key === 'entrega');
    if (ds.every((x) => x.entregado) && et && et.estado !== 'hecho') await updateEtapa(exp.id, 'entrega', { estado: 'hecho', nota: 'Entregado según la transportadora.' }, by);
  }
  return lista;
}

/** Cotiza un flete sin venta (para negociar): bodega de origen + ciudad de destino + cajas. No compra nada. */
export async function cotizarFleteLibre({ bodegaId, ciudad, direccion, paquetes }) {
  const envia = await import('./envia.js');
  const bodegas = await envia.leerBodegas();
  const bodega = bodegas[bodegaId] || Object.values(bodegas)[0];
  if (!bodega) throw new Error('No hay bodegas de despacho registradas.');
  const origen = await envia.origenDe(bodega);
  const c = await envia.ciudadEnvia(ciudad);
  const destino = { name: 'Cliente', phone: '3004052638', phone_code: 'CO', street: String(direccion || 'Centro').slice(0, 120), number: '', district: '', city: c.city, state: c.state, country: 'CO', postalCode: c.postalCode, category: 1 };
  const r = await envia.cotizar({ origen, destino, paquetes: envia.paquetesEnvia(paquetes) });
  // Precio para la cotización al cliente: flete + 20 % de margen, redondeado al millar
  const margen = Number(process.env.FLETE_MARGEN || 20) / 100;
  r.tarifas = r.tarifas.map((t) => ({ ...t, precioCliente: Math.ceil((t.precio * (1 + margen)) / 1000) * 1000 }));
  return { ...r, margenPct: Math.round(margen * 100), bodega: bodega.publico || bodega.nombre, destino: `${c.nombre}` };
}

/** Cajas sugeridas (peso y medidas) para los equipos de la venta indicados por índice. */
export async function cajasDeVenta(id, idxs) {
  const exp = await getExpediente(id);
  if (!exp) return [];
  const { cajasParaItems } = await import('./empaques.js');
  const lista = (Array.isArray(idxs) && idxs.length ? idxs.map((i) => exp.items[Number(i)]) : exp.items || []).filter(
    (it) => it && it.compra?.estado !== 'no_aplica' && it.sku !== 'ENVIO' && !/env[ií]o/i.test(it.nombre || '')
  );
  return cajasParaItems(lista);
}
