/**
 * Reparto por turnos de los clientes del bot entre los asesores.
 *
 * Asesor 1: el de siempre (ATTENTION_WHATSAPP / PERSONAL_PHONE_NUMBER + CALLMEBOT_API_KEY).
 * Asesores 2 a 5, en Vercel (nunca en el repositorio, que es público):
 *   ASESOR_2_WHATSAPP       celular, p. ej. 3001234567
 *   ASESOR_2_CALLMEBOT_KEY  clave que CallMeBot le dio a ESE celular (cada número tiene la suya)
 *   ASESOR_2_NOMBRE         opcional, para presentarlo al cliente
 *   ASESOR_2_DESDE          opcional, AAAA-MM-DD: entra al turno desde ese día (hora de Colombia)
 * Sin número o sin clave ese asesor no entra al turno: no habría cómo avisarle.
 *
 * Cada cliente nuevo toma el siguiente turno y queda con el mismo asesor mientras siga escribiendo.
 */
import { getRedis, waKey } from './whatsapp-redis.js';
import { parsePhoneCo, waCapture } from './whatsapp.js';
import { formatPhoneCO } from './phone.js';

const FIJO_SEG = 90 * 24 * 3600;
const mem = globalThis.__reikiAsesores || { turno: 0, fijos: new Map() };
globalThis.__reikiAsesores = mem;

const env = (k) => String(process.env[k] || '').trim();

/** False solo si hay una fecha de inicio válida que aún no llega (medianoche en Colombia, UTC-5). */
function yaEmpezo(desde) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(desde) ? Date.parse(`${desde}T00:00:00-05:00`) : NaN;
  return Number.isNaN(t) || Date.now() >= t;
}

/** Asesores activos, en orden de turno. El primero siempre existe. */
export function asesores() {
  const tel1 = env('ATTENTION_WHATSAPP').replace(/\D/g, '') || '573245737413';
  const lista = [{ n: 1, principal: true, tel: tel1, display: formatPhoneCO(tel1), nombre: '' }];
  for (let n = 2; n <= 5; n++) {
    const tel = parsePhoneCo(env(`ASESOR_${n}_WHATSAPP`));
    const callmebotKey = env(`ASESOR_${n}_CALLMEBOT_KEY`);
    if (!tel || !callmebotKey || !yaEmpezo(env(`ASESOR_${n}_DESDE`)) || lista.some((a) => a.tel === tel)) continue;
    lista.push({ n, principal: false, tel, display: formatPhoneCO(tel), nombre: env(`ASESOR_${n}_NOMBRE`).slice(0, 40), callmebotKey });
  }
  return lista;
}

/** Asesor que ya tiene el cliente; null si no tiene o si ese asesor ya no está activo. */
export async function asesorAsignado(from) {
  const id = String(from || '').trim();
  const lista = asesores();
  if (!id || lista.length < 2) return null;
  let tel = mem.fijos.get(id) || '';
  const redis = getRedis();
  if (redis) {
    try {
      tel = String((await redis.get(waKey('asesor', id))) || '');
    } catch (err) {
      console.warn('[asesores] leer', err?.message || err);
    }
  }
  return lista.find((a) => a.tel === tel) || null;
}

/** Mientras atiende uno solo: sus clientes siguen con él cuando entre otro asesor. No cambia una asignación previa. */
async function fijarPrincipal(id, a) {
  if (waCapture.getStore()) return;
  if (!mem.fijos.has(id)) mem.fijos.set(id, a.tel);
  try {
    await getRedis()?.set(waKey('asesor', id), a.tel, { ex: FIJO_SEG, nx: true });
  } catch (err) {
    console.warn('[asesores] fijar', err?.message || err);
  }
}

/** Asesor del cliente: el que ya tenía o el siguiente en turno. Ante cualquier falla, el principal. */
export async function asesorDe(from) {
  const id = String(from || '').trim();
  const lista = asesores();
  if (!id) return lista[0];
  if (lista.length < 2) {
    await fijarPrincipal(id, lista[0]);
    return lista[0];
  }
  const ya = await asesorAsignado(id);
  if (ya) return ya;
  if (waCapture.getStore()) return lista[0]; // una simulación no gasta turnos reales

  const redis = getRedis();
  if (!redis) {
    const a = lista[mem.turno++ % lista.length];
    mem.fijos.set(id, a.tel);
    return a;
  }
  try {
    const turno = Number(await redis.incr(waKey('asesor-turno', 'total'))) || 1;
    const a = lista[(turno - 1) % lista.length];
    await redis.set(waKey('asesor', id), a.tel, { ex: FIJO_SEG });
    mem.fijos.set(id, a.tel);
    console.log('[asesores] turno', turno, '→ asesor', a.n);
    return a;
  } catch (err) {
    console.warn('[asesores] turno', err?.message || err);
    return lista[0];
  }
}

/** Cómo se presenta al cliente: el principal es el ingeniero; los demás, el equipo comercial. */
export function presentar(a) {
  if (!a || a.principal) return 'nuestro *ingeniero experto en diseño fotovoltaico*';
  return a.nombre ? `*${a.nombre}*, de nuestro equipo comercial` : 'nuestro *equipo comercial*';
}
