/**
 * Catálogo de kits digitales para instaladores (productos de Hotmart) y sus combos.
 * Única fuente de verdad para precios y enlaces de pago de los kits nuevos en la web.
 * El Kit Instalador Solar Pro tiene su propia configuración en ./kitInstalador.ts.
 *
 * Mientras un enlace de pago sea null (el producto aún no está creado en Hotmart),
 * el botón de compra abre WhatsApp con un mensaje para pedir el kit.
 */
import { CONTACT_PHONE_E164 } from './contact';
import {
  KIT_IMAGEN, KIT_PAGINA, KIT_PRECIO_LANZAMIENTO, KIT_PRECIO_REGULAR, LANZAMIENTO_ACTIVO,
  formatoCOP, kitPagoUrl,
} from './kitInstalador';

export { formatoCOP };

/** Enlaces de pago de Hotmart. Pégalos aquí cuando crees cada producto u oferta. */
const PAGOS: Record<string, string | null> = {
  hibrido: null,
  bombeo: null,
  mantenimiento: null,
  contenido: null,
  presentacion: null,
  comboOngridHibridoLanzamiento: null,
  comboOngridHibridoRegular: null,
  comboCompletoLanzamiento: null,
  comboCompletoRegular: null,
};

export const KIT_HIBRIDO_PRECIO = 77000;
export const KIT_BOMBEO_PRECIO = 77000;
export const KIT_MANTENIMIENTO_PRECIO = 77000;
export const PACK_CONTENIDO_PRECIO = 57000;
export const PRESENTACION_COMERCIAL_PRECIO = 47000;

/** Precios de los combos: siempre por debajo de la suma de los kits a su precio vigente. */
const COMBO_ONGRID_HIBRIDO = { lanzamiento: 137000, regular: 187000 };
const COMBO_COMPLETO = { lanzamiento: 177000, regular: 247000 };

const precioKit1 = () => (LANZAMIENTO_ACTIVO ? KIT_PRECIO_LANZAMIENTO : KIT_PRECIO_REGULAR);

/** Artículo del nombre del producto ("la Presentación…", "el Kit…"). */
const articulo = (producto: string) => (producto.startsWith('Presentación') ? 'la' : 'el');

const whatsapp = (producto: string, origen: string) =>
  `https://wa.me/${CONTACT_PHONE_E164}?text=${encodeURIComponent(`Hola, quiero comprar ${articulo(producto)} ${producto} (vi la página ${origen}).`)}`;

/** Enlace de compra: Hotmart con el origen de la visita, o WhatsApp si el producto aún no tiene enlace. */
const enlace = (pago: string | null, producto: string, origen: string) =>
  pago ? `${pago}${pago.includes('?') ? '&' : '?'}src=${encodeURIComponent(origen)}` : whatsapp(producto, origen);

export interface Kit {
  id: 'instalador' | 'hibrido' | 'bombeo' | 'mantenimiento' | 'contenido' | 'presentacion';
  nombre: string;
  pagina: string;
  imagen: string;
  resumen: string;
  archivos: number;
  precio: number;
  /** Precio que tendrá después del lanzamiento (null si no hay lanzamiento). */
  luego: number | null;
  /** true si el botón lleva a Hotmart; false si lleva a WhatsApp. */
  enHotmart: boolean;
  compra: (origen: string) => string;
}

export const KITS: Kit[] = [
  {
    id: 'instalador',
    nombre: 'Kit Instalador Solar Pro',
    pagina: KIT_PAGINA,
    imagen: KIT_IMAGEN,
    resumen: 'Sistemas conectados a la red: cotizador en Excel, propuesta, contrato, cierre de obra y guía de legalización AGPE y RETIE.',
    archivos: 10,
    precio: precioKit1(),
    luego: LANZAMIENTO_ACTIVO ? KIT_PRECIO_REGULAR : null,
    enHotmart: true,
    compra: (origen) => kitPagoUrl(origen),
  },
  {
    id: 'hibrido',
    nombre: 'Kit Híbrido y Aislado',
    pagina: '/kit-hibrido-aislado',
    imagen: '/images/kits/hibrido/portada.webp',
    resumen: 'Sistemas con baterías: dimensionador de cargas, banco de baterías y autonomía, guía de arquitectura y 5 plantillas.',
    archivos: 8,
    precio: KIT_HIBRIDO_PRECIO,
    luego: null,
    enHotmart: !!PAGOS.hibrido,
    compra: (origen) => enlace(PAGOS.hibrido, 'Kit Híbrido y Aislado', origen),
  },
  {
    id: 'bombeo',
    nombre: 'Kit Bombeo Solar',
    pagina: '/kit-bombeo-solar',
    imagen: '/images/kits/bombeo/portada.webp',
    resumen: 'Bombeo solar para fincas: dimensionador con curvas de bombas y punto de trabajo, guía con ejemplo resuelto y 5 plantillas.',
    archivos: 8,
    precio: KIT_BOMBEO_PRECIO,
    luego: null,
    enHotmart: !!PAGOS.bombeo,
    compra: (origen) => enlace(PAGOS.bombeo, 'Kit Bombeo Solar', origen),
  },
  {
    id: 'mantenimiento',
    nombre: 'Kit Mantenimiento y Posventa',
    pagina: '/kit-mantenimiento-solar',
    imagen: '/images/kits/mantenimiento/portada.webp',
    resumen: 'Cobra por cuidar tus sistemas: cotizador de visitas y planes anuales, guía de mantenimiento y diagnóstico, contrato, checklist e informe.',
    archivos: 8,
    precio: KIT_MANTENIMIENTO_PRECIO,
    luego: null,
    enHotmart: !!PAGOS.mantenimiento,
    compra: (origen) => enlace(PAGOS.mantenimiento, 'Kit Mantenimiento y Posventa', origen),
  },
  {
    id: 'contenido',
    nombre: 'Pack de Contenido Solar',
    pagina: '/pack-contenido-solar',
    imagen: '/images/kits/contenido/portada.webp',
    resumen: 'Consigue clientes en redes: 30 publicaciones editables en PowerPoint con tu logo, sus textos y un calendario de 10 semanas.',
    archivos: 3,
    precio: PACK_CONTENIDO_PRECIO,
    luego: null,
    enHotmart: !!PAGOS.contenido,
    compra: (origen) => enlace(PAGOS.contenido, 'Pack de Contenido Solar', origen),
  },
  {
    id: 'presentacion',
    nombre: 'Presentación Comercial Solar',
    pagina: '/presentacion-comercial-solar',
    imagen: '/images/kits/presentacion/portada.webp',
    resumen: 'Cierra más ventas: presentación de 15 diapositivas para mostrar tu propuesta, con guion y respuestas a 10 objeciones.',
    archivos: 3,
    precio: PRESENTACION_COMERCIAL_PRECIO,
    luego: null,
    enHotmart: !!PAGOS.presentacion,
    compra: (origen) => enlace(PAGOS.presentacion, 'Presentación Comercial Solar', origen),
  },
];

export const kitPorId = (id: Kit['id']) => KITS.find((k) => k.id === id)!;

export interface Combo {
  id: string;
  nombre: string;
  imagen: string;
  kits: Kit['id'][];
  archivos: number;
  precio: number;
  luego: number | null;
  /** Suma de los kits a su precio vigente. */
  separado: number;
  ahorro: number;
  enHotmart: boolean;
  compra: (origen: string) => string;
}

function combo(id: string, nombre: string, imagen: string, kits: Kit['id'][], precios: { lanzamiento: number; regular: number },
  pagoLanzamiento: string | null, pagoRegular: string | null): Combo {
  const precio = LANZAMIENTO_ACTIVO ? precios.lanzamiento : precios.regular;
  const separado = kits.reduce((s, k) => s + kitPorId(k).precio, 0);
  const pago = LANZAMIENTO_ACTIVO ? pagoLanzamiento : pagoRegular;
  return {
    id, nombre, imagen, kits,
    archivos: kits.reduce((s, k) => s + kitPorId(k).archivos, 0),
    precio,
    luego: LANZAMIENTO_ACTIVO ? precios.regular : null,
    separado,
    ahorro: separado - precio,
    enHotmart: !!pago,
    compra: (origen) => enlace(pago, nombre, origen),
  };
}

export const COMBOS: Combo[] = [
  combo('ongrid-hibrido', 'Combo On-Grid + Híbrido', '/images/kits/combos/combo-ongrid-hibrido.webp', ['instalador', 'hibrido'],
    COMBO_ONGRID_HIBRIDO, PAGOS.comboOngridHibridoLanzamiento, PAGOS.comboOngridHibridoRegular),
  combo('completo', 'Combo Instalador Completo', '/images/kits/combos/combo-completo.webp', ['instalador', 'hibrido', 'bombeo'],
    COMBO_COMPLETO, PAGOS.comboCompletoLanzamiento, PAGOS.comboCompletoRegular),
];

// Comprobación al compilar: un combo nunca puede costar lo mismo o más que sus kits por separado.
for (const c of COMBOS) {
  if (c.ahorro <= 0) throw new Error(`${c.nombre}: el combo (${formatoCOP(c.precio)}) no es más barato que sus kits por separado (${formatoCOP(c.separado)}).`);
}
