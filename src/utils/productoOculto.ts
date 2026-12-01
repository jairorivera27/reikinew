/**
 * Regla fija de la tienda: un producto no se muestra si está en draft
 * o si es un panel solar de menos de $400.000 (decisión de Reiki, 30/11/2026).
 * La regla de precio no depende de `draft`: aunque un importador o una edición
 * quite el draft, o entre un panel nuevo barato, la tienda no lo publica.
 */
export const PRECIO_MINIMO_PANELES = 400_000;

function precioCOP(price: unknown): number {
  const n = Number(String(price ?? '').replace(/\D/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function panelBajoPrecioMinimo(data: { category?: string; price?: unknown }): boolean {
  return data.category === 'paneles' && precioCOP(data.price) < PRECIO_MINIMO_PANELES;
}

export function estaOculto(data: { draft?: boolean; category?: string; price?: unknown }): boolean {
  return data.draft === true || panelBajoPrecioMinimo(data);
}
