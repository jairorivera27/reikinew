/**
 * SUMAS (crédito con cupo SUMAS). Todo lo visible de SUMAS (opción de pago, sello, banner)
 * aparece solo si SUMAS_ENABLED=1 en el build, o en `astro dev` cuando hay credenciales en .env.
 * Cuotas y montos deben coincidir con api/_lib/sumas.js (mismas variables y valores por defecto).
 */
function sumasEnv(key: string): string {
  return String((import.meta.env as Record<string, unknown>)[key] ?? process.env[key] ?? '').trim();
}

export function isSumasEnabled(): boolean {
  return sumasEnv('SUMAS_ENABLED') === '1' || (Boolean(import.meta.env.DEV) && Boolean(sumasEnv('SUMAS_CLIENT_ID')));
}

/** Cuotas permitidas. Acepta lista y rangos: "1-36" o "3,6,12". */
export function getSumasCuotas(): number[] {
  const out: number[] = [];
  for (const part of (sumasEnv('SUMAS_CUOTAS') || '1-36').split(',')) {
    const m = part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      for (let n = parseInt(m[1], 10); n <= parseInt(m[2], 10); n++) out.push(n);
    } else {
      out.push(parseInt(part, 10));
    }
  }
  const list = out.filter((n) => Number.isInteger(n) && n > 0 && n <= 60);
  return list.length ? Array.from(new Set(list)).sort((a, b) => a - b) : [6];
}

/** Monto mínimo y máximo (COP) que SUMAS financia por compra. */
export function getSumasMontos(): { min: number; max: number } {
  const min = parseInt(sumasEnv('SUMAS_MONTO_MIN') || '300000', 10);
  const max = parseInt(sumasEnv('SUMAS_MONTO_MAX') || '4500000', 10);
  return { min: Number.isFinite(min) ? min : 300000, max: Number.isFinite(max) ? max : 4500000 };
}
