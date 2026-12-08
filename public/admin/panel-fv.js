/*
 * Panel Reiki: pestaña "Diseño FV".
 * Diseñador de sistemas fotovoltaicos (on-grid, híbrido, off-grid y bombeo) con los equipos de la tienda:
 * strings, protecciones DC/AC, conductores (NTC 2050 / RETIE), unifilar, lista de materiales y PDF.
 * El cálculo está en fv-motor.js; los datos técnicos salen de fv-catalogo.json (generado en el build)
 * y de las correcciones que se guardan desde aquí (op fv-datos).
 */
(function () {
  'use strict';

  var S = function () {
    return window.reikiSeg;
  };
  var M = function () {
    return window.FVMotor;
  };
  var $ = function (id) {
    return document.getElementById(id);
  };
  var st = { cat: null, datos: {}, lista: [], D: null, res: null, vista: 'lista', cargado: false, guardando: false, sucio: false };

  var TIPOS = [
    ['ongrid', 'On-grid', 'Conectado a la red, sin baterías'],
    ['hibrido', 'Híbrido', 'Red + baterías de respaldo'],
    ['offgrid', 'Off-grid', 'Aislado con baterías'],
    ['bombeo', 'Bombeo solar', 'Bomba con controlador FV'],
  ];
  var CAMPOS = {
    panel: [
      ['pmax', 'Pmax', 'W'],
      ['voc', 'Voc', 'V'],
      ['isc', 'Isc', 'A'],
      ['vmp', 'Vmp', 'V'],
      ['imp', 'Imp', 'A'],
      ['bVoc', 'Coef. Voc', '%/°C'],
      ['bP', 'Coef. Pmax', '%/°C'],
      ['fusMax', 'Fusible máx.', 'A'],
    ],
    inversor: [
      ['kw', 'Potencia AC', 'kW'],
      ['vmax', 'V máx. DC', 'V'],
      ['mpMin', 'MPPT mín.', 'V'],
      ['mpMax', 'MPPT máx.', 'V'],
      ['vStart', 'V arranque', 'V'],
      ['nMppt', 'N.º MPPT', ''],
      ['iscMppt', 'Isc máx./MPPT', 'A'],
      ['imppt', 'I útil/MPPT', 'A'],
      ['pvMax', 'FV máx.', 'W'],
      ['iacMax', 'I salida AC', 'A'],
    ],
    inversorBat: [
      ['icarga', 'Carga FV máx.', 'A'],
      ['ibatMax', 'I batería máx.', 'A'],
    ],
    micro: [
      ['kw', 'Potencia AC', 'kW'],
      ['entradas', 'Paneles por micro', ''],
      ['vmax', 'V máx. entrada', 'V'],
      ['iscMppt', 'Isc máx./entrada', 'A'],
      ['iac', 'I salida AC', 'A'],
    ],
    controlador: [
      ['vocMax', 'Voc máx.', 'V'],
      ['mpMin', 'MPPT mín.', 'V'],
      ['mpMax', 'MPPT máx.', 'V'],
      ['icarga', 'Corriente de carga', 'A'],
      ['imax', 'I máx. entrada', 'A'],
      ['vnom', 'V nominal', 'V'],
      ['cant', 'Cantidad', ''],
    ],
    bateria: [
      ['v', 'Tensión módulo', 'V'],
      ['ah', 'Capacidad', 'Ah'],
      ['kwh', 'Energía módulo', 'kWh'],
      ['dod', 'Profundidad de descarga', '0–1'],
      ['vbanco', 'Tensión del banco', 'V'],
      ['cant', 'Cantidad (vacío = automático)', ''],
    ],
  };
  var REQ = {
    panel: ['pmax', 'voc', 'isc'],
    inversor: ['kw', 'vmax', 'mpMin', 'nMppt', 'iscMppt'],
    micro: ['kw', 'entradas'],
    controlador: ['vocMax'],
    bateria: ['kwh'],
  };

  function esc(s) {
    return S().esc(s);
  }
  function cop(n) {
    return S().cop(n);
  }
  function num(v) {
    if (v === '' || v == null) return null;
    var n = Number(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
  }
  function fmt(n, d) {
    if (n == null || n === '' || !isFinite(n)) return '—';
    return Number(n).toLocaleString('es-CO', { maximumFractionDigits: d == null ? 2 : d });
  }

  /* ---------- estilos ---------- */
  function estilos() {
    if ($('fv-css')) return;
    var css =
      '.fv-top{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;justify-content:space-between;margin-bottom:1rem}' +
      '.fv-top h2{margin:0;font-size:1.25rem}.fv-top p{margin:.2rem 0 0;color:var(--muted);font-size:.88rem}' +
      '.fv-lista{display:grid;gap:.7rem;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}' +
      '.fv-card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:.9rem 1rem;display:grid;gap:.35rem}' +
      '.fv-card b{font-size:.98rem}.fv-card small{color:var(--muted)}.fv-card .fv-acc{display:flex;gap:.4rem;margin-top:.3rem}' +
      '.fv-grid{display:grid;grid-template-columns:minmax(320px,430px) 1fr;gap:1rem;align-items:start}' +
      '@media (max-width:980px){.fv-grid{grid-template-columns:1fr}}' +
      '.fv-sec{background:#fff;border:1px solid var(--line);border-radius:14px;padding:.85rem .95rem;margin-bottom:.75rem}' +
      '.fv-sec h3{margin:0 0 .6rem;font-size:.95rem;display:flex;justify-content:space-between;gap:.5rem;align-items:center}' +
      '.fv-sec h3 small{font-weight:600;color:var(--muted);font-size:.75rem}' +
      '.fv-f{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}' +
      '.fv-f.c3{grid-template-columns:repeat(3,minmax(0,1fr))}' +
      '.fv-f label{display:grid;gap:.15rem;font-size:.74rem;font-weight:700;color:var(--muted)}' +
      '.fv-f label.full{grid-column:1/-1}' +
      '.fv-f input,.fv-f select,.fv-sel{width:100%;padding:.45rem .5rem;border:1px solid var(--line);border-radius:8px;font:inherit;font-size:.88rem;color:var(--ink);background:#fff;box-sizing:border-box}' +
      '.fv-f input.falta{border-color:#f59e0b;background:#fffbeb}' +
      '.fv-chk,.fv-f label.fv-chk{display:flex;gap:.45rem;align-items:center;font-size:.84rem;font-weight:600;color:var(--ink);grid-column:1/-1}' +
      '.fv-tipos{display:grid;grid-template-columns:repeat(4,1fr);gap:.4rem}@media (max-width:520px){.fv-tipos{grid-template-columns:repeat(2,1fr)}}' +
      '.fv-tipo{border:1px solid var(--line);border-radius:10px;padding:.5rem;background:#fff;cursor:pointer;text-align:left;font:inherit}' +
      '.fv-tipo b{display:block;font-size:.86rem}.fv-tipo small{color:var(--muted);font-size:.7rem}' +
      '.fv-tipo.on{border-color:var(--brand);background:var(--mint);box-shadow:inset 0 0 0 1px var(--brand)}' +
      '.fv-eq{font-size:.78rem;color:var(--muted);margin:.35rem 0 .5rem;display:flex;flex-wrap:wrap;gap:.35rem .7rem;align-items:center}' +
      '.fv-eq a{color:var(--brand);font-weight:700}.fv-falta{color:#b45309;font-weight:700}' +
      '.fv-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:.55rem;margin-bottom:.75rem}' +
      '.fv-tile{background:#fff;border:1px solid var(--line);border-radius:12px;padding:.6rem .7rem}' +
      '.fv-tile span{display:block;font-size:.7rem;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.03em}' +
      '.fv-tile b{font-size:1.15rem}' +
      '.fv-msgs{display:grid;gap:.35rem;margin-bottom:.75rem}.fv-msg{border-radius:10px;padding:.5rem .7rem;font-size:.85rem;font-weight:600;line-height:1.35}' +
      '.fv-msg.err{background:#fef2f2;color:#991b1b;border:1px solid #fecaca}.fv-msg.warn{background:#fffbeb;color:#92400e;border:1px solid #fde68a}' +
      '.fv-msg.ok{background:#f0fdf4;color:#166534;border:1px solid #bbf7d0}.fv-msg.sup{background:#f8fafc;color:#475569;border:1px solid #e2e8f0}' +
      '.fv-tab{width:100%;border-collapse:collapse;font-size:.83rem}.fv-tab th,.fv-tab td{padding:.4rem .45rem;border-bottom:1px solid #f0e8f4;text-align:left;vertical-align:top}' +
      '.fv-tab th{font-size:.72rem;color:var(--muted);text-transform:uppercase;letter-spacing:.03em}.fv-tab td.n{text-align:right;white-space:nowrap}' +
      '.fv-tab tfoot td{font-weight:800;border-top:2px solid var(--line)}' +
      '.fv-scroll{overflow-x:auto}' +
      '.fv-chkl{list-style:none;margin:0;padding:0;font-size:.76rem}.fv-chkl li.err{color:#b91c1c}.fv-chkl li.warn{color:#b45309}.fv-chkl li.ok{color:#15803d}' +
      '.fv-uni{background:#fff;border:1px solid var(--line);border-radius:12px;padding:.4rem;overflow-x:auto}.fv-uni svg{display:block;min-width:760px;width:100%;height:auto}' +
      '.fv-acciones{display:flex;flex-wrap:wrap;gap:.5rem;margin:.2rem 0 1rem}' +
      '.fv-mini{font-size:.74rem;padding:.3rem .55rem}' +
      '.fv-man{display:grid;grid-template-columns:auto 1fr 1fr;gap:.35rem .5rem;align-items:center;font-size:.8rem}' +
      '#fv-print{display:none}' +
      '@media print{body.fv-imprimiendo>*:not(#fv-print){display:none!important}body.fv-imprimiendo #fv-print{display:block!important}' +
      '#fv-print{font-family:Arial,Helvetica,sans-serif;color:#1f1230;font-size:10.5pt}' +
      '#fv-print h1{font-size:17pt;margin:0;color:#6b2181}#fv-print h2{font-size:12pt;color:#6b2181;border-bottom:2px solid #f6c400;padding-bottom:3px;margin:16px 0 8px;break-after:avoid}' +
      '#fv-print table{width:100%;border-collapse:collapse;font-size:9pt;break-inside:auto}#fv-print th,#fv-print td{border:1px solid #d8cbe0;padding:4px 6px;text-align:left}#fv-print th{background:#f5eef8}' +
      '#fv-print td.n{text-align:right}#fv-print .pp-head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #6b2181;padding-bottom:8px;margin-bottom:10px}' +
      '#fv-print .pp-head img{height:52px}#fv-print .pp-uni svg{width:100%;height:auto}#fv-print .pp-msg{margin:2px 0;font-size:9pt}' +
      '#fv-print .pp-pie{margin-top:18px;font-size:8.5pt;color:#555;border-top:1px solid #ccc;padding-top:6px}#fv-print .pp-firmas{display:flex;gap:40px;margin-top:40px}#fv-print .pp-firmas div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:9pt}' +
      '@page{size:letter;margin:14mm}}';
    var el = document.createElement('style');
    el.id = 'fv-css';
    el.textContent = css;
    document.head.appendChild(el);
  }

  /* ---------- datos ---------- */
  async function cargar() {
    var body = $('fv-body');
    if (!st.cat) {
      body.innerHTML = '<p class="dash-status">Cargando catálogo técnico…</p>';
      try {
        var r = await fetch('/admin/fv-catalogo.json', { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        st.cat = await r.json();
      } catch (e) {
        body.innerHTML = '<p class="dash-status">No se pudo cargar el catálogo técnico (' + esc(e.message) + ').</p>';
        return;
      }
    }
    try {
      var j = await S().api('fv-list');
      st.lista = j.disenos || [];
      st.datos = j.datos || {};
    } catch (e2) {
      st.lista = [];
      st.errLista = e2.message;
    }
    st.cargado = true;
    if (st.vista === 'editor' && st.D) pintarEditor();
    else pintarLista();
  }

  function item(grupo, id) {
    if (!st.cat || !id) return null;
    var lista = st.cat[grupo] || [];
    for (var i = 0; i < lista.length; i++) if (lista[i].id === id) return lista[i];
    return null;
  }
  // datos del producto: catálogo + correcciones guardadas
  function conDatos(grupo, id) {
    var base = item(grupo, id);
    if (!base) return null;
    var o = {};
    for (var k in base) o[k] = base[k];
    var dt = st.datos[id] || {};
    for (var k2 in dt) if (k2.charAt(0) !== '_') o[k2] = dt[k2];
    o._corregido = !!st.datos[id];
    return o;
  }

  function nuevo() {
    return {
      nombre: '',
      cliente: '',
      ciudad: 'Medellín',
      tipo: 'ongrid',
      sitio: { tmin: 10, tmax: 32, hsp: 4.5, techo: true, ganBif: 10 },
      red: '2F-240',
      panel: {},
      nPaneles: 10,
      inversor: { cant: 1 },
      controlador: { cant: 1 },
      bateria: { dod: 0.9 },
      bomba: {},
      distancias: { dc: 20, ac: 15, bat: 3 },
      limites: { dvDC: 2, dvAC: 2 },
      objetivoMes: '',
      consumoDia: '',
      potPico: '',
      autonomia: 1,
      respaldoKwh: '',
      usaControlador: false,
      fusiblesSiempre: false,
      manual: null,
      notas: '',
    };
  }

  /* ---------- lista de diseños ---------- */
  function pintarLista() {
    st.vista = 'lista';
    var body = $('fv-body');
    var tipoN = {};
    TIPOS.forEach(function (t) {
      tipoN[t[0]] = t[1];
    });
    var h =
      '<div class="fv-top"><div><h2>Diseño fotovoltaico</h2><p>Strings, protecciones, conductores (NTC 2050 / RETIE), unifilar, lista de materiales y PDF con los equipos de la tienda.</p></div>' +
      '<button type="button" class="btn btn-primary" data-fv="nuevo"><i class="fas fa-plus"></i> Nuevo diseño</button></div>';
    if (st.errLista) h += '<p class="dash-status">No se pudo leer la lista de diseños: ' + esc(st.errLista) + '</p>';
    if (!st.lista.length) h += '<div class="fv-sec"><p style="margin:0">Todavía no hay diseños guardados. Crea el primero con <b>Nuevo diseño</b>.</p></div>';
    else {
      h += '<div class="fv-lista">';
      st.lista.forEach(function (d) {
        h +=
          '<div class="fv-card"><b>' +
          esc(d.nombre || 'Sin nombre') +
          '</b><small>' +
          esc([d.cliente, d.ciudad].filter(Boolean).join(' · ') || '—') +
          '</small><small>' +
          esc(tipoN[d.tipo] || d.tipo) +
          ' · ' +
          fmt(d.kwp) +
          ' kWp' +
          (d.total ? ' · ' + cop(d.total) : '') +
          '</small><small>Actualizado ' +
          esc(new Date(d.actualizado).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })) +
          (d.por ? ' · ' + esc(d.por) : '') +
          '</small><div class="fv-acc"><button type="button" class="btn btn-secondary fv-mini" data-fv="abrir" data-id="' +
          esc(d.id) +
          '">Abrir</button><button type="button" class="btn btn-ghost fv-mini" data-fv="duplicar" data-id="' +
          esc(d.id) +
          '">Duplicar</button><button type="button" class="btn btn-ghost fv-mini" data-fv="borrar" data-id="' +
          esc(d.id) +
          '">Borrar</button></div></div>';
      });
      h += '</div>';
    }
    body.innerHTML = h;
  }

  async function abrir(id, duplicar) {
    try {
      var j = await S().api('fv-get', { id: id });
      var d = j.diseno;
      if (duplicar) {
        delete d.id;
        d.nombre = (d.nombre || '') + ' (copia)';
      }
      st.D = d;
      st.sucio = !!duplicar;
      pintarEditor();
    } catch (e) {
      alert('No se pudo abrir: ' + e.message);
    }
  }

  /* ---------- editor ---------- */
  function opciones(grupo, filtro, sel) {
    var lista = (st.cat[grupo] || []).filter(filtro || function () {
      return true;
    });
    var h = '<option value="">— Elegir de la tienda —</option>';
    lista.forEach(function (x) {
      var marca = st.datos[x.id] ? ' ✓' : '';
      h += '<option value="' + esc(x.id) + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(x.t) + (x.p ? ' · ' + cop(x.p) : '') + (x.st === 'agotado' ? ' (agotado)' : '') + marca + '</option>';
    });
    h += '<option value="_manual"' + (sel === '_manual' ? ' selected' : '') + '>Otro equipo (datos a mano)</option>';
    return h;
  }

  function campo(grupo, def, obj, req) {
    var k = def[0];
    var v = obj[k];
    var falta = req && req.indexOf(k) >= 0 && (v == null || v === '');
    return (
      '<label>' +
      esc(def[1]) +
      (def[2] ? ' (' + esc(def[2]) + ')' : '') +
      '<input type="number" step="any" inputmode="decimal" data-g="' +
      grupo +
      '" data-k="' +
      k +
      '" value="' +
      (v == null ? '' : esc(v)) +
      '"' +
      (falta ? ' class="falta"' : '') +
      '></label>'
    );
  }

  function bloqueEquipo(grupo, titulo, catGrupo, filtro, defs, req) {
    var D = st.D;
    var obj = D[grupo] || (D[grupo] = {});
    var h = '<div class="fv-sec"><h3>' + esc(titulo) + (obj.id && obj.id !== '_manual' ? '<small>' + (obj._corregido ? 'datos corregidos ✓' : '') + '</small>' : '') + '</h3>';
    h += '<select class="fv-sel" data-pick="' + grupo + '" data-cat="' + catGrupo + '">' + opciones(catGrupo, filtro, obj.id) + '</select>';
    if (obj.id) {
      var faltan = (req || []).filter(function (k) {
        return obj[k] == null || obj[k] === '';
      });
      h += '<div class="fv-eq">';
      if (obj.id !== '_manual') {
        if (obj.p) h += '<span>' + cop(obj.p) + '</span>';
        if (obj.ficha) h += '<a href="' + esc(obj.ficha) + '" target="_blank" rel="noopener">Ver ficha técnica</a>';
        h += '<a href="/tienda/' + esc(obj.id) + '" target="_blank" rel="noopener">Ver en la tienda</a>';
        if (obj.serie) h += '<span class="fv-falta">Valores típicos de la serie: verifica con la ficha</span>';
      }
      if (faltan.length) h += '<span class="fv-falta">Faltan datos: completa los campos en amarillo con la ficha</span>';
      h += '</div><div class="fv-f">';
      defs.forEach(function (d) {
        h += campo(grupo, d, obj, req);
      });
      if (grupo === 'panel') h += '<label class="fv-chk"><input type="checkbox" data-g="panel" data-k="bifacial"' + (obj.bifacial ? ' checked' : '') + '> Panel bifacial</label>';
      if (grupo === 'inversor' && obj.tipo !== 'micro')
        h +=
          '<label>Fases de salida<select data-g="inversor" data-k="fases"><option value="1"' +
          (+obj.fases === 1 ? ' selected' : '') +
          '>Monofásico</option><option value="2"' +
          (+obj.fases === 2 ? ' selected' : '') +
          '>Bifásico / split-phase</option><option value="3"' +
          (+obj.fases === 3 ? ' selected' : '') +
          '>Trifásico</option></select></label>';
      if (grupo === 'inversor' && (D.tipo === 'hibrido' || D.tipo === 'offgrid'))
        h += '<label>Batería del inversor<select data-g="inversor" data-k="vbat"><option value="">—</option>' + ['12', '24', '48', 'HV'].map(function (v) {
          return '<option value="' + v + '"' + (String(obj.vbat) === v ? ' selected' : '') + '>' + (v === 'HV' ? 'Alto voltaje (HV)' : v + ' V') + '</option>';
        }).join('') + '</select></label>';
      if (grupo === 'inversor' && obj.tipo === 'micro') h += '<label>Breaker por ramal AC (A)<input type="number" step="1" data-r="ramalA" value="' + esc(D.ramalA || 32) + '"></label>';
      if (grupo === 'inversor' && obj.tipo !== 'micro') h += '<label>Cantidad<input type="number" min="1" step="1" data-g="inversor" data-k="cant" value="' + esc(obj.cant || 1) + '"></label>';
      if (grupo === 'controlador') h += '<label class="full">Tensiones de batería (ej. 12/24/48)<input type="text" data-g="controlador" data-k="vbatTxt" value="' + esc(obj.vbatTxt != null ? obj.vbatTxt : Array.isArray(obj.vbat) ? obj.vbat.join('/') : obj.vbat || '') + '"></label>';
      h += '</div>';
      if (obj.id !== '_manual') h += '<div style="margin-top:.5rem"><button type="button" class="btn btn-ghost fv-mini" data-fv="guardar-datos" data-g="' + grupo + '">Guardar estos datos para próximos diseños</button></div>';
    }
    return h + '</div>';
  }

  function filtroInv() {
    var t = st.D.tipo;
    return function (x) {
      if (t === 'ongrid') return x.tipo === 'ongrid' || x.tipo === 'micro';
      if (t === 'hibrido') return x.tipo === 'hibrido';
      if (t === 'offgrid') return x.tipo === 'offgrid' || x.tipo === 'bateria' || x.tipo === 'hibrido';
      return false;
    };
  }

  function pintarEditor() {
    st.vista = 'editor';
    var D = st.D;
    var sitios = M().SITIOS;
    var redes = M().REDES;
    var h =
      '<div class="fv-top"><div><h2>' +
      esc(D.nombre || 'Nuevo diseño') +
      '</h2><p>' +
      (D.id ? 'Guardado · ' + esc(new Date(D.actualizado || Date.now()).toLocaleString('es-CO')) : 'Sin guardar') +
      '</p></div><div class="fv-acciones"><button type="button" class="btn btn-ghost" data-fv="volver"><i class="fas fa-arrow-left"></i> Diseños</button>' +
      '<button type="button" class="btn btn-secondary" data-fv="imprimir"><i class="fas fa-file-pdf"></i> PDF</button>' +
      '<button type="button" class="btn btn-primary" data-fv="guardar"><i class="fas fa-save"></i> Guardar</button></div></div>';
    h += '<div class="fv-grid"><div id="fv-form">';

    // proyecto
    h += '<div class="fv-sec"><h3>Proyecto</h3><div class="fv-f">';
    h += '<label class="full">Nombre del diseño<input type="text" data-r="nombre" value="' + esc(D.nombre) + '" placeholder="Ej. Casa Pérez 6 kWp"></label>';
    h += '<label>Cliente<input type="text" data-r="cliente" value="' + esc(D.cliente) + '"></label>';
    h += '<label>Ciudad<select data-r="ciudad">' + Object.keys(sitios).map(function (c) {
      return '<option' + (c === D.ciudad ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('') + '<option value="Otra"' + (Object.keys(sitios).indexOf(D.ciudad) < 0 ? ' selected' : '') + '>Otra</option></select></label>';
    h += '</div><div class="fv-tipos" style="margin-top:.6rem">';
    TIPOS.forEach(function (t) {
      h += '<button type="button" class="fv-tipo' + (D.tipo === t[0] ? ' on' : '') + '" data-fv="tipo" data-t="' + t[0] + '"><b>' + t[1] + '</b><small>' + t[2] + '</small></button>';
    });
    h += '</div></div>';

    // sitio
    h += '<div class="fv-sec"><h3>Sitio <small>temperaturas de diseño</small></h3><div class="fv-f c3">';
    h += '<label>T. mínima (°C)<input type="number" step="any" data-s="tmin" value="' + esc(D.sitio.tmin) + '"></label>';
    h += '<label>T. máxima (°C)<input type="number" step="any" data-s="tmax" value="' + esc(D.sitio.tmax) + '"></label>';
    h += '<label>Horas sol pico<input type="number" step="any" data-s="hsp" value="' + esc(D.sitio.hsp) + '"></label>';
    h += '<label class="fv-chk"><input type="checkbox" data-s="techo"' + (D.sitio.techo ? ' checked' : '') + '> Cable DC en tubo expuesto al sol sobre la cubierta (+22 °C)</label>';
    h += '<label>Ganancia bifacial (%)<input type="number" step="any" data-s="ganBif" value="' + esc(D.sitio.ganBif) + '"></label>';
    h += '</div></div>';

    // necesidad
    h += '<div class="fv-sec"><h3>Necesidad del cliente</h3><div class="fv-f">';
    if (D.tipo === 'ongrid' || D.tipo === 'hibrido') h += '<label>Consumo a cubrir (kWh/mes)<input type="number" step="any" data-r="objetivoMes" value="' + esc(D.objetivoMes) + '"></label>';
    if (D.tipo === 'hibrido') h += '<label>Energía de respaldo (kWh)<input type="number" step="any" data-r="respaldoKwh" value="' + esc(D.respaldoKwh) + '"></label>';
    if (D.tipo === 'offgrid') {
      h += '<label>Consumo diario (kWh/día)<input type="number" step="any" data-r="consumoDia" value="' + esc(D.consumoDia) + '"></label>';
      h += '<label>Potencia pico simultánea (kW)<input type="number" step="any" data-r="potPico" value="' + esc(D.potPico) + '"></label>';
      h += '<label>Días de autonomía<input type="number" step="any" data-r="autonomia" value="' + esc(D.autonomia) + '"></label>';
      h += '<label class="fv-chk"><input type="checkbox" data-r="usaControlador"' + (D.usaControlador ? ' checked' : '') + '> Controlador de carga separado (el inversor no trae MPPT)</label>';
    }
    if (D.tipo === 'bombeo') {
      h += '<label class="full">Bomba de la tienda<select class="fv-sel" data-pick="bomba" data-cat="bombas">' + opciones('bombas', null, D.bomba.id) + '</select></label>';
      h += '<label>Potencia de la bomba (W)<input type="number" step="any" data-g="bomba" data-k="w" value="' + esc(D.bomba.w || '') + '"></label>';
    }
    h += '<label>Número de paneles<input type="number" min="1" step="1" data-r="nPaneles" value="' + esc(D.nPaneles) + '"></label>';
    h += '<div class="full" style="grid-column:1/-1"><button type="button" class="btn btn-ghost fv-mini" data-fv="sugerir">Sugerir número de paneles</button> <span id="fv-sug" style="font-size:.8rem;color:var(--muted)"></span></div>';
    h += '</div></div>';

    // equipos
    h += bloqueEquipo('panel', 'Panel solar', 'paneles', null, CAMPOS.panel, REQ.panel);
    if (D.tipo !== 'bombeo') {
      var esMicro = D.inversor && D.inversor.tipo === 'micro';
      var defsInv = esMicro ? CAMPOS.micro : D.tipo === 'ongrid' ? CAMPOS.inversor : CAMPOS.inversor.concat(CAMPOS.inversorBat);
      if (D.tipo === 'offgrid' && D.usaControlador)
        defsInv = [['kw', 'Potencia AC', 'kW'], ['iacMax', 'I salida AC', 'A'], ['ibatMax', 'I batería máx.', 'A']];
      if (esMicro) D.ramalA = D.ramalA || 32;
      h += bloqueEquipo('inversor', esMicro ? 'Microinversor' : 'Inversor', 'inversores', filtroInv(), defsInv, esMicro ? REQ.micro : D.tipo === 'offgrid' && D.usaControlador ? ['kw'] : REQ.inversor);
    }
    if (D.tipo === 'bombeo' || (D.tipo === 'offgrid' && D.usaControlador))
      h += bloqueEquipo('controlador', D.tipo === 'bombeo' ? 'Controlador de la bomba' : 'Controlador de carga', 'controladores', null, CAMPOS.controlador, REQ.controlador);
    if (D.tipo === 'hibrido' || D.tipo === 'offgrid') h += bloqueEquipo('bateria', 'Baterías', 'baterias', null, CAMPOS.bateria, REQ.bateria);

    // red y distancias
    h += '<div class="fv-sec"><h3>Red y distancias</h3><div class="fv-f">';
    if (D.tipo !== 'bombeo')
      h += '<label class="full">Red del cliente<select data-r="red">' + Object.keys(redes).map(function (k) {
        return '<option value="' + k + '"' + (k === D.red ? ' selected' : '') + '>' + esc(redes[k].nombre) + '</option>';
      }).join('') + '</select></label>';
    h += '<label>Paneles → caja DC (m)<input type="number" step="any" data-d="dc" value="' + esc(D.distancias.dc) + '"></label>';
    if (D.tipo !== 'bombeo') h += '<label>Inversor → tablero (m)<input type="number" step="any" data-d="ac" value="' + esc(D.distancias.ac) + '"></label>';
    if (D.tipo === 'hibrido' || D.tipo === 'offgrid') h += '<label>Baterías → inversor (m)<input type="number" step="any" data-d="bat" value="' + esc(D.distancias.bat) + '"></label>';
    h += '<label>Caída máx. DC (%)<input type="number" step="any" data-l="dvDC" value="' + esc(D.limites.dvDC) + '"></label>';
    if (D.tipo !== 'bombeo') h += '<label>Caída máx. AC (%)<input type="number" step="any" data-l="dvAC" value="' + esc(D.limites.dvAC) + '"></label>';
    h += '<label class="fv-chk"><input type="checkbox" data-r="fusiblesSiempre"' + (D.fusiblesSiempre ? ' checked' : '') + '> Fusibles en todos los strings (aunque haya 1 o 2 en paralelo)</label>';
    h += '</div></div>';

    // configuración manual
    h += '<div class="fv-sec"><h3>Configuración de strings <small>' + (D.manual ? 'manual' : 'automática') + '</small></h3>';
    h += '<label class="fv-chk"><input type="checkbox" data-fv="manual"' + (D.manual ? ' checked' : '') + '> Definir los strings a mano</label>';
    if (D.manual) {
      h += '<div class="fv-man" style="margin-top:.5rem"><b>MPPT</b><b>Paneles en serie</b><b>Strings en paralelo</b>';
      D.manual.forEach(function (m, j) {
        h += '<span>' + (j + 1) + '</span><input type="number" min="0" step="1" data-m="' + j + '" data-mk="s" value="' + esc(m.s) + '"><input type="number" min="0" step="1" data-m="' + j + '" data-mk="p" value="' + esc(m.p) + '">';
      });
      h += '</div>';
    }
    h += '</div>';
    h += '<div class="fv-sec"><h3>Notas del diseño</h3><textarea data-r="notas" rows="3" style="width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:8px;padding:.5rem;font:inherit">' + esc(D.notas || '') + '</textarea></div>';
    h += '</div><div id="fv-res"></div></div>';
    $('fv-body').innerHTML = h;
    recalcular();
  }

  /* ---------- cálculo y resultados ---------- */
  function entradaMotor() {
    var D = st.D;
    var I = D.inversor || {};
    var C = D.controlador || {};
    var c = {};
    for (var k in C) c[k] = C[k];
    if (typeof c.vbatTxt === 'string' && c.vbatTxt) c.vbat = c.vbatTxt.split(/[\/,\s]+/).map(Number).filter(Boolean);
    var B = D.bateria || {};
    return {
      tipo: D.tipo,
      red: D.red,
      sitio: D.sitio,
      panel: D.panel,
      nPaneles: D.nPaneles,
      inversor: I,
      controlador: c,
      bateria: B,
      bomba: D.bomba,
      distancias: D.distancias,
      limites: D.limites,
      consumoDia: D.consumoDia,
      potPico: D.potPico,
      autonomia: D.autonomia,
      respaldoKwh: D.respaldoKwh,
      usaControlador: D.usaControlador,
      fusiblesSiempre: D.fusiblesSiempre,
      manual: D.manual,
      ramalA: D.ramalA,
    };
  }

  function armarBom(D, R) {
    var mat = st.cat.materiales;
    var L = [];
    function linea(grupo, desc, cant, unidad, prod) {
      if (!cant) return;
      L.push({ grupo: grupo, desc: desc, cant: cant, unidad: unidad || 'und', prod: prod || null, unit: prod ? prod.p : 0, total: prod ? prod.p * cant : 0 });
    }
    var P = D.panel || {};
    linea('Equipos', P.t || 'Panel solar ' + (P.pmax || '') + ' W', R.n, 'und', P.id && P.id !== '_manual' ? P : null);
    var I = D.inversor || {};
    if (D.tipo !== 'bombeo' && I.id) {
      var cantInv = R.micro ? R.micro.cantidad : Math.max(1, +I.cant || 1);
      linea('Equipos', I.t || 'Inversor', cantInv, 'und', I.id !== '_manual' ? I : null);
    }
    var C = D.controlador || {};
    if ((D.tipo === 'bombeo' || (D.tipo === 'offgrid' && D.usaControlador)) && C.id) linea('Equipos', C.t || 'Controlador', Math.max(1, +C.cant || 1), 'und', C.id !== '_manual' ? C : null);
    if (D.tipo === 'bombeo' && D.bomba && D.bomba.id) linea('Equipos', D.bomba.t, 1, 'und', item('bombas', D.bomba.id));
    if (R.bateria && R.bateria.n && D.bateria.id) linea('Equipos', D.bateria.t || 'Batería', R.bateria.n, 'und', D.bateria.id !== '_manual' ? D.bateria : null);
    (R.protecciones || []).forEach(function (p) {
      var prod = M().buscarMaterial(mat, p);
      linea('Protecciones', prod ? prod.t : p.desc, p.cant, 'und', prod);
      if (prod) L[L.length - 1].req = p.desc;
    });
    // cable solar
    var cStr = (R.circuitos || []).filter(function (c) {
      return /String FV/.test(c.nombre);
    })[0];
    var nStr = ((R.config && R.config.mppts) || []).reduce(function (t, m) {
      return t + m.p;
    }, 0);
    if (cStr && cStr.cond && cStr.cond.mm2 && nStr) {
      var mts = Math.ceil(nStr * (+cStr.largo || 0) * 1.1);
      ['rojo', 'negro'].forEach(function (col) {
        var prod = M().buscarMaterial(mat, { k: 'cableSolar', mm2: cStr.cond.mm2, color: col, porMetro: true });
        linea('Cableado', prod ? prod.t : 'Cable solar ' + cStr.cond.mm2 + ' mm² ' + col, mts, 'm', prod);
      });
      var mc4 = M().buscarMaterial(mat, { k: 'mc4' });
      linea('Cableado', mc4 ? mc4.t + ' (pares)' : 'Conectores MC4 (pares)', nStr * 2, 'par', mc4);
    }
    (R.circuitos || []).forEach(function (c) {
      if (/String FV/.test(c.nombre) || !c.cond || !c.cond.nombre) return;
      var hilos = /bater|Controlador/i.test(c.nombre) ? 2 : R.red ? R.red.polos + 1 : 3;
      linea('Cableado', 'Cable ' + c.cond.nombre + ' THHN/THWN-2 (' + c.nombre + ') · ' + hilos + ' conductores', Math.ceil((+c.largo || 0) * hilos * 1.1), 'm', null);
    });
    if (R.tierraDC) linea('Cableado', 'Cable de tierra ' + R.tierraDC + ' verde (estructura y equipos DC)', Math.ceil((+(D.distancias || {}).dc || 0) * 1.1), 'm', null);
    // caja DC
    var modulos = nStr * (D.fusiblesSiempre || ((R.config && R.config.mppts) || []).some(function (m) {
      return m.p >= 3;
    }) ? 2 : 0) + ((R.config && R.config.mppts) || []).length * 2 + 2;
    var cajas = mat.filter(function (x) {
      return x.k === 'caja' && /IP65/i.test(x.t) && /(\d+)P/.test(x.t);
    }).map(function (x) {
      return { x: x, p: +x.t.match(/(\d+)P/)[1] };
    }).filter(function (o) {
      return o.p >= modulos;
    }).sort(function (a, b) {
      return a.p - b.p;
    });
    if (nStr) linea('Protecciones', cajas[0] ? cajas[0].x.t : 'Caja/tablero DC IP65 para ' + modulos + ' módulos', 1, 'und', cajas[0] ? cajas[0].x : null);
    var total = L.reduce(function (t, l) {
      return t + l.total;
    }, 0);
    var sinPrecio = L.filter(function (l) {
      return !l.prod;
    }).length;
    return { lineas: L, total: total, sinPrecio: sinPrecio };
  }

  function recalcular() {
    var R = M().calcular(entradaMotor());
    st.res = R;
    st.bom = st.cat ? armarBom(st.D, R) : null;
    pintarResultados();
  }

  function msgs(R) {
    var h = '';
    R.errores.forEach(function (x) {
      h += '<div class="fv-msg err">✖ ' + esc(x) + '</div>';
    });
    R.avisos.forEach(function (x) {
      h += '<div class="fv-msg warn">⚠ ' + esc(x) + '</div>';
    });
    R.ok.forEach(function (x) {
      h += '<div class="fv-msg ok">✔ ' + esc(x) + '</div>';
    });
    R.supuestos.forEach(function (x) {
      h += '<div class="fv-msg sup">ℹ ' + esc(x) + '</div>';
    });
    return h;
  }

  function tablaMppt(R) {
    if (!R.config || !R.config.mppts || !R.config.mppts.length) return '';
    var nInv = Math.max(1, +st.D.inversor.cant || 1);
    var h = '<div class="fv-scroll"><table class="fv-tab"><thead><tr>' + (nInv > 1 ? '<th>Inv.</th>' : '') + '<th>MPPT</th><th>Serie × paral.</th><th class="n">kWp</th><th class="n">Voc frío</th><th class="n">Vmp calor</th><th class="n">Isc</th><th>Verificación</th></tr></thead><tbody>';
    R.config.mppts.forEach(function (m) {
      h +=
        '<tr>' +
        (nInv > 1 ? '<td>' + (m.inv + 1) + '</td>' : '') +
        '<td>' +
        (m.j + 1) +
        '</td><td>' +
        m.s +
        ' × ' +
        m.p +
        '</td><td class="n">' +
        fmt(m.kw) +
        '</td><td class="n">' +
        fmt(m.voc, 1) +
        ' V</td><td class="n">' +
        fmt(m.vmpH, 1) +
        ' V</td><td class="n">' +
        fmt(m.isc, 1) +
        ' A</td><td><ul class="fv-chkl">' +
        m.chk.map(function (c) {
          return '<li class="' + c[0] + '">' + esc(c[1]) + '</li>';
        }).join('') +
        '</ul></td></tr>';
    });
    h += '</tbody></table></div>';
    var p = R.panel;
    h += '<p style="font-size:.76rem;color:var(--muted);margin:.5rem 0 0">Por panel: Voc ' + fmt(p.voc) + ' V → ' + fmt(p.vocFrio) + ' V a ' + fmt(st.D.sitio.tmin) + ' °C · Vmp ' + fmt(p.vmp) + ' V → ' + fmt(p.vmpCaliente) + ' V con celda a ' + fmt(p.tCeldaMax) + ' °C · Isc de diseño ' + fmt(p.iscDiseno) + ' A' + (p.bif ? ' (incluye ' + p.bif + ' % bifacial)' : '') + '. Rango de strings válido: ' + (R.config.sMin || '—') + ' a ' + (R.config.sMax || '—') + ' paneles; hasta ' + (R.config.pMax || '—') + ' strings por MPPT.</p>';
    return h;
  }

  function tablaCond(R) {
    if (!R.circuitos.length) return '';
    var h = '<div class="fv-scroll"><table class="fv-tab"><thead><tr><th>Circuito</th><th class="n">I diseño</th><th class="n">Largo</th><th>Conductor</th><th class="n">Capacidad corregida</th><th class="n">Caída</th></tr></thead><tbody>';
    R.circuitos.forEach(function (c) {
      var cd = c.cond || {};
      h +=
        '<tr><td>' +
        esc(c.nombre) +
        '</td><td class="n">' +
        fmt(c.i, 1) +
        ' A</td><td class="n">' +
        fmt(c.largo, 0) +
        ' m</td><td>' +
        (cd.error ? '<span style="color:#b91c1c">' + esc(cd.error) + '</span>' : '<b>' + esc(cd.nombre) + '</b>' + (cd.motivo ? '<br><small style="color:var(--muted)">' + esc(cd.motivo) + '</small>' : '')) +
        '</td><td class="n">' +
        (cd.aCorr != null ? fmt(cd.aCorr, 1) + ' A' : '—') +
        '</td><td class="n">' +
        (cd.dv != null ? fmt(cd.dv, 2) + ' %' : '—') +
        '</td></tr>';
    });
    h += '</tbody></table></div>';
    h += '<p style="font-size:.76rem;color:var(--muted);margin:.5rem 0 0">Conductores de cobre, tabla 310-16 de la NTC 2050: capacidad a 75 °C ≥ 1,25 × I y capacidad a 90 °C corregida por temperatura (' + fmt(st.D.sitio.tmax + (st.D.sitio.techo ? 22 : 0), 0) + ' °C en cubierta) y agrupamiento ≥ I. Tierra de equipos: ' + esc(R.tierra || R.tierraDC || '—') + (R.tierraDC && R.tierra ? ' (AC) · ' + esc(R.tierraDC) + ' (DC)' : '') + '.</p>';
    return h;
  }

  function tablaBom(B, imprimir) {
    if (!B || !B.lineas.length) return '';
    var h = '<div class="fv-scroll"><table class="fv-tab"><thead><tr><th>Grupo</th><th>Descripción</th><th class="n">Cant.</th>' + (imprimir ? '' : '<th class="n">Unitario</th>') + '<th class="n">Total</th></tr></thead><tbody>';
    B.lineas.forEach(function (l) {
      h +=
        '<tr><td>' +
        esc(l.grupo) +
        '</td><td>' +
        (l.prod && !imprimir ? '<a href="/tienda/' + esc(l.prod.id) + '" target="_blank" rel="noopener">' + esc(l.desc) + '</a>' : esc(l.desc)) +
        (l.req && !imprimir ? '<br><small style="color:var(--muted)">' + esc(l.req) + '</small>' : '') +
        '</td><td class="n">' +
        fmt(l.cant, 0) +
        ' ' +
        esc(l.unidad) +
        '</td>' +
        (imprimir ? '' : '<td class="n">' + (l.prod ? cop(l.unit) : '—') + '</td>') +
        '<td class="n">' +
        (l.prod ? cop(l.total) : 'Por cotizar') +
        '</td></tr>';
    });
    h += '</tbody><tfoot><tr><td colspan="' + (imprimir ? 3 : 4) + '">Total a precios de la tienda' + (B.sinPrecio ? ' (sin ' + B.sinPrecio + ' ítem(s) por cotizar)' : '') + '</td><td class="n">' + cop(B.total) + '</td></tr></tfoot></table></div>';
    return h;
  }

  function pintarResultados() {
    var R = st.res;
    var D = st.D;
    var el = $('fv-res');
    if (!el) return;
    var h = '<div class="fv-tiles">';
    h += '<div class="fv-tile"><span>Potencia FV</span><b>' + fmt(R.kwp) + ' kWp</b></div>';
    h += '<div class="fv-tile"><span>Paneles</span><b>' + fmt(R.n, 0) + '</b></div>';
    if (D.tipo !== 'bombeo') h += '<div class="fv-tile"><span>Energía aprox.</span><b>' + fmt(R.energiaMes, 0) + ' kWh/mes</b></div>';
    if (R.ratio) h += '<div class="fv-tile"><span>DC / AC</span><b>' + fmt(R.ratio) + '</b></div>';
    if (R.bateria) h += '<div class="fv-tile"><span>Banco</span><b>' + fmt(R.bateria.n, 0) + ' × · ' + fmt(R.bateria.kwh) + ' kWh</b></div>';
    if (R.relBomba) h += '<div class="fv-tile"><span>FV / bomba</span><b>' + fmt(R.relBomba * 100, 0) + ' %</b></div>';
    h += '<div class="fv-tile"><span>Estado</span><b style="color:' + (R.errores.length ? '#b91c1c' : R.avisos.length ? '#b45309' : '#15803d') + '">' + (R.errores.length ? R.errores.length + ' error(es)' : R.avisos.length ? 'Con avisos' : 'Correcto') + '</b></div>';
    h += '</div><div class="fv-msgs">' + msgs(R) + '</div>';
    if (R.micro)
      h += '<div class="fv-sec"><h3>Microinversores</h3><p style="margin:0;font-size:.88rem">' + R.micro.cantidad + ' microinversores de ' + R.micro.entradas + ' panel(es) cada uno · ' + R.micro.ramales + ' ramal(es) AC de hasta ' + R.micro.porRamal + ' micros · corriente total ' + fmt(R.iac, 1) + ' A.</p></div>';
    var tm = tablaMppt(R);
    if (tm) h += '<div class="fv-sec"><h3>Strings por MPPT</h3>' + tm + '</div>';
    var tc = tablaCond(R);
    if (tc) h += '<div class="fv-sec"><h3>Conductores</h3>' + tc + '</div>';
    h += '<div class="fv-sec"><h3>Diagrama unifilar</h3><div class="fv-uni">' + unifilar(D, R) + '</div></div>';
    if (st.bom) h += '<div class="fv-sec"><h3>Lista de materiales <small>precios de la tienda</small></h3>' + tablaBom(st.bom) + '</div>';
    el.innerHTML = h;
  }

  /* ---------- unifilar (SVG) ---------- */
  function unifilar(D, R) {
    var W = 1100,
      Hh = 300;
    var tieneBat = D.tipo === 'hibrido' || D.tipo === 'offgrid';
    if (tieneBat) Hh = 470;
    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + Hh + '" font-family="Arial, Helvetica, sans-serif" font-size="12">';
    s += '<rect x="0" y="0" width="' + W + '" height="' + Hh + '" fill="#fff"/>';
    var Y = 150;
    function caja(x, y, w, h, titulo, lineas, color) {
      var o = '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="8" fill="' + (color || '#faf7fc') + '" stroke="#6b2181" stroke-width="1.6"/>';
      o += '<text x="' + (x + w / 2) + '" y="' + (y + 18) + '" text-anchor="middle" font-weight="700" fill="#4a1a5c">' + esc(titulo) + '</text>';
      var maxc = Math.floor((w - 16) / 5.9);
      (lineas || []).forEach(function (l, i) {
        l = String(l || '');
        if (l.length > maxc) l = l.slice(0, maxc - 1) + '…';
        o += '<text x="' + (x + 10) + '" y="' + (y + 38 + i * 16) + '" fill="#1f1230" font-size="11">' + esc(l) + '</text>';
      });
      return o;
    }
    function linea(x1, y1, x2, y2, label, color) {
      var o = '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + (color || '#1f1230') + '" stroke-width="2.2"/>';
      if (label) {
        var mx = (x1 + x2) / 2,
          my = (y1 + y2) / 2;
        var lw = Math.max(40, label.length * 6.4 + 10);
        o += '<rect x="' + (mx - lw / 2) + '" y="' + (my - 25) + '" width="' + lw + '" height="18" rx="4" fill="#fff"/><text x="' + mx + '" y="' + (my - 12) + '" text-anchor="middle" font-size="10.5" fill="#6b2181" font-weight="700">' + esc(label) + '</text>';
      }
      return o;
    }
    function tierra(x, y) {
      return '<line x1="' + x + '" y1="' + y + '" x2="' + x + '" y2="' + (y + 18) + '" stroke="#15803d" stroke-width="2"/><line x1="' + (x - 12) + '" y1="' + (y + 18) + '" x2="' + (x + 12) + '" y2="' + (y + 18) + '" stroke="#15803d" stroke-width="2"/><line x1="' + (x - 8) + '" y1="' + (y + 23) + '" x2="' + (x + 8) + '" y2="' + (y + 23) + '" stroke="#15803d" stroke-width="2"/><line x1="' + (x - 4) + '" y1="' + (y + 28) + '" x2="' + (x + 4) + '" y2="' + (y + 28) + '" stroke="#15803d" stroke-width="2"/>';
    }
    function prot(k) {
      return (R.protecciones || []).filter(function (p) {
        return p.k === k;
      });
    }
    function cond(re) {
      var c = (R.circuitos || []).filter(function (x) {
        return re.test(x.nombre);
      })[0];
      return c && c.cond && c.cond.nombre ? c.cond.nombre.replace(/ \(≈.*\)/, '') : '';
    }
    var cfg = (R.config && R.config.mppts) || [];
    var resumen = cfg.length
      ? cfg.slice(0, 4).map(function (m) {
          return 'MPPT' + (m.j + 1) + ': ' + m.s + ' × ' + m.p;
        })
      : R.micro
        ? [R.micro.cantidad + ' micros × ' + R.micro.entradas + ' pan.']
        : [];
    if (cfg.length > 4) resumen.push('… y ' + (cfg.length - 4) + ' MPPT más');
    // arreglo FV
    var x0 = 20;
    s += '<g>';
    for (var i = 0; i < 3; i++) {
      s += '<rect x="' + (x0 + 20 + i * 34) + '" y="' + (Y - 120) + '" width="30" height="46" fill="#1e3a8a" stroke="#0f172a"/><line x1="' + (x0 + 20 + i * 34) + '" y1="' + (Y - 97) + '" x2="' + (x0 + 50 + i * 34) + '" y2="' + (Y - 97) + '" stroke="#93c5fd"/>';
    }
    s += '</g>';
    s += caja(x0, Y - 60, 150, 40 + Math.max(2, resumen.length + 1) * 16, 'Arreglo FV', [R.n + ' × ' + ((D.panel || {}).pmax || '') + ' W = ' + fmt(R.kwp) + ' kWp'].concat(resumen), '#eff6ff');
    var xa = x0 + 150;
    if (R.micro) {
      var xm = 330;
      s += linea(xa, Y, xm, Y, 'AC ' + cond(/Ramal/));
      s += caja(xm, Y - 60, 200, 110, 'Tablero AC FV', prot('breakerAC').map(function (p) {
        return p.cant + ' × ' + p.desc.replace('Breaker AC ', 'Breaker ');
      }).concat(['DPS AC tipo 2']));
      s += tierra(xm + 100, Y + 50);
      s += linea(xm + 200, Y, 760, Y, '');
      s += caja(760, Y - 45, 170, 90, 'Red / tablero', [(R.red || {}).nombre || '', 'Medidor bidireccional']);
      return s + '</svg>';
    }
    // caja DC
    var xd = 260;
    s += linea(xa, Y, xd, Y, cond(/String FV/));
    var dcl = [];
    var fu = prot('fusibleDC')[0];
    if (fu) dcl.push(fu.cant + ' × fusible gPV ' + fu.a + ' A');
    var bd = prot('breakerDC')[0];
    if (bd) dcl.push(bd.cant + ' × breaker DC ' + bd.a + ' A / ' + bd.v + ' V');
    var dp = prot('dpsDC')[0];
    if (dp) dcl.push(dp.cant + ' × DPS DC ' + dp.v + ' V');
    s += caja(xd, Y - 60, 200, 40 + Math.max(3, dcl.length + 1) * 16, 'Caja de protección DC', dcl);
    s += tierra(xd + 100, Y - 60 + 40 + Math.max(3, dcl.length + 1) * 16);
    var xi = 540;
    var I = D.inversor || {};
    if (D.tipo === 'bombeo') {
      s += linea(xd + 200, Y, xi, Y, '');
      var C = D.controlador || {};
      s += caja(xi, Y - 50, 200, 100, 'Controlador de bomba', [C.t ? C.t.slice(0, 30) : 'Controlador', 'MPPT ' + (C.mpMin || '?') + '–' + (C.mpMax || C.vocMax || '?') + ' V', 'Voc máx. ' + (C.vocMax || '?') + ' V']);
      s += linea(xi + 200, Y, 830, Y, 'Cable de la bomba');
      s += '<circle cx="890" cy="' + Y + '" r="46" fill="#ecfeff" stroke="#0e7490" stroke-width="2"/><text x="890" y="' + (Y - 4) + '" text-anchor="middle" font-weight="700" fill="#0e7490">Bomba</text><text x="890" y="' + (Y + 13) + '" text-anchor="middle" font-size="11">' + esc((D.bomba || {}).w ? D.bomba.w + ' W' : '') + '</text>';
      return s + '</svg>';
    }
    var sepCtrl = D.tipo === 'offgrid' && D.usaControlador;
    if (sepCtrl) {
      var C2 = D.controlador || {};
      s += linea(xd + 200, Y, xi, Y, '');
      s += caja(xi, Y - 50, 170, 100, 'Controlador MPPT', [C2.t ? C2.t.slice(0, 26) : '', (C2.icarga || '?') + ' A · ' + (C2.vocMax || '?') + ' V máx.']);
      s += linea(xi + 85, Y + 50, xi + 85, Y + 150, cond(/Controlador/));
    } else s += linea(xd + 200, Y, xi, Y, '');
    var xInv = sepCtrl ? 760 : xi;
    var yInv = sepCtrl ? Y + 150 : Y - 60;
    var invL = [(I.cant > 1 ? I.cant + ' × ' : '') + (I.b || '') + ' ' + (I.m || (I.t ? I.t.slice(0, 30) : 'Inversor')), fmt(I.kw) + ' kW · ' + (+I.fases === 3 ? 'trifásico' : +I.fases === 2 ? 'bifásico' : 'monofásico')];
    if (tieneBat) invL.push('Batería ' + (I.vbat || '') + (I.vbat === 'HV' ? '' : ' V'));
    s += caja(xInv, yInv, 200, 110, D.tipo === 'hibrido' ? 'Inversor híbrido' : D.tipo === 'offgrid' ? 'Inversor / cargador' : 'Inversor', invL, '#fff7ed');
    if (sepCtrl) s += linea(xi + 85, Y + 150, xInv, Y + 150 + 0, '');
    // baterías
    if (tieneBat) {
      var yb = sepCtrl ? Y + 150 : Y + 120;
      var xb = sepCtrl ? xi - 20 : xInv;
      if (!sepCtrl) {
        s += linea(xInv + 100, yInv + 110, xInv + 100, yb + 40, cond(/Banco/));
        xb = xInv;
        yb = yb + 40;
      }
      var fb = prot('fusibleBat')[0];
      var bl = [R.bateria ? R.bateria.n + ' × ' + ((D.bateria || {}).t || 'batería').slice(0, 26) : '', R.bateria ? fmt(R.bateria.kwh) + ' kWh · ' + R.bateria.vbanco + ' V' : '', fb ? 'Fusible/breaker ' + fb.a + ' A' : ''];
      if (sepCtrl) {
        s += caja(xi - 20, Y + 210, 210, 90, 'Banco de baterías', bl, '#f0fdf4');
        s += linea(xi + 85, Y + 200, xi + 85, Y + 210, '');
      } else s += caja(xb, yb, 200, 90, 'Banco de baterías', bl, '#f0fdf4');
    }
    // salida AC
    var xt = sepCtrl ? 980 : 800;
    var yt = sepCtrl ? Y + 150 : Y - 60;
    var ba = prot('breakerAC');
    var acl = ba.map(function (p) {
      return p.cant + ' × ' + p.desc.replace('Breaker AC ', 'breaker ');
    });
    acl.push('DPS AC tipo 2');
    if (sepCtrl) {
      s += linea(xInv + 200, yt + 55, 1000, yt + 55, cond(/Salida AC/));
      s += '<text x="1040" y="' + (yt + 60) + '" font-weight="700" fill="#4a1a5c">Cargas</text>';
    } else {
      s += linea(xInv + 200, Y, xt, Y, cond(/Salida AC/));
      s += caja(xt, Y - 60, 200, 40 + Math.max(2, acl.length + 1) * 16, 'Tablero AC', acl);
      s += tierra(xt + 100, Y - 60 + 40 + Math.max(2, acl.length + 1) * 16);
      s += linea(xt + 200, Y, 1040, Y, '');
      s += '<text x="1046" y="' + (Y - 8) + '" font-weight="700" fill="#4a1a5c" text-anchor="end">' + (D.tipo === 'offgrid' ? 'Cargas' : 'Red') + '</text>';
      s += '<text x="1046" y="' + (Y + 16) + '" font-size="10.5" text-anchor="end">' + esc((R.red || {}).nombre ? R.red.nombre.split(' (')[0] : '') + '</text>';
    }
    s += '<text x="20" y="' + (Hh - 12) + '" font-size="10" fill="#6b5f75">Diagrama unifilar simplificado · Reiki Energía Solar · ' + esc(new Date().toLocaleDateString('es-CO')) + '</text>';
    return s + '</svg>';
  }

  /* ---------- PDF ---------- */
  function imprimir() {
    var D = st.D,
      R = st.res;
    var tipoN = {};
    TIPOS.forEach(function (t) {
      tipoN[t[0]] = t[1];
    });
    var pr = $('fv-print');
    if (!pr) {
      pr = document.createElement('div');
      pr.id = 'fv-print';
      document.body.appendChild(pr);
    }
    function eq(t, o, defs) {
      if (!o || !o.id) return '';
      var cells = defs
        .filter(function (d) {
          return o[d[0]] != null && o[d[0]] !== '';
        })
        .map(function (d) {
          return d[1] + ': ' + fmt(o[d[0]]) + (d[2] ? ' ' + d[2] : '');
        });
      return '<tr><td><b>' + esc(t) + '</b></td><td>' + esc(o.t || 'Equipo') + '<br><small>' + esc(cells.join(' · ')) + '</small></td></tr>';
    }
    var h = '<div class="pp-head"><img src="/images/logo.png" alt="Reiki Energía Solar"><div style="text-align:right"><h1>Memoria de diseño fotovoltaico</h1><div>' + esc(D.nombre || '') + '</div><div style="font-size:9pt">' + esc(new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })) + '</div></div></div>';
    h += '<table><tr><th>Cliente</th><td>' + esc(D.cliente || '—') + '</td><th>Ciudad</th><td>' + esc(D.ciudad || '—') + '</td></tr><tr><th>Sistema</th><td>' + esc(tipoN[D.tipo]) + '</td><th>Potencia FV</th><td>' + fmt(R.kwp) + ' kWp (' + R.n + ' paneles)</td></tr>';
    h += '<tr><th>Condiciones</th><td colspan="3">T. mín. ' + fmt(D.sitio.tmin) + ' °C · T. máx. ' + fmt(D.sitio.tmax) + ' °C · ' + fmt(D.sitio.hsp) + ' HSP' + (D.tipo !== 'bombeo' ? ' · Red ' + esc((R.red || {}).nombre || '') : '') + (D.tipo !== 'bombeo' ? ' · Energía estimada ' + fmt(R.energiaMes, 0) + ' kWh/mes' : '') + '</td></tr></table>';
    h += '<h2>1. Equipos principales</h2><table>' + eq('Panel', D.panel, CAMPOS.panel);
    if (D.tipo !== 'bombeo') h += eq(D.inversor.tipo === 'micro' ? 'Microinversor' : 'Inversor', D.inversor, D.inversor.tipo === 'micro' ? CAMPOS.micro : CAMPOS.inversor.concat(CAMPOS.inversorBat));
    if (D.tipo === 'bombeo' || (D.tipo === 'offgrid' && D.usaControlador)) h += eq('Controlador', D.controlador, CAMPOS.controlador);
    if (D.tipo === 'bombeo' && D.bomba && D.bomba.id) h += '<tr><td><b>Bomba</b></td><td>' + esc(D.bomba.t || '') + ' · ' + fmt(D.bomba.w) + ' W</td></tr>';
    if (R.bateria) h += eq('Baterías', D.bateria, CAMPOS.bateria) + '<tr><td><b>Banco</b></td><td>' + R.bateria.n + ' módulos · ' + fmt(R.bateria.kwh) + ' kWh nominales · ' + fmt(R.bateria.util) + ' kWh útiles · ' + R.bateria.vbanco + ' V (necesario ' + fmt(R.bateriaNec) + ' kWh)</td></tr>';
    h += '</table>';
    if (R.config && R.config.mppts && R.config.mppts.length) {
      h += '<h2>2. Configuración del arreglo y verificación de tensiones</h2><table><tr><th>MPPT</th><th>Serie × paralelo</th><th>kWp</th><th>Voc a ' + fmt(D.sitio.tmin) + ' °C</th><th>Vmp a ' + fmt(R.panel.tCeldaMax) + ' °C celda</th><th>Isc diseño</th><th>Resultado</th></tr>';
      R.config.mppts.forEach(function (m) {
        h += '<tr><td>' + (m.j + 1) + '</td><td>' + m.s + ' × ' + m.p + '</td><td class="n">' + fmt(m.kw) + '</td><td class="n">' + fmt(m.voc, 1) + ' V</td><td class="n">' + fmt(m.vmpH, 1) + ' V</td><td class="n">' + fmt(m.isc, 1) + ' A</td><td>' + m.chk.map(function (c) {
          return (c[0] === 'ok' ? '✔ ' : c[0] === 'warn' ? '⚠ ' : '✖ ') + esc(c[1]);
        }).join('<br>') + '</td></tr>';
      });
      h += '</table><p class="pp-msg">Voc corregido = Voc × [1 + βVoc × (Tmín − 25 °C)], con βVoc = ' + fmt(R.panel.bVoc) + ' %/°C (NTC 2050, 690-7). Corriente de diseño = 1,25 × Isc (690-8).</p>';
    }
    if (R.micro) h += '<h2>2. Microinversores</h2><p>' + R.micro.cantidad + ' microinversores de ' + R.micro.entradas + ' panel(es) · ' + R.micro.ramales + ' ramal(es) AC de hasta ' + R.micro.porRamal + ' micros · corriente total ' + fmt(R.iac, 1) + ' A.</p>';
    h += '<h2>3. Conductores</h2><table><tr><th>Circuito</th><th>I diseño</th><th>Largo</th><th>Conductor</th><th>Capacidad corregida</th><th>Caída de tensión</th></tr>';
    R.circuitos.forEach(function (c) {
      var cd = c.cond || {};
      h += '<tr><td>' + esc(c.nombre) + '</td><td class="n">' + fmt(c.i, 1) + ' A</td><td class="n">' + fmt(c.largo, 0) + ' m</td><td>' + esc(cd.nombre || cd.error || '') + '</td><td class="n">' + (cd.aCorr != null ? fmt(cd.aCorr, 1) + ' A' : '') + '</td><td class="n">' + (cd.dv != null ? fmt(cd.dv, 2) + ' %' : '') + '</td></tr>';
    });
    h += '</table><p class="pp-msg">Cobre, tabla 310-16 NTC 2050; factores de temperatura y agrupamiento aplicados. Tierra de equipos (tabla 250-122): ' + esc(R.tierra || '') + (R.tierraDC ? ' AC · ' + esc(R.tierraDC) + ' DC' : '') + '.</p>';
    h += '<h2>4. Protecciones</h2><table><tr><th>Cant.</th><th>Protección</th></tr>';
    R.protecciones.forEach(function (p) {
      h += '<tr><td class="n">' + p.cant + '</td><td>' + esc(p.desc) + '</td></tr>';
    });
    h += '</table>';
    h += '<h2>5. Diagrama unifilar</h2><div class="pp-uni">' + unifilar(D, R) + '</div>';
    h += '<h2>6. Lista de materiales</h2>' + tablaBom(st.bom, true);
    var notas = [].concat(
      R.errores.map(function (x) {
        return '✖ ' + x;
      }),
      R.avisos.map(function (x) {
        return '⚠ ' + x;
      }),
      R.supuestos.map(function (x) {
        return 'ℹ ' + x;
      }),
    );
    if (notas.length || D.notas) {
      h += '<h2>7. Observaciones</h2>';
      notas.forEach(function (x) {
        h += '<p class="pp-msg">' + esc(x) + '</p>';
      });
      if (D.notas) h += '<p class="pp-msg">' + esc(D.notas) + '</p>';
    }
    h += '<div class="pp-firmas"><div>Diseñó: Reiki Energía Solar S.A.S.</div><div>Revisó: ingeniero responsable (nombre y matrícula)</div></div>';
    h += '<div class="pp-pie">Predimensionamiento según NTC 2050 (secciones 690, 705, 310 y 250) y RETIE. Debe verificarse con las fichas técnicas de los equipos y las condiciones del sitio antes de la instalación. Reiki Energía Solar S.A.S. · NIT 901.942.389-1 · reikisolar.com.co · WhatsApp 300 405 2638</div>';
    pr.innerHTML = h;
    document.body.classList.add('fv-imprimiendo');
    var antes = document.title;
    document.title = 'Diseño FV - ' + (D.nombre || 'Reiki');
    var fin = function () {
      document.body.classList.remove('fv-imprimiendo');
      document.title = antes;
      window.removeEventListener('afterprint', fin);
    };
    window.addEventListener('afterprint', fin);
    setTimeout(function () {
      window.print();
    }, 150);
  }

  /* ---------- guardar ---------- */
  async function guardar() {
    if (st.guardando) return;
    var D = st.D;
    if (!D.nombre) {
      D.nombre = (D.cliente || 'Diseño') + ' ' + (st.res ? st.res.kwp + ' kWp' : '');
    }
    D.resumen = { kwp: st.res ? st.res.kwp : 0, total: st.bom ? st.bom.total : 0, errores: st.res ? st.res.errores.length : 0 };
    st.guardando = true;
    try {
      var j = await S().api('fv-save', { diseno: D });
      st.D = j.diseno;
      st.sucio = false;
      var idx = st.lista.findIndex(function (x) {
        return x.id === j.diseno.id;
      });
      var fila = { id: j.diseno.id, nombre: j.diseno.nombre, cliente: j.diseno.cliente, ciudad: j.diseno.ciudad, tipo: j.diseno.tipo, kwp: D.resumen.kwp, total: D.resumen.total, actualizado: j.diseno.actualizado, por: j.diseno.actualizadoPor };
      if (idx >= 0) st.lista[idx] = fila;
      else st.lista.unshift(fila);
      pintarEditor();
    } catch (e) {
      alert('No se pudo guardar: ' + e.message);
    } finally {
      st.guardando = false;
    }
  }

  async function guardarDatos(grupo) {
    var o = st.D[grupo] || {};
    if (!o.id || o.id === '_manual') return;
    var defs = grupo === 'panel' ? CAMPOS.panel : grupo === 'inversor' ? (o.tipo === 'micro' ? CAMPOS.micro : CAMPOS.inversor.concat(CAMPOS.inversorBat)) : CAMPOS[grupo] || [];
    var datos = {};
    defs.forEach(function (d) {
      if (d[0] === 'cant' || d[0] === 'vbanco') return;
      var v = num(o[d[0]]);
      if (v != null) datos[d[0]] = v;
    });
    if (grupo === 'inversor' && o.fases) datos.fases = +o.fases;
    if (grupo === 'inversor' && o.vbat) datos.vbat = isNaN(+o.vbat) ? String(o.vbat) : +o.vbat;
    if (grupo === 'panel') datos.bifacial = o.bifacial ? 1 : 0;
    try {
      var j = await S().api('fv-datos', { producto: o.id, datos: datos });
      st.datos[o.id] = j.datos;
      o._corregido = true;
      pintarEditor();
    } catch (e) {
      alert('No se pudieron guardar los datos: ' + e.message);
    }
  }

  /* ---------- eventos ---------- */
  function setRuta(obj, k, v) {
    obj[k] = v;
  }

  var tRecalc = null;
  function programar() {
    st.sucio = true;
    clearTimeout(tRecalc);
    tRecalc = setTimeout(recalcular, 250);
  }

  function onInput(ev) {
    var t = ev.target;
    var D = st.D;
    if (!D || st.vista !== 'editor') return;
    var v = t.type === 'checkbox' ? t.checked : t.value;
    if (t.dataset.r) {
      var k = t.dataset.r;
      if (k === 'ciudad') {
        D.ciudad = v;
        var si = M().SITIOS[v];
        if (si) {
          D.sitio.tmin = si[0];
          D.sitio.tmax = si[1];
          D.sitio.hsp = si[2];
          pintarEditor();
          return;
        }
      } else if (k === 'usaControlador' || k === 'red') {
        D[k] = v;
        pintarEditor();
        return;
      } else D[k] = t.type === 'number' ? num(v) : v;
      if (k === 'nombre') {
        var h2 = document.querySelector('#fv-body .fv-top h2');
        if (h2) h2.textContent = v || 'Nuevo diseño';
      }
      programar();
    } else if (t.dataset.s) {
      D.sitio[t.dataset.s] = t.type === 'checkbox' ? v : num(v);
      programar();
    } else if (t.dataset.d) {
      D.distancias[t.dataset.d] = num(v);
      programar();
    } else if (t.dataset.l) {
      D.limites[t.dataset.l] = num(v);
      programar();
    } else if (t.dataset.g && t.dataset.k) {
      var o = D[t.dataset.g] || (D[t.dataset.g] = {});
      var kk = t.dataset.k;
      if (t.type === 'checkbox') o[kk] = v;
      else if (t.tagName === 'SELECT') o[kk] = kk === 'vbat' ? (v === 'HV' ? 'HV' : num(v)) : num(v);
      else if (kk === 'vbatTxt') o[kk] = v;
      else o[kk] = num(v);
      if (t.classList.contains('falta') && v !== '') t.classList.remove('falta');
      if (t.tagName === 'SELECT' && ev.type === 'change') {
        pintarEditor();
        return;
      }
      programar();
    } else if (t.dataset.m != null && t.dataset.mk) {
      D.manual[+t.dataset.m][t.dataset.mk] = num(v) || 0;
      programar();
    } else if (t.dataset.pick && ev.type === 'change') {
      var g = t.dataset.pick;
      var catG = t.dataset.cat;
      var prev = D[g] || {};
      var base = v === '_manual' ? { id: '_manual' } : v ? conDatos(catG, v) : {};
      if (g === 'inversor') base.cant = prev.cant || 1;
      if (g === 'controlador') base.cant = prev.cant || 1;
      if (g === 'bateria') {
        base.dod = base.dod || prev.dod || 0.9;
      }
      if (g === 'bomba' && base.w == null && prev.w) base.w = prev.w;
      D[g] = base;
      if (g === 'inversor' && base.fases) {
        var red = D.red;
        if (+base.fases === 3 && red.indexOf('3F') !== 0) D.red = '3F-220';
        if (+base.fases === 2 && red.indexOf('3F') === 0) D.red = '2F-240';
      }
      D.manual = null;
      pintarEditor();
    }
  }

  function onClick(ev) {
    var b = ev.target.closest('[data-fv]');
    if (!b || !$('fv-body').contains(b)) return;
    var a = b.getAttribute('data-fv');
    if (a === 'nuevo') {
      st.D = nuevo();
      st.sucio = false;
      pintarEditor();
    } else if (a === 'abrir') abrir(b.getAttribute('data-id'));
    else if (a === 'duplicar') abrir(b.getAttribute('data-id'), true);
    else if (a === 'borrar') {
      if (!confirm('¿Borrar este diseño? No se puede deshacer.')) return;
      S()
        .api('fv-del', { id: b.getAttribute('data-id') })
        .then(function () {
          st.lista = st.lista.filter(function (x) {
            return x.id !== b.getAttribute('data-id');
          });
          pintarLista();
        })
        .catch(function (e) {
          alert(e.message);
        });
    } else if (a === 'volver') {
      if (st.sucio && !confirm('Hay cambios sin guardar. ¿Salir sin guardar?')) return;
      pintarLista();
    } else if (a === 'guardar') guardar();
    else if (a === 'imprimir') {
      recalcular();
      imprimir();
    } else if (a === 'tipo') {
      st.D.tipo = b.getAttribute('data-t');
      if (st.D.tipo === 'bombeo' && +st.D.limites.dvDC === 2) st.D.limites.dvDC = 3;
      st.D.manual = null;
      var I = st.D.inversor || {};
      var f = filtroInv();
      if (I.id && I.id !== '_manual' && !f(I)) st.D.inversor = { cant: 1 };
      pintarEditor();
    } else if (a === 'guardar-datos') guardarDatos(b.getAttribute('data-g'));
    else if (a === 'manual') {
      if (b.checked) {
        var base = (st.res && st.res.config && st.res.config.mppts) || [];
        var nm = Math.max(1, (+st.D.inversor.nMppt || (st.D.controlador || {}).nMppt || 1) * Math.max(1, +st.D.inversor.cant || 1));
        var arr = [];
        for (var j = 0; j < Math.max(nm, base.length); j++) {
          var m = base.filter(function (x) {
            return x.j === j;
          })[0];
          arr.push({ s: m ? m.s : 0, p: m ? m.p : 0 });
        }
        st.D.manual = arr;
      } else st.D.manual = null;
      pintarEditor();
    } else if (a === 'sugerir') sugerir();
  }

  function sugerir() {
    var D = st.D;
    var P = D.panel || {};
    var out = $('fv-sug');
    if (!P.pmax) {
      if (out) out.textContent = 'Elige primero el panel.';
      return;
    }
    var hsp = +D.sitio.hsp || 4.5;
    var kwp = 0;
    var porque = '';
    if (D.tipo === 'ongrid' || D.tipo === 'hibrido') {
      if (!D.objetivoMes) {
        if (out) out.textContent = 'Escribe el consumo a cubrir (kWh/mes).';
        return;
      }
      kwp = +D.objetivoMes / (hsp * 30 * 0.8);
      porque = D.objetivoMes + ' kWh/mes ÷ (' + hsp + ' HSP × 30 × 0,8)';
    } else if (D.tipo === 'offgrid') {
      if (!D.consumoDia) {
        if (out) out.textContent = 'Escribe el consumo diario (kWh/día).';
        return;
      }
      kwp = +D.consumoDia / (hsp * 0.7);
      porque = D.consumoDia + ' kWh/día ÷ (' + hsp + ' HSP × 0,7)';
    } else {
      var w = +(D.bomba || {}).w;
      if (!w) {
        if (out) out.textContent = 'Escribe la potencia de la bomba.';
        return;
      }
      kwp = (w * 1.35) / 1000;
      porque = '135 % de ' + w + ' W';
    }
    var n = Math.max(1, Math.ceil((kwp * 1000) / P.pmax));
    // ajusta a una cantidad que cuadre en strings
    var R0 = st.res;
    D.nPaneles = n;
    var R1 = M().calcular(entradaMotor());
    if (R1.config && R1.config.sugeridos && R1.config.sugeridos.length) {
      var mayor = R1.config.sugeridos.filter(function (x) {
        return x >= n;
      })[0];
      D.nPaneles = mayor || R1.config.sugeridos[0];
    }
    pintarEditor();
    var o2 = $('fv-sug');
    if (o2) o2.textContent = fmt(kwp) + ' kWp necesarios (' + porque + ') → ' + D.nPaneles + ' paneles.';
    void R0;
  }

  function iniciar() {
    estilos();
    var body = $('fv-body');
    if (!body.dataset.ev) {
      body.dataset.ev = '1';
      body.addEventListener('input', onInput);
      body.addEventListener('change', onInput);
      body.addEventListener('click', onClick);
    }
    if (!st.cargado) cargar();
    else if (st.vista === 'editor' && st.D) pintarEditor();
    else pintarLista();
  }

  window.reikiPanes = window.reikiPanes || {};
  window.reikiPanes.disenofv = iniciar;
})();
