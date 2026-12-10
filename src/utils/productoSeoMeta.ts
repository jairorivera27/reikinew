/**
 * Meta tags, JSON-LD y breadcrumbs de las fichas de producto y listados de categoría.
 */
import { getCategoria, urlCategoria, urlProducto } from '../config/categorias-tienda';
import { isPrecioFinal, DEFAULT_IVA_TASA } from '../lib/iva';

export const SITE = 'https://www.reikisolar.com.co';
export const SUFIJO_TITLE = ' | Reiki Solar';

const MAX_TITLE = 60;
const MAX_DESCRIPTION = 155;

export interface ProductoSeoData {
  title: string;
  description: string;
  image: string;
  category: string;
  price: string;
  brand?: string;
  model?: string;
  sku?: string;
  power?: string;
  stock?: string;
  specifications?: string[];
  seoTitle?: string;
  seoDescription?: string;
}

/** Recorta en el último espacio antes del límite para no partir palabras. */
function recortar(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  const corte = limpio.slice(0, max);
  const espacio = corte.lastIndexOf(' ');
  return (espacio > max * 0.6 ? corte.slice(0, espacio) : corte).trim();
}

/**
 * Recorta prefiriendo el final de una frase, para que la meta description no quede
 * partida en medio de una enumeración.
 */
function recortarEnFrase(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;

  const corte = limpio.slice(0, max);
  const finDeFrase = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('; '));
  if (finDeFrase > max * 0.5) return corte.slice(0, finDeFrase + 1).replace(/;$/, '.').trim();

  return `${recortar(limpio, max - 1).replace(/[,;:.]$/, '')}…`;
}

/** Precio en COP como entero, desde el string formateado del frontmatter ("$5.584.500"). */
export function precioNumerico(price: string): number {
  const n = parseInt(String(price ?? '').replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Precio que realmente paga el cliente (IVA incluido), igual al que cobra el carrito:
 * los productos de "precio final" no suman IVA; los demás suman redondeo(precio × 19 %).
 * Google (schema y Merchant) exige en Colombia el precio con impuestos incluidos.
 */
export function precioConIva(price: string, category?: string, title?: string): number {
  const base = precioNumerico(price);
  if (!base) return 0;
  if (isPrecioFinal({ categoria: category, nombre: title })) return base;
  return base + Math.round(base * DEFAULT_IVA_TASA);
}

/** Meta title de máx. 60 caracteres: Tipo + Marca + Especificación principal. */
export function metaTitleProducto(d: ProductoSeoData): string {
  if (d.seoTitle) return recortar(d.seoTitle, MAX_TITLE);

  const max = MAX_TITLE - SUFIJO_TITLE.length;
  // Sin potencia ni modelo, "Tipo + Marca" se repite entre productos: se usa el nombre del producto.
  if (!d.power && !d.model) return `${recortar(d.title, max)}${SUFIJO_TITLE}`;

  // Tipo + Marca + Potencia + Modelo: el modelo distingue equipos de la misma marca y potencia.
  const tipo = getCategoria(d.category)?.tipoSingular ?? 'Equipo solar';
  const vistos = new Set<string>();
  const partes = [tipo, d.brand, d.power, d.model]
    .map((p) => String(p ?? '').trim())
    .filter((p) => p && !vistos.has(p.toLowerCase()) && vistos.add(p.toLowerCase()))
    .join(' ');
  return `${recortar(partes, max)}${SUFIJO_TITLE}`;
}

let conteoTitulos: Map<string, number> | null = null;

/**
 * Meta title sin repetidos: si "Tipo + Marca + Potencia + Modelo" coincide con el de otro producto
 * (variantes de color, tamaño o polos), se usa el nombre completo del producto.
 */
export function metaTitleUnico(d: ProductoSeoData, todos: ProductoSeoData[]): string {
  if (!conteoTitulos) {
    conteoTitulos = new Map();
    for (const p of todos) {
      const t = metaTitleProducto(p);
      conteoTitulos.set(t, (conteoTitulos.get(t) || 0) + 1);
    }
  }
  const t = metaTitleProducto(d);
  if (d.seoTitle || (conteoTitulos.get(t) || 0) <= 1) return t;
  const nombre = d.title.replace(/\s+/g, ' ').trim();
  if (nombre.length + SUFIJO_TITLE.length <= MAX_TITLE) return `${nombre}${SUFIJO_TITLE}`;
  return recortar(nombre, MAX_TITLE);
}

/** Meta description de máx. 155 caracteres, tomada de la descripción del producto. */
export function metaDescriptionProducto(d: ProductoSeoData): string {
  return recortarEnFrase(d.seoDescription || d.description, MAX_DESCRIPTION);
}

function disponibilidadSchema(stock?: string): string {
  if (stock === 'agotado') return 'https://schema.org/OutOfStock';
  if (stock === 'pre-orden') return 'https://schema.org/PreOrder';
  return 'https://schema.org/InStock';
}

/** JSON-LD Schema.org tipo Product para la ficha. */
export function productJsonLd(d: ProductoSeoData, slug: string): Record<string, unknown> {
  const categoria = getCategoria(d.category);
  const precio = precioConIva(d.price, d.category, d.title);
  const url = `${SITE}${urlProducto(slug)}`;

  const schema: Record<string, unknown> = {
    '@type': 'Product',
    name: d.title,
    description: metaDescriptionProducto(d),
    image: `${SITE}${d.image}`,
    category: categoria?.nombre ?? 'Equipos Solares',
    url,
    offers: {
      '@type': 'Offer',
      url,
      price: String(precio),
      priceCurrency: 'COP',
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price: String(precio),
        priceCurrency: 'COP',
        valueAddedTaxIncluded: true,
      },
      availability: disponibilidadSchema(d.stock),
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: 'Reiki Energía Solar' },
    },
  };

  if (d.brand) schema.brand = { '@type': 'Brand', name: d.brand };
  if (d.sku || d.model) schema.sku = d.sku || d.model;
  if (d.model) schema.mpn = d.model;

  const specs = (d.specifications ?? []).filter(Boolean);
  if (specs.length > 0) {
    schema.additionalProperty = specs.slice(0, 12).map((linea) => {
      const [nombre, ...resto] = linea.split(':');
      const valor = resto.join(':').trim();
      return {
        '@type': 'PropertyValue',
        name: valor ? nombre.trim() : 'Especificación',
        value: valor || linea.trim(),
      };
    });
  }

  return schema;
}

export interface Miga {
  nombre: string;
  url: string;
}

/** Inicio > Tienda > Categoría > Producto */
export function migasProducto(d: ProductoSeoData, slug: string): Miga[] {
  const categoria = getCategoria(d.category);
  return [
    { nombre: 'Inicio', url: '/' },
    { nombre: 'Tienda', url: '/tienda' },
    { nombre: categoria?.nombre ?? 'Equipos Solares', url: urlCategoria(d.category) },
    { nombre: d.title, url: urlProducto(slug) },
  ];
}

export function breadcrumbJsonLd(migas: Miga[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: migas.map((miga, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: miga.nombre,
      item: `${SITE}${miga.url}`,
    })),
  };
}
