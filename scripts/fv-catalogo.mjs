/**
 * Catálogo técnico para el Diseñador FV del panel (/admin/pedidos → Diseño FV).
 * Lee src/content/productos/*.md (solo productos visibles) y extrae los datos eléctricos que
 * el diseñador necesita: paneles, inversores, controladores, baterías, bombas y protecciones.
 * Lo que no se puede leer del texto queda vacío y el diseñador lo pide a mano (con enlace a la ficha).
 * Salida: public/admin/fv-catalogo.json (se genera en cada build).
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(process.cwd(), 'src', 'content', 'productos');
const outPath = path.join(process.cwd(), 'public', 'admin', 'fv-catalogo.json');

const scalar = (fm, key) => {
  const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
};
const list = (fm, key) => {
  const m = fm.match(new RegExp(`^${key}:\\s*\\n((?:\\s+-\\s+.+(?:\\n|$))+)`, 'm'));
  return m ? m[1].split('\n').map((l) => l.replace(/^\s*-\s*/, '').trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
};
const num = (s) => {
  if (s == null) return null;
  const n = Number(String(s).replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const precio = (s) => num(String(s || '').replace(/[^\d.,]/g, '')) || 0;
const first = (txt, res) => {
  for (const re of res) {
    const m = txt.match(re);
    if (m) return m;
  }
  return null;
};

/* ---------- paneles ---------- */
function panel(t, sp, power) {
  const x = sp.join(' · ');
  const g = (re) => {
    const m = x.match(re);
    return m ? num(m[1]) : null;
  };
  const pmax = num(String(power).replace(/[^\d.,]/g, '')) || g(/(\d{3})\s*W/) || num((t.match(/(\d{3})\s*W/i) || [])[1]);
  const d = {
    pmax,
    voc: g(/Voc\D{0,6}?(\d{2}(?:[.,]\d+)?)\s*V/i),
    isc: g(/Isc\D{0,6}?(\d{1,2}(?:[.,]\d+)?)\s*A/i),
    vmp: g(/Vmp\D{0,6}?(\d{2}(?:[.,]\d+)?)\s*V/i),
    imp: g(/Imp\D{0,6}?(\d{1,2}(?:[.,]\d+)?)\s*A/i),
    bVoc: g(/Voc\s*:?\s*[−-]\s*(0[.,]\d+)\s*%/i),
    bP: g(/Pmax\s*:?\s*[−-]\s*(0[.,]\d+)\s*%/i),
    fusMax: g(/[Ff]usible\s*m[aá]x[^\d]{0,12}(\d{2})\s*A/),
    vsys: g(/(1500|1000)\s*V\s*DC/i),
    bifacial: /bifacial/i.test(t + x),
  };
  const dim = x.match(/(\d{4})\s*[x×]\s*(\d{3,4})\s*[x×]\s*(\d{2})\s*mm/i);
  if (dim) d.dim = [num(dim[1]), num(dim[2]), num(dim[3])];
  const kg = x.match(/(\d{2}(?:[.,]\d)?)\s*kg/i);
  if (kg) d.kg = num(kg[1]);
  if (d.bVoc) d.bVoc = -d.bVoc;
  if (d.bP) d.bP = -d.bP;
  return d;
}

/* ---------- inversores ---------- */
// Valores típicos de algunas series (se marcan "serie" en el panel: verificar contra la ficha del modelo exacto).
const SERIES = [
  { re: /SUN2000-\d+(\.\d+)?KTL-L1/i, d: { tipo: 'ongrid', fases: 1, vmax: 600, mpMin: 90, mpMax: 560, nMppt: 2, imppt: 12.5, iscMppt: 18 } },
  { re: /\b(?:MIN\s*)?(?:2500|3000|3600|4200|5000|6000)\s*TL-X2?\b/i, d: { tipo: 'ongrid', fases: 1, vmax: 550, mpMin: 80, mpMax: 500, nMppt: 2, imppt: 13.5, iscMppt: 16.9 } },
  { re: /SG04LP3/i, d: { tipo: 'hibrido', fases: 3, vbat: 48, vmax: 800, mpMin: 200, mpMax: 650, nMppt: 2, imppt: 13, iscMppt: 17 } },
  { re: /SG0[15]LP1/i, d: { tipo: 'hibrido', fases: 2, vbat: 48, vmax: 500, mpMin: 125, mpMax: 425, nMppt: 2, imppt: 13, iscMppt: 17 } },
];

function inversor(t, sp, power, brand) {
  const x = `${t} · ${sp.join(' · ')}`;
  const d = {};
  if (/micro\s*inversor|microinversor|\bHMS-|\bHMT-|\bHM-\d|\bDS3|\bQT2|\bEZ1/i.test(x) || /hoymiles|apsystems/i.test(brand)) d.tipo = 'micro';
  else if (/h[ií]brid|hybrid|SG0\dLP|SG0\dHP/i.test(x)) d.tipo = 'hibrido';
  else if (/off[\s-]?grid|aislad|inversor[\s-]cargador|cargador|multiplus|quattro|IVEM|PV18|PV29|SPF|axpert|easysolar/i.test(x)) d.tipo = 'offgrid';
  else if (/phoenix|onda pura|DC\s*a\s*AC|convertir\s*\d+\s*V\s*DC/i.test(x)) d.tipo = 'bateria';
  else d.tipo = 'ongrid';

  let kw = null;
  const pw = String(power || '');
  const mpw = pw.match(/(\d+(?:[.,]\d+)?)\s*(k?)W/i);
  if (mpw) kw = num(mpw[1]) / (mpw[2] ? 1 : 1000);
  if (!kw) {
    const mt = t.match(/(\d+(?:[.,]\d+)?)\s*kW/i) || t.match(/(\d{3,5})\s*W\b/i);
    if (mt) kw = /kW/i.test(mt[0]) ? num(mt[1]) : num(mt[1]) / 1000;
  }
  if (!kw) {
    const va = x.match(/(\d{3,5})\s*VA/i);
    if (va) kw = num(va[1]) / 1000;
  }
  if (!kw) {
    const mh = t.match(/\b(?:HMS|HMT|HM)[-\s]?(\d{3,4})\b/i);
    if (mh) kw = num(mh[1]) / 1000;
  }
  if (!kw) {
    const mtl = t.match(/\b(\d{4,5})\s*TL/i);
    if (mtl) kw = num(mtl[1]) / 1000;
  }
  if (!kw) {
    const mk = t.match(/\b(\d{1,3})\s*K(?:TL\d?)?[-\s]/i);
    if (mk) kw = num(mk[1]);
  }
  d.kw = kw;

  if (/trif[aá]sic|three[\s-]phase|3\s*fases|tri\b|KTL-M\d|KTL3|TL3|LP3|HP3|MOD\s*\d|3\/N\/PE|Trifase/i.test(x)) d.fases = 3;
  else if (/split|bif[aá]sic|120\/240|L1\+N\+L2|-US\b|LP1-US/i.test(x)) d.fases = 2;
  else d.fases = 1;

  const vb = x.match(/(?:entrada\s*DC\s*|bater[ií]a[^.·]{0,20}?|\b)(12|24|48|51[.,]2)\s*V(?!\s*A)(?:DC|dc)?\b/);
  if (d.tipo === 'hibrido' || d.tipo === 'offgrid' || d.tipo === 'bateria') {
    if (/HV|alto voltaje|160-\d{3}\s*V/i.test(x) && d.tipo === 'hibrido') d.vbat = 'HV';
    else if (vb) d.vbat = Math.round(num(vb[1]) / 12) * 12 || 48;
    else {
      const mv = t.match(/\d{2,4}(12|24|48)\b/);
      if (mv) d.vbat = num(mv[1]);
    }
  }

  if (/\b1[12][07]\s*V\s*AC|1[12][07]\s*Vac|a\s*1[12]0\s*V/i.test(x) && !/220|230|240/.test(t)) d.v120 = 1;
  const m1 = first(x, [/range\s*PV\s*(\d{2,3})\s*v\s*\(start\)\s*-\s*(\d{3,4})\s*v/i, /rango\s*(\d{2,3})\s*V\s*\(arranque\)\s*a\s*(\d{3,4})\s*V/i]);
  if (m1) { d.vStart = num(m1[1]); d.vmax = num(m1[2]); }
  const m2 = first(x, [/rango\s*(?:de\s*voltaje\s*)?MPPT[^\d]{0,12}(\d{2,4})\s*V?\s*[–-]\s*(\d{3,4})\s*V/i]);
  if (m2) { d.mpMin = num(m2[1]); d.mpMax = num(m2[2]); }
  const m3 = first(x, [/(\d{3,4})\s*VOC\b/i, /max\.?\s*pv\s*(\d{3,4})\s*v/i, /tensi[oó]n\s*m[aá]xima\s*(?:de\s*)?entrada\s*(\d{3,4})/i, /(\d{3,4})\s*VDC\s*PV/i, /MPPT\s*\d+\s*A\s*(\d{3,4})\s*VDC/i, /incluido\s*(\d{3,4})\s*VDC/i]);
  if (m3 && !d.vmax) d.vmax = num(m3[1]);
  const mn = first(x, [/(\d{1,2})\s*MPPT/i, /MPPTs?\s*:\s*(\d{1,2})(?![\d\s]*-)(?!\d)/i, /N[ºo°]\s*MPPTs?\s*:\s*(\d)/i]);
  if (mn) d.nMppt = num(mn[1]);
  else if (/dos\s*MPPT|doble\s*MPPT|dual/i.test(x)) d.nMppt = 2;
  const mi = first(x, [/por\s*MPPT[^\d]{0,10}(\d{1,2}(?:[.,]\d)?)\s*A/i, /\d\s*MPPT\s*(\d{1,2}(?:[.,]\d)?)\s*A(?!\s*ISC)(?!\s*\()/i, /m[aá]xima\s*corriente\s*MPPT:\s*(\d{1,3})\s*A/i]);
  if (mi) d.imppt = num(mi[1]);
  const ms = first(x, [/(\d{1,2}(?:[.,]\d)?)\s*A\s*ISC/i, /(\d{1,2}(?:[.,]\d)?)\s*A\s*Isc/]);
  if (ms) d.iscMppt = num(ms[1]);
  const mc = first(x, [/controlador\s*MPPT\s*(\d{2,3})\s*A/i, /MPPT\s*(\d{2,3})\s*A\s*\d{3}\s*VDC/i]);
  if (mc) d.icarga = num(mc[1]);
  const va2 = first(x, [/voltaje\s*de\s*arranque:\s*(\d{2,4})\s*V/i, /arranque[^\d]{0,10}(\d{2,3})\s*V/i]);
  if (va2 && !d.vStart) d.vStart = num(va2[1]);
  const vx = first(x, [/(?:voltaje|tensi[oó]n)\s*m[aá]xim[oa]\s*(?:de\s*)?(?:entrada\s*)?(?:DC|CC|FV|PV)?\s*:\s*(\d{3,4})\s*V/i]);
  if (vx && !d.vmax) d.vmax = num(vx[1]);
  const ia = first(x, [/corriente\s*m[aá]xima\s*de\s*salida:\s*(\d{1,3}(?:[.,]\d)?)\s*A/i]);
  if (ia) d.iacMax = num(ia[1]);
  const mp = first(x, [/m[aá]xima\s*potencia\s*fotovoltaica:\s*(\d{4,6})\s*W/i, /max\.?\s*pv\s*(\d{4,6})\s*w/i, /FV\s*m[aá]x\.?:?\s*([\d.]{4,6})\s*W/i]);
  if (mp) d.pvMax = num(mp[1]);

  for (const s of SERIES) {
    if (s.re.test(x) && !/\bMIC\b/i.test(x)) {
      for (const [k, v] of Object.entries(s.d)) if (d[k] == null || k === 'tipo') d[k] = v;
      d.serie = true;
    }
  }
  if (d.tipo === 'micro') {
    const ne = x.match(/(\d)\s*(?:entradas|MPPT|paneles)/i);
    d.entradas = ne ? num(ne[1]) : /-4T|2000|1800|1600|DS3D|QT2/i.test(x) ? 4 : /-2T|800|1000|DS3/i.test(x) ? 2 : 1;
  }
  if (d.kw) d.iac = Math.round(((d.kw * 1000) / (d.fases === 3 ? Math.sqrt(3) * 220 : d.fases === 2 ? 240 : 220)) * 10) / 10;
  return d;
}

/* ---------- controladores ---------- */
function controlador(t, sp) {
  const x = `${t} · ${sp.join(' · ')}`;
  const d = { mppt: !/PWM/i.test(x) };
  const v = x.match(/\b(\d{2,3})\/(\d{2,3})\b/);
  if (v && num(v[1]) >= 50) {
    d.vocMax = num(v[1]);
    d.icarga = num(v[2]);
  }
  const vic = x.match(/SCC[01](\d{2})(\d{3})\d/i);
  if (vic && !d.vocMax) {
    const vv = num(vic[1]);
    d.vocMax = vv < 30 ? vv * 10 : vv;
    d.icarga = num(vic[2]);
    d.serie = true;
    if (d.icarga >= 50 || d.vocMax >= 150) d.vbat = [12, 24, 48];
  }
  const ep = x.match(/(?:Tracer|XTRA|TRIRON)\s*(\d)(\d)(\d{2})/i);
  if (ep && !d.vocMax) {
    d.icarga = num(ep[1] + '0');
    d.vocMax = num(ep[3]) * 10 || null;
  }
  const vm = x.match(/Voltaje\s*m[aá]ximo:\s*(\d{2,3})\s*V/i) || x.match(/(\d{2,3})\s*VDC\s*PV/i);
  if (vm && !d.vocMax) d.vocMax = num(vm[1]);
  const am = x.match(/Amperaje:\s*(\d{1,3})\s*A/i) || x.match(/(\d{2,3})\s*A\b/);
  if (am && !d.icarga) d.icarga = num(am[1]);
  const vs = x.match(/(12\/24\/36\/48|12\/24\/48|12\/24|24\/12)\s*V/i);
  d.vbat = vs ? vs[1].split('/').map(Number).sort((a, b) => a - b) : [12, 24];
  if (/kolos/i.test(x)) Object.assign(d, { vbat: [48], vocMax: 72, mpMin: 24, mpMax: 72, bomba: true });
  return d;
}

/* ---------- baterías ---------- */
function bateria(t, sp) {
  const x = `${t} · ${sp.join(' · ')}`;
  const d = { quim: /gel|agm|plomo|ciclo profundo/i.test(x) && !/litio|lifepo|lfp/i.test(x) ? 'plomo' : 'litio' };
  const v = x.match(/(\d{2,3}(?:[.,]\d)?)\s*V\b/);
  if (v) d.v = num(v[1]);
  const ah = x.match(/(\d{2,4})\s*Ah/i);
  if (ah) d.ah = num(ah[1]);
  const kwh = x.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*kWh/i);
  if (kwh) d.kwh = num(kwh[1]);
  if (!d.kwh && d.v && d.ah) d.kwh = Math.round(d.v * d.ah) / 1000;
  if (!d.ah && d.kwh && d.v) d.ah = Math.round((d.kwh * 1000) / d.v);
  if (/HV|alto voltaje/i.test(x)) d.hv = true;
  d.dod = d.quim === 'litio' ? 0.9 : 0.5;
  return d;
}

/* ---------- bombas ---------- */
function bomba(t, sp, power) {
  const x = `${t} · ${sp.join(' · ')}`;
  const d = {};
  const w = num(String(power).replace(/[^\d.,]/g, '')) || num((x.match(/(\d{3,4})\s*W/i) || [])[1]);
  if (w) d.w = w;
  const hp = x.match(/(\d(?:[.,]\d+)?)\s*HP/i);
  if (!d.w && hp) d.w = Math.round(num(hp[1]) * 746);
  const v = x.match(/Voltaje:\s*(\d{2,3})\s*V/i) || t.match(/-(\d{2,3})$/);
  if (v) d.v = num(v[1]);
  if (/variador/i.test(x)) d.variador = true;
  return d;
}

/* ---------- protecciones y cable (lista de materiales) ---------- */
function proteccion(t) {
  const x = t;
  const A = (x.match(/(\d{1,4})\s*A\b(?!C|WG)/) || x.match(/(\d{1,4})A\b/) || [])[1];
  const V = (x.match(/(\d{3,4})\s*V\s*DC/i) || x.match(/(\d{3,4})\s*VDC/i) || x.match(/(\d{3,4})V\s*DC/i) || [])[1];
  const P = (x.match(/\b(\d)P\b/i) || x.match(/(\d)\s*polos?/i) || [])[1];
  let k = null;
  if (/^.*cable\s*solar/i.test(x)) k = 'cableSolar';
  else if (/^fusible/i.test(x) && /gPV|fotovolt|1000\s*V|1500\s*V/i.test(x)) k = 'fusibleDC';
  else if (/fusible/i.test(x) && /bater/i.test(x)) k = 'fusibleBat';
  else if (/^base\s*porta|portafusible|porta\s*fusible/i.test(x) && /DC|fotovolt/i.test(x)) k = 'portafusible';
  else if (/^dps|supresor/i.test(x) && /DC|solar|PV/i.test(x)) k = 'dpsDC';
  else if (/^dps|supresor|cartucho\s*dps/i.test(x)) k = 'dpsAC';
  else if (/breaker|interruptor\s*enchufable|breaker de riel/i.test(x) && /\bDC\b|VDC/i.test(x) && !/AC\//i.test(x)) k = 'breakerDC';
  else if (/breaker|interruptor\s*enchufable/i.test(x)) k = 'breakerAC';
  else if (/diferencial/i.test(x)) k = 'diferencial';
  else if (/seccionador/i.test(x)) k = 'seccionador';
  else if (/string\s*box|combinadora/i.test(x)) k = 'stringBox';
  else if (/varilla/i.test(x)) k = 'varilla';
  else if (/MC4/i.test(x) && !/fusible|diodo/i.test(x)) k = 'mc4';
  else if (/caja\s*de\s*(distribuci|protecci)|caja\s*de\s*paso|gabinete/i.test(x)) k = 'caja';
  if (!k) return null;
  const d = { k };
  if (A) d.a = num(A);
  if (V) d.v = num(V);
  if (P) d.pol = num(P);
  const mm = x.match(/(\d{1,3})\s*mm(?:²|2)?\b/i);
  if (k === 'cableSolar' && mm) d.mm2 = num(mm[1]);
  if (k === 'cableSolar') {
    const mts = x.match(/x\s*(\d{2,3})\s*mts/i);
    d.metros = mts ? num(mts[1]) : 1;
    d.color = /rojo/i.test(x) ? 'rojo' : /negro/i.test(x) ? 'negro' : '';
  }
  if (k === 'dpsAC') {
    const uc = x.match(/(\d{3})\s*V/);
    if (uc) d.v = num(uc[1]);
  }
  if (k === 'breakerAC') {
    const p2 = x.match(/(\d)\s*[xX]\s*(\d{2,3})\s*A/);
    if (p2) { d.pol = num(p2[1]); d.a = num(p2[2]); }
  }
  if (k === 'fusibleDC') {
    const tm = x.match(/(10x38|10x85|14x85|14x51|22x58|NH00)/i);
    if (tm) d.tam = tm[1].toLowerCase();
  }
  if (k === 'portafusible') {
    const tm = x.match(/(10x38|10\/14x85|22x58|NH00)/i);
    if (tm) d.tam = tm[1].toLowerCase().replace('10/14x85', '10x85');
  }
  return d;
}

const out = { generado: new Date().toISOString(), paneles: [], inversores: [], controladores: [], baterias: [], bombas: [], materiales: [] };
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
  const raw = fs.readFileSync(path.join(dir, f), 'utf8');
  const fm = (raw.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
  if (/^draft:\s*true/m.test(fm)) continue;
  const cat = scalar(fm, 'category');
  const t = scalar(fm, 'title');
  const sp = list(fm, 'specifications');
  const power = scalar(fm, 'power');
  const brand = scalar(fm, 'brand');
  const base = {
    id: f.replace(/\.md$/, ''),
    t,
    b: brand,
    m: scalar(fm, 'model') || scalar(fm, 'sku'),
    p: precio(scalar(fm, 'price')),
    st: scalar(fm, 'stock') || 'disponible',
  };
  const ficha = scalar(fm, 'fichaPdf');
  if (ficha) base.ficha = ficha;
  if (cat === 'paneles') out.paneles.push({ ...base, ...panel(t, sp, power) });
  else if (cat === 'inversores') out.inversores.push({ ...base, ...inversor(t, sp, power, brand) });
  else if (cat === 'controladores') {
    if (/temperatura|nivel|timer|remote|remoto|pantalla|display|sensor|cable|dongle|medidor|MT\d{2}\b/i.test(t)) continue;
    out.controladores.push({ ...base, ...controlador(t, sp) });
  } else if (cat === 'baterias') out.baterias.push({ ...base, ...bateria(t, sp) });
  else if (cat === 'bombeo') out.bombas.push({ ...base, ...bomba(t, sp, power) });
  else if (cat === 'protecciones' || cat === 'accesorios') {
    const d = proteccion(t);
    if (d) out.materiales.push({ ...base, ...d });
  }
}
for (const k of ['paneles', 'inversores', 'controladores', 'baterias', 'bombas', 'materiales']) out[k].sort((a, b) => a.t.localeCompare(b.t, 'es'));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(
  'fv-catalogo:',
  Object.entries(out)
    .filter(([, v]) => Array.isArray(v))
    .map(([k, v]) => `${k} ${v.length}`)
    .join(' · '),
);
