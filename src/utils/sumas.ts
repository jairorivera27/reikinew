/**
 * SUMAS (crédito con cupo SUMAS). Todo lo visible de SUMAS (opción de pago, sello, banner)
 * aparece solo si SUMAS_ENABLED=1 en el build, o en `astro dev` cuando hay credenciales en .env.
 */
function sumasEnv(key: string): string {
  return String((import.meta.env as Record<string, unknown>)[key] ?? process.env[key] ?? '').trim();
}

export function isSumasEnabled(): boolean {
  return sumasEnv('SUMAS_ENABLED') === '1' || (Boolean(import.meta.env.DEV) && Boolean(sumasEnv('SUMAS_CLIENT_ID')));
}

export function getSumasCuotas(): number[] {
  const list = (sumasEnv('SUMAS_CUOTAS') || '3,6,9,12')
    .split(',')
    .map((s) => parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 60);
  return list.length ? list : [6];
}
