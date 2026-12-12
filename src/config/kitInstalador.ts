/**
 * Kit Instalador Solar Pro (producto digital vendido en Hotmart).
 * Única fuente de verdad para precios y enlaces de pago en la web.
 *
 * Cuando termine el precio de lanzamiento, cambia LANZAMIENTO_ACTIVO a false:
 * la web pasa a mostrar el precio regular y a enlazar su oferta de Hotmart, y los
 * banners gráficos (KitBanner) cambian a las imágenes con el sello de $147.000.
 */
export const LANZAMIENTO_ACTIVO = true;

const PAGO_LANZAMIENTO = 'https://pay.hotmart.com/E108920987H?off=48cwsnzp';
const PAGO_REGULAR = 'https://pay.hotmart.com/E108920987H?off=jilbubh3';

export const KIT_PRECIO_REGULAR = 147000;
export const KIT_PRECIO_LANZAMIENTO = 97000;

export const KIT_PAGINA = '/kit-instaladores';
export const KIT_IMAGEN = '/images/kit-instaladores/kit-instalador-solar-pro.webp';

/** Precio que se cobra hoy y precio tachado (null si no hay descuento). */
export const kitPrecio = () =>
  LANZAMIENTO_ACTIVO
    ? { actual: KIT_PRECIO_LANZAMIENTO, antes: KIT_PRECIO_REGULAR }
    : { actual: KIT_PRECIO_REGULAR, antes: null };

/**
 * Enlace de pago de Hotmart con el origen de la visita (parámetro src),
 * para ver en los reportes de Hotmart de dónde vino cada venta.
 */
export const kitPagoUrl = (origen: string) =>
  `${LANZAMIENTO_ACTIVO ? PAGO_LANZAMIENTO : PAGO_REGULAR}&src=${encodeURIComponent(origen)}`;

/** 97000 → "$97.000" (sin depender del ICU del servidor de compilación). */
export const formatoCOP = (valor: number) =>
  `$${String(Math.round(valor)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

/** Categorías de la tienda donde compran los instaladores: ahí se muestra el kit. */
export const KIT_CATEGORIAS_TIENDA = ['paneles', 'inversores', 'baterias', 'controladores', 'protecciones', 'accesorios', 'estructuras'];

/**
 * Palabras (sin tildes, en minúscula) que indican que un artículo del blog lo leen sobre todo
 * instaladores: en esos artículos va además el banner gráfico a mitad del texto.
 * Se buscan solo en el título y la categoría (las etiquetas son demasiado amplias), así que
 * también aplica a los artículos nuevos que se publiquen.
 */
const TEMAS_INSTALADOR = [
  'normativa', 'regulacion', 'retie', 'agpe', 'ventanilla', 'legaliz',
  'instalacion', 'inversores', 'tipos de paneles', 'vida util', 'mantenimiento', 'dimensionamiento', 'cotizacion',
];

const sinTildes = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function esArticuloParaInstaladores(data: { title: string; category?: string }) {
  const texto = sinTildes(`${data.title} | ${data.category ?? ''}`);
  return TEMAS_INSTALADOR.some((p) => texto.includes(p));
}
