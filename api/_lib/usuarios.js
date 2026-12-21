/**
 * Usuarios del panel (/admin/pedidos): cada uno entra con su usuario y contraseña y queda firmado en el historial
 * de los expedientes. Las contraseñas se guardan en Redis con scrypt (nunca en el repositorio, que es público).
 * La sesión es un token firmado (HMAC) que el panel manda como Bearer, igual que la clave de administrador antigua.
 */
import crypto from 'node:crypto';
import { getRedis, waKey } from './whatsapp-redis.js';

const KEY = waKey('panel', 'usuarios');
const KEY_ANULADA = waKey('panel', 'clave-general-anulada');
const DIAS_SESION = 7;
let mem = globalThis.__reikiUsuarios || null;

const claveGeneral = () => String(process.env.ADMIN_ORDERS_SECRET || '').trim();

/** Firma de las sesiones: combina las dos llaves para que conocer solo la clave general no permita fabricar sesiones. */
function llaveFirma() {
  const k = [claveGeneral(), String(process.env.CLAUDE_AGENT_TOKEN || '').trim()].filter(Boolean).join('|');
  return k ? crypto.createHash('sha256').update(`reiki-sesion-panel-v2:${k}`).digest() : null;
}

function nuevoHash(clave) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: crypto.scryptSync(String(clave), salt, 64).toString('hex') };
}
function claveCoincide(clave, reg) {
  if (!reg?.hash || !reg?.salt) return false;
  return crypto.timingSafeEqual(crypto.scryptSync(String(clave || ''), reg.salt, 64), Buffer.from(reg.hash, 'hex'));
}

/**
 * Clave general (ADMIN_ORDERS_SECRET): deja de servir cuando el administrador pone su propia contraseña.
 * Se guarda la huella de la clave anulada; si se cambia la variable en Vercel, la nueva sí entra (salida si se olvida).
 */
const comparadas = new Map();
export async function claveGeneralAnulada() {
  let reg = globalThis.__reikiClaveAnulada || null;
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.get(KEY_ANULADA);
      reg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (err) {
      console.warn('[usuarios] clave general', err?.message || err);
      return true; // sin poder comprobarlo, no se acepta
    }
  }
  if (!reg?.hash) return false;
  const k = `${reg.hash}:${claveGeneral()}`;
  if (!comparadas.has(k)) comparadas.set(k, claveCoincide(claveGeneral(), reg));
  return comparadas.get(k);
}
async function anularClaveGeneral() {
  if (!claveGeneral()) return;
  const reg = { ...nuevoHash(claveGeneral()), at: new Date().toISOString() };
  globalThis.__reikiClaveAnulada = reg;
  const redis = getRedis();
  if (redis) await redis.set(KEY_ANULADA, reg);
}

/** Cambia con cada contraseña: las sesiones abiertas con la anterior dejan de servir. */
const versionClave = (reg) => String(reg?.claveCambiada || reg?.creado || '');

const norm = (u) =>
  String(u || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9._-]/g, '');

export const ROLES = ['admin', 'comercial', 'compras'];

/** Rol de un usuario guardado; los creados antes de existir los roles quedan como admin (salvo compras/comercial por su nombre). */
export function rolDeUsuario(u, reg) {
  if (reg && ROLES.includes(reg.rol)) return reg.rol;
  const n = norm(u);
  if (n === 'admin' || n === 'administrador') return 'admin';
  if (n === 'logistica') return 'compras';
  if (n === 'comercial' || n.startsWith('ventas')) return 'comercial';
  // Usuarios creados antes de existir los roles: siguen viendo todo hasta que el admin les asigne uno.
  return 'admin';
}

/** Lista pública (sin hashes) para la pantalla de usuarios del admin. */
export async function listarUsuarios() {
  const all = await leerUsuarios();
  return Object.entries(all).map(([u, v]) => ({ usuario: u, nombre: v.nombre, rol: rolDeUsuario(u, v), creado: v.creado, claveCambiada: v.claveCambiada || null }));
}

/** Rol vigente de una sesión: se relee el usuario para que un cambio o borrado aplique de inmediato. */
export async function rolDeSesion(ses) {
  if (!ses) return null;
  const reg = (await leerUsuarios())[ses.u];
  if (!reg || ses.v !== versionClave(reg)) return null;
  return rolDeUsuario(ses.u, reg);
}

export async function leerUsuarios() {
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.get(KEY);
      if (raw) mem = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (err) {
      console.warn('[usuarios]', err?.message || err);
    }
  }
  return mem || {};
}

/** usuarios: { comercial: { nombre: 'Comercial', clave: '…' }, logistica: null (borra) } */
export async function guardarUsuarios(input = {}) {
  const antes = await leerUsuarios();
  const out = { ...antes };
  const hayAdmin = (lista) => Object.entries(lista).some(([k, v]) => rolDeUsuario(k, v) === 'admin');
  const habiaAdmin = hayAdmin(antes);
  for (const [u0, d] of Object.entries(input || {})) {
    const u = norm(u0);
    if (!u) continue;
    if (!d) {
      delete out[u];
      continue;
    }
    const prev = out[u] || {};
    const reg = { nombre: String(d.nombre || prev.nombre || u0).slice(0, 40), creado: prev.creado || new Date().toISOString() };
    reg.rol = ROLES.includes(d.rol) ? d.rol : ROLES.includes(prev.rol) ? prev.rol : rolDeUsuario(u, null);
    // El formulario de ingreso quita los espacios de los extremos: aquí también, o la clave nunca coincidiría
    const clave = String(d.clave || '').trim();
    if (clave) {
      Object.assign(reg, nuevoHash(clave));
      reg.claveCambiada = new Date().toISOString();
    } else {
      reg.salt = prev.salt;
      reg.hash = prev.hash;
      if (prev.claveCambiada) reg.claveCambiada = prev.claveCambiada;
    }
    if (!reg.hash) continue;
    out[u] = reg;
  }
  // Nunca dejar el panel sin administrador
  if (habiaAdmin && !hayAdmin(out)) {
    const e = new Error('Debe quedar al menos un usuario con rol Admin.');
    e.status = 400;
    throw e;
  }
  mem = out;
  globalThis.__reikiUsuarios = out;
  const redis = getRedis();
  if (redis) await redis.set(KEY, out);
  // El usuario "admin" ya tiene contraseña propia: la clave general anterior deja de servir
  const adm = Object.entries(input || {}).find(([k, d]) => norm(k) === 'admin' && String(d?.clave || '').trim());
  if (adm && rolDeUsuario('admin', out.admin) === 'admin') await anularClaveGeneral();
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { nombre: v.nombre, rol: rolDeUsuario(k, v), creado: v.creado }]));
}

/** Máximo 10 intentos fallidos por IP cada 15 minutos. */
async function intentos(ip, sumar) {
  const redis = getRedis();
  if (!redis) return 0;
  const k = waKey('panel-login', String(ip || 'x').slice(0, 60));
  try {
    if (sumar) {
      const n = await redis.incr(k);
      if (n === 1) await redis.expire(k, 900);
      return n;
    }
    return Number(await redis.get(k)) || 0;
  } catch {
    return 0;
  }
}

export async function iniciarSesion(usuario, clave, ip) {
  if ((await intentos(ip, false)) >= 10) return { ok: false, status: 429, error: 'Demasiados intentos. Espera 15 minutos.' };
  const u = norm(usuario);
  const reg = (await leerUsuarios())[u];
  const firma = llaveFirma();
  if (!firma || !claveCoincide(clave, reg)) {
    await intentos(ip, true);
    return { ok: false, status: 401, error: 'Usuario o contraseña incorrectos.' };
  }
  return { ok: true, ...sesionNueva(u, reg, firma) };
}

function sesionNueva(u, reg, firma) {
  const datos = Buffer.from(JSON.stringify({ u, n: reg.nombre, v: versionClave(reg), exp: Date.now() + DIAS_SESION * 86400000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', firma).update(datos).digest('base64url');
  return { token: `ses_${datos}.${sig}`, usuario: u, nombre: reg.nombre, rol: rolDeUsuario(u, reg) };
}

/**
 * El administrador cambia su propia contraseña (pide la actual). usuario: el de su sesión, o null si entró con la
 * clave general; en ese caso se crea el usuario "admin" con la contraseña nueva. Devuelve una sesión nueva.
 */
export async function cambiarClaveAdmin({ usuario, actual, nueva, ip }) {
  if ((await intentos(ip, false)) >= 10) return { ok: false, status: 429, error: 'Demasiados intentos. Espera 15 minutos.' };
  const a = String(actual || '').trim();
  const n = String(nueva || '').trim();
  if (n.length < 8) return { ok: false, status: 400, error: 'La contraseña nueva debe tener al menos 8 caracteres.' };
  const u = usuario ? norm(usuario) : 'admin';
  const bien = usuario ? claveCoincide(a, (await leerUsuarios())[u]) : Boolean(claveGeneral()) && a === claveGeneral();
  if (!bien) {
    await intentos(ip, true);
    return { ok: false, status: 400, error: 'La contraseña actual no es correcta.' };
  }
  if (n === a || n === claveGeneral()) return { ok: false, status: 400, error: 'La contraseña nueva debe ser distinta de la actual.' };
  const prev = (await leerUsuarios())[u];
  await guardarUsuarios({ [u]: { nombre: prev?.nombre || 'Admin', rol: 'admin', clave: n } });
  return { ok: true, ...sesionNueva(u, (await leerUsuarios())[u], llaveFirma()) };
}

/** Valida la firma de un token de sesión (sin Redis): devuelve { u, n, v } o null. El permiso real lo da rolDeSesion. */
export function sesionDe(token) {
  const t = String(token || '');
  if (!t.startsWith('ses_')) return null;
  const firma = llaveFirma();
  if (!firma) return null;
  const [datos, sig] = t.slice(4).split('.');
  if (!datos || !sig) return null;
  const esperado = crypto.createHmac('sha256', firma).update(datos).digest('base64url');
  if (esperado.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(sig))) return null;
  try {
    const d = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8'));
    return d.exp > Date.now() ? d : null;
  } catch {
    return null;
  }
}
