/*
 * Motor de cálculo del Diseñador FV de Reiki (sin interfaz).
 * Criterios: NTC 2050 (sección 690 y tabla 310-16, equivalente al NEC) y RETIE.
 *  - Tensión máx. del string con Voc corregido a la temperatura mínima (690-7).
 *  - Corriente máx. del circuito FV = 1,25 × Isc; conductor ≥ 1,25 × Imáx sin corregir y ≥ Imáx corregido (690-8).
 *  - Fusibles de string cuando hay 3 o más strings en paralelo (690-9).
 *  - Salida AC y baterías: 1,25 × corriente continua; tierra de equipos por tabla 250-122.
 *  - Caída de tensión por resistencia del cobre a 75 °C.
 * Todo lo que sale de aquí es un predimensionamiento: lo revisa y firma el ingeniero.
 */
(function (root) {
  'use strict';

  var RHO = 0.0225; // Ω·mm²/m, cobre a 75 °C
  // Tabla 310-16 (cobre): [nombre, mm², A 60 °C, A 75 °C, A 90 °C]
  var AWG = [
    ['14 AWG', 2.08, 15, 20, 25],
    ['12 AWG', 3.31, 20, 25, 30],
    ['10 AWG', 5.26, 30, 35, 40],
    ['8 AWG', 8.37, 40, 50, 55],
    ['6 AWG', 13.3, 55, 65, 75],
    ['4 AWG', 21.2, 70, 85, 95],
    ['3 AWG', 26.7, 85, 100, 110],
    ['2 AWG', 33.6, 95, 115, 130],
    ['1 AWG', 42.4, 110, 130, 150],
    ['1/0 AWG', 53.5, 125, 150, 170],
    ['2/0 AWG', 67.4, 145, 175, 195],
    ['3/0 AWG', 85.0, 165, 200, 225],
    ['4/0 AWG', 107, 195, 230, 260],
    ['250 kcmil', 127, 215, 255, 290],
    ['300 kcmil', 152, 240, 285, 320],
    ['350 kcmil', 177, 260, 310, 350],
    ['500 kcmil', 253, 320, 380, 430],
  ];
  // Cable solar (mm²) con la capacidad del calibre AWG equivalente o inmediatamente inferior (conservador)
  var SOLAR = [
    ['4 mm²', 4, 25, 30, '12 AWG'],
    ['6 mm²', 6, 35, 40, '10 AWG'],
    ['10 mm²', 10, 50, 55, '8 AWG'],
    ['16 mm²', 16, 65, 75, '6 AWG'],
    ['25 mm²', 25, 85, 95, '4 AWG'],
    ['35 mm²', 35, 115, 130, '2 AWG'],
    ['50 mm²', 50, 150, 170, '1/0 AWG'],
    ['70 mm²', 70, 175, 195, '2/0 AWG'],
    ['95 mm²', 95, 230, 260, '4/0 AWG'],
  ];
  // Factor de temperatura ambiente (base 30 °C): [hasta °C, 75 °C, 90 °C]
  var FT = [
    [25, 1.05, 1.04],
    [30, 1, 1],
    [35, 0.94, 0.96],
    [40, 0.88, 0.91],
    [45, 0.82, 0.87],
    [50, 0.75, 0.82],
    [55, 0.67, 0.76],
    [60, 0.58, 0.71],
    [70, 0.33, 0.58],
    [80, 0, 0.41],
  ];
  var BREAKER = [6, 10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 320, 400, 500, 630];
  var FUSIBLE = [6, 8, 10, 12, 15, 16, 20, 25, 30, 32, 35, 40, 45, 50, 63, 80, 100, 125, 160, 200, 250];
  var DPS_DC = [150, 220, 300, 500, 600, 800, 1000, 1200, 1500];
  // Tabla 250-122: [protección hasta A, conductor de tierra]
  var TIERRA = [
    [15, '14 AWG'],
    [20, '12 AWG'],
    [60, '10 AWG'],
    [100, '8 AWG'],
    [200, '6 AWG'],
    [300, '4 AWG'],
    [400, '3 AWG'],
    [500, '2 AWG'],
    [600, '1 AWG'],
    [800, '1/0 AWG'],
    [1000, '2/0 AWG'],
  ];

  var REDES = {
    '1F-120': { nombre: 'Monofásica 120 V (F + N)', fases: 1, vll: 120, vln: 120, polos: 1, k: 2 },
    '2F-240': { nombre: 'Bifásica 120/240 V (2F + N)', fases: 2, vll: 240, vln: 120, polos: 2, k: 2 },
    '2F-220': { nombre: 'Bifásica 220 V de red 220/127 (2F + N)', fases: 2, vll: 220, vln: 127, polos: 2, k: 2 },
    '2F-208': { nombre: 'Bifásica 208 V de red 208/120 (2F + N)', fases: 2, vll: 208, vln: 120, polos: 2, k: 2 },
    '3F-208': { nombre: 'Trifásica 208/120 V (3F + N)', fases: 3, vll: 208, vln: 120, polos: 3, k: Math.sqrt(3) },
    '3F-220': { nombre: 'Trifásica 220/127 V (3F + N)', fases: 3, vll: 220, vln: 127, polos: 3, k: Math.sqrt(3) },
    '3F-440': { nombre: 'Trifásica 440/254 V (3F + N)', fases: 3, vll: 440, vln: 254, polos: 3, k: Math.sqrt(3) },
    '3F-480': { nombre: 'Trifásica 480/277 V (3F + N)', fases: 3, vll: 480, vln: 277, polos: 3, k: Math.sqrt(3) },
  };

  // Ciudades frecuentes: temperatura mínima y máxima de diseño (°C) y horas sol pico (orientativas, editables)
  var SITIOS = {
    Medellín: [10, 32, 4.5],
    Bogotá: [0, 25, 4.0],
    Cali: [15, 35, 4.5],
    Barranquilla: [21, 38, 5.5],
    Cartagena: [21, 37, 5.4],
    Bucaramanga: [14, 33, 4.8],
    Villavicencio: [17, 36, 4.6],
    Pereira: [12, 31, 4.3],
    Rionegro: [6, 28, 4.3],
    Guarne: [7, 28, 4.3],
    'Santa Rosa de Osos': [5, 25, 4.2],
    Magangué: [22, 40, 5.2],
    Montería: [21, 38, 5.0],
    Neiva: [19, 39, 5.0],
    Girardot: [20, 39, 5.0],
    Barrancabermeja: [21, 39, 4.9],
    'Santa Marta': [22, 37, 5.6],
    Valledupar: [21, 40, 5.6],
    Cúcuta: [20, 38, 5.0],
    Pasto: [3, 24, 4.0],
    Tunja: [-2, 22, 4.3],
  };

  function r1(x) {
    return Math.round(x * 10) / 10;
  }
  function r2(x) {
    return Math.round(x * 100) / 100;
  }
  function sig(lista, x) {
    for (var i = 0; i < lista.length; i++) if (lista[i] >= x - 1e-9) return lista[i];
    return null;
  }
  function factorT(t, col) {
    for (var i = 0; i < FT.length; i++) if (t <= FT[i][0]) return FT[i][col === 90 ? 2 : 1];
    return 0;
  }
  function factorAgrup(n) {
    return n <= 3 ? 1 : n <= 6 ? 0.8 : n <= 9 ? 0.7 : n <= 20 ? 0.5 : 0.45;
  }
  function tierraPara(a) {
    for (var i = 0; i < TIERRA.length; i++) if (a <= TIERRA[i][0]) return TIERRA[i][1];
    return '2/0 AWG o mayor';
  }

  /* ---------- Panel con temperatura ---------- */
  function panelCalc(p, sitio) {
    var supuestos = [];
    var voc = +p.voc,
      isc = +p.isc;
    var vmp = +p.vmp || (voc ? r2(voc * 0.83) : 0);
    if (!p.vmp && voc) supuestos.push('Vmp estimado como 83 % del Voc');
    var imp = +p.imp || (isc ? r2(isc * 0.94) : 0);
    if (!p.imp && isc) supuestos.push('Imp estimada como 94 % del Isc');
    var bVoc = p.bVoc != null && p.bVoc !== '' ? +p.bVoc : -0.27;
    if (p.bVoc == null || p.bVoc === '') supuestos.push('Coeficiente de Voc supuesto −0,27 %/°C');
    var bP = p.bP != null && p.bP !== '' ? +p.bP : -0.3;
    if (p.bP == null || p.bP === '') supuestos.push('Coeficiente de Pmax/Vmp supuesto −0,30 %/°C');
    var bif = p.bifacial ? (sitio.ganBif != null ? +sitio.ganBif : 10) : 0;
    var tCeldaMax = sitio.tmax + 30;
    return {
      pmax: +p.pmax,
      voc: voc,
      isc: isc,
      vmp: vmp,
      imp: imp,
      bVoc: bVoc,
      bP: bP,
      bif: bif,
      vocFrio: r2(voc * (1 + (bVoc / 100) * (sitio.tmin - 25))),
      vmpFrio: r2(vmp * (1 + (bP / 100) * (sitio.tmin - 25))),
      vmpCaliente: r2(vmp * (1 + (bP / 100) * (tCeldaMax - 25))),
      iscDiseno: r2(isc * (1 + bif / 100)),
      tCeldaMax: tCeldaMax,
      supuestos: supuestos,
      completo: !!(voc && isc && p.pmax),
    };
  }

  /* ---------- Configuración de strings ---------- */
  // inv: { vmax, mpMin, mpMax, vStart, nMppt, iscMppt, imppt }, n: paneles totales, nInv
  function configurar(pc, inv, n, nInv, manual, sinSug) {
    var M = Math.max(1, (+inv.nMppt || 1) * nInv);
    var vmaxDC = +inv.vmax || 0;
    var sMax = vmaxDC ? Math.floor(vmaxDC / pc.vocFrio) : 0;
    var vMin = Math.max(+inv.mpMin || 0, +inv.vStart || 0);
    var sMin = vMin ? Math.ceil(vMin / pc.vmpCaliente) : 1;
    var iLim = +inv.iscMppt || 0;
    var pMax = iLim ? Math.max(1, Math.floor(iLim / pc.iscDiseno)) : +inv.imppt ? Math.max(1, Math.floor(+inv.imppt / pc.imp)) : inv.esControlador ? 12 : 2;
    var res = { M: M, sMin: sMin, sMax: sMax, pMax: pMax, mppts: [], avisos: [] };
    if (!sMax) {
      res.error = 'Falta la tensión máxima DC del inversor.';
      return res;
    }
    if (sMin > sMax) {
      res.error = 'No hay longitud de string válida: con ' + sMin + ' paneles se alcanza la tensión mínima de MPPT pero el máximo por Voc en frío es ' + sMax + '.';
      return res;
    }
    if (manual && manual.length) {
      res.mppts = manual.map(function (m, j) {
        return { j: j, inv: Math.floor(j / (+inv.nMppt || 1)), s: +m.s || 0, p: +m.p || 0 };
      });
      res.manual = true;
      return res;
    }
    function repartir(cfgs) {
      // cfgs: [{s, strings}] → asigna a MPPTs repartiendo strings del mismo largo
      var out = [];
      var j = 0;
      for (var c = 0; c < cfgs.length; c++) {
        var restan = cfgs[c].strings;
        var nm = Math.ceil(restan / pMax);
        for (var k = 0; k < nm; k++) {
          var p = Math.ceil(restan / (nm - k));
          out.push({ s: cfgs[c].s, p: p });
          restan -= p;
        }
      }
      if (out.length > M) return null;
      // reparte entre inversores intercalando para balancear
      out.sort(function (a, b) {
        return b.s * b.p - a.s * a.p;
      });
      var porInv = [];
      for (var i = 0; i < nInv; i++) porInv.push([]);
      var nm2 = +inv.nMppt || 1;
      out.forEach(function (m, idx) {
        var best = 0;
        for (var i2 = 1; i2 < nInv; i2++) {
          var a = porInv[i2].reduce(function (t, x) {
            return t + x.s * x.p;
          }, 0);
          var b = porInv[best].reduce(function (t, x) {
            return t + x.s * x.p;
          }, 0);
          if (porInv[i2].length < nm2 && (porInv[best].length >= nm2 || a < b)) best = i2;
        }
        porInv[best].push(m);
      });
      var lista = [];
      porInv.forEach(function (arr, i3) {
        arr.forEach(function (m, k3) {
          lista.push({ j: i3 * nm2 + k3, inv: i3, s: m.s, p: m.p });
        });
      });
      return lista;
    }
    var sPref = [];
    for (var s = sMax; s >= sMin; s--) sPref.push(s);
    // prefiere strings cuyo Vmp en frío no pase del MPPT máximo
    if (inv.mpMax)
      sPref.sort(function (a, b) {
        var fa = a * pc.vmpFrio > +inv.mpMax ? 1 : 0;
        var fb = b * pc.vmpFrio > +inv.mpMax ? 1 : 0;
        return fa - fb || b - a;
      });
    for (var i = 0; i < sPref.length; i++) {
      var s1 = sPref[i];
      if (n % s1 === 0) {
        var l1 = repartir([{ s: s1, strings: n / s1 }]);
        if (l1) {
          res.mppts = l1;
          return res;
        }
      }
    }
    // dos largos distintos, en MPPT separados
    var mejor = null;
    for (var a = 0; a < sPref.length; a++)
      for (var b = 0; b < sPref.length; b++) {
        var sa = sPref[a],
          sb = sPref[b];
        if (sb >= sa) continue;
        for (var na = 1; na * sa < n; na++) {
          var rest = n - na * sa;
          if (rest % sb) continue;
          var l2 = repartir([
            { s: sa, strings: na },
            { s: sb, strings: rest / sb },
          ]);
          if (!l2) continue;
          var score = (sa - sb) * 10 - sa;
          if (!mejor || score < mejor.score) mejor = { score: score, lista: l2 };
        }
      }
    if (mejor) {
      res.mppts = mejor.lista;
      res.avisos.push('Los strings quedaron de dos largos distintos, cada largo en su propio MPPT.');
      return res;
    }
    // sugerir cantidades cercanas
    var sug = [];
    if (sinSug) {
      res.error = 'sin configuración';
      return res;
    }
    for (var d = 1; d <= 6 && sug.length < 3; d++) {
      [n - d, n + d].forEach(function (nn) {
        if (nn <= 0 || sug.indexOf(nn) >= 0) return;
        var r = configurar(pc, inv, nn, nInv, null, true);
        if (r.mppts && r.mppts.length && !r.error) sug.push(nn);
      });
    }
    res.error = 'Con ' + n + ' paneles no cabe una configuración válida en ' + M + ' MPPT.' + (sug.length ? ' Prueba con ' + sug.join(' o ') + ' paneles.' : ' Agrega otro inversor o cambia el modelo.');
    res.sugeridos = sug;
    return res;
  }

  /* ---------- Conductores ---------- */
  // c: { ibase, tipo:'dc'|'ac'|'bat', v, k, largo, dvMax, tAmb, agrup, solar(bool) }
  function conductor(c) {
    var tabla = c.solar ? SOLAR : AWG;
    var ft = factorT(c.tAmb, 90);
    var fa = factorAgrup(c.agrup || 2);
    var req1 = 1.25 * c.ibase;
    var ocpd = c.ocpd || 0;
    var elegido = null,
      dv = null,
      motivo = '';
    for (var i = 0; i < tabla.length; i++) {
      var t = tabla[i];
      var mm2 = t[1];
      var a75 = c.solar ? t[2] : t[3];
      var a90 = c.solar ? t[3] : t[4];
      var aCorr = a90 * ft * fa;
      if (a75 < req1) continue;
      if (aCorr < c.ibase) continue;
      if (ocpd && Math.min(a75, aCorr) < ocpd && sig(BREAKER, Math.min(a75, aCorr)) < ocpd) continue;
      var d = c.largo > 0 ? ((c.k * c.largo * c.iop * (RHO / mm2)) / c.v) * 100 : 0;
      if (d > c.dvMax && i < tabla.length - 1) {
        motivo = 'subido por caída de tensión';
        continue;
      }
      elegido = t;
      dv = d;
      break;
    }
    if (!elegido) return { error: 'Corriente demasiado alta para un solo conductor por polo: usa conductores en paralelo.' };
    return {
      nombre: c.solar ? elegido[0] + ' (≈ ' + elegido[4] + ')' : elegido[0],
      mm2: elegido[1],
      a75: c.solar ? elegido[2] : elegido[3],
      aCorr: r1((c.solar ? elegido[3] : elegido[4]) * ft * fa),
      ft: ft,
      fa: fa,
      req: r1(req1),
      dv: r2(dv),
      motivo: motivo,
    };
  }

  /* ---------- Diseño completo ---------- */
  function calcular(D) {
    var out = { avisos: [], errores: [], ok: [], supuestos: [], circuitos: [], protecciones: [], bom: [] };
    var sitio = D.sitio || {};
    sitio.tmin = sitio.tmin != null && sitio.tmin !== '' ? +sitio.tmin : 10;
    sitio.tmax = sitio.tmax != null && sitio.tmax !== '' ? +sitio.tmax : 32;
    sitio.hsp = +sitio.hsp || 4.5;
    var tCable = sitio.tmax + (sitio.techo ? 22 : 0);
    var dvDC = +((D.limites || {}).dvDC) || 2;
    var dvAC = +((D.limites || {}).dvAC) || 2;
    var red = REDES[D.red] || REDES['2F-240'];
    out.red = red;
    var tipo = D.tipo || 'ongrid';
    var P = D.panel || {};
    var pc = panelCalc(P, sitio);
    out.panel = pc;
    out.supuestos = out.supuestos.concat(pc.supuestos);
    if (!pc.completo) out.errores.push('Faltan datos del panel (Pmax, Voc e Isc).');
    var n = Math.max(0, Math.round(+D.nPaneles || 0));
    out.n = n;
    out.kwp = r2((n * (pc.pmax || 0)) / 1000);
    var dist = D.distancias || {};
    var I = D.inversor || {};
    var nInv = Math.max(1, Math.round(+I.cant || 1));

    // energía estimada
    out.energiaMes = Math.round(out.kwp * sitio.hsp * 30 * (tipo === 'offgrid' ? 0.7 : 0.8));

    if (!pc.completo || !n) return out;

    /* ----- Microinversores ----- */
    if (tipo === 'ongrid' && I.tipo === 'micro') {
      var ent = Math.max(1, +I.entradas || 1);
      var nMicro = Math.ceil(n / ent);
      out.micro = { entradas: ent, cantidad: nMicro, sobran: nMicro * ent - n };
      if (out.micro.sobran) out.avisos.push('Quedan ' + out.micro.sobran + ' entrada(s) libres en los microinversores.');
      var pIn = (+I.kw * 1000) / ent;
      if (pc.pmax > pIn * 1.35) out.avisos.push('Cada panel (' + pc.pmax + ' W) supera en más de 35 % la potencia por entrada del micro (' + Math.round(pIn) + ' W): habrá recorte.');
      if (+I.iscMppt && pc.iscDiseno > +I.iscMppt) out.errores.push('El Isc del panel (' + pc.iscDiseno + ' A) supera el máximo por entrada del micro (' + I.iscMppt + ' A).');
      if (+I.vmax && pc.vocFrio > +I.vmax) out.errores.push('El Voc en frío del panel (' + pc.vocFrio + ' V) supera el máximo del micro (' + I.vmax + ' V).');
      var iMicro = +I.iac || (+I.kw * 1000) / red.vll;
      var porRamal = Math.max(1, Math.floor((0.8 * (+D.ramalA || 20)) / iMicro));
      var ramales = Math.ceil(nMicro / porRamal);
      out.micro.porRamal = porRamal;
      out.micro.ramales = ramales;
      var iRamal = r1(Math.min(porRamal, nMicro) * iMicro);
      var cr = conductor({ ibase: iRamal, iop: iRamal, v: red.vll, k: red.k, largo: +dist.ac || 20, dvMax: dvAC, tAmb: tCable, agrup: red.fases + 1 });
      var brR = sig(BREAKER, 1.25 * iRamal);
      out.circuitos.push({ nombre: 'Ramal AC de microinversores (' + Math.min(porRamal, nMicro) + ' micros)', i: iRamal, cond: cr, largo: +dist.ac || 20 });
      out.protecciones.push({ k: 'breakerAC', desc: 'Breaker AC ' + red.polos + 'P ' + brR + ' A por ramal', cant: ramales, a: brR, p: red.polos });
      var iTot = r1(nMicro * iMicro);
      var brT = sig(BREAKER, 1.25 * iTot);
      out.protecciones.push({ k: 'breakerAC', desc: 'Breaker AC totalizador FV ' + red.polos + 'P ' + brT + ' A', cant: 1, a: brT, p: red.polos });
      out.protecciones.push({ k: 'dpsAC', desc: 'DPS AC tipo 2, ' + (red.vln > 230 ? 385 : 275) + ' V, 40 kA', cant: 1, v: red.vln > 230 ? 385 : 275, p: red.fases + 1 });
      out.tierra = tierraPara(brT);
      out.iac = iTot;
      out.ok.push(nMicro + ' microinversores de ' + ent + ' entrada(s), ' + ramales + ' ramal(es) AC.');
      return out;
    }

    /* ----- Datos del inversor o controlador que recibe el FV ----- */
    var rec = tipo === 'bombeo' || (tipo === 'offgrid' && D.usaControlador) ? D.controlador || {} : I;
    var recInv = {
      vmax: +rec.vmax || +rec.vocMax || 0,
      mpMin: +rec.mpMin || 0,
      mpMax: +rec.mpMax || 0,
      vStart: +rec.vStart || 0,
      nMppt: +rec.nMppt || 1,
      iscMppt: +rec.iscMppt || 0,
      imppt: +rec.imppt || 0,
      esControlador: rec !== I,
    };
    var nRec = rec === I ? nInv : Math.max(1, Math.round(+rec.cant || 1));
    // controlador de carga: entrada mínima ≈ tensión de batería + 5 V
    if ((tipo === 'offgrid' && D.usaControlador) || (tipo !== 'bombeo' && !recInv.mpMin && I.vbat && I.vbat !== 'HV' && tipo === 'offgrid')) {
      var vb = +((D.bateria || {}).vbanco) || +I.vbat || 48;
      if (!recInv.mpMin) recInv.mpMin = vb + 5;
    }
    if (tipo === 'bombeo' && !recInv.mpMin) recInv.mpMin = +(D.controlador || {}).vnom || 0;

    var cfg = configurar(pc, recInv, n, nRec, D.manual);
    out.config = cfg;
    if (cfg.error) out.errores.push(cfg.error);
    out.avisos = out.avisos.concat(cfg.avisos || []);

    // verificaciones por MPPT
    var maxStrings = 0;
    (cfg.mppts || []).forEach(function (m) {
      m.voc = r1(m.s * pc.vocFrio);
      m.vmpH = r1(m.s * pc.vmpCaliente);
      m.vmpC = r1(m.s * pc.vmpFrio);
      m.isc = r1(m.p * pc.iscDiseno);
      m.imp = r1(m.p * pc.imp);
      m.kw = r2((m.s * m.p * pc.pmax) / 1000);
      m.chk = [];
      if (recInv.vmax && m.voc > recInv.vmax) m.chk.push(['err', 'Voc en frío ' + m.voc + ' V > máximo ' + recInv.vmax + ' V']);
      else if (recInv.vmax) m.chk.push(['ok', 'Voc en frío ' + m.voc + ' V ≤ ' + recInv.vmax + ' V']);
      if (recInv.mpMin && m.vmpH < recInv.mpMin) m.chk.push(['err', 'Vmp en calor ' + m.vmpH + ' V < MPPT mínimo ' + recInv.mpMin + ' V']);
      else if (recInv.mpMin) m.chk.push(['ok', 'Vmp en calor ' + m.vmpH + ' V ≥ ' + recInv.mpMin + ' V']);
      if (recInv.mpMax && m.vmpC > recInv.mpMax) m.chk.push(['warn', 'Vmp en frío ' + m.vmpC + ' V > MPPT máximo ' + recInv.mpMax + ' V (pierde potencia en mañanas frías)']);
      if (recInv.iscMppt && m.isc > recInv.iscMppt) m.chk.push(['err', 'Isc ' + m.isc + ' A > máximo por MPPT ' + recInv.iscMppt + ' A']);
      else if (recInv.iscMppt) m.chk.push(['ok', 'Isc ' + m.isc + ' A ≤ ' + recInv.iscMppt + ' A']);
      if (recInv.imppt && m.imp > recInv.imppt) m.chk.push(['warn', 'Imp ' + m.imp + ' A > corriente útil del MPPT ' + recInv.imppt + ' A (recorte de corriente)']);
      if (m.s && pc.vocFrio * m.s > 1000 && !(+P.vsys >= 1500)) m.chk.push(['err', 'Supera 1000 V DC del sistema del panel']);
      m.chk.forEach(function (c) {
        if (c[0] === 'err') out.errores.push('MPPT ' + (m.j + 1) + ': ' + c[1]);
        else if (c[0] === 'warn') out.avisos.push('MPPT ' + (m.j + 1) + ': ' + c[1]);
      });
      maxStrings = Math.max(maxStrings, m.p);
    });
    var usados = (cfg.mppts || []).reduce(function (t, m) {
      return t + m.s * m.p;
    }, 0);
    if (cfg.manual && usados !== n) out.errores.push('La configuración manual suma ' + usados + ' paneles y el diseño tiene ' + n + '.');
    var vocMaxSist = (cfg.mppts || []).reduce(function (t, m) {
      return Math.max(t, m.voc || 0);
    }, 0);
    out.vocMax = vocMaxSist;

    if (!cfg.mppts || !cfg.mppts.length) return out;

    /* ----- Circuitos DC del arreglo ----- */
    var largoDC = +dist.dc || 20;
    var fusibles = maxStrings >= 3 || D.fusiblesSiempre;
    var iString = r2(1.25 * pc.iscDiseno);
    var fus = sig(FUSIBLE, 1.25 * iString);
    if (fusibles) {
      if (P.fusMax && fus > +P.fusMax) out.errores.push('El fusible de string (' + fus + ' A) supera el fusible máximo del panel (' + P.fusMax + ' A).');
      if (!P.fusMax) out.supuestos.push('Verifica en la ficha que el fusible máximo del panel sea ≥ ' + fus + ' A.');
    }
    var cStr = conductor({ ibase: iString, iop: pc.imp, v: (cfg.mppts[0] || { s: 1 }).s * pc.vmp, k: 2, largo: largoDC, dvMax: dvDC, tAmb: tCable, agrup: 2 * Math.min(maxStrings || 1, 3), solar: true });
    out.circuitos.push({ nombre: 'String FV (panel → caja DC / ' + (tipo === 'bombeo' ? 'controlador' : rec === I ? 'inversor' : 'controlador') + ')', i: iString, cond: cStr, largo: largoDC, v: r1(((cfg.mppts[0] || { s: 0 }).s || 0) * pc.vmp) });
    var nStrings = (cfg.mppts || []).reduce(function (t, m) {
      return t + m.p;
    }, 0);
    var nMpptUsados = (cfg.mppts || []).length;
    if (fusibles) out.protecciones.push({ k: 'fusibleDC', desc: 'Fusible gPV ' + fus + ' A, ' + (vocMaxSist > 1000 ? 1500 : 1000) + ' V DC (en + y − de cada string)', cant: nStrings * 2, a: fus, v: vocMaxSist > 1000 ? 1500 : 1000 });
    if (fusibles) out.protecciones.push({ k: 'portafusible', desc: 'Portafusible DC para riel', cant: nStrings * 2, v: vocMaxSist > 1000 ? 1500 : 1000 });
    var iMppt = r1(maxStrings * iString);
    var brDC = sig(BREAKER, 1.25 * iMppt);
    var vBr = sig([250, 500, 550, 600, 800, 1000, 1200, 1500], vocMaxSist);
    out.protecciones.push({ k: 'breakerDC', desc: 'Breaker/seccionador DC 2P ' + brDC + ' A, ≥ ' + vBr + ' V DC (uno por MPPT)', cant: nMpptUsados, a: brDC, v: vBr, p: 2 });
    var vDps = sig(DPS_DC, vocMaxSist * 1.0);
    out.protecciones.push({ k: 'dpsDC', desc: 'DPS DC tipo 2, Ucpv ≥ ' + vDps + ' V, 40 kA', cant: nRec * (tipo === 'bombeo' ? 1 : Math.min(+recInv.nMppt || 1, Math.ceil(nMpptUsados / nRec))), v: vDps });
    out.tierraDC = tierraPara(fusibles ? fus : iString);
    if (['14 AWG', '12 AWG'].indexOf(out.tierraDC) >= 0) out.tierraDC = '10 AWG';

    /* ----- Baterías ----- */
    var B = D.bateria || {};
    var tieneBat = tipo === 'hibrido' || tipo === 'offgrid';
    if (tieneBat) {
      var vbanco = +B.vbanco || (I.vbat === 'HV' ? +B.v || 200 : +I.vbat || 48);
      var eNec;
      if (tipo === 'offgrid') eNec = ((+D.consumoDia || 0) * (+D.autonomia || 1)) / ((+B.dod || 0.9) * 0.92);
      else eNec = (+D.respaldoKwh || 0) / ((+B.dod || 0.9) * 0.95);
      out.bateriaNec = r2(eNec);
      var kmod = +B.kwh || (B.v && B.ah ? (+B.v * +B.ah) / 1000 : 0);
      var nb = +B.cant || (kmod ? Math.max(1, Math.ceil(eNec / kmod)) : 0);
      if (B.v && vbanco && !B.hv && +B.v < vbanco * 0.8 && !B.cant) {
        var enSerie = Math.round(vbanco / +B.v);
        nb = Math.ceil(nb / enSerie) * enSerie;
        out.ok.push('Banco: ' + enSerie + ' baterías en serie por rama (' + B.v + ' V → ' + vbanco + ' V).');
      }
      out.bateria = { vbanco: vbanco, n: nb, kwh: r2(nb * kmod), util: r2(nb * kmod * (+B.dod || 0.9)) };
      if (kmod && nb * kmod < eNec - 0.01) out.avisos.push('El banco (' + r2(nb * kmod) + ' kWh) queda por debajo de lo necesario (' + r2(eNec) + ' kWh).');
      var pInvKw = +I.kw * nInv || 0;
      var iBat = vbanco ? r1((pInvKw * 1000) / (vbanco * 0.9)) : 0;
      if (+I.ibatMax) iBat = Math.min(iBat, +I.ibatMax * nInv);
      if (iBat) {
        var cBat = conductor({ ibase: iBat, iop: iBat, v: vbanco, k: 2, largo: +dist.bat || 3, dvMax: vbanco <= 24 ? 2 : 1, tAmb: Math.max(30, sitio.tmax), agrup: 2 });
        out.circuitos.push({ nombre: 'Banco de baterías → inversor (' + vbanco + ' V)', i: iBat, cond: cBat, largo: +dist.bat || 3 });
        var fb = sig(FUSIBLE, 1.25 * iBat) || Math.ceil(1.25 * iBat);
        out.protecciones.push({ k: 'fusibleBat', desc: 'Fusible/breaker DC de baterías ' + fb + ' A (' + (vbanco > 100 ? vbanco + ' V' : '≥ 125 V') + ' DC)', cant: nInv, a: fb });
        out.iBat = iBat;
      }
      if (tipo === 'offgrid' && !D.usaControlador && +I.icarga && vbanco) {
        var iCarga = r1((out.kwp * 1000) / vbanco);
        if (iCarga > +I.icarga * nInv * 1.05) out.avisos.push('El FV (' + out.kwp + ' kWp) daría ' + iCarga + ' A de carga y el inversor carga hasta ' + +I.icarga * nInv + ' A: habrá recorte.');
      }
      if (tipo === 'offgrid' && D.usaControlador) {
        var C = D.controlador || {};
        var iC = r1((out.kwp * 1000) / vbanco);
        var nC = Math.max(1, Math.round(+C.cant || 1));
        if (+C.icarga && iC > +C.icarga * nC * 1.05) out.errores.push('El controlador entrega ' + C.icarga * nC + ' A y el FV daría ' + iC + ' A a ' + vbanco + ' V: usa un controlador más grande o más controladores.');
        else if (+C.icarga) out.ok.push('Corriente de carga ' + iC + ' A ≤ ' + C.icarga * nC + ' A del controlador.');
        if (C.vbat && C.vbat.length && C.vbat.indexOf(vbanco) < 0) out.errores.push('El controlador no trabaja a ' + vbanco + ' V (admite ' + C.vbat.join('/') + ' V).');
        var cCB = conductor({ ibase: iC * 1.0, iop: iC, v: vbanco, k: 2, largo: 2, dvMax: 1, tAmb: Math.max(30, sitio.tmax), agrup: 2 });
        out.circuitos.push({ nombre: 'Controlador → baterías', i: iC, cond: cCB, largo: 2 });
        out.protecciones.push({ k: 'breakerDC', desc: 'Breaker DC controlador → baterías ' + sig(BREAKER, 1.25 * iC) + ' A', cant: nC, a: sig(BREAKER, 1.25 * iC), v: 250, p: 2 });
      }
    }

    /* ----- Bombeo ----- */
    if (tipo === 'bombeo') {
      var pb = +((D.bomba || {}).w) || 0;
      if (pb) {
        var rel = (out.kwp * 1000) / pb;
        out.relBomba = r2(rel);
        if (rel < 1.2) out.avisos.push('Potencia FV ' + out.kwp + ' kWp es ' + Math.round(rel * 100) + ' % de la bomba: se recomienda al menos 125–140 % para que arranque temprano y bombee más horas.');
        else out.ok.push('Potencia FV = ' + Math.round(rel * 100) + ' % de la bomba (' + pb + ' W).');
      }
      var Cb = D.controlador || {};
      if (+Cb.imax && maxStrings * pc.iscDiseno > +Cb.imax) out.errores.push('La corriente del arreglo (' + r1(maxStrings * pc.iscDiseno) + ' A) supera la entrada del controlador (' + Cb.imax + ' A).');
    }

    /* ----- Salida AC ----- */
    if (tipo !== 'bombeo') {
      var kwInv = +I.kw || 0;
      var fasesInv = +I.fases || 1;
      if (fasesInv === 3 && red.fases !== 3) out.errores.push('El inversor es trifásico y la red seleccionada no.');
      if (fasesInv !== 3 && red.fases === 3) out.avisos.push('Inversor ' + (fasesInv === 2 ? 'bifásico' : 'monofásico') + ' en red trifásica: se conecta entre ' + (fasesInv === 2 ? 'dos fases' : 'fase y neutro') + '; revisa el desbalance.');
      if (fasesInv === 1 && red.vll >= 208 && !I.v120) out.supuestos.push('Inversor monofásico conectado a ' + red.vll + ' V (entre fases).');
      var vConex = fasesInv === 3 ? red.vll : fasesInv === 2 ? red.vll : I.v120 ? red.vln : Math.min(red.vll, 240);
      var kConex = fasesInv === 3 ? Math.sqrt(3) : 2;
      var iac = +I.iacMax || (kwInv ? r1((kwInv * 1000) / (fasesInv === 3 ? Math.sqrt(3) * vConex : vConex)) : 0);
      out.iac = iac;
      if (iac) {
        var brAC = sig(BREAKER, 1.25 * iac);
        var polos = fasesInv === 3 ? 3 : fasesInv === 2 || vConex > 150 ? 2 : 1;
        var cAC = conductor({ ibase: iac, iop: iac, v: vConex, k: kConex, largo: +dist.ac || 10, dvMax: dvAC, tAmb: Math.max(30, sitio.tmax), agrup: polos + 1, ocpd: brAC });
        out.circuitos.push({ nombre: 'Salida AC inversor → tablero' + (nInv > 1 ? ' (cada inversor)' : ''), i: iac, cond: cAC, largo: +dist.ac || 10, v: vConex });
        out.protecciones.push({ k: 'breakerAC', desc: 'Breaker AC ' + polos + 'P ' + brAC + ' A por inversor', cant: nInv, a: brAC, p: polos });
        if (nInv > 1) {
          var brT2 = sig(BREAKER, 1.25 * iac * nInv);
          out.protecciones.push({ k: 'breakerAC', desc: 'Breaker AC totalizador FV ' + polos + 'P ' + brT2 + ' A', cant: 1, a: brT2, p: polos });
          out.tierra = tierraPara(brT2);
        } else out.tierra = tierraPara(brAC);
        var uc = red.vln > 230 ? 385 : 275;
        out.protecciones.push({ k: 'dpsAC', desc: 'DPS AC tipo 2, Uc ' + uc + ' V, 40 kA (' + (polos + 1) + ' polos)', cant: 1, v: uc, p: polos + 1 });
        if (tipo === 'ongrid' || tipo === 'hibrido') {
          // regla del 120 % (705-12) como recordatorio
          out.supuestos.push('Verifica en el tablero que la suma de la protección principal y la del FV no supere el 120 % de la barra (NTC 2050 705-12).');
        }
      }
      var ratio = kwInv ? (out.kwp / (kwInv * nInv)) : 0;
      out.ratio = r2(ratio);
      if (ratio > 1.35 && tipo !== 'offgrid') out.avisos.push('Relación DC/AC ' + r2(ratio) + ': mucho FV para el inversor, habrá recorte en horas pico.');
      else if (ratio && ratio < 0.8 && tipo !== 'offgrid') out.avisos.push('Relación DC/AC ' + r2(ratio) + ': el inversor queda sobredimensionado.');
      else if (ratio && tipo !== 'offgrid') out.ok.push('Relación DC/AC ' + r2(ratio) + '.');
      if (+I.pvMax && out.kwp * 1000 > +I.pvMax * nInv) out.errores.push('El FV (' + out.kwp + ' kWp) supera la potencia FV máxima del inversor (' + (+I.pvMax * nInv) / 1000 + ' kW).');
      if (tipo === 'offgrid' && +D.potPico && kwInv * nInv < +D.potPico * 1.25) out.avisos.push('El inversor (' + kwInv * nInv + ' kW) queda justo para la carga pico (' + D.potPico + ' kW): se recomienda 25 % de margen y revisar arranques de motores.');
    }
    out.protecciones.push({ k: 'varilla', desc: 'Puesta a tierra: varilla cobre-cobre 2,4 m con conductor ' + (out.tierra || '8 AWG'), cant: 1 });
    if (!out.errores.length) out.ok.unshift('Diseño sin errores de tensión ni de corriente.');
    return out;
  }

  /* ---------- Coincidencia con productos de la tienda ---------- */
  function buscarMaterial(mat, req) {
    var c = (mat || []).filter(function (x) {
      if (x.k !== req.k) return false;
      if (req.a && (!x.a || x.a < req.a)) return false;
      if (req.a && x.a > req.a * 1.6 && req.k !== 'portafusible') return false;
      if (req.v && x.v && x.v < req.v) return false;
      if (req.v && !x.v && (req.k === 'breakerDC' || req.k === 'dpsDC' || req.k === 'fusibleDC' || req.k === 'dpsAC')) return false;
      if (req.k === 'dpsAC' && /ethernet|cat5|rj45|coaxial|datos/i.test(x.t)) return false;
      if (req.v && x.v && req.k === 'dpsAC' && x.v > req.v * 1.5) return false;
      if (req.p && x.pol && x.pol < req.p) return false;
      if (req.p && x.pol && x.pol > req.p + 1) return false;
      if (req.mm2 && x.mm2 !== req.mm2) return false;
      if (req.color && x.color && x.color !== req.color) return false;
      if (req.porMetro && x.metros && x.metros > 1) return false;
      return x.p > 0;
    });
    c.sort(function (a, b) {
      var sa = a.st === 'agotado' ? 1 : 0,
        sb = b.st === 'agotado' ? 1 : 0;
      return sa - sb || (a.a || 0) - (b.a || 0) || (a.v || 0) - (b.v || 0) || a.p - b.p;
    });
    return c[0] || null;
  }

  var api = {
    AWG: AWG,
    SOLAR: SOLAR,
    REDES: REDES,
    SITIOS: SITIOS,
    BREAKER: BREAKER,
    panelCalc: panelCalc,
    configurar: configurar,
    conductor: conductor,
    calcular: calcular,
    buscarMaterial: buscarMaterial,
    sig: sig,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.FVMotor = api;
})(typeof window !== 'undefined' ? window : this);
