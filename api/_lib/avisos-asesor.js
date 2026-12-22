/**
 * Avisos a los asesores 2 a 5 desde el WhatsApp oficial del bot, para los que no tienen clave de CallMeBot.
 *
 * Usa una plantilla de utilidad (llega aunque el asesor no le haya escrito al bot; Meta cobra por aviso entregado).
 * El administrador la activa en el panel → Usuarios. Mientras Meta no la apruebe, esos asesores no entran al turno.
 * Si un aviso falla (al enviarlo o después, por el webhook), va al número principal y el reparto se pausa una hora.
 */
import { getRedis, waKey } from './whatsapp-redis.js';
import { cuentasWhatsApp, crearPlantillaUtilidad, formatPhoneCO, getWhatsAppConfig, notifyOwner, plantillas, sendTemplate } from './whatsapp.js';

export const PLANTILLA = 'aviso_asesor_reiki';
const TEXTO =
  'Tienes un cliente nuevo asignado por el asistente de Reiki Energía Solar.\n\nCliente: {{1}}\nCiudad: {{2}}\nDetalle: {{3}}\n\nEscríbele lo antes posible desde tu WhatsApp. Este es un aviso automático, por favor no respondas aquí.';
const EJEMPLO = ['Ana Ruiz', 'Cali', 'WhatsApp: 300 000 0000 · Motivo: Compra de equipos · Resumen: quiere un kit solar de 5 kW para su casa'];

const K_ESTADO = waKey('meta', 'aviso_asesor');
const K_PAUSA = waKey('meta', 'aviso_asesor_pausa');
const K_ULTIMO = waKey('meta', 'aviso_asesor_ultimo');
const PAUSA_SEG = 3600;
const REVISAR_MS = 10 * 60 * 1000;

const mem = globalThis.__reikiAvisosAsesor || new Map();
globalThis.__reikiAvisosAsesor = mem;
const leer = async (k) => {
  const r = getRedis();
  return (r ? await r.get(k) : mem.get(k)) || null;
};
const guardar = async (k, v, ex) => {
  const r = getRedis();
  if (r) await r.set(k, v, ex ? { ex } : undefined);
  else mem.set(k, v);
};
const borrar = async (k) => {
  const r = getRedis();
  if (r) await r.del(k);
  else mem.delete(k);
};

const conLimite = (p, ms) => {
  let t;
  return Promise.race([p, new Promise((_, no) => (t = setTimeout(() => no(new Error('Meta tardó demasiado')), ms)))]).finally(() => clearTimeout(t));
};

/** Pregunta a Meta en qué va la plantilla y lo guarda. */
async function revisar(e) {
  const t = (await conLimite(plantillas(e.waba), 5000)).find((p) => p.name === PLANTILLA);
  const nuevo = { ...e, estado: t?.status || 'NO_EXISTE', categoria: t?.category || '', motivo: t?.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : '', revisado: Date.now() };
  await guardar(K_ESTADO, nuevo);
  return nuevo;
}

/** true si los avisos oficiales están listos. Mientras esté en revisión, le pregunta a Meta cada 10 minutos. */
export async function avisosListos() {
  try {
    let e = await leer(K_ESTADO);
    if (!e?.waba) return false;
    if (e.estado !== 'APPROVED' && Date.now() - (e.revisado || 0) > REVISAR_MS) {
      await guardar(K_ESTADO, { ...e, revisado: Date.now() }); // que otra conversación no pregunte a la vez
      e = await revisar(e);
    }
    return e.estado === 'APPROVED' && !(await leer(K_PAUSA));
  } catch (err) {
    console.warn('[avisos-asesor] estado', err?.message || err);
    return false;
  }
}

/** Crea la plantilla (o toma la que ya exista). Solo desde el panel, con el clic del administrador. */
export async function activarAvisos(por = '') {
  const cfg = getWhatsAppConfig();
  if (!cfg.token || !cfg.phoneNumberId) throw new Error('El WhatsApp del bot no está configurado.');
  const { cuentas, error } = await cuentasWhatsApp(cfg);
  const cuenta = (cuentas || []).find((c) => (c.numeros || []).some((n) => String(n.id) === cfg.phoneNumberId));
  if (!cuenta) throw new Error(`No encontré la cuenta de WhatsApp Business del bot${error ? ': ' + error : '.'}`);
  const existe = (await plantillas(cuenta.id)).some((p) => p.name === PLANTILLA);
  if (!existe) await crearPlantillaUtilidad(cuenta.id, { nombre: PLANTILLA, texto: TEXTO, ejemplo: EJEMPLO }, cfg);
  return revisar({ waba: cuenta.id, creada: Date.now(), por });
}

/** Estado para el panel. */
export async function estadoAvisos({ actualizar = false } = {}) {
  let e = await leer(K_ESTADO);
  if (e?.waba && actualizar) e = await revisar(e);
  return { estado: e?.estado || '', categoria: e?.categoria || '', motivo: e?.motivo || '', pausa: (await leer(K_PAUSA)) || '', ultimo: await leer(K_ULTIMO) };
}

/** Separa el aviso en los datos de la plantilla. Primero el contacto, que es lo que no se puede perder. */
export function datosAviso(message) {
  const lineas = String(message || '').replace(/[*_]/g, '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const sacar = (re) => {
    const i = lineas.findIndex((l) => re.test(l));
    return i < 0 ? '' : lineas.splice(i, 1)[0].replace(re, '').trim();
  };
  const nombre = sacar(/^Nombre:\s*/i);
  const ciudad = sacar(/^Ciudad:\s*/i);
  const contacto = lineas.filter((l) => /^(WhatsApp|ID interno|→)/i.test(l));
  const resto = lineas.filter((l) => !contacto.includes(l));
  return [nombre.slice(0, 60) || '—', ciudad.slice(0, 60) || '—', [...contacto, ...resto].join(' · ').slice(0, 650) || '—'];
}

function explicar(err) {
  const code = Number(err?.code || err?.data?.error?.code) || 0;
  if (code === 131042) return 'Meta no pudo cobrar el aviso: revisa el medio de pago de la cuenta de WhatsApp Business.';
  if (code === 131026) return 'Ese celular no puede recibir el mensaje: revisa que tenga WhatsApp activo.';
  return String(err?.error_data?.details || err?.data?.error?.error_data?.details || err?.message || err?.title || err || 'error desconocido').slice(0, 200);
}

export const textoRespaldo = (a, message) => `⚠️ Este cliente le tocó a ${a.nombre || `el asesor ${a.n}`} (${a.display}), pero su aviso falló. Pásaselo o atiéndelo tú.\n\n${message}`;

/** Envía el aviso. { ok } dice si Meta lo recibió; si después no se entrega, lo resuelve avisoFallido. */
export async function avisarOficial(asesor, message, cfg = getWhatsAppConfig(), { prueba = false } = {}) {
  const base = { n: asesor.n, prueba, ts: Date.now() };
  try {
    const r = await sendTemplate({ to: asesor.tel, name: PLANTILLA, params: datosAviso(message), cfg });
    const id = r?.messages?.[0]?.id;
    try {
      if (id) await guardar(waKey('aviso-msg', id), { ...base, nombre: asesor.nombre || '', display: asesor.display || formatPhoneCO(asesor.tel), texto: String(message).slice(0, 1300) }, 3 * 24 * 3600);
      await guardar(K_ULTIMO, { ...base, id, estado: 'enviado' });
    } catch (err) {
      console.warn('[avisos-asesor] registro', err?.message || err);
    }
    return { ok: true, method: 'template' };
  } catch (err) {
    const error = explicar(err);
    console.error('[avisos-asesor] no salió el aviso al asesor', asesor.n, error);
    await guardar(K_ULTIMO, { ...base, estado: 'fallido', error }).catch(() => {});
    if (!prueba) await guardar(K_PAUSA, error, PAUSA_SEG).catch(() => {});
    return { ok: false, method: 'template', error };
  }
}

/** Estados de entrega que llegan por el webhook. Solo actúa sobre avisos a asesores. */
export async function estadoEntrega(st) {
  if (!st?.id || !['delivered', 'read', 'failed'].includes(st.status)) return;
  const k = waKey('aviso-msg', st.id);
  const m = await leer(k);
  if (!m) return;
  const error = st.status === 'failed' ? explicar(st.errors?.[0]) : '';
  const ultimo = await leer(K_ULTIMO);
  if (!ultimo || ultimo.id === st.id) await guardar(K_ULTIMO, { n: m.n, prueba: m.prueba, ts: m.ts, id: st.id, estado: error ? 'fallido' : 'entregado', error });
  if (!error) {
    if (m.prueba) await borrar(K_PAUSA); // la prueba llegó: el reparto puede seguir
    return;
  }
  await borrar(k); // Meta puede repetir el aviso de falla
  if (m.prueba) return;
  await guardar(K_PAUSA, error, PAUSA_SEG);
  await notifyOwner(textoRespaldo(m, m.texto));
}
