/**
 * /api/seguimiento?op=…  (router /api/checkout?accion=seguimiento)
 * Header: Authorization: Bearer <ADMIN_ORDERS_SECRET | CLAUDE_AGENT_TOKEN>
 *
 * GET  op=list                 → expedientes (sincroniza pedidos web aprobados) + plantillas
 * GET  op=get&id=              → un expediente
 * GET  op=revision[&marcar=1]  → nuevos sin notificar, pendientes y alertas (para la revisión programada)
 * POST op=save    { id?, tipo, titulo, cliente, cotizacion, total, items, pagos, condicionesPago, envio, factura, notas, estado }
 * POST op=etapa   { id, key, estado: pendiente|en_curso|hecho|no_aplica, nota? }
 * GET  op=desempeno            → KPIs, ventas por mes, proveedores, cuellos de botella y la foto de Alegra
 * GET  op=inicio               → resumen: periodos (hoy/semana/mes), equipos, acciones del día y KPIs
 * GET  op=compras[&todos=1]    → equipos por comprar por venta y por proveedor (con disponibilidad en tienda)
 * POST op=compra { cambios:[{ id, idx, estado: por_pedir|pedido|recibido|no_aplica, nota }] }
 * GET  op=equipos              → equipos comprometidos (por pedir / pedidos / en camino) por proveedor
 * POST op=alegra-snapshot      { facturacionMensual, cartera, recaudoMensual, topClientes } (lo carga Claude)
 * Cotizaciones:
 * GET  op=cot-list | cot-get&id= | cot-pdf&id= (base64)
 * POST op=prov-catalogo { proveedor, productos:[{nombre,sku,marca,costo,stock,url}], fuente } · GET op=prov-catalogos
 * POST op=prov-alternativas { nombre, sku, excluir:[proveedores] } → quién más tiene el equipo y a qué precio
 * GET|POST op=prov-contactos { contactos: { Proveedor: { nombre, celular } } } → WhatsApp de cada proveedor (Redis)
 * GET op=metas → avance contra las metas de cotizaciones, valor cotizado y ventas (hoy, semana, mes)
 * POST op=metas { metas: { cotizaciones|cotizado|ventas: { dia, semana, mes } } }
 * GET op=envia-estado · POST op=bodegas { bodegas } · POST op=envia-cotizar { id, bodegaId, paquetes:[{contenido,cantidad,peso,largo,ancho,alto}] }
 * POST op=envia-tarifa { bodegaId, ciudad: 'Municipio, Departamento', paquetes } → solo cotiza (sin venta, no compra nada; también con el token de chats)
 * POST op=login { usuario, clave } → { token } (sin auth; máx. 10 intentos fallidos por IP cada 15 min)
 * POST op=usuarios { usuarios: { comercial: { nombre, clave } } } (solo token de Claude)
 * POST op=envia-cajas { id, items:[idx] } | { equipos:[{nombre,sku,cantidad}] } → cajas con peso y medidas estimadas
 * POST op=item-bodega { id, idx, bodegaId } · POST op=item-proveedor { id, idx, agotado?:true, proveedor? } · POST op=envia-guia { id, bodegaId, items:[idx], paquetes, carrier, service, recogida?:{fecha,desde,hasta} } · POST op=envia-rastrear { id? }
 * POST op=cot-numero → { numero } siguiente número del consecutivo único CT-DDMMAA-### (también con el token limitado)
 * POST op=cot-save { numero, tipo: equipos|proyecto, cliente, total, items, … }   (también con el token limitado de los chats)
 * POST op=cot-pdf  { id|numero, nombre, base64, parte, total }                  (también con el token limitado; el PDF queda en Vercel Blob)
 * POST op=cot-pdf-borrar { id } → quita el PDF guardado (la cotización se conserva)
 * POST op=cot-pdf-migrar { limite? } → pasa a Vercel Blob los PDF que siguen en Redis y borra sus trozos (solo token de Claude)
 * POST op=cot-pdf-huerfanos { borrar?: true } → cuenta (o borra) trozos cotzpdf:* que ninguna cotización usa (solo token de Claude)
 * POST op=cot-estado { id, estado: por_enviar|enviada|seguimiento|aceptada|rechazada, motivo?, proximo?, correo? } — aceptada crea la venta
 *   y envía al cliente "Compra confirmada" / "Proyecto confirmado" (una sola vez; correo:false lo omite)
 * POST op=cot-seguimiento { id, canal, nota, proximo? }
 * POST op=cot-enviar { id, para?, cc?, asunto, cuerpo, adjuntarPdf?, tipo: envio|seguimiento }
 * POST op=alegra-borrador { id } → prefactura en borrador en Alegra (sin emitir); devuelve url para abrirla
 * POST op=alegra-sync { id }     → si ya se emitió: guarda el número RK, cierra la etapa, avisa al cliente y registra el pago en Alegra
 * POST op=alegra-pendientes → revisa todas las prefacturas: guarda el RK si ya se emitieron y registra en Alegra los pagos verificados
 * POST op=correo-libre { id, asunto, cuerpo, cc?, clave?, etapa?, adjuntos?: [{ nombre, base64, tipo }] } → correo redactado al cliente del expediente (texto plano; • para viñetas)
 * POST op=correo  { id, key } → reintenta el correo al cliente de esa etapa
 * POST op=pago    { id, pago: { id?, fecha, monto, medio, referencia, estado: verificado|por_verificar, nota } }
 */
import { adminActor, readJsonBody, rolDe, usuarioDeSesion } from '../admin-auth.js';
import { guardarUsuarios, cambiarClaveAdmin, iniciarSesion, leerUsuarios, listarUsuarios } from '../usuarios.js';
import { puede, puedeEtapa, filtrarGuardado, vistaExpediente, cotDeRol, cotANombreDe } from '../permisos.js';
import { pedidoDe, faltaParaCompras } from '../pedido.js';

/** Comercial: las respuestas salen sin costos de proveedor, margen ni tareas de Compras. */
function filtrarParaComercial(res) {
  const end = res.end.bind(res);
  res.end = (chunk, ...rest) => {
    try {
      if (typeof chunk === 'string' && chunk.startsWith('{')) {
        const b = JSON.parse(chunk);
        if (b.expediente) b.expediente = vistaExpediente('comercial', b.expediente);
        if (Array.isArray(b.expedientes)) b.expedientes = b.expedientes.map((e) => vistaExpediente('comercial', e));
        if (Array.isArray(b.kpis)) b.kpis = b.kpis.filter((k) => !/margen|costo/i.test(String(k && k.key)));
        if (Array.isArray(b.acciones)) b.acciones = b.acciones.filter((a) => !(a && a.ir && a.ir.cat === 'compras'));
        chunk = JSON.stringify(b);
      }
    } catch {
      /* se envía tal cual */
    }
    return end(chunk, ...rest);
  };
}
import {
  PLANTILLAS,
  cotizarEnvioVenta,
  despacharVentaEnvia,
  rastrearEnviosPendientes,
  asignarBodegaItem,
  proveedorItem,
  cotizarFleteLibre,
  cajasDeVenta,
  borrarPago,
  rastrearVentaEnvia,
  sincronizarPendientesAlegra,
  correoCompraConfirmada,
  addPago,
  expedienteDesdePedido,
  getExpediente,
  listExpedientes,
  sincronizarPedidosWeb,
  actualizarCompras,
  reenviarCorreo,
  enviarCorreoLibre,
  prepararFacturaAlegra,
  sincronizarFacturaAlegra,
  resumen,
  saveExpediente,
  updateEtapa,
} from '../seguimiento.js';
import { getRedis } from '../whatsapp-redis.js';
import { calcularDesempeno, calcularInicio, calcularMetas, comprasPendientes, equiposComprometidos, guardarAlegra, guardarMetas, leerAlegra } from '../desempeno.js';
import { correoConfigurado, etapasConCorreo, etapasConFecha } from '../correos.js';
import { alegraConfigurado } from '../alegra.js';
import { guardarContactos, leerContactos } from '../proveedores-contactos.js';
import { enviaConfigurado, enviaEntorno, guardarBodegas, leerBodegas } from '../envia.js';
import {
  cambiarEstado,
  conResumenCot,
  enviarCotizacion,
  getCotizacion,
  guardarCotizacion,
  guardarPdfParte,
  borrarPdf,
  migrarPdfsABlob,
  limpiarTrozosHuerfanos,
  leerPdf,
  listCotizaciones,
  registrarSeguimiento,
  tokenCotizaciones,
  importarDeTienda,
} from '../cotizaciones.js';

const OPS_CHAT = new Set(['cot-save', 'cot-pdf', 'cot-numero', 'envia-tarifa', 'envia-cajas', 'logistica']);
function tokenChatOk(req) {
  const t = tokenCotizaciones();
  const h = String(req.headers.authorization || '').trim();
  return Boolean(t) && h.toLowerCase().startsWith('bearer ') && h.slice(7).trim() === t;
}

function send(res, code, body) {
  res.statusCode = code;
  return res.end(JSON.stringify(body));
}

function query(req) {
  try {
    return Object.fromEntries(new URL(req.url || '', 'http://localhost').searchParams.entries());
  } catch {
    return req.query || {};
  }
}

function conResumen(e) {
  return { ...e, resumen: resumen(e), pedido: pedidoDe(e), faltaCompras: faltaParaCompras(e) };
}


function diasDesde(iso) {
  const t = Date.parse(iso || '');
  return t ? Math.floor((Date.now() - t) / 86400000) : null;
}

async function revision(marcar) {
  await sincronizarPedidosWeb();
  const todos = await listExpedientes();
  const activos = todos.filter((e) => e.estado === 'activo');
  const nuevos = activos.filter((e) => !e.notificado);
  const alertas = [];
  for (const e of activos) {
    const r = resumen(e);
    const nombre = `${e.titulo} (${e.id})`;
    if (r.porVerificar > 0) alertas.push(`${nombre}: hay $${r.porVerificar.toLocaleString('es-CO')} en pagos por verificar.`);
    for (const et of e.etapas || []) {
      const d = diasDesde(et.fecha);
      if (et.estado === 'en_curso' && d !== null && d >= 3) alertas.push(`${nombre}: "${et.label}" lleva ${d} días en curso.`);
    }
    const sinProv = (e.items || []).filter((i) => !i.proveedor || i.proveedor === 'Por confirmar');
    if (sinProv.length) alertas.push(`${nombre}: ${sinProv.length} equipo(s) sin proveedor identificado.`);
  }
  if (marcar && nuevos.length) {
    for (const e of nuevos) {
      const full = await getExpediente(e.id);
      if (full) {
        full.notificado = true;
        full.updatedAt = new Date().toISOString();
        const redis = getRedis();
        if (redis) await redis.set(`reiki:wa:seg:${full.id}`, full);
      }
    }
  }
  return {
    generado: new Date().toISOString(),
    nuevos: nuevos.map(conResumen),
    activos: activos.map((e) => {
      const r = resumen(e);
      return {
        id: e.id,
        tipo: e.tipo,
        titulo: e.titulo,
        cliente: e.cliente?.nombre || '',
        avance: r.avance,
        estadoPago: r.estadoPago,
        total: r.total,
        pagado: r.pagado,
        saldo: r.saldo,
        siguiente: r.siguiente,
        proveedores: r.proveedores,
      };
    }),
    alertas,
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const q = query(req);
  const op = String(q.op || 'list');
  if (op === 'login' && req.method === 'POST') {
    const b = await readJsonBody(req).catch(() => ({}));
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
    const r = await iniciarSesion(b.usuario, b.clave, ip);
    return send(res, r.ok ? 200 : r.status, r.ok ? { ok: true, token: r.token, usuario: r.usuario, nombre: r.nombre, rol: r.rol } : { ok: false, error: r.error });
  }
  const rolPanel = await rolDe(req);
  const chat = !rolPanel && OPS_CHAT.has(op) && req.method === 'POST' && tokenChatOk(req);
  if (!chat && !rolPanel) return send(res, 401, { ok: false, error: String(req.headers.authorization || '').includes('ses_') ? 'Tu sesión terminó. Sal y vuelve a entrar.' : 'No autorizado.' });
  const by = chat ? 'Claude (chat)' : adminActor(req);
  const rol = chat ? 'chat' : rolPanel;
  if (!chat) {
    if (!puede(rol, op)) return send(res, 403, { ok: false, error: 'Tu usuario no tiene acceso a esta sección.' });
    if (rol === 'comercial') filtrarParaComercial(res);
  }
  // Comercial solo trabaja las cotizaciones a su nombre (ver cotANombreDe); las demás son del admin
  if (rol === 'comercial' && op.startsWith('cot-') && op !== 'cot-list' && op !== 'cot-numero') {
    const b0 = req.method === 'POST' ? await readJsonBody(req).catch(() => ({})) : {};
    req.__body = b0;
    const id0 = String(q.id || b0.id || '');
    if (id0) {
      const c0 = await getCotizacion(id0);
      if (c0 && !cotDeRol(rol, c0)) return send(res, 403, { ok: false, error: 'Esta cotización la maneja el administrador.' });
    } else if (op === 'cot-save' && b0.numero) {
      const { idDeNumero } = await import('../cotizaciones.js');
      const c0 = await getCotizacion(idDeNumero(b0.numero));
      if (c0 && !cotDeRol(rol, c0)) return send(res, 403, { ok: false, error: 'Esta cotización la maneja el administrador.' });
    }
  }

  try {
    if (req.method === 'GET') {
      if (op === 'yo') return send(res, 200, { ok: true, usuario: by, login: usuarioDeSesion(req) || 'admin', rol });
      if (op === 'usuarios') {
        if (rol !== 'admin') return send(res, 403, { ok: false, error: 'Solo el administrador.' });
        return send(res, 200, { ok: true, usuarios: await listarUsuarios() });
      }
      if (op === 'list') {
        await sincronizarPedidosWeb();
        const items = (await listExpedientes()).map(conResumen);
        return send(res, 200, { ok: true, count: items.length, expedientes: items, plantillas: PLANTILLAS, correos: { tienda: etapasConCorreo('tienda'), proyecto: etapasConCorreo('proyecto') }, conFecha: { tienda: etapasConFecha('tienda'), proyecto: etapasConFecha('proyecto') }, correoConfigurado: correoConfigurado(), alegraConfigurado: alegraConfigurado(), enviaConfigurado: enviaConfigurado(), enviaEntorno: enviaEntorno() });
      }
      if (op === 'get') {
        const e = await getExpediente(q.id);
        return e ? send(res, 200, { ok: true, expediente: conResumen(e) }) : send(res, 404, { ok: false, error: 'No existe.' });
      }
      if (op === 'resena') {
        // Pedir la reseña de Google por WhatsApp: enlace y mensaje listos (null si aún no se entregó o no hay enlace)
        const e = await getExpediente(q.id);
        if (!e) return send(res, 404, { ok: false, error: 'No existe.' });
        const { enlaceGoogle, entregado, mensajeWhatsapp } = await import('../resenas.js');
        const activo = Boolean(enlaceGoogle()) && entregado(e);
        return send(res, 200, { ok: true, activo, mensaje: activo ? mensajeWhatsapp(e) : '', resena: e.resena || {} });
      }
      if (op === 'revision') {
        const a = await leerAlegra();
        return send(res, 200, { ok: true, ...(await revision(q.marcar === '1')), alegraActualizado: a ? a.guardado : null });
      }
      if (op === 'prov-contactos') return send(res, 200, { ok: true, contactos: await leerContactos() });
      if (op === 'prov-catalogos') {
        const { catalogosResumen } = await import('../proveedores-catalogo.js');
        return send(res, 200, { ok: true, catalogos: await catalogosResumen() });
      }
      if (op === 'envia-estado') return send(res, 200, { ok: true, configurado: enviaConfigurado(), entorno: enviaEntorno(), bodegas: await leerBodegas() });
      if (op === 'cot-list') {
        const items = (await listCotizaciones()).filter((c) => cotDeRol(rol, c)).map((c) => ({ ...conResumenCot(c), aNombreDe: cotANombreDe(c) }));
        // Nombres para mostrar "a nombre de": los de los usuarios del panel con ese rol
        const us = await listarUsuarios().catch(() => []);
        const nombreDe = (r, def) => us.find((u) => u.rol === r && u.usuario === r)?.nombre || us.find((u) => u.rol === r)?.nombre || def;
        const nombres = { comercial: nombreDe('comercial', 'Comercial'), admin: nombreDe('admin', 'Admin'), web: 'Web', whatsapp: 'Bot WhatsApp' };
        return send(res, 200, { ok: true, count: items.length, cotizaciones: items, nombres });
      }
      if (op === 'cot-get') {
        const c = await getCotizacion(q.id);
        return c ? send(res, 200, { ok: true, cotizacion: { ...conResumenCot(c), aNombreDe: cotANombreDe(c) } }) : send(res, 404, { ok: false, error: 'No existe.' });
      }
      if (op === 'cot-pdf') {
        const p = await leerPdf(q.id);
        return p ? send(res, 200, { ok: true, ...p }) : send(res, 404, { ok: false, error: 'Sin PDF.' });
      }
      if (op === 'cot-token') {
        // Solo con el token de Claude: entrega el token limitado que usan las habilidades de cotización
        if (by !== 'claude') return send(res, 403, { ok: false, error: 'Solo para el asistente.' });
        return send(res, 200, { ok: true, token: tokenCotizaciones() });
      }
      if (op === 'inicio') return send(res, 200, { ok: true, ...(await calcularInicio()) });
      if (op === 'metas') return send(res, 200, { ok: true, ...(await calcularMetas()) });
      if (op === 'compras') return send(res, 200, { ok: true, ...(await comprasPendientes({ todos: q.todos === '1', soloPedidos: rol === 'compras' })) });
      if (op === 'desempeno') return send(res, 200, { ok: true, ...(await calcularDesempeno()) });
      if (op === 'encuestas') {
        if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
        const { resumenEncuestas } = await import('../encuestas.js');
        return send(res, 200, { ok: true, ...resumenEncuestas(await listExpedientes()) });
      }
      if (op === 'equipos') return send(res, 200, { ok: true, ...(await equiposComprometidos()) });
      if (op === 'fv-list') {
        if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
        const fv = await import('../disenos-fv.js');
        return send(res, 200, { ok: true, disenos: await fv.listarDisenos(), datos: await fv.leerDatosTecnicos() });
      }
      return send(res, 400, { ok: false, error: 'op desconocida' });
    }

    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Método no permitido.' });
    let body = req.__body || (await readJsonBody(req));

    if (op === 'save') {
      const prevExp = body.id ? await getExpediente(body.id) : null;
      if (body.id && !prevExp) return send(res, 404, { ok: false, error: 'No existe.' });
      if (!chat) {
        const f = filtrarGuardado(rol, body, prevExp);
        if (!f.ok) return send(res, 403, { ok: false, error: f.error });
        body = f.body;
      }
      const e = await saveExpediente(body, by);
      return send(res, 200, { ok: true, expediente: conResumen(e) });
    }
    if (op === 'etapa') {
      if (!chat && !puedeEtapa(rol, body.key)) {
        return send(res, 403, { ok: false, error: rol === 'compras' ? 'Esa etapa la maneja Comercial.' : 'Esa etapa la maneja Compras.' });
      }
      const e = await updateEtapa(body.id, String(body.key || ''), { estado: body.estado, nota: body.nota, fechaCliente: body.fechaCliente }, by);
      return e ? send(res, 200, { ok: true, expediente: conResumen(e) }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'pago-borrar') {
      const e = await borrarPago(body.id, body.pagoId, by);
      return e ? send(res, 200, { ok: true, expediente: conResumen(e) }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'pago') {
      const e = await addPago(body.id, body.pago, by);
      return e ? send(res, 200, { ok: true, expediente: conResumen(e) }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'oc-numero') {
      // Número consecutivo de orden de compra por día: OC-AAAAMMDD-NN (Bogotá).
      const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }).replace(/-/g, '');
      const redis = getRedis();
      let n = 1;
      if (redis) {
        const k = 'reiki:oc:seq:' + dia;
        n = Number(await redis.incr(k)) || 1;
        await redis.expire(k, 3 * 86400);
      } else n = Math.floor(Math.random() * 90) + 10;
      const proveedor = String(body.proveedor || '').slice(0, 80);
      const numero = 'OC-' + dia + '-' + String(n).padStart(2, '0');
      console.log('[seguimiento] orden de compra', { numero, proveedor, by });
      return send(res, 200, { ok: true, numero });
    }
    if (op === 'compra') {
      const cambios = Array.isArray(body.cambios) ? body.cambios.slice(0, 200) : [];
      if (!cambios.length) return send(res, 400, { ok: false, error: 'Sin cambios.' });
      const exps = await actualizarCompras(cambios, by);
      return send(res, 200, { ok: true, actualizados: exps.length, expedientes: exps.map(conResumen) });
    }
    if (op === 'alegra-snapshot') {
      const doc = await guardarAlegra(body || {});
      return send(res, 200, { ok: true, guardado: doc.guardado });
    }
    if (op === 'metas') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      await guardarMetas(body.metas || {}, by);
      return send(res, 200, { ok: true, ...(await calcularMetas()) });
    }
    if (op === 'mi-clave') {
      // El administrador cambia su propia contraseña; la clave general anterior deja de servir
      if (rol !== 'admin' || by === 'claude') return send(res, 403, { ok: false, error: 'Solo el administrador.' });
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
      const r = await cambiarClaveAdmin({ usuario: usuarioDeSesion(req), actual: body.actual, nueva: body.nueva, ip });
      return send(res, r.ok ? 200 : r.status, r.ok ? { ok: true, token: r.token, usuario: r.usuario } : { ok: false, error: r.error });
    }
    if (op === 'usuarios') {
      // El administrador (o el asistente) crea usuarios, asigna su rol o cambia contraseñas
      if (by !== 'claude' && rol !== 'admin') return send(res, 403, { ok: false, error: 'Solo el administrador puede administrar usuarios.' });
      try {
        return send(res, 200, { ok: true, usuarios: await guardarUsuarios(body.usuarios || {}) });
      } catch (err) {
        return send(res, err.status || 500, { ok: false, error: err.message });
      }
    }
    if (op === 'asesores-avisos') {
      // Avisos a los asesores desde el WhatsApp oficial del bot: estado, activar y prueba (Meta cobra por aviso)
      if (rol !== 'admin' || by === 'claude') return send(res, 403, { ok: false, error: 'Solo el administrador.' });
      const { asesoresConfigurados } = await import('../asesores.js');
      const av = await import('../avisos-asesor.js');
      const otros = asesoresConfigurados().filter((a) => !a.principal);
      try {
        if (body.accion === 'activar') await av.activarAvisos(by);
        if (body.accion === 'probar') {
          const a = otros.find((x) => x.n === Number(body.n));
          if (!a) return send(res, 404, { ok: false, error: 'Ese asesor no está configurado.' });
          const r = await av.avisarOficial(a, 'Nombre: Cliente de prueba\nCiudad: Bogotá\nPRUEBA del panel: no hay que escribirle a nadie', undefined, { prueba: true });
          if (!r.ok) return send(res, 400, { ok: false, error: r.error });
        }
        return send(res, 200, {
          ok: true,
          ...(await av.estadoAvisos({ actualizar: body.accion === 'actualizar' })),
          asesores: otros.map((a) => ({ n: a.n, display: a.display, nombre: a.nombre, desde: a.desde, empezo: a.empezo, callmebot: Boolean(a.callmebotKey) })),
        });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'bodegas') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      return send(res, 200, { ok: true, bodegas: await guardarBodegas(body.bodegas || {}) });
    }
    if (op === 'envia-cajas') {
      if (body.id && !chat) return send(res, 200, { ok: true, cajas: await cajasDeVenta(body.id, body.items) });
      const { cajasParaItems } = await import('../empaques.js');
      return send(res, 200, { ok: true, cajas: cajasParaItems(Array.isArray(body.equipos) ? body.equipos.slice(0, 40) : []) });
    }
    if (op === 'envia-tarifa') {
      try {
        return send(res, 200, { ok: true, ...(await cotizarFleteLibre({ bodegaId: body.bodegaId, ciudad: body.ciudad, direccion: body.direccion, paquetes: body.paquetes })) });
      } catch (err) {
        return send(res, 400, { ok: false, error: err.message });
      }
    }
    if (op === 'item-proveedor') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const exp = await proveedorItem(body.id, body.idx, { agotado: !!body.agotado, proveedor: body.proveedor }, by);
      if (!exp) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: true, expediente: conResumen(exp) });
    }
    if (op === 'disp-info') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const exp = await getExpediente(body.id);
      if (!exp) return send(res, 404, { ok: false, error: 'No existe.' });
      const { stockDeItems } = await import('../desempeno.js');
      return send(res, 200, { ok: true, stock: await stockDeItems(exp.items || []).catch(() => []) });
    }
    if (op === 'prov-consultado' || op === 'prov-confirmar') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      try {
        const m = await import('../seguimiento.js');
        const exp = op === 'prov-consultado' ? await m.marcarConsultaProveedor(body.id, body.proveedor, by) : await m.confirmarProveedorTodo(body.id, body.proveedor, body.bodegaId, by);
        if (!exp) return send(res, 404, { ok: false, error: 'No existe.' });
        return send(res, 200, { ok: true, expediente: conResumen(exp) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'item-bodega') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const exp = await asignarBodegaItem(body.id, body.idx, body.bodegaId, by);
      if (!exp) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: true, expediente: conResumen(exp) });
    }
    if (op === 'envia-cotizar') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      try {
        return send(res, 200, { ok: true, ...(await cotizarEnvioVenta(body.id, { bodegaId: body.bodegaId, paquetes: body.paquetes })) });
      } catch (err) {
        return send(res, 400, { ok: false, error: err.message });
      }
    }
    if (op === 'envia-guia') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      if (!body.carrier) return send(res, 400, { ok: false, error: 'Escoge una transportadora.' });
      try {
        const r = await despacharVentaEnvia(body.id, { bodegaId: body.bodegaId, paquetes: body.paquetes, carrier: body.carrier, service: body.service, recogida: body.recogida, items: body.items, forzar: !!body.forzar, sucursal: body.sucursal || '', sucursalOrigen: body.sucursalOrigen || '' }, by);
        return send(res, 200, { ok: true, guia: r.guia, recogida: r.recogida, bodegasPendientes: r.bodegasPendientes, expediente: conResumen(r.exp) });
      } catch (err) {
        return send(res, 400, { ok: false, error: err.message });
      }
    }
    if (op === 'envia-sucursales') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      try {
        const { sucursales } = await import('../envia.js');
        return send(res, 200, { ok: true, sucursales: await sucursales(body.carrier, { ciudad: body.ciudad, departamento: body.departamento }) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'envia-guias') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { guiasDelMes } = await import('../envia.js');
      const ahora = new Date();
      try {
        const lista = await guiasDelMes(body.mes || ahora.getMonth() + 1, body.anio || ahora.getFullYear());
        return send(res, 200, { ok: true, guias: lista });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'envia-completar') {
      if (by !== 'claude') return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { guiasDelMes } = await import('../envia.js');
      const { completarGuiasCajas } = await import('../seguimiento.js');
      const ahora = new Date();
      const lista = await guiasDelMes(body.mes || ahora.getMonth() + 1, body.anio || ahora.getFullYear());
      return send(res, 200, { ok: true, ...(await completarGuiasCajas(lista, by)) });
    }
    if (op === 'envia-recogida') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { recogidaGuiaVenta } = await import('../seguimiento.js');
      try {
        return send(res, 200, { ok: true, recogida: await recogidaGuiaVenta(body.id, body.guia, { fecha: body.fecha, desde: body.desde, hasta: body.hasta }, by) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'logistica') {
      // Chat de logística: estado de envíos, revisión/reclamos y recogidas (también con el token del chat)
      const accion = String(body.accion || 'estado');
      try {
        if (accion === 'revisar') {
          const { revisarGuias } = await import('../seguimiento.js');
          return send(res, 200, { ok: true, resultados: await revisarGuias(chat ? 'chat logística' : by) });
        }
        if (accion === 'recogida') {
          const { recogidaGuiaVenta } = await import('../seguimiento.js');
          return send(res, 200, { ok: true, recogida: await recogidaGuiaVenta(body.id, body.guia, { fecha: body.fecha, desde: body.desde, hasta: body.hasta }, chat ? 'chat logística' : by) });
        }
        if (accion === 'reclamos') {
          const envia = await import('../envia.js');
          if (body.ticketId && body.comentario) return send(res, 200, { ok: true, r: await envia.comentarTicket(body.ticketId, body.comentario) });
          const ts = await envia.ticketsCuenta();
          return send(res, 200, { ok: true, reclamos: ts.map((t) => ({ id: t.id, guia: t.tracking_number, tipo: t.ticket_type_name || t.ticket_type_id, estado: t.ticket_status_name, creado: t.created_at, comentarios: (t.comments || []).slice(-3) })) });
        }
        // estado: resumen logístico de las ventas y proyectos activos (filtro opcional q = cliente, guía, cotización o id)
        const q = String(body.q || '').toLowerCase().trim();
        const out = [];
        for (const e of await listExpedientes()) {
          if (e.estado !== 'activo' && !q) continue;
          const ds = e.envio?.despachos || [];
          const txt = [e.id, e.cliente?.nombre, e.cotizacion?.numero, pedidoDe(e)?.numero, ...ds.flatMap((d) => [d.guia, ...(d.guiasCajas || [])])].join(' ').toLowerCase();
          if (q && !txt.includes(q)) continue;
          const pendiente = (e.etapas || []).find((x) => x.estado !== 'hecho' && x.estado !== 'no_aplica');
          out.push({
            id: e.id,
            tipo: e.tipo,
            cliente: e.cliente?.nombre,
            ciudad: e.cliente?.ciudad,
            celular: e.cliente?.celular,
            documento: e.cliente?.documento,
            direccion: e.cliente?.direccion,
            contacto: e.cliente?.contacto,
            correo: e.cliente?.correo,
            cotizacion: e.cotizacion?.numero,
            pedido: pedidoDe(e)?.numero || null,
            creada: e.createdAt,
            siguienteEtapa: pendiente ? pendiente.label : 'completa',
            equipos: (e.items || []).filter((it) => (it.compra || {}).estado !== 'no_aplica').map((it) => ({ nombre: it.nombre, sku: it.sku, cantidad: it.cantidad, proveedor: it.proveedor, bodega: it.bodega, compra: (it.compra || {}).estado, agotadoEn: it.agotadoEn })),
            guias: ds.map((d) => ({ guia: d.guia, cajas: d.guiasCajas, transportadora: d.transportadora, estado: d.estado || 'sin rastrear', desde: d.estadoDesde, creada: d.fecha, bodega: d.bodegaId, entregado: !!d.entregado, recogida: d.recogida, reclamo: d.reclamo, rastreo: d.trackUrl })),
          });
        }
        return send(res, 200, { ok: true, ventas: out });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'envia-revision') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { revisarGuias } = await import('../seguimiento.js');
      return send(res, 200, { ok: true, resultados: await revisarGuias(by, { avisarClientes: body.avisarClientes !== false }) });
    }
    if (op === 'wa-plantilla') {
      if (by !== 'claude') return send(res, 403, { ok: false, error: 'No autorizado.' });
      const wa = await import('../whatsapp.js');
      try {
        if (body.accion === 'crear') return send(res, 200, { ok: true, r: await wa.crearPlantillaEnvio(body.waba, { idioma: body.idioma || 'es' }) });
        if (body.accion === 'listar') return send(res, 200, { ok: true, plantillas: await wa.plantillas(body.waba) });
        if (body.accion === 'probar') return send(res, 200, { ok: true, r: await wa.avisoEnvioWhatsApp({ celular: body.celular, nombre: body.nombre || 'Alexander', pedido: body.pedido || 'PRUEBA', novedad: body.novedad || 'este es un mensaje de prueba del robot de notificaciones de envío.', guia: body.guia || '0000000000' }) });
        if (body.accion === 'get') return send(res, 200, { ok: true, r: await wa.graphDiagnostico(String(body.path || '')) });
        return send(res, 200, { ok: true, ...(await wa.cuentasWhatsApp()) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'envia-tickets') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const envia = await import('../envia.js');
      try {
        if (body.accion === 'tipos') return send(res, 200, { ok: true, tipos: await envia.tiposTicket() });
        if (body.accion === 'crear') return send(res, 200, { ok: true, ticket: await envia.crearTicket(body) });
        if (body.accion === 'comentar') return send(res, 200, { ok: true, r: await envia.comentarTicket(body.ticketId, body.comentario) });
        return send(res, 200, { ok: true, tickets: await envia.ticketsCuenta() });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'envia-anular') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { anularGuiaVenta } = await import('../seguimiento.js');
      try {
        if (body.id) {
          const r = await anularGuiaVenta(body.id, body.guia, { cancelarEnEnvia: body.cancelar !== false }, by);
          if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
          return send(res, 200, { ok: true, cancel: r.cancel, expediente: conResumen(r.exp) });
        }
        const { cancelarGuia } = await import('../envia.js');
        return send(res, 200, { ok: true, cancel: await cancelarGuia(body.carrier, body.guia) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'envia-rastrear') {
      if (body.id) {
        const r = await rastrearVentaEnvia(body.id, by);
        return send(res, 200, { ok: true, rastreo: r?.rastreo || null, expediente: r?.exp ? conResumen(r.exp) : null });
      }
      // Revisión completa (cada 3 h desde la tarea programada): estados y reclamos.
      // Sin avisos automáticos de "Estado de tu envío" al cliente (Alexander los detuvo el 20/11/2026);
      // el correo de entrega sigue saliendo cuando la transportadora reporta la entrega.
      const { revisarGuias, facturasPendientesAuto } = await import('../seguimiento.js');
      const rs = await revisarGuias(by, { avisarClientes: body.avisarClientes === true });
      // De paso: prefacturas en Alegra de las ventas que ya tienen datos y pago (reintenta las que fallaron)
      const facturas = await facturasPendientesAuto(by).catch((err) => [{ error: String(err?.message || err) }]);
      // Y el recordatorio único de la reseña en Google (5 días después de la entrega)
      const { recordatoriosResena } = await import('../seguimiento.js');
      const resenas = await recordatoriosResena().catch((err) => ({ error: String(err?.message || err) }));
      return send(res, 200, { ok: true, facturas, resenas, resultados: rs.map((r) => ({ ...r, entregado: /deliver|entreg/i.test(r.estado || '') && !/out for/i.test(r.estado || '') })) });
    }
    if (op === 'prov-catalogo') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { guardarCatalogo } = await import('../proveedores-catalogo.js');
      try {
        return send(res, 200, { ok: true, catalogos: await guardarCatalogo(body.proveedor, body.productos, body.fuente) });
      } catch (err) {
        return send(res, 400, { ok: false, error: err.message });
      }
    }
    if (op === 'prov-alternativas') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { alternativas } = await import('../proveedores-catalogo.js');
      return send(res, 200, { ok: true, alternativas: await alternativas({ nombre: body.nombre, sku: body.sku, codigo: body.codigo }, body.excluir || []) });
    }
    if (op === 'prov-contactos') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      return send(res, 200, { ok: true, contactos: await guardarContactos(body.contactos || {}) });
    }
    if (op === 'cot-numero') {
      // Reserva el siguiente número del consecutivo único (CT-DDMMAA-###)
      const { allocNumero } = await import('../cotizacion-store.js');
      const numero = await allocNumero();
      return send(res, 200, { ok: true, numero });
    }
    if (op === 'cot-save') {
      if (rol === 'comercial') body = { ...(body || {}), responsable: 'comercial' };
      else if (body && body.responsable !== undefined && body.responsable !== 'comercial' && body.responsable !== 'admin') delete body.responsable;
      let c = await guardarCotizacion(body || {}, by);
      // Marcada aceptada al registrarla (p. ej. desde un chat): crear la venta igual que el botón "Aceptada" del panel
      let correo = null;
      if (c.estado === 'aceptada' && !c.expedienteId) {
        c = await cambiarEstado(c.id, { estado: 'aceptada' }, by);
        if (c.expedienteId && body.correo !== false) {
          try {
            correo = await correoCompraConfirmada(c.expedienteId, by);
          } catch (err) {
            correo = { enviado: false, motivo: err?.message || 'error al enviar' };
          }
        }
      }
      return send(res, 200, { ok: true, id: c.id, cotizacion: conResumenCot(c), expedienteId: c.expedienteId || null, correo });
    }
    if (op === 'cot-pdf') {
      const id = String(body.id || '') || (body.numero ? (await import('../cotizaciones.js')).idDeNumero(body.numero) : '');
      const r = await guardarPdfParte(id, { nombre: body.nombre, base64: body.base64, parte: body.parte, total: body.total }, by);
      if (!r) return send(res, 404, { ok: false, error: 'Registra primero la cotización (op=cot-save).' });
      return send(res, 200, { ok: true, id, completo: r.completo, recibidas: r.recibidas, total: r.total });
    }
    if (op === 'cot-pdf-borrar') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const r = await borrarPdf(String(body.id || ''), by);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: true, id: r.cot.id, borrado: r.borrado, cotizacion: conResumenCot(r.cot) });
    }
    if (op === 'cot-pdf-migrar') {
      if (by !== 'claude') return send(res, 403, { ok: false, error: 'Solo para el asistente.' });
      return send(res, 200, { ok: true, ...(await migrarPdfsABlob({ limite: Math.min(30, Number(body.limite) || 10), by })) });
    }
    if (op === 'cot-pdf-huerfanos') {
      if (by !== 'claude') return send(res, 403, { ok: false, error: 'Solo para el asistente.' });
      return send(res, 200, { ok: true, ...(await limpiarTrozosHuerfanos({ borrar: body.borrar === true })) });
    }
    if (op === 'cot-importar-tienda') {
      const r = await importarDeTienda({ desde: String(body.desde || ''), listarVentas: listExpedientes });
      return send(res, 200, { ok: true, ...r });
    }
    if (op === 'correo-despacho') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { enviarCorreoDespacho } = await import('../seguimiento.js');
      const r = await enviarCorreoDespacho(body.id, body.enviar !== false, by);
      return r ? send(res, 200, { ok: true, correo: r }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'compra-confirmada') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const r = await correoCompraConfirmada(body.id, by);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: !!r.enviado, correo: r });
    }
    if (op === 'cot-estado') {
      const estadoAntes = (await getCotizacion(body.id))?.estado || '';
      const c = await cambiarEstado(body.id, { estado: body.estado, motivo: body.motivo, proximo: body.proximo }, by);
      if (!c) return send(res, 404, { ok: false, error: 'No existe.' });
      let correo = null;
      if (c.estado === 'aceptada' && estadoAntes && estadoAntes !== 'aceptada' && c.expedienteId && body.correo === false) {
        // Desmarcado a propósito en el panel: no volver a intentarlo al registrar el correo
        const e0 = await getExpediente(c.expedienteId);
        if (e0 && e0.cliente?.correo) await saveExpediente({ id: e0.id, compraConfirmadaOmitida: true }, by);
      }
      if (c.estado === 'aceptada' && estadoAntes && estadoAntes !== 'aceptada' && c.expedienteId && body.correo !== false) {
        try {
          correo = await correoCompraConfirmada(c.expedienteId, by);
        } catch (err) {
          correo = { enviado: false, motivo: err?.message || 'error al enviar' };
        }
      }
      const exp = c.expedienteId ? await getExpediente(c.expedienteId) : null;
      return send(res, 200, { ok: true, cotizacion: conResumenCot(c), expediente: exp ? conResumen(exp) : null, correo });
    }
    if (op === 'cot-seguimiento') {
      const c = await registrarSeguimiento(body.id, { canal: body.canal, nota: body.nota, proximo: body.proximo, resultado: body.resultado }, by);
      return c ? send(res, 200, { ok: true, cotizacion: conResumenCot(c) }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'cot-enviar') {
      const r = await enviarCotizacion(body.id, { para: body.para, cc: body.cc, asunto: body.asunto, cuerpo: body.cuerpo, adjuntarPdf: body.adjuntarPdf !== false, tipo: body.tipo === 'seguimiento' ? 'seguimiento' : 'envio' }, by);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, r.enviado ? 200 : 502, { ok: r.enviado, error: r.enviado ? undefined : r.motivo, cotizacion: conResumenCot(r.cot) });
    }
    if (op === 'alegra-borrador') {
      const r = await prepararFacturaAlegra(body.id, by);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: true, url: r.url, reutilizada: Boolean(r.reutilizada), yaEmitida: Boolean(r.yaEmitida), borrador: r.borrador || null, unidades: r.unidades || null, plantilla: r.plantilla || null, expediente: conResumen(r.exp) });
    }
    if (op === 'alegra-emitir') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      try {
        const { emitirFacturaAlegra } = await import('../seguimiento.js');
        const r = await emitirFacturaAlegra(body.id, by);
        if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
        return send(res, 200, { ok: true, factura: r.factura, pago: r.pago, expediente: conResumen(r.exp) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'alegra-borradores') {
      // Solo Claude: listar o borrar borradores duplicados en Alegra (nunca facturas emitidas)
      if (chat || by !== 'claude') return send(res, 403, { ok: false, error: 'No autorizado.' });
      const a = await import('../alegra.js');
      try {
        if (Array.isArray(body.borrar)) {
          const out = [];
          for (const id of body.borrar.slice(0, 20)) out.push(await a.borrarBorrador(id).catch((err) => ({ id, error: String(err.message) })));
          return send(res, 200, { ok: true, resultados: out });
        }
        return send(res, 200, { ok: true, borradores: await a.borradoresRecientes() });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'fv-get' || op === 'fv-save' || op === 'fv-del' || op === 'fv-datos') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const fv = await import('../disenos-fv.js');
      try {
        if (op === 'fv-get') {
          const d = await fv.leerDiseno(body.id);
          return d ? send(res, 200, { ok: true, diseno: d }) : send(res, 404, { ok: false, error: 'No existe.' });
        }
        if (op === 'fv-save') return send(res, 200, { ok: true, diseno: await fv.guardarDiseno(body.diseno, by) });
        if (op === 'fv-del') return send(res, 200, { ok: await fv.borrarDiseno(String(body.id || '')) });
        return send(res, 200, { ok: true, datos: await fv.guardarDatosTecnicos(body.producto, body.datos, by) });
      } catch (err) {
        return send(res, 400, { ok: false, error: String(err?.message || err) });
      }
    }
    if (op === 'encuestas') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { resumenEncuestas } = await import('../encuestas.js');
      return send(res, 200, { ok: true, ...resumenEncuestas(await listExpedientes()) });
    }
    if (op === 'encuesta-accion') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { accionEncuesta } = await import('../seguimiento.js');
      const r = await accionEncuesta(body.id, body.accion === 'contactado' ? 'contactado' : 'reenviar', by, body.nota);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: true, enviado: r.enviado, motivo: r.motivo });
    }
    if (op === 'resena') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { marcarResenaWhatsapp } = await import('../seguimiento.js');
      return (await marcarResenaWhatsapp(body.id, by)) ? send(res, 200, { ok: true }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'pasar-compras') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { pasarACompras } = await import('../seguimiento.js');
      const e = await pasarACompras(body.id, by);
      return e ? send(res, 200, { ok: true, expediente: conResumen(e) }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    if (op === 'factura-auto') {
      if (chat) return send(res, 403, { ok: false, error: 'No autorizado.' });
      const { facturasPendientesAuto } = await import('../seguimiento.js');
      return send(res, 200, { ok: true, resultados: await facturasPendientesAuto(by) });
    }
    if (op === 'alegra-pendientes') return send(res, 200, { ok: true, resultados: await sincronizarPendientesAlegra(by) });
    if (op === 'alegra-sync') {
      const r = await sincronizarFacturaAlegra(body.id, by);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, 200, { ok: true, factura: r.factura, pago: r.pago, expediente: conResumen(r.exp) });
    }
    if (op === 'correo-libre') {
      const adjuntos = (Array.isArray(body.adjuntos) ? body.adjuntos : []).slice(0, 6).map((x) => ({
        filename: String(x.nombre || 'adjunto.pdf').replace(/[\\/:*?"<>|]/g, '').slice(0, 120),
        content: Buffer.from(String(x.base64 || ''), 'base64'),
        contentType: String(x.tipo || 'application/pdf').slice(0, 80),
      }));
      if (adjuntos.reduce((n, x) => n + x.content.length, 0) > 3.5 * 1024 * 1024) return send(res, 413, { ok: false, error: 'Adjuntos de más de 3,5 MB.' });
      const r = await enviarCorreoLibre(body.id, { asunto: body.asunto, cuerpo: body.cuerpo, cc: body.cc, clave: body.clave ? String(body.clave).slice(0, 60) : undefined, etapa: body.etapa ? String(body.etapa).slice(0, 60) : undefined, adjuntos }, by);
      if (!r) return send(res, 404, { ok: false, error: 'No existe.' });
      return send(res, r.enviado ? 200 : 502, { ok: r.enviado, error: r.enviado ? undefined : r.motivo, expediente: conResumen(r.exp) });
    }
    if (op === 'correo') {
      const e = await reenviarCorreo(body.id, String(body.key || ''), by);
      return e ? send(res, 200, { ok: true, expediente: conResumen(e) }) : send(res, 404, { ok: false, error: 'No existe.' });
    }
    return send(res, 400, { ok: false, error: 'op desconocida' });
  } catch (err) {
    console.error('[seguimiento]', err);
    return send(res, 400, { ok: false, error: String(err?.message || err).slice(0, 200) });
  }
}
