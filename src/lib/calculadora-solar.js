/**
 * Modelo de la calculadora solar web (on-grid con entrega de excedentes, AGPE CREG 174/2021).
 *
 * Usa las mismas reglas que las cotizaciones formales de Reiki para que el estimado de la web
 * y la cotización final no se contradigan:
 *   - Panel por defecto JA Solar 625 W (2382 × 1134 mm = 2,70 m²), PR 0,78 on-grid.
 *   - Ahorro = autoconsumo diurno (40 %) a tarifa plena + energía permutada a 90 % de la tarifa.
 *   - Precio = equipos (IVA excluido, sin margen) + materiales (IVA 19 %, sin margen)
 *     + servicios (utilidad 25 % sobre venta, IVA 19 %), con días de cuadrilla y logística
 *     del Valle de Aburrá (≈20 km de Medellín).
 *   - Flujo de caja a 15 años, tarifa +5 %/año, degradación 0,4 %/año.
 *   - Beneficios tributarios (Ley 1715/2099) solo para empresas declarantes de renta.
 *
 * Los valores de COSTOS son referencias (tienda Reiki, sep. 2026) y deben actualizarse cuando
 * cambien los precios. Este archivo no tiene dependencias: lo usan la página y las pruebas en Node.
 */

export const PARAMS = {
  panelWp: 625,
  panelAreaM2: 2.7,
  pr: 0.78,
  autoconsumoDia: 0.4,
  factorPermuta: 0.9,
  escalaTarifa: 0.05,
  degradacion: 0.004,
  horizonteAnios: 15,
  factorCO2: 0.166, // t CO₂ por MWh (UPME)
  arbolKgAnio: 22,
  rangoPrecio: [0.85, 1.15],
  limiteAgpeKwp: 100, // por encima: proyecto a la medida, no estimado web
  renta: {
    tasa: 0.35, // impuesto de renta personas jurídicas
    deduccionEspecial: 0.5, // deducción del 50 % de la inversión (art. 11 Ley 1715)
    aniosDepreciacion: 3, // depreciación acelerada hasta 33,33 % anual (Ley 2099)
  },
};

export const COSTOS = {
  panel: 450_355, // JA Solar 625 W, tienda Reiki
  inversor: 4_500_000, // on-grid 8–10 kW (Growatt MIN 8000/10000TL-X2: $4,1–5,0 M)
  kwpPorInversor: 12.5,
  protecciones: 1_200_000, // por inversor (DC + AC + tablero)
  estructuraPorPanel: 160_000, // teja trapezoidal
  diaCuadrilla: 550_000,
  eppHasta20Paneles: 300_000,
  eppMas20Paneles: 500_000,
  movilUrbanaDia: 60_000,
  kmIdaVuelta: 40, // Valle de Aburrá
  vehiculos: [
    [800, 200_000, 2_500],
    [3_000, 350_000, 4_000],
    [6_000, 600_000, 6_000],
  ],
  pesoPanelKg: 33.1,
  pesoEstructuraKg: 6,
  pesoInversorKg: 30,
  legalizacion: 1_300_000,
  retie: 2_000_000,
  utilidad: 0.25,
  iva: 0.19,
};

/** Precio estimado (IVA incluido) de un sistema on-grid con `paneles` módulos. */
export function precioSistema(paneles, c = COSTOS, p = PARAMS) {
  const kwp = (paneles * p.panelWp) / 1000;
  const inversores = Math.max(1, Math.ceil(kwp / c.kwpPorInversor));
  // Regla de Reiki: 5 paneles por día + estructura + 1 por inversor + tablero + pruebas
  const dias = Math.ceil(paneles / 5) + 1 + inversores + 1 + 1;
  const epp = paneles <= 20 ? c.eppHasta20Paneles : c.eppMas20Paneles;
  const manoObra = c.diaCuadrilla * dias + epp;
  const peso = paneles * (c.pesoPanelKg + c.pesoEstructuraKg) + inversores * c.pesoInversorKg;
  const vehiculo = c.vehiculos.find(([max]) => peso <= max) || c.vehiculos[c.vehiculos.length - 1];
  const transporte = vehiculo[1] + vehiculo[2] * c.kmIdaVuelta + c.movilUrbanaDia * dias;

  const equipos = paneles * c.panel + inversores * c.inversor; // IVA excluido, sin margen
  const materiales = inversores * c.protecciones; // IVA 19 %, sin margen
  const serviciosCosto =
    paneles * c.estructuraPorPanel + manoObra + transporte + c.legalizacion + c.retie;
  const servicios = serviciosCosto / (1 - c.utilidad);
  const total = equipos + (materiales + servicios) * (1 + c.iva);
  return { total, inversores, dias };
}

function tir(flujos) {
  const van = (r) => flujos.reduce((s, f, t) => s + f / (1 + r) ** t, 0);
  let lo = -0.99;
  let hi = 10;
  if (van(lo) * van(hi) > 0) return NaN;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (van(lo) * van(mid) <= 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

function retorno(flujos) {
  let acum = flujos[0];
  for (let t = 1; t < flujos.length; t++) {
    const prev = acum;
    acum += flujos[t];
    if (acum >= 0) return t - 1 + -prev / flujos[t];
  }
  return Infinity;
}

/**
 * @param {object} e
 * @param {number} e.consumoMes  kWh/mes
 * @param {number} e.tarifa      $/kWh
 * @param {number} e.hsp         horas sol pico del sitio
 * @param {'hogar'|'empresa'} [e.tipoCliente]
 */
export function calcular({ consumoMes, tarifa, hsp, tipoCliente = 'hogar' }, p = PARAMS, c = COSTOS) {
  const consumoAnio = consumoMes * 12;
  const kwhPorKwpAnio = hsp * 365 * p.pr;
  const paneles = Math.max(1, Math.ceil((consumoAnio / kwhPorKwpAnio) * (1000 / p.panelWp)));
  const kwp = (paneles * p.panelWp) / 1000;
  const generacionAnio = kwp * kwhPorKwpAnio;

  const autoconsumo = Math.min(generacionAnio, p.autoconsumoDia * consumoAnio);
  const permuta = Math.max(0, Math.min(generacionAnio - autoconsumo, consumoAnio - autoconsumo));
  const ahorroAnio = autoconsumo * tarifa + permuta * tarifa * p.factorPermuta;
  const facturaAnio = consumoAnio * tarifa;

  const { total: precio, inversores } = precioSistema(paneles, c, p);

  const empresa = tipoCliente === 'empresa';
  const r = p.renta;
  const flujos = [-precio];
  for (let t = 1; t <= p.horizonteAnios; t++) {
    const ahorro = ahorroAnio * (1 + p.escalaTarifa) ** (t - 1) * (1 - p.degradacion) ** (t - 1);
    if (!empresa) {
      flujos.push(ahorro);
      continue;
    }
    // Empresa: el ahorro aumenta la renta gravable; la inversión se deprecia y se deduce al 50 %.
    let f = ahorro * (1 - r.tasa);
    if (t <= r.aniosDepreciacion) f += (precio / r.aniosDepreciacion) * r.tasa;
    if (t === 1) f += precio * r.deduccionEspecial * r.tasa;
    flujos.push(f);
  }

  return {
    paneles,
    kwp,
    inversores,
    areaM2: paneles * p.panelAreaM2,
    generacionAnio,
    cobertura: (autoconsumo + permuta) / consumoAnio,
    ahorroMes: ahorroAnio / 12,
    ahorroAnio,
    porcentajeFactura: ahorroAnio / facturaAnio,
    co2TonAnio: (generacionAnio * p.factorCO2) / 1000,
    arboles: (generacionAnio * p.factorCO2) / p.arbolKgAnio,
    precio,
    precioMin: precio * p.rangoPrecio[0],
    precioMax: precio * p.rangoPrecio[1],
    retornoAnios: retorno(flujos),
    tir: tir(flujos),
    beneficiosTributarios: empresa,
    fueraDeRango: kwp > p.limiteAgpeKwp,
  };
}
