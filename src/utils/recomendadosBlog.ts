/**
 * Equipos de la tienda recomendados al final de cada artículo del blog.
 *
 * Funciona solo, también para los artículos nuevos: lee el título, las etiquetas, la
 * categoría, la descripción y el texto del artículo, detecta de qué equipos habla y elige
 * los mejores productos disponibles de esas categorías con el mismo ranking de
 * calidad-precio y demanda que usa la tienda (src/utils/calidadPrecio.ts).
 *
 * Para cambiar qué palabras llevan a qué categoría, editar TEMAS.
 */
import type { CollectionEntry } from 'astro:content';
import { calcularValor, ordenarPorValor, type ResultadoValor } from './calidadPrecio';
import { visibleEnListadoTienda } from './catalogoVisible';
import { estaOculto } from './productoOculto';

type Producto = CollectionEntry<'productos'>;
type Articulo = Pick<CollectionEntry<'blog'>, 'body'> & {
  data: Pick<CollectionEntry<'blog'>['data'], 'title' | 'description' | 'category' | 'tags'>;
};

/** Palabras (sin tildes, en minúscula) que indican que el artículo trata de cada categoría. */
export const TEMAS: Record<string, string[]> = {
  baterias: ['bateria', 'baterias', 'almacenamiento', 'litio', 'lifepo4', 'sodio', 'sodio-ion', 'respaldo', 'autonomia'],
  inversores: ['inversor', 'inversores', 'hibrido', 'hibridos', 'microinversor', 'microinversores', 'on-grid', 'off-grid'],
  paneles: ['panel', 'paneles', 'modulo', 'modulos', 'perovskita', 'tandem', 'topcon', 'bifacial', 'monocristalino', 'nublados', 'eficiencia'],
  bombeo: ['bombeo', 'bomba', 'bombas', 'riego', 'agricola', 'agricultura', 'finca', 'fincas', 'pozo', 'ganaderia'],
  controladores: ['controlador', 'controladores', 'mppt', 'pwm'],
  protecciones: ['protecciones electricas', 'dps', 'breaker', 'breakers', 'fusible', 'fusibles', 'puesta a tierra'],
  reflectores: ['reflector', 'reflectores', 'alumbrado', 'iluminacion', 'lampara', 'lamparas'],
};

/** Si el artículo no habla de ningún equipo (normativa, finanzas…), se muestran los básicos de un sistema. */
export const POR_DEFECTO = ['paneles', 'inversores', 'baterias'];
export const CANTIDAD = 3;

const PESOS = { titulo: 6, etiquetas: 4, categoria: 3, descripcion: 2, cuerpo: 1 };
const TOPE_CUERPO = 12; // un artículo largo no debe ganar solo por repetir una palabra
/** Puntaje mínimo de un tema: una mención en el título o en las etiquetas, o varias en el texto. */
const PUNTAJE_MINIMO = 4;
/** Máximo de productos de una misma categoría si el título no la nombra (artículos generales). */
const MAX_SIN_TITULO = 1;

const normalizar = (t: string) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function contar(texto: string, palabras: string[]): number {
  let n = 0;
  for (const p of palabras) {
    const re = new RegExp(`(^|[^a-z0-9])${p.replace(/[-]/g, '\\-')}(?=$|[^a-z0-9])`, 'g');
    n += (texto.match(re) || []).length;
  }
  return n;
}

/** Categorías de la tienda de las que trata el artículo, de más a menos relevante. */
export function temasDelArticulo(articulo: Articulo): string[] {
  const d = articulo.data;
  const partes = {
    titulo: normalizar(d.title),
    etiquetas: normalizar((d.tags || []).join(' | ')),
    categoria: normalizar(d.category || ''),
    descripcion: normalizar(d.description || ''),
    cuerpo: normalizar(articulo.body || ''),
  };
  const puntajes = Object.entries(TEMAS)
    .map(([cat, palabras]) => {
      let p = 0;
      for (const [parte, peso] of Object.entries(PESOS) as [keyof typeof PESOS, number][]) {
        const n = contar(partes[parte], palabras);
        p += peso * (parte === 'cuerpo' ? Math.min(n, TOPE_CUERPO) : n);
      }
      return [cat, p] as const;
    })
    .filter(([, p]) => p >= PUNTAJE_MINIMO)
    .sort((a, b) => b[1] - a[1]);
  if (!puntajes.length) return [];
  const mayor = puntajes[0][1];
  // Solo cuentan los temas con al menos un tercio del puntaje del tema principal.
  return puntajes.filter(([, p]) => p >= mayor / 3).slice(0, CANTIDAD).map(([c]) => c);
}

/** Cuántos productos le tocan a cada tema: 3 → [3], 2 → [2, 1], 3 temas → [1, 1, 1]. */
function cupos(n: number): number[] {
  if (n <= 1) return [CANTIDAD];
  if (n === 2) return [CANTIDAD - 1, 1];
  return Array(CANTIDAD).fill(1);
}

let ranking: Map<string, { productos: Producto[]; valores: Map<string, ResultadoValor> }> | null = null;

/** Productos publicados, disponibles y con foto real, ordenados como en la tienda (se calcula una vez por build). */
function rankingPorCategoria(productos: Producto[]) {
  if (ranking) return ranking;
  ranking = new Map();
  const aptos = productos.filter(
    (p) =>
      !estaOculto(p.data) &&
      visibleEnListadoTienda(p.data) &&
      (p.data.stock ?? 'disponible') === 'disponible' &&
      !p.data.imagenPendiente
  );
  const categorias = new Set(aptos.map((p) => p.data.category));
  for (const cat of categorias) {
    const items = aptos.filter((p) => p.data.category === cat);
    const valores = calcularValor(items.map((p) => ({ slug: p.slug, ...p.data })));
    const ordenados = ordenarPorValor(
      items.map((p) => ({ entry: p, slug: p.slug, ...p.data })),
      valores
    ).map((p) => p.entry);
    ranking.set(cat, { productos: ordenados, valores });
  }
  return ranking;
}

export interface Recomendacion {
  producto: Producto;
  valor?: ResultadoValor;
}

/** El título nombra la categoría (p. ej. "baterías" en un artículo de baterías). */
function enTitulo(articulo: Articulo, cat: string): boolean {
  return contar(normalizar(articulo.data.title), TEMAS[cat] || []) > 0;
}

export function recomendarProductos(articulo: Articulo, productos: Producto[]): Recomendacion[] {
  const temas = temasDelArticulo(articulo);
  const r = rankingPorCategoria(productos);
  const elegidos: Recomendacion[] = [];
  const usados = new Set<string>();
  const modelos = new Set<string>();

  const tomar = (cat: string, cuantos: number) => {
    const fila = r.get(cat);
    if (!fila) return;
    let tomados = 0;
    for (const p of fila.productos) {
      if (tomados >= cuantos || elegidos.length >= CANTIDAD) break;
      // Evitar dos variantes casi iguales (misma marca y potencia).
      const modelo = `${p.data.brand ?? ''}|${p.data.power ?? p.data.title}`.toLowerCase();
      if (usados.has(p.slug) || modelos.has(modelo)) continue;
      usados.add(p.slug);
      modelos.add(modelo);
      elegidos.push({ producto: p, valor: fila.valores.get(p.slug) });
      tomados++;
    }
  };

  const c = cupos(temas.length);
  // Un artículo general (normativa, finanzas, empresas) muestra un sistema completo, no 3 paneles.
  temas.forEach((cat, i) => tomar(cat, enTitulo(articulo, cat) ? c[i] : Math.min(c[i], MAX_SIN_TITULO)));
  for (const cat of POR_DEFECTO) {
    if (elegidos.length >= CANTIDAD) break;
    if (!temas.includes(cat)) tomar(cat, 1);
  }
  for (const cat of POR_DEFECTO) {
    if (elegidos.length >= CANTIDAD) break;
    tomar(cat, CANTIDAD - elegidos.length);
  }
  return elegidos;
}
