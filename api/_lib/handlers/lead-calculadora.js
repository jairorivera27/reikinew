/**
 * Leads de la calculadora solar (/mapa-solar):
 *   POST /api/lead-calculadora            → registra un lead (público)
 *   GET  /api/lead-calculadora?limite=100 → últimos leads (token de administrador)
 *
 * Antes el aviso salía desde el navegador del visitante con la llave de CallMeBot visible en el
 * código de la página. Ahora el servidor:
 *   1) valida y limita (10 envíos por hora por IP, si hay Redis),
 *   2) guarda el lead en Redis (lista reiki:leads:calculadora, últimos 5.000),
 *   3) avisa al asesor con notifyOwner (plantilla de WhatsApp → texto → CallMeBot del servidor),
 *   4) lo envía a LEADS_WEBHOOK_URL (p. ej. Google Sheets) si está configurado.
 * Si algo falla, responde ok igual: el visitante ya vio su estimado y tiene el botón de WhatsApp.
 */
import crypto from 'node:crypto';
import { autorizado, readJsonBody } from '../admin-auth.js';
import { getRedis } from '../whatsapp-redis.js';
import { notifyOwner, postLeadWebhook, getWhatsAppConfig } from '../whatsapp.js';
import { formatPhoneCO } from '../phone.js';

const LISTA = 'reiki:leads:calculadora';
const MAX_LEADS = 5000;
const MAX_POR_HORA = 10;

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

const texto = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
const numero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const cop = (n) => (Number.isFinite(n) ? '$' + Math.round(n).toLocaleString('es-CO') : '—');

export function validarLead(body) {
  const nombre = texto(body.nombre, 80);
  const telefono = String(body.telefono || '').replace(/\D/g, '').slice(-10);
  const email = texto(body.email, 120).toLowerCase();
  if (nombre.length < 2) return { error: 'Escribe tu nombre.' };
  if (!/^\d{7,10}$/.test(telefono)) return { error: 'Escribe un teléfono de 7 a 10 dígitos.' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'El correo no es válido.' };
  const r = body.resultado && typeof body.resultado === 'object' ? body.resultado : {};
  const utm = body.utm && typeof body.utm === 'object' ? body.utm : {};
  return {
    lead: {
      nombre,
      telefono,
      email,
      departamento: texto(body.departamento, 60),
      ciudad: texto(body.ciudad, 60),
      tipoCliente: body.tipoCliente === 'empresa' ? 'empresa' : 'hogar',
      consumoMes: numero(body.consumoMes),
      tarifa: numero(body.tarifa),
      resultado: {
        paneles: numero(r.paneles),
        kwp: numero(r.kwp),
        ahorroMes: numero(r.ahorroMes),
        precioMin: numero(r.precioMin),
        precioMax: numero(r.precioMax),
        retornoAnios: numero(r.retornoAnios),
      },
      pagina: texto(body.pagina, 120),
      utm: {
        source: texto(utm.source, 60),
        medium: texto(utm.medium, 60),
        campaign: texto(utm.campaign, 80),
      },
    },
  };
}

export function mensajeAsesor(l) {
  const r = l.resultado;
  return [
    'Nuevo lead - Calculadora solar web',
    `Nombre: ${l.nombre} (${l.tipoCliente})`,
    `Teléfono: ${formatPhoneCO(l.telefono) || l.telefono}`,
    l.email ? `Correo: ${l.email}` : '',
    `Ciudad: ${[l.ciudad, l.departamento].filter(Boolean).join(', ')}`,
    `Consumo: ${l.consumoMes ?? '—'} kWh/mes a ${cop(l.tarifa)}/kWh`,
    `Estimado: ${r.paneles ?? '—'} paneles (${r.kwp ?? '—'} kWp), ahorro ${cop(r.ahorroMes)}/mes`,
    `Inversión estimada: ${cop(r.precioMin)} - ${cop(r.precioMax)}`,
    l.utm.source ? `Origen: ${[l.utm.source, l.utm.medium, l.utm.campaign].filter(Boolean).join(' / ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function excedeLimite(redis, req) {
  if (!redis) return false;
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
  if (!ip) return false;
  const key = 'reiki:leads:rl:' + crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 3600);
    return n > MAX_POR_HORA;
  } catch {
    return false;
  }
}

export default async function leadCalculadora(req, res) {
  // GET (solo administrador, mismo token del panel): últimos leads guardados.
  if (req.method === 'GET') {
    if (!(await autorizado(req))) return send(res, 401, { ok: false, error: 'No autorizado.' });
    const redis = getRedis();
    if (!redis) return send(res, 200, { ok: true, leads: [], aviso: 'Redis no configurado.' });
    const limite = Math.min(500, Math.max(1, Number(new URL(req.url || '/', 'http://x').searchParams.get('limite')) || 100));
    const filas = await redis.lrange(LISTA, 0, limite - 1);
    const leads = filas.map((f) => (typeof f === 'string' ? JSON.parse(f) : f));
    return send(res, 200, { ok: true, total: await redis.llen(LISTA), leads });
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Solo se admite GET o POST.' });
  const body = (await readJsonBody(req).catch(() => ({}))) || {};

  // Campo trampa invisible: los bots lo llenan, las personas no.
  if (texto(body.website, 200)) return send(res, 200, { ok: true });

  const { lead, error } = validarLead(body);
  if (error) return send(res, 400, { ok: false, error });

  const redis = getRedis();
  if (await excedeLimite(redis, req)) return send(res, 429, { ok: false, error: 'Demasiados envíos. Intenta más tarde.' });

  const registro = {
    id: `calc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    fecha: new Date().toISOString(),
    fuente: 'calculadora_solar',
    ...lead,
  };

  let guardado = false;
  if (redis) {
    try {
      await redis.lpush(LISTA, JSON.stringify(registro));
      await redis.ltrim(LISTA, 0, MAX_LEADS - 1);
      guardado = true;
    } catch (err) {
      console.error('[lead-calculadora] Redis', err?.message || err);
    }
  }

  const mensaje = mensajeAsesor(lead);
  const aviso = await notifyOwner(mensaje, getWhatsAppConfig(), {
    titulo: 'Lead calculadora solar',
    nombre: lead.nombre,
    ciudad: lead.ciudad,
  }).catch((err) => ({ ok: false, error: String(err?.message || err) }));

  await postLeadWebhook({
    tipo: 'calculadora_solar',
    nombre: lead.nombre,
    ciudad: lead.ciudad,
    celular: lead.telefono,
    correo: lead.email,
    resumen: mensaje.split('\n').slice(4).join(' · '),
    intencion: 'cotizacion',
    aviso_ok: Boolean(aviso?.ok),
    source: 'calculadora_web',
  });

  console.log('[lead-calculadora]', registro.id, { guardado, aviso: aviso?.method || aviso?.ok });
  return send(res, 200, { ok: true, id: registro.id });
}
