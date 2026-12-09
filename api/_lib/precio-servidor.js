/**
 * Total esperado de un carrito calculado EN EL SERVIDOR con los precios del catálogo
 * (data/precios-tienda.json, generado en el mismo build que la tienda).
 *
 * Sirve para no confiar en el total que manda el navegador: al confirmar un pago se compara
 * lo que cobró la pasarela contra este total. Si no coincide, el pedido queda en "revisar".
 *
 * IVA igual que el carrito: precio publicado + 19 % en los productos que no son "precio final".
 * Como el carrito a veces no trae la categoría, se aceptan dos variantes del cálculo
 * (con la categoría del catálogo y solo por nombre), ambas con precios del servidor.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPrecioFinal, loadIvaConfig } from './iva.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {Map<string, any> | null} */
let indexCache = null;

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

function loadIndex() {
  if (indexCache) return indexCache;
  const candidates = [
    path.join(process.cwd(), 'data', 'precios-tienda.json'),
    path.join(__dirname, '..', '..', 'data', 'precios-tienda.json'),
    path.join(process.cwd(), 'data', 'whatsapp-product-index.json'),
  ];
  const map = new Map();
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const list = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (!Array.isArray(list)) continue;
      for (const prod of list) {
        if (prod.slug) map.set('slug:' + norm(prod.slug), prod);
        if (prod.sku) map.set('sku:' + norm(prod.sku), prod);
        if (prod.title) map.set('title:' + norm(prod.title), prod);
      }
      break;
    } catch {
      /* siguiente candidato */
    }
  }
  indexCache = map;
  return map;
}

function precioCop(priceString) {
  const n = parseInt(String(priceString ?? '').replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function buscar(item) {
  const idx = loadIndex();
  const keys = [item?.sku, item?.id, item?.slug].filter(Boolean);
  for (const k of keys) {
    const hit = idx.get('slug:' + norm(k)) || idx.get('sku:' + norm(k));
    if (hit) return hit;
  }
  const t = item?.name || item?.title;
  return t ? idx.get('title:' + norm(t)) || null : null;
}

/**
 * @param {Array<{sku?: string, id?: string, slug?: string, name?: string, title?: string, quantity?: number}>} items
 * @returns {{ ok: boolean, totales: number[], desconocidos: string[] }}
 *   ok=false si algún producto no está en el catálogo (no se puede verificar el precio).
 *   totales: totales aceptables (con categoría del catálogo y solo por nombre).
 */
export function totalEsperadoCarrito(items) {
  const tasa = loadIvaConfig().tasa;
  const desconocidos = [];
  let base = 0;
  let ivaConCategoria = 0;
  let ivaPorNombre = 0;
  for (const it of Array.isArray(items) ? items : []) {
    const prod = buscar(it);
    const qty = Math.max(1, parseInt(it?.quantity, 10) || 1);
    const unit = prod ? precioCop(prod.price) : 0;
    if (!prod || !unit) {
      desconocidos.push(String(it?.sku || it?.name || it?.title || '?').slice(0, 80));
      continue;
    }
    const line = unit * qty;
    base += line;
    if (!isPrecioFinal({ category: prod.category, title: prod.title })) ivaConCategoria += Math.round(line * tasa);
    if (!isPrecioFinal({ title: prod.title })) ivaPorNombre += Math.round(line * tasa);
  }
  const totales = Array.from(new Set([base + ivaConCategoria, base + ivaPorNombre].map(Math.round)));
  return { ok: desconocidos.length === 0 && base > 0, totales, desconocidos };
}

/** ¿El monto pagado coincide (±$1) con alguno de los totales aceptables? */
export function montoCoincide(pagado, totales) {
  const p = Math.round(Number(pagado) || 0);
  return p > 0 && (totales || []).some((t) => Math.abs(p - Math.round(t)) <= 1);
}

/** Campos que se guardan en el pedido al registrarlo, para verificar el pago después. */
export function datosVerificacion(items) {
  const r = totalEsperadoCarrito(items);
  return {
    precioVerificable: r.ok,
    totalesEsperados: r.totales,
    productosNoVerificables: r.desconocidos.slice(0, 10),
  };
}
