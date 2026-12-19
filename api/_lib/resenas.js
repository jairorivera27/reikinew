/**
 * Reseñas en Google (ficha de Maps): se le piden a TODOS los clientes por igual al entregar.
 * Reglas de Google que este módulo respeta: no se filtra por la nota de la encuesta, no se ofrece nada a cambio
 * y no se insinúa qué calificación poner.
 *
 * El enlace sale de GOOGLE_RESENAS_URL (Vercel) o de "resenas_google" en config/empresa.json.
 * Mientras esté vacío, todo queda apagado: ni botones, ni recordatorio, ni QR.
 *
 * /resena                  → enlace corto y fijo (QR impreso, acta de entrega)
 * /resena?id=…&t=…&via=…   → enlace por venta: anota que el cliente lo abrió, para no recordarle más
 */
import fs from 'node:fs';
import path from 'node:path';
import { firmaEncuesta } from './encuestas.js';

const SITIO = 'https://www.reikisolar.com.co';
const DIA = 86400000;
export const DIAS_RECORDATORIO = 5;
const DIAS_MAX = 30;
const MAX_POR_REVISION = 20;

/** Solo direcciones de Google: evita que un enlace mal pegado mande a los clientes a otro sitio. */
export function enlaceGoogleValido(u) {
  try {
    const url = new URL(String(u || '').trim());
    if (url.protocol !== 'https:') return '';
    const h = url.hostname.toLowerCase();
    return /^(g\.page|maps\.app\.goo\.gl|(www\.|search\.|maps\.)?google\.com(\.co)?)$/.test(h) ? url.toString() : '';
  } catch {
    return '';
  }
}

export function enlaceGoogle() {
  const env = enlaceGoogleValido(process.env.GOOGLE_RESENAS_URL);
  if (env) return env;
  try {
    return enlaceGoogleValido(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'config', 'empresa.json'), 'utf8')).resenas_google);
  } catch {
    return '';
  }
}

/** Enlace de reseña de una venta ('' si no está configurado). */
export function urlResena(id, via = 'correo') {
  if (!enlaceGoogle()) return '';
  const t = firmaEncuesta(id);
  return t ? `${SITIO}/resena?id=${encodeURIComponent(id)}&t=${t}&via=${via}` : `${SITIO}/resena`;
}

const ENTREGA = { tienda: 'entrega', proyecto: 'entrega_final' };

/** ¿Ya se le entregó? (etapa de entrega cerrada y venta no cancelada) */
export function entregado(exp) {
  return exp?.estado !== 'cancelado' && (exp?.etapas || []).some((e) => e.key === ENTREGA[exp.tipo] && e.estado === 'hecho');
}

/** Mensaje de WhatsApp que la asesora manda desde el panel. */
export function mensajeWhatsapp(exp) {
  const empresa = /\b(s\.?\s?a\.?\s?s|ltda|consorcio|corporaci|fundaci|inversiones)\b/i.test(exp.cliente?.nombre || '');
  const nombre = empresa ? '' : String(exp.cliente?.nombre || '').trim().split(/\s+/)[0] || '';
  return `Hola${nombre ? ' ' + nombre : ''}, te escribimos de Reiki Energía Solar. ¡Gracias por confiar en nosotros! ¿Nos cuentas en Google cómo fue tu experiencia? Toma un minuto y le ayuda a otras personas a decidir: ${urlResena(exp.id, 'whatsapp')}`;
}

/** ¿Le toca el recordatorio? Uno solo, entre 5 y 30 días después del correo, si no abrió el enlace ni se le escribió por WhatsApp. */
export function tocaRecordar(exp, ahora = Date.now()) {
  const r = exp?.resena || {};
  if (!r.pedidaAt || r.abiertaAt || r.whatsappAt || r.recordatorioAt) return false;
  if (!entregado(exp) || exp.correosActivos === false || /^PRUEBA/i.test(exp.titulo || '')) return false;
  const dias = (ahora - Date.parse(r.pedidaAt)) / DIA;
  return dias >= DIAS_RECORDATORIO && dias <= DIAS_MAX;
}

/** Recordatorios pendientes (los corre la revisión programada de guías). Solo de 8 a. m. a 7 p. m. hora Colombia. */
export async function recordarResenas({ listar, guardar, enviar, ahora = new Date() }) {
  if (!enlaceGoogle()) return { activo: false, enviados: [] };
  const hora = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Bogota' }).format(ahora));
  if (hora < 8 || hora >= 19) return { activo: true, enviados: [], motivo: 'fuera de horario' };
  const enviados = [];
  for (const exp of (await listar()).filter((e) => tocaRecordar(e, ahora.getTime())).slice(0, MAX_POR_REVISION)) {
    try {
      const r = await enviar(exp);
      await guardar(exp.id, r);
      enviados.push({ id: exp.id, enviado: !!r.enviado, motivo: r.motivo || '' });
    } catch (err) {
      enviados.push({ id: exp.id, enviado: false, motivo: String(err?.message || err).slice(0, 140) });
    }
  }
  return { activo: true, enviados };
}
