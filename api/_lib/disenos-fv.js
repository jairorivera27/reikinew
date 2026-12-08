/**
 * Diseños fotovoltaicos del panel (Diseño FV): se guardan en Redis.
 *  - reiki:fv:d:<id>   → diseño completo
 *  - reiki:fv:index    → lista resumida (id, nombre, cliente, tipo, kWp, fechas)
 *  - reiki:fv:datos    → datos técnicos corregidos a mano por producto (se reutilizan en otros diseños)
 */
import crypto from 'node:crypto';
import { getRedis } from './whatsapp-redis.js';

const K_INDEX = 'reiki:fv:index';
const K_DATOS = 'reiki:fv:datos';
const kDis = (id) => `reiki:fv:d:${id}`;
const MAX_JSON = 200_000;

function redis() {
  const r = getRedis();
  if (!r) throw new Error('Redis no está configurado.');
  return r;
}
const leer = async (k, d) => {
  const v = await redis().get(k);
  if (v == null) return d;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v);
    } catch (_e) {
      return d;
    }
  }
  return v;
};

export async function listarDisenos() {
  const idx = await leer(K_INDEX, []);
  return Array.isArray(idx) ? idx.sort((a, b) => String(b.actualizado).localeCompare(String(a.actualizado))) : [];
}

export async function leerDiseno(id) {
  if (!id) return null;
  return leer(kDis(String(id)), null);
}

export async function guardarDiseno(d, by) {
  if (!d || typeof d !== 'object') throw new Error('Diseño vacío.');
  if (JSON.stringify(d).length > MAX_JSON) throw new Error('El diseño es demasiado grande.');
  const ahora = new Date().toISOString();
  const id = /^[a-z0-9-]{6,40}$/.test(String(d.id || '')) ? d.id : `fv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const prev = await leerDiseno(id);
  const full = { ...d, id, creado: prev?.creado || ahora, creadoPor: prev?.creadoPor || by, actualizado: ahora, actualizadoPor: by };
  await redis().set(kDis(id), full);
  const idx = (await listarDisenos()).filter((x) => x.id !== id);
  idx.unshift({
    id,
    nombre: String(full.nombre || 'Sin nombre').slice(0, 120),
    cliente: String(full.cliente || '').slice(0, 120),
    ciudad: String(full.ciudad || '').slice(0, 80),
    tipo: full.tipo || '',
    kwp: Number(full.resumen?.kwp) || 0,
    total: Number(full.resumen?.total) || 0,
    creado: full.creado,
    actualizado: ahora,
    por: by,
  });
  await redis().set(K_INDEX, idx.slice(0, 500));
  return full;
}

export async function borrarDiseno(id) {
  await redis().del(kDis(String(id)));
  const idx = (await listarDisenos()).filter((x) => x.id !== id);
  await redis().set(K_INDEX, idx);
  return true;
}

export async function leerDatosTecnicos() {
  const d = await leer(K_DATOS, {});
  return d && typeof d === 'object' ? d : {};
}

/** Guarda los datos técnicos que se corrigieron a mano para un producto (solo números y textos cortos). */
export async function guardarDatosTecnicos(productoId, datos, by) {
  if (!/^[a-z0-9-]{3,200}$/i.test(String(productoId || ''))) throw new Error('Producto inválido.');
  const limpio = {};
  for (const [k, v] of Object.entries(datos || {})) {
    if (!/^[a-zA-Z]{1,12}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) limpio[k] = v;
    else if (typeof v === 'string' && v.length <= 20) limpio[k] = v;
  }
  const todo = await leerDatosTecnicos();
  todo[productoId] = { ...(todo[productoId] || {}), ...limpio, _por: by, _fecha: new Date().toISOString().slice(0, 10) };
  await redis().set(K_DATOS, todo);
  return todo[productoId];
}
