/*
 * Panel Reiki: pantalla de Inicio y página "Por comprar".
 * Usa las utilidades que expone el panel principal en window.reikiSeg
 * (api, esc, cop, fecha, abrir, setCat, upsert, isDemo).
 */
(function () {
  'use strict';

  var S = function () {
    return window.reikiSeg;
  };
  var $ = function (id) {
    return document.getElementById(id);
  };

  /* ---------------- utilidades ---------------- */
  function num(n) {
    return Math.round(Number(n) || 0).toLocaleString('es-CO');
  }
  function corto(n) {
    var v = Number(n) || 0;
    if (Math.abs(v) >= 1e6) return '$' + (v / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' M';
    if (Math.abs(v) >= 1e3) return '$' + Math.round(v / 1e3).toLocaleString('es-CO') + ' mil';
    return '$' + num(v);
  }
  function hoyLargo(ymd) {
    var d = new Date(ymd + 'T12:00:00-05:00');
    var t = d.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Bogota' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function hora(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
  }
  function copiar(texto) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(texto);
    var ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch (_e) {
      /* nada */
    }
    document.body.removeChild(ta);
    return Promise.resolve();
  }
  var ICONOS = {
    money: 'fa-money-bill-wave',
    cart: 'fa-shopping-cart',
    clock: 'fa-hourglass-half',
    mail: 'fa-envelope',
    truck: 'fa-truck',
    file: 'fa-file-invoice-dollar',
    phone: 'fa-phone',
    send: 'fa-paper-plane',
  };
  var PAGO = {
    completo: ['Pagado', 'ok'],
    anticipo: ['Anticipo recibido', 'ok'],
    parcial: ['Pago parcial', 'amber'],
    sin_pago: ['Sin pago: esperar antes de comprar', 'bad'],
  };
  var COMPRA = [
    ['por_pedir', 'Por pedir'],
    ['pedido', 'Pedido al proveedor'],
    ['recibido', 'Recibido'],
    ['no_aplica', 'No se compra'],
  ];
  function chip(txt, cls) {
    return '<span class="oc-badge oc-badge--' + cls + '">' + S().esc(txt) + '</span>';
  }
  function chipTienda(t) {
    if (!t) return '<span class="pc-muted">No publicado en la tienda</span>';
    var c = t.stock !== 'disponible' ? chip('Pre-orden', 'bad') : t.stockBajo ? chip('Pocas unidades', 'amber') : chip('Disponible', 'ok');
    return '<a class="pc-tienda" href="/tienda/' + S().esc(t.slug) + '" target="_blank" rel="noopener" title="' + S().esc(t.titulo || '') + '">' + c + '</a>';
  }

  /* ================= INICIO ================= */
  async function cargarInicio() {
    var box = $('in-body');
    var stt = $('in-status');
    if (S().isDemo()) {
      stt.textContent = 'La pantalla de inicio solo funciona con sesión real.';
      return;
    }
    stt.textContent = 'Actualizando resumen…';
    try {
      var j = await S().api('inicio');
      stt.textContent = '';
      box.innerHTML = htmlInicio(j);
      enlazarInicio(box);
      cargarEncuestas(box);
    } catch (err) {
      stt.textContent = 'No se pudo cargar el resumen: ' + err.message;
    }
  }

  function htmlInicio(j) {
    var esc = S().esc;
    var cop = S().cop;
    var P = j.periodos;
    var E = j.equipos;
    // Comercial no compra: lo de pedir equipos al proveedor no le aparece como tarea
    var comercial = S().rol() === 'comercial';
    var tareas = j.acciones.filter(function (a) {
      return !(comercial && a.ir && a.ir.cat === 'compras');
    });

    var acciones = tareas.length
      ? '<ul class="in-acciones">' +
        tareas
          .map(function (a, i) {
            var det = (a.detalle || [])
              .map(function (d) {
                if (d.cot) return '<li><button type="button" class="in-link" data-abrir-cot="' + esc(d.cot) + '">' + esc(d.txt) + '</button></li>';
                return d.id
                  ? '<li><button type="button" class="in-link" data-abrir="' + esc(d.id) + '">' + esc(d.txt) + '</button></li>'
                  : '<li>' + esc(d.txt) + '</li>';
              })
              .join('');
            return (
              '<li class="in-accion in-accion--p' +
              a.prioridad +
              '"><i class="fas ' +
              (ICONOS[a.icono] || 'fa-circle') +
              '" aria-hidden="true"></i><div class="in-accion-main"><div class="in-accion-top"><span>' +
              esc(a.texto) +
              '</span><button type="button" class="btn btn-ghost seg-mini in-ir" data-ir="' +
              esc(a.ir && a.ir.cat) +
              '">Ir</button></div>' +
              (det ? '<details' + (i === 0 ? ' open' : '') + '><summary>Ver cuáles</summary><ul class="in-det">' + det + '</ul></details>' : '') +
              '</div></li>'
            );
          })
          .join('') +
        '</ul>'
      : '<p class="in-ok"><i class="fas fa-check-circle" aria-hidden="true"></i> Todo al día. No hay pendientes urgentes.</p>';

    function celda(k, prev, campo, dinero) {
      var v = P[k][campo];
      var pv = P[prev][campo];
      var txt = dinero ? corto(v) : num(v);
      var ptxt = dinero ? corto(pv) : num(pv);
      var cls = v > pv ? 'up' : v < pv ? 'down' : 'eq';
      return '<td><strong>' + txt + '</strong><small class="in-vs in-vs--' + cls + '"><span class="in-vs-l">' + esc(P[prev].label) + ': </span>' + ptxt + '</small></td>';
    }
    var filas = [
      ['Ventas aprobadas', 'ventas', true],
      ['Número de ventas', 'nVentas', false],
      ['Por la tienda web', 'web', true],
      ['Proyectos', 'proyectos', true],
      ['Cobrado', 'cobrado', true],
      ['Equipos vendidos (unidades)', 'unidades', false],
      ['Entregas a clientes', 'entregas', false],
      ['Proyectos puestos en marcha', 'instalaciones', false],
    ];
    var tabla =
      '<div class="table-wrap in-tabla"><table><thead><tr><th></th><th>Hoy</th><th>Esta semana</th><th>Este mes</th></tr></thead><tbody>' +
      filas
        .map(function (f) {
          return '<tr><th scope="row">' + esc(f[0]) + '</th>' + celda('hoy', 'ayer', f[1], f[2]) + celda('semana', 'semanaAnt', f[1], f[2]) + celda('mes', 'mesAnt', f[1], f[2]) + '</tr>';
        })
        .join('') +
      '</tbody></table></div>';

    var c = E.catalogo;
    var equipos =
      '<div class="in-tiles">' +
      tile('Por pedir', num(E.porPedir), E.porPedirPagado ? num(E.porPedirPagado) + ' ya pagadas' : 'unidades', E.porPedirPagado ? 'alerta' : '') +
      tile('Pedidas al proveedor', num(E.enPedido), 'unidades en camino a Reiki', '') +
      tile('Por entregar', num(E.porEntregar), 'recibidas, falta entregar o instalar', '') +
      tile('Vendidas este mes', num(E.vendidosMes), num(E.vendidosSemana) + ' esta semana', '') +
      '</div>' +
      '<div class="in-catalogo"><div class="in-cat-bar" role="img" aria-label="Catálogo: ' +
      c.disponibles +
      ' disponibles, ' +
      c.preorden +
      ' en pre-orden">' +
      '<span class="in-cat-ok" style="width:' +
      pct(c.disponibles - c.pocas, c.publicados) +
      '%"></span><span class="in-cat-low" style="width:' +
      pct(c.pocas, c.publicados) +
      '%"></span><span class="in-cat-pre" style="width:' +
      pct(c.preorden, c.publicados) +
      '%"></span></div>' +
      '<p class="in-cat-txt"><b>Catálogo de la tienda (' +
      num(c.publicados) +
      ' publicados):</b> <span class="in-dot in-cat-ok"></span>' +
      num(c.disponibles - c.pocas) +
      ' disponibles · <span class="in-dot in-cat-low"></span>' +
      num(c.pocas) +
      ' con pocas unidades · <span class="in-dot in-cat-pre"></span>' +
      num(c.preorden) +
      ' en pre-orden' +
      (c.revision ? ' <span class="pc-muted">· proveedores revisados ' + esc(c.revision) + '</span>' : '') +
      '</p></div>' +
      semaforos(c.categorias || []) +
      (comercial ? '' : '<button type="button" class="btn btn-primary in-ir" data-ir="compras"><i class="fas fa-shopping-cart" aria-hidden="true"></i> Ver qué hay que comprar</button>');

    var ESTADO = { ok: 'Cumple', alerta: 'Mejorar', sin_datos: 'Sin datos aún', info: 'Referencia' };
    var kpis =
      '<div class="in-kpis">' +
      j.kpis
        .map(function (k) {
          var val =
            k.valor == null
              ? '—'
              : k.unidad === '$'
              ? cop(k.valor)
              : num(k.valor) + (k.unidad === '%' ? ' %' : k.unidad ? ' ' + k.unidad : '');
          var meta =
            k.meta == null ? '' : 'Meta: ' + (k.sentido === 'menor' ? '≤ ' : '≥ ') + num(k.meta) + (k.unidad === '%' ? ' %' : k.unidad ? ' ' + k.unidad : '');
          var extra = k.monto ? ' · ' + corto(k.monto) : '';
          var n = k.n != null && k.valor != null ? '<small class="pc-muted">Con ' + k.n + ' dato(s) de los últimos 90 días</small>' : '';
          return (
            '<article class="in-kpi in-kpi--' +
            k.estado +
            '"><div class="in-kpi-top"><h3>' +
            esc(k.nombre) +
            '</h3><span class="in-kpi-st">' +
            ESTADO[k.estado] +
            '</span></div><p class="in-kpi-val">' +
            val +
            extra +
            '</p><p class="in-kpi-meta">' +
            meta +
            '</p><p class="in-kpi-why">' +
            esc(k.porque) +
            '</p>' +
            n +
            '</article>'
          );
        })
        .join('') +
      '</div>';

    var a = j.alegra;
    return (
      '<header class="in-hero"><div><p class="in-fecha">' +
      esc(hoyLargo(j.hoy)) +
      '</p><h2>Resumen de Reiki</h2><p class="in-sub">' +
      j.activos.tienda +
      ' ventas de equipos y ' +
      j.activos.proyectos +
      ' proyectos en curso' +
      (j.cotizaciones ? ' · ' + j.cotizaciones.abiertas + ' cotizaciones abiertas por ' + corto(j.cotizaciones.valorAbierto) : '') +
      (a ? ' · cartera en Alegra ' + corto(a.cartera) : '') +
      ' · actualizado ' +
      esc(hora(j.generado)) +
      '</p></div></header>' +
      htmlMetas(j.metas, 'inicio') +
      '<div class="in-grid"><section class="in-card"><h2 class="in-h">Para hacer hoy</h2>' +
      acciones +
      '</section><section class="in-card"><h2 class="in-h">Equipos</h2>' +
      equipos +
      '</section></div>' +
      '<section class="in-card"><h2 class="in-h">Ventas y cobros</h2>' +
      tabla +
      '</section>' +
      '<section class="in-card"><h2 class="in-h">Indicadores para mejorar</h2><p class="in-sub2">Qué medimos, la meta y por qué importa. Se calculan con las ventas registradas en el panel; entre más completo esté, más precisos son.</p>' +
      kpis +
      '</section>' +
      '<section class="in-card" data-encuestas><h2 class="in-h">Satisfacción de clientes</h2><p class="in-sub2">Cargando encuestas…</p></section>'
    );
  }

  /** Encuestas de satisfacción: NPS, aspectos, oportunidades de mejora y clientes por contactar. */
  async function cargarEncuestas(box) {
    var sec = box.querySelector('[data-encuestas]');
    if (!sec) return;
    var esc = S().esc;
    try {
      var j = await S().api('encuestas');
      var npsTxt = j.nps === null ? '—' : (j.nps > 0 ? '+' : '') + j.nps;
      var npsCls = j.nps === null ? '' : j.nps >= 50 ? 'ok' : j.nps >= 0 ? 'warn' : 'bad';
      var tiles =
        '<div class="enc-tiles">' +
        '<div class="enc-tile enc-' + npsCls + '"><b>' + npsTxt + '</b><span>NPS (de −100 a +100)</span></div>' +
        '<div class="enc-tile"><b>' + j.respondidas + ' / ' + j.enviadas + '</b><span>respondidas (' + j.tasaRespuesta + ' %)</span></div>' +
        '<div class="enc-tile"><b>' + j.cuenta.promotor + ' · ' + j.cuenta.pasivo + ' · ' + j.cuenta.detractor + '</b><span>promotores · neutros · detractores</span></div>' +
        '</div>';
      var aspectos = j.aspectos.length
        ? '<div class="enc-aspectos">' +
          j.aspectos
            .map(function (a) {
              var w = Math.round((a.promedio / 5) * 100);
              var cls = a.promedio >= 4.5 ? 'ok' : a.promedio >= 3.5 ? 'warn' : 'bad';
              return '<div class="enc-asp"><span>' + esc(a.label) + '</span><div class="enc-barra"><i class="enc-' + cls + '" style="width:' + w + '%"></i></div><b>' + a.promedio.toFixed(1) + '</b></div>';
            })
            .join('') +
          '</div>'
        : '';
      var oport = j.oportunidades.length
        ? '<h3 class="enc-h3">Oportunidades de mejora</h3><ol class="enc-oport">' +
          j.oportunidades
            .map(function (o) {
              return '<li><b>' + esc(o.label) + ' (' + o.promedio.toFixed(1) + '/5).</b> ' + esc(o.estrategia) + '</li>';
            })
            .join('') +
          '</ol>'
        : j.respondidas
          ? '<p class="in-sub2">Todos los aspectos están en 4,5 o más. ¡Bien!</p>'
          : '';
      var fila = function (r, extra) {
        return (
          '<li><button type="button" class="enc-link" data-abrir="' + esc(r.id) + '">' + esc(r.cliente || r.referencia) + '</button>' +
          (r.nps !== undefined && r.nps !== null ? ' <span class="oc-badge oc-badge--' + (r.categoria === 'promotor' ? 'ok' : r.categoria === 'pasivo' ? 'warn' : 'bad') + '">' + r.nps + '/10</span>' : '') +
          (r.mejorar ? '<br><small>Mejorar: ' + esc(r.mejorar) + '</small>' : '') +
          (r.gusto ? '<br><small>Le gustó: ' + esc(r.gusto) + '</small>' : '') +
          (extra || '') +
          '</li>'
        );
      };
      var contactar = j.porContactar.length
        ? '<h3 class="enc-h3">Clientes insatisfechos por contactar</h3><ul class="enc-lista">' +
          j.porContactar
            .map(function (r) {
              var wa = r.celular ? 'https://wa.me/' + String(r.celular).replace(/\D/g, '').replace(/^(3\d{9})$/, '57$1') : '';
              return fila(r, '<br>' + (wa ? '<a class="btn seg-mini pc-wa" target="_blank" rel="noopener" href="' + esc(wa) + '">WhatsApp</a> ' : '') + '<button type="button" class="btn btn-ghost seg-mini" data-enc-contactado="' + esc(r.id) + '">Ya lo contactamos</button>');
            })
            .join('') +
          '</ul>'
        : '';
      var coments = j.comentarios.length
        ? '<details class="enc-det"><summary>Comentarios de clientes (' + j.comentarios.length + ')</summary><ul class="enc-lista">' + j.comentarios.map(function (r) { return fila(r, r.publicar ? ' <small class="pc-muted">· autoriza publicar</small>' : ''); }).join('') + '</ul></details>'
        : '';
      var pend = j.sinResponder.length
        ? '<details class="enc-det"><summary>Enviadas sin responder (' + j.sinResponder.length + ')</summary><ul class="enc-lista">' +
          j.sinResponder
            .map(function (r) {
              return '<li><button type="button" class="enc-link" data-abrir="' + esc(r.id) + '">' + esc(r.cliente || r.referencia) + '</button> <small class="pc-muted">enviada ' + esc(S().fecha ? S().fecha(r.enviadaAt) : String(r.enviadaAt).slice(0, 10)) + '</small> <button type="button" class="btn btn-ghost seg-mini" data-enc-copiar="' + esc(r.url) + '">Copiar enlace</button> <button type="button" class="btn btn-ghost seg-mini" data-enc-reenviar="' + esc(r.id) + '">Reenviar correo</button></li>';
            })
            .join('') +
          '</ul></details>'
        : '';
      sec.innerHTML =
        '<h2 class="in-h">Satisfacción de clientes</h2><p class="in-sub2">La encuesta se envía sola con el correo de entrega (o sola, si el cliente retiró en bodega). Calificación de 1 a 5 por aspecto y NPS: cuántos nos recomendarían.</p>' +
        (j.enviadas ? tiles + aspectos + oport + contactar + coments + pend : '<p class="in-sub2">Todavía no se ha enviado ninguna encuesta: la primera sale cuando se cierre una entrega.</p>');
      sec.querySelectorAll('[data-abrir]').forEach(function (b) {
        b.addEventListener('click', function () { S().abrir(b.getAttribute('data-abrir')); });
      });
      sec.querySelectorAll('[data-enc-copiar]').forEach(function (b) {
        b.addEventListener('click', function () { copiar(b.getAttribute('data-enc-copiar')); b.textContent = 'Copiado'; });
      });
      sec.querySelectorAll('[data-enc-reenviar], [data-enc-contactado]').forEach(function (b) {
        b.addEventListener('click', async function () {
          var id = b.getAttribute('data-enc-reenviar') || b.getAttribute('data-enc-contactado');
          var accion = b.hasAttribute('data-enc-contactado') ? 'contactado' : 'reenviar';
          var nota = accion === 'contactado' ? prompt('¿Qué se habló con el cliente? (opcional)') || '' : '';
          b.disabled = true;
          try {
            var r = await S().api('encuesta-accion', { id: id, accion: accion, nota: nota });
            b.textContent = accion === 'contactado' ? 'Listo' : r.enviado ? 'Enviada' : 'No se envió: ' + (r.motivo || '');
            if (accion === 'contactado') cargarEncuestas(box);
          } catch (err) {
            b.disabled = false;
            b.textContent = 'Error: ' + err.message;
          }
        });
      });
    } catch (err) {
      sec.innerHTML = '<h2 class="in-h">Satisfacción de clientes</h2><p class="in-sub2">No se pudieron cargar las encuestas: ' + esc(err.message) + '</p>';
    }
  }
  function semaforos(cats) {
    if (!cats.length) return '';
    var esc = S().esc;
    var TXT = { verde: 'Bien surtida', amarillo: 'Vigilar', rojo: 'Faltan equipos' };
    var n = { verde: 0, amarillo: 0, rojo: 0 };
    cats.forEach(function (k) {
      n[k.semaforo] += 1;
    });
    return (
      '<details class="in-sem"' +
      (n.rojo ? ' open' : '') +
      '><summary><b>Disponibilidad por categoría</b> <span class="in-sem-res">' +
      '<span class="in-luz in-luz--rojo"></span>' + n.rojo +
      ' <span class="in-luz in-luz--amarillo"></span>' + n.amarillo +
      ' <span class="in-luz in-luz--verde"></span>' + n.verde +
      '</span></summary><ul class="in-sem-list">' +
      cats
        .map(function (k) {
          return (
            '<li class="in-sem-row"><span class="in-luz in-luz--' + k.semaforo + '" title="' + TXT[k.semaforo] + '" aria-label="' + TXT[k.semaforo] + '"></span>' +
            '<a href="/tienda/categoria/' + esc(k.slug) + '" target="_blank" rel="noopener">' + esc(k.categoria) + '</a>' +
            '<span class="in-sem-bar" aria-hidden="true"><span class="in-cat-ok" style="width:' + pct(k.disponibles - k.pocas, k.total) + '%"></span><span class="in-cat-low" style="width:' + pct(k.pocas, k.total) + '%"></span><span class="in-cat-pre" style="width:' + pct(k.preorden, k.total) + '%"></span></span>' +
            '<span class="in-sem-num"><b>' + num(k.pctDisp) + ' %</b> <small>' + k.disponibles + '/' + k.total + (k.preorden ? ' · ' + k.preorden + ' pre-orden' : '') + (k.pocas ? ' · ' + k.pocas + ' pocas' : '') + '</small></span></li>'
          );
        })
        .join('') +
      '</ul><p class="pc-muted in-sem-ley"><span class="in-luz in-luz--verde"></span> 90 % o más disponible · <span class="in-luz in-luz--amarillo"></span> 75–89 % o muchos con pocas unidades · <span class="in-luz in-luz--rojo"></span> menos de 75 %</p></details>'
    );
  }
  function pct(a, b) {
    return b ? Math.max(0, Math.round((a / b) * 1000) / 10) : 0;
  }
  function tile(t, v, sub, cls) {
    return '<div class="in-tile' + (cls ? ' in-tile--' + cls : '') + '"><span>' + S().esc(t) + '</span><strong>' + v + '</strong><small>' + S().esc(sub) + '</small></div>';
  }
  /* ================= METAS ================= */
  var IND_META = [
    ['cotizaciones', 'Cotizaciones hechas', false],
    ['cotizado', 'Valor cotizado', true],
    ['ventas', 'Ventas cerradas', true],
  ];
  var PER_META = [
    ['dia', 'Hoy'],
    ['semana', 'Esta semana'],
    ['mes', 'Este mes'],
  ];
  var EST_META = { cumplida: ['Cumplida', 'ok'], al_dia: ['Al día', 'ok'], atrasada: ['Atrasada', 'alerta'], sin_meta: ['Sin meta', ''] };

  function htmlMetas(m, id) {
    var esc = S().esc;
    if (!m || !m.periodos) return '';
    var hayMetas = IND_META.some(function (i) {
      return PER_META.some(function (p) {
        return m.metas && m.metas[i[0]] && m.metas[i[0]][p[0]];
      });
    });
    var cols = PER_META.map(function (pp) {
      var P = m.periodos[pp[0]];
      var filas = IND_META.map(function (ii) {
        var x = P[ii[0]];
        var fmt = function (v) {
          return ii[2] ? corto(v) : num(v);
        };
        var e = EST_META[x.estado] || EST_META.sin_meta;
        var barra = x.meta
          ? '<div class="mt-bar" role="img" aria-label="' + esc(ii[1] + ': ' + x.pct + ' % de la meta') + '"><span class="mt-fill mt-fill--' + x.estado + '" style="width:' + Math.min(100, x.pct) + '%"></span>' +
            (pp[0] !== 'dia' && x.esperado && x.esperado < x.meta ? '<span class="mt-ritmo" style="left:' + Math.min(100, Math.round((x.esperado / x.meta) * 100)) + '%" title="Lo que debería llevar a hoy: ' + esc(fmt(x.esperado)) + '"></span>' : '') +
            '</div>'
          : '';
        var pie = x.meta
          ? '<small class="mt-pie"><span class="mt-est mt-est--' + e[1] + '">' + e[0] + '</span> ' + x.pct + ' %' +
            (x.falta ? ' · faltan ' + fmt(x.falta) : '') +
            (pp[0] !== 'dia' && x.estado === 'atrasada' ? ' · a hoy debería llevar ' + fmt(x.esperado) : '') +
            '</small>'
          : '<small class="mt-pie pc-muted">Sin meta definida</small>';
        return '<div class="mt-ind"><div class="mt-top"><span>' + esc(ii[1]) + '</span><b>' + fmt(x.valor) + (x.meta ? ' <small>/ ' + fmt(x.meta) + '</small>' : '') + '</b></div>' + barra + pie + '</div>';
      }).join('');
      var sub = pp[0] === 'dia' ? '' : 'día hábil ' + P.diasPasados + ' de ' + P.diasHabiles;
      return '<div class="mt-col"><h3>' + esc(pp[1]) + (sub ? ' <small>' + sub + '</small>' : '') + '</h3>' + filas +
        '<small class="pc-muted">' + P.nVentas + ' venta(s)' + (P.nWeb ? ' · ' + P.nWeb + ' cotización(es) de la página o WhatsApp' : '') + '</small></div>';
    }).join('');
    var form =
      '<details class="mt-editar"' + (hayMetas ? '' : ' open') + '><summary><i class="fas fa-bullseye" aria-hidden="true"></i> ' + (hayMetas ? 'Editar metas' : 'Definir metas') + '</summary>' +
      '<form data-mt-form="' + id + '"><div class="table-wrap"><table class="mt-tabla"><thead><tr><th></th>' +
      PER_META.map(function (p) {
        return '<th>' + (p[0] === 'dia' ? 'Diaria' : p[0] === 'semana' ? 'Semanal' : 'Mensual') + '</th>';
      }).join('') +
      '</tr></thead><tbody>' +
      IND_META.map(function (i) {
        return '<tr><th scope="row">' + esc(i[1]) + (i[2] ? ' ($)' : ' (número)') + '</th>' +
          PER_META.map(function (p) {
            var v = m.metas && m.metas[i[0]] ? m.metas[i[0]][p[0]] : null;
            return '<td><input inputmode="numeric" name="' + i[0] + '.' + p[0] + '" value="' + (v ? (i[2] ? num(v) : v) : '') + '" placeholder="—" aria-label="' + esc(i[1] + ' ' + p[1]) + '" /></td>';
          }).join('') + '</tr>';
      }).join('') +
      '</tbody></table></div><div class="pc-acciones"><button type="submit" class="btn btn-primary seg-mini">Guardar metas</button><small class="pc-muted" data-mt-msg></small></div>' +
      '<p class="pc-muted">Días hábiles: lunes a sábado. La raya en la barra marca lo que deberías llevar a hoy para cumplir la meta de la semana o del mes. Deja vacío lo que no quieras medir.</p></form></details>';
    var pl = m.plan;
    var planHtml = '';
    if (pl && pl.proyeccion) {
      var NOMBRE_MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
      var mesTxt = function (ym) {
        var a = ym.split('-');
        return NOMBRE_MES[Number(a[1]) - 1] + ' ' + a[0].slice(2);
      };
      var sp = pl.supuestos || {};
      planHtml =
        '<div class="mt-plan"><p><b>Plan:</b> para cubrir ' + corto(pl.utilidad) + ' al mes con el ' + pl.margen + ' % de margen, las ventas deben ser <b>' + corto(pl.proyeccion[0].ventas) + '</b> este mes y crecer ' + pl.crecimiento + ' % cada mes. ' +
        'Con la conversión real de los últimos 90 días (' + sp.conversion + ' % de lo cotizado se vende) y una cotización promedio de ' + corto(sp.ticket) + ', eso pide cotizar <b>' + corto(pl.proyeccion[0].cotizado) + '</b> (' + pl.proyeccion[0].cotizaciones + ' cotizaciones) este mes.</p>' +
        '<details class="mt-proy"><summary>Proyección de los próximos 12 meses</summary><div class="table-wrap"><table class="mt-tabla"><thead><tr><th>Mes</th><th>Ventas</th><th>Utilidad (' + pl.margen + ' %)</th><th>Cotizar ($)</th><th>Cotizaciones</th></tr></thead><tbody>' +
        pl.proyeccion.map(function (r) {
          return '<tr><th scope="row">' + mesTxt(r.mes) + '</th><td>' + corto(r.ventas) + '</td><td>' + corto(r.utilidad) + '</td><td>' + corto(r.cotizado) + '</td><td>' + num(r.cotizaciones) + '</td></tr>';
        }).join('') +
        '</tbody></table></div></details>' +
        '<details class="mt-editar"><summary><i class="fas fa-sliders-h" aria-hidden="true"></i> Ajustar el plan</summary><form data-mt-plan="' + id + '" class="mt-plan-form">' +
        '<label>Utilidad necesaria al mes ($)<input inputmode="numeric" name="utilidad" value="' + num(pl.utilidad) + '" /></label>' +
        '<label>Margen sobre ventas (%)<input inputmode="decimal" name="margen" value="' + pl.margen + '" /></label>' +
        '<label>Crecimiento mensual (%)<input inputmode="decimal" name="crecimiento" value="' + pl.crecimiento + '" /></label>' +
        '<label>Mes de inicio<input type="month" name="inicio" value="' + esc(pl.inicio) + '" /></label>' +
        '<div class="pc-acciones"><button type="submit" class="btn btn-primary seg-mini">Guardar plan</button><small class="pc-muted" data-mt-msg></small></div></form></details></div>';
      form = '';
    }
    return '<section class="in-card mt-card" data-mt-box="' + id + '"><h2 class="in-h">Metas de cotizaciones y ventas</h2>' + planHtml + '<div class="mt-grid">' + cols + '</div>' + form + '</section>';
  }

  function enlazarMetas(box, alGuardar) {
    var fp = box.querySelector('[data-mt-plan]');
    if (fp)
      fp.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        var v = function (n) {
          return fp.querySelector('[name="' + n + '"]').value;
        };
        var msg = fp.querySelector('[data-mt-msg]');
        msg.textContent = 'Guardando…';
        try {
          var j = await S().api('metas', { metas: { plan: { utilidad: v('utilidad').replace(/\D/g, ''), margen: Number(v('margen').replace(',', '.')), crecimiento: Number(v('crecimiento').replace(',', '.')), inicio: v('inicio') } } });
          msg.textContent = 'Guardado.';
          if (alGuardar) alGuardar(j);
        } catch (err) {
          msg.textContent = 'No se pudo guardar: ' + err.message;
        }
      });
    var f = box.querySelector('[data-mt-form]');
    if (!f) return;
    f.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var metas = {};
      f.querySelectorAll('input[name]').forEach(function (inp) {
        var k = inp.name.split('.');
        metas[k[0]] = metas[k[0]] || {};
        metas[k[0]][k[1]] = inp.value.replace(/\D/g, '');
      });
      var msg = f.querySelector('[data-mt-msg]');
      msg.textContent = 'Guardando…';
      try {
        var j = await S().api('metas', { metas: metas });
        msg.textContent = 'Guardado.';
        if (alGuardar) alGuardar(j);
      } catch (err) {
        msg.textContent = 'No se pudo guardar: ' + err.message;
      }
    });
  }
  window.reikiMetas = { html: htmlMetas, enlazar: enlazarMetas };

  function enlazarInicio(box) {
    enlazarMetas(box, function () {
      cargarInicio();
    });
    box.querySelectorAll('[data-ir]').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = b.getAttribute('data-ir');
        if (c) S().setCat(c);
      });
    });
    box.querySelectorAll('[data-abrir]').forEach(function (b) {
      b.addEventListener('click', function () {
        S().abrir(b.getAttribute('data-abrir'));
      });
    });
    box.querySelectorAll('[data-abrir-cot]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (window.reikiCot) window.reikiCot.abrir(b.getAttribute('data-abrir-cot'));
      });
    });
  }

  /* ================= POR COMPRAR ================= */
  var pc = { vista: 'venta', datos: null, proveedor: '' };

  async function cargarCompras() {
    var stt = $('pc-status');
    if (S().isDemo()) {
      stt.textContent = 'Disponible solo con sesión real.';
      return;
    }
    stt.textContent = 'Cargando equipos por comprar…';
    try {
      pc.datos = await S().api('compras');
      stt.textContent = '';
      var n = 0;
      pc.datos.ventas.forEach(function (v) {
        n += v.porPedir;
      });
      var c = document.querySelector('[data-count="compras"]');
      if (c) c.textContent = n ? String(n) : '';
      pintarCompras();
    } catch (err) {
      stt.textContent = 'No se pudo cargar: ' + err.message;
    }
  }

  /** Botones para escribir o llamar al cliente (Compras y logística coordina la entrega). */
  function contactoCliente(v, esc) {
    var cel = String(v.celular || '').replace(/\D/g, '');
    if (cel.length === 10) cel = '57' + cel;
    var nombre = String(v.cliente || '').trim().split(/\s+/)[0] || '';
    var txt = 'Hola' + (nombre ? ' ' + nombre : '') + ', le escribimos de Reiki Energía Solar sobre su pedido ' + (v.pedido || v.cotizacion || '') + '.';
    var b = [];
    if (cel) {
      b.push('<a class="btn seg-mini pc-wa" target="_blank" rel="noopener" href="' + esc('https://wa.me/' + cel + '?text=' + encodeURIComponent(txt)) + '"><i class="fab fa-whatsapp" aria-hidden="true"></i> WhatsApp</a>');
      b.push('<a class="btn btn-ghost seg-mini" href="tel:+' + esc(cel) + '"><i class="fas fa-phone" aria-hidden="true"></i> ' + esc(v.celular) + '</a>');
    }
    if (v.correo) b.push('<a class="btn btn-ghost seg-mini" href="mailto:' + esc(v.correo) + '"><i class="fas fa-envelope" aria-hidden="true"></i> ' + esc(v.correo) + '</a>');
    return b.length ? '<p class="pc-contacto">' + b.join(' ') + '</p>' : '<p class="pc-muted">Sin datos de contacto del cliente.</p>';
  }

  function pintarCompras() {
    var esc = S().esc;
    var d = pc.datos;
    var body = $('pc-body');
    var provs = d.porProveedor.map(function (p) {
      return p.proveedor;
    });
    var toolbar =
      '<div class="pc-toolbar"><div class="view-toggle" role="group" aria-label="Vista">' +
      '<button type="button" class="view-btn' +
      (pc.vista === 'venta' ? ' is-active' : '') +
      '" data-pc-vista="venta">Por proyecto o pedido</button>' +
      '<button type="button" class="view-btn' +
      (pc.vista === 'proveedor' ? ' is-active' : '') +
      '" data-pc-vista="proveedor">Por proveedor</button></div>' +
      '<select id="pc-prov" aria-label="Proveedor"><option value="">Todos los proveedores</option>' +
      provs
        .map(function (p) {
          return '<option' + (p === pc.proveedor ? ' selected' : '') + '>' + esc(p) + '</option>';
        })
        .join('') +
      '</select></div>';

    var resumen =
      '<div class="pc-resumen">' +
      d.porProveedor
        .filter(function (p) {
          return !pc.proveedor || p.proveedor === pc.proveedor;
        })
        .map(function (p) {
          return (
            '<button type="button" class="pc-prov-pill' +
            (p.proveedor === 'Por confirmar' ? ' pc-prov-pill--pend' : '') +
            '" data-pc-filtro="' +
            esc(p.proveedor) +
            '"><b>' +
            esc(p.proveedor) +
            '</b> ' +
            p.porPedir +
            ' por pedir' +
            (p.pedidas ? ' · ' + p.pedidas + ' pedidas' : '') +
            '</button>'
          );
        })
        .join('') +
      '</div>';

    var contenido = pc.vista === 'venta' ? htmlPorVenta(d) : htmlPorProveedor(d);
    if (!d.ventas.length)
      contenido =
        '<div class="seg-empty"><p>No hay equipos por comprar.</p><p class="seg-hint">Los equipos aparecen aquí cuando Comercial termina su parte y se genera el número de pedido.</p></div>';
    var enCom = S().rol() === 'compras' ? d.enComercial || [] : [];
    var espera = enCom.length
      ? '<details class="seg-en-comercial"><summary>' + enCom.length + (enCom.length === 1 ? ' venta sigue' : ' ventas siguen') + ' en Comercial (aún no hay que comprar nada)</summary><ul>' +
        enCom.map(function (x) { return '<li><b>' + esc(x.titulo) + '</b>' + (x.falta && x.falta.length ? ' — falta: ' + esc(x.falta.join(', ')) : '') + '</li>'; }).join('') + '</ul></details>'
      : '';
    body.innerHTML = toolbar + (d.ventas.length ? resumen : '') + contenido + espera + htmlContactos();
    enlazarCompras(body);
  }

  function contactoProv(prov) {
    var cs = (pc.datos && pc.datos.contactos) || {};
    if (!prov) return null;
    if (cs[prov]) return cs[prov];
    var n = function (x) {
      return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    };
    var k = Object.keys(cs).find(function (x) {
      return n(x) === n(prov);
    });
    return k ? cs[k] : null;
  }

  function refDe(it) {
    return it.codigoProveedor || it.codigo || (it.tienda && it.tienda.modelo) || it.modelo || it.sku || '';
  }

  function textoDisponibilidad(prov, items) {
    var c = contactoProv(prov);
    var nombre = c && c.nombre ? ' ' + c.nombre.split(' ')[0] : '';
    var lineas = items.map(function (it) {
      var ref = refDe(it);
      return '• ' + it.nombre + (ref ? ' — Ref.: ' + ref : '') + ' (' + it.cantidad + ' und.)';
    });
    return (
      'Hola' + nombre + ', ¿cómo estás? ' +
      (items.length > 1 ? '¿Están disponibles estos productos?' : '¿Está disponible este producto?') +
      '\n\n' + lineas.join('\n') + '\n\nGracias. Reiki Energía Solar.'
    );
  }

  function urlWa(prov, items) {
    var c = contactoProv(prov);
    var t = encodeURIComponent(textoDisponibilidad(prov, items));
    return c && c.celular ? 'https://wa.me/' + c.celular + '?text=' + t : 'https://wa.me/?text=' + t;
  }

  function botonWa(prov, items, etiqueta) {
    var esc = S().esc;
    if (!prov || prov === 'Por confirmar' || !items.length) return '';
    var c = contactoProv(prov);
    return (
      '<a class="btn seg-mini pc-wa' + (c && c.celular ? '' : ' pc-wa--sin') + '" target="_blank" rel="noopener" href="' +
      esc(urlWa(prov, items)) + '" title="' +
      esc(c && c.celular ? 'Preguntar a ' + (c.nombre || prov) + ' por WhatsApp' : 'Sin número de ' + prov + ': agrégalo en Contactos de proveedores') +
      '"><i class="fab fa-whatsapp" aria-hidden="true"></i> ' + esc(etiqueta || '¿Disponible?') + '</a>'
    );
  }

  function preguntables(items) {
    return items.filter(function (it) {
      return it.estado !== 'no_aplica' && it.estado !== 'comprado' && !(it.compra && (it.compra.estado === 'recibido' || it.compra.estado === 'no_aplica'));
    });
  }

  function htmlContactos() {
    var esc = S().esc;
    var cs = (pc.datos && pc.datos.contactos) || {};
    var provs = pc.datos.porProveedor.map(function (p) { return p.proveedor; }).filter(function (p) { return p !== 'Por confirmar'; });
    Object.keys(cs).forEach(function (k) { if (provs.indexOf(k) < 0 && !contactoProvEn(provs, k)) provs.push(k); });
    var filas = provs.map(function (p) {
      var c = contactoProv(p) || {};
      return '<div class="pc-ct-fila" data-pc-ct="' + esc(p) + '"><b>' + esc(p) + '</b><input data-ct-nombre value="' + esc(c.nombre || '') +
        '" placeholder="Asesor" aria-label="Asesor de ' + esc(p) + '" /><input data-ct-cel inputmode="tel" value="' + esc(c.celular ? c.celular.replace(/^57/, '') : '') +
        '" placeholder="WhatsApp (10 dígitos)" aria-label="WhatsApp de ' + esc(p) + '" /></div>';
    }).join('');
    var sin = provs.filter(function (p) { var c = contactoProv(p); return !(c && c.celular); }).length;
    return '<details class="pc-contactos"><summary><i class="fab fa-whatsapp" aria-hidden="true"></i> Contactos de proveedores' +
      (sin ? ' <small class="pc-alerta">(' + sin + ' sin número)</small>' : '') + '</summary>' + filas +
      '<div class="pc-ct-fila"><input data-ct-nuevo placeholder="Otro proveedor" aria-label="Proveedor nuevo" /><input data-ct-nuevo-nombre placeholder="Asesor" aria-label="Asesor" /><input data-ct-nuevo-cel inputmode="tel" placeholder="WhatsApp" aria-label="WhatsApp" /></div>' +
      '<div class="pc-acciones"><button type="button" class="btn btn-primary seg-mini" data-ct-guardar>Guardar contactos</button></div></details>';
  }

  function contactoProvEn(lista, k) {
    var n = function (x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
    return lista.some(function (p) { return n(p) === n(k); });
  }

  function selectBodega(v, it) {
    var esc = S().esc;
    var b = (pc.datos && pc.datos.bodegas) || {};
    var ids = Object.keys(b);
    if (!ids.length || it.estado === 'no_aplica' || (it.compra && it.compra.estado === 'no_aplica')) return '';
    var actual = it.bodega || it.bodegaSugerida || '';
    return (
      '<label class="pc-bodega"><span>Recoge en</span><select data-item-bodega="' + esc(v.id) + '|' + it.idx + '" aria-label="Bodega de recogida de ' + esc(it.nombre) + '">' +
      '<option value="">Por definir</option>' +
      ids.map(function (id) {
        return '<option value="' + esc(id) + '"' + (id === actual ? ' selected' : '') + '>' + esc(b[id].nombre) + '</option>';
      }).join('') +
      '</select>' + (!it.bodega && it.bodegaSugerida ? '<small class="pc-muted">sugerida por el proveedor</small>' : '') + '</label>'
    );
  }

  function filaItem(v, it) {
    var esc = S().esc;
    var editable = ['por_pedir', 'pedido', 'comprado', 'no_aplica'].indexOf(it.estado) >= 0;
    var estadoCompra = it.compra ? it.compra.estado : it.estado === 'comprado' ? 'recibido' : it.estado === 'pedido' ? 'pedido' : 'por_pedir';
    var sel = editable
      ? '<select data-pc-estado="' +
        esc(v.id) +
        '|' +
        it.idx +
        '" aria-label="Estado de compra">' +
        COMPRA.map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === estadoCompra ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') +
        '</select>'
      : chip(pc.datos.estados[it.estado] || it.estado, 'ok');
    return (
      '<tr class="pc-row pc-row--' +
      it.estado +
      '"><td class="pc-cant">' +
      it.cantidad +
      '</td><td>' +
      esc(it.nombre) +
      (it.codigoProveedor ? '<small class="pc-muted">Cód. proveedor: ' + esc(it.codigoProveedor) + '</small>' : '') +
      '</td><td>' +
      esc(it.proveedor) +
      (preguntables([it]).length ? '<div>' + botonWa(it.proveedor, [it]) + '</div>' : '') +
      selectBodega(v, it) +
      '</td><td>' +
      chipTienda(it.tienda) +
      '</td><td>' +
      sel +
      '</td><td><input class="pc-nota" data-pc-nota="' +
      esc(v.id) +
      '|' +
      it.idx +
      '" value="' +
      esc(it.compra && it.compra.nota ? it.compra.nota : '') +
      '" placeholder="N.º de pedido o factura" aria-label="Referencia del pedido" /></td></tr>'
    );
  }

  function htmlPorVenta(d) {
    var esc = S().esc;
    return d.ventas
      .map(function (v) {
        var items = v.items.filter(function (it) {
          return !pc.proveedor || it.proveedor === pc.proveedor;
        });
        if (!items.length) return '';
        var pg = PAGO[v.pago] || ['', ''];
        var pend = items.filter(function (it) {
          return it.estado === 'por_pedir';
        });
        return (
          '<article class="pc-venta"><header class="pc-venta-h"><div><p class="modal-kicker">' +
          (v.tipo === 'proyecto' ? 'Proyecto' : 'Venta de equipos') +
          (v.pedido ? ' · <b>Pedido ' + esc(v.pedido) + '</b>' : ' · Aún en Comercial') +
          (S().rol() === 'admin' && v.cotizacion ? ' · ' + esc(v.cotizacion) : '') +
          '</p><h3><button type="button" class="in-link" data-abrir="' +
          esc(v.id) +
          '">' +
          esc(v.titulo) +
          '</button></h3><p class="pc-muted">' +
          esc([v.cliente !== v.titulo ? v.cliente : '', v.ciudad, v.direccion].filter(Boolean).join(' · ')) +
          '</p>' +
          contactoCliente(v, esc) +
          '</div><div class="pc-venta-st">' +
          chip(pg[0], pg[1]) +
          (v.diasDesdePago != null && pend.length
            ? '<small class="' +
              (v.diasDesdePago >= 1 ? 'pc-alerta' : 'pc-muted') +
              '">' +
              (v.diasDesdePago < 1 ? 'Pagó hoy: pedir hoy mismo' : 'Pagó hace ' + v.diasDesdePago + ' día(s) y falta pedir') +
              '</small>'
            : '') +
          '</div></header>' +
          '<div class="table-wrap"><table class="pc-tabla"><thead><tr><th>Cant.</th><th>Equipo</th><th>Proveedor</th><th>En la tienda</th><th>Compra</th><th>Referencia</th></tr></thead><tbody>' +
          items
            .map(function (it) {
              return filaItem(v, it);
            })
            .join('') +
          '</tbody></table></div>' +
          (function () {
            var porP = {};
            preguntables(items).forEach(function (it) {
              (porP[it.proveedor] = porP[it.proveedor] || []).push(it);
            });
            var bs = Object.keys(porP)
              .filter(function (p) {
                return porP[p].length > 1;
              })
              .map(function (p) {
                return botonWa(p, porP[p], 'Preguntar a ' + p + ' por los ' + porP[p].length + ' productos');
              })
              .filter(Boolean);
            return bs.length ? '<div class="pc-acciones">' + bs.join('') + '</div>' : '';
          })() +
          (pend.length > 1
            ? '<div class="pc-acciones"><button type="button" class="btn btn-secondary seg-mini" data-pc-todo="' +
              esc(v.id) +
              '">Marcar los ' +
              pend.length +
              ' por pedir como pedidos</button></div>'
            : '') +
          '</article>'
        );
      })
      .join('');
  }

  function htmlPorProveedor(d) {
    var esc = S().esc;
    return d.porProveedor
      .filter(function (p) {
        return !pc.proveedor || p.proveedor === pc.proveedor;
      })
      .map(function (p) {
        var grupos = {};
        p.lineas.forEach(function (l) {
          var k = l.nombre + '|' + (l.codigo || '');
          var g = (grupos[k] = grupos[k] || { nombre: l.nombre, codigo: l.codigo, porPedir: 0, pedidas: 0, ventas: [] });
          if (l.estado === 'por_pedir') g.porPedir += l.cantidad;
          else g.pedidas += l.cantidad;
          g.ventas.push(l);
        });
        var listos = p.lineas.filter(function (l) {
          return l.estado === 'por_pedir' && l.pago !== 'sin_pago';
        });
        var sinPago = p.lineas.filter(function (l) {
          return l.estado === 'por_pedir' && l.pago === 'sin_pago';
        });
        var filas = Object.keys(grupos)
          .map(function (k) {
            var g = grupos[k];
            return (
              '<tr><td class="pc-cant">' +
              (g.porPedir || '—') +
              '</td><td>' +
              esc(g.nombre) +
              (g.codigo ? '<small class="pc-muted">Cód.: ' + esc(g.codigo) + '</small>' : '') +
              '<small class="pc-muted">' +
              g.ventas
                .map(function (l) {
                  return esc(l.cantidad + ' para ' + l.titulo) + (l.estado === 'pedido' ? ' (ya pedido)' : l.pago === 'sin_pago' ? ' (sin pago)' : '');
                })
                .join(' · ') +
              '</small></td><td>' +
              (g.pedidas || '—') +
              '</td></tr>'
            );
          })
          .join('');
        return (
          '<article class="pc-venta"><header class="pc-venta-h"><div><h3>' +
          esc(p.proveedor) +
          '</h3><p class="pc-muted">' +
          p.porPedir +
          ' unidades por pedir · ' +
          p.pedidas +
          ' ya pedidas</p></div></header>' +
          '<div class="table-wrap"><table class="pc-tabla"><thead><tr><th>Por pedir</th><th>Equipo y para qué venta</th><th>Pedidas</th></tr></thead><tbody>' +
          filas +
          '</tbody></table></div>' +
          (p.proveedor === 'Por confirmar'
            ? '<p class="pc-alerta pc-nota-pie">Estos equipos no tienen proveedor. Ábrelos en la venta y escribe el proveedor en la tabla de equipos.</p>'
            : '') +
          (listos.length && p.proveedor !== 'Por confirmar'
            ? '<div class="pc-acciones"><button type="button" class="btn btn-ghost seg-mini" data-pc-copiar="' +
              esc(p.proveedor) +
              '"><i class="fas fa-copy" aria-hidden="true"></i> Copiar pedido</button><input class="pc-nota" id="pc-ref-' +
              esc(p.proveedor.replace(/\W/g, '')) +
              '" placeholder="N.º de pedido (opcional)" aria-label="Número de pedido" /><button type="button" class="btn btn-primary seg-mini" data-pc-oc="' +
              esc(p.proveedor) +
              '"><i class="fab fa-whatsapp" aria-hidden="true"></i> Enviar orden de compra</button><button type="button" class="btn btn-ghost seg-mini" data-pc-pedir="' +
              esc(p.proveedor) +
              '">Marcar ' +
              listos.length +
              ' línea(s) como pedidas</button></div>'
            : '') +
          (function () {
            var abiertas = p.lineas.filter(function (l) {
              return l.estado === 'por_pedir' || l.estado === 'pedido';
            });
            var g = {};
            abiertas.forEach(function (l) {
              var k = l.nombre + '|' + (l.codigo || '');
              g[k] = g[k] || { nombre: l.nombre, codigo: l.codigo, modelo: l.modelo, cantidad: 0 };
              g[k].cantidad += l.cantidad;
            });
            var arr = Object.keys(g).map(function (k) { return g[k]; });
            return arr.length ? '<div class="pc-acciones">' + botonWa(p.proveedor, arr, arr.length > 1 ? 'Preguntar disponibilidad de los ' + arr.length + ' productos' : '¿Disponible?') + '</div>' : '';
          })() +
          (sinPago.length ? '<p class="pc-muted pc-nota-pie">' + sinPago.length + ' línea(s) de ventas sin pago no se incluyen al copiar ni al marcar.</p>' : '') +
          '</article>'
        );
      })
      .join('');
  }

  async function guardar(cambios, msg) {
    var stt = $('pc-status');
    stt.textContent = msg || 'Guardando…';
    try {
      var j = await S().api('compra', { cambios: cambios });
      (j.expedientes || []).forEach(function (e) {
        S().upsert(e);
      });
      await cargarCompras();
      stt.textContent = 'Guardado.';
      setTimeout(function () {
        if (stt.textContent === 'Guardado.') stt.textContent = '';
      }, 2500);
    } catch (err) {
      stt.textContent = 'No se pudo guardar: ' + err.message;
    }
  }

  function textoPedido(p) {
    var hoy = new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });
    var grupos = {};
    p.lineas.forEach(function (l) {
      if (l.estado !== 'por_pedir' || l.pago === 'sin_pago') return;
      var k = l.nombre + '|' + (l.codigo || '');
      grupos[k] = grupos[k] || { nombre: l.nombre, codigo: l.codigo, n: 0 };
      grupos[k].n += l.cantidad;
    });
    return (
      'Hola, buen día. Pedido de Reiki Energía Solar SAS (NIT 901942389) — ' +
      hoy +
      ':\n' +
      Object.keys(grupos)
        .map(function (k) {
          var g = grupos[k];
          return '• ' + g.n + ' × ' + g.nombre + (g.codigo ? ' (ref. ' + g.codigo + ')' : '');
        })
        .join('\n') +
      '\n\n¿Nos confirman disponibilidad, valor y tiempo de despacho? Gracias.'
    );
  }

  /** Orden de compra formal (numerada) para enviar al proveedor por WhatsApp. */
  function textoOrdenCompra(p, numero) {
    var hoy = new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });
    var c = contactoProv(p.proveedor);
    var grupos = {};
    p.lineas.forEach(function (l) {
      if (l.estado !== 'por_pedir' || l.pago === 'sin_pago') return;
      var k = l.nombre + '|' + (l.codigo || '');
      grupos[k] = grupos[k] || { nombre: l.nombre, codigo: l.codigo, n: 0 };
      grupos[k].n += l.cantidad;
    });
    return (
      'Hola' + (c && c.nombre ? ' ' + c.nombre.split(' ')[0] : '') + ', buen día.\n\n' +
      '*ORDEN DE COMPRA ' + numero + '*\n' +
      'Reiki Energía Solar SAS — NIT 901942389\n' +
      'Fecha: ' + hoy + '\n\n' +
      Object.keys(grupos)
        .map(function (k) {
          var g = grupos[k];
          return '• ' + g.n + ' × ' + g.nombre + (g.codigo ? ' (ref. ' + g.codigo + ')' : '');
        })
        .join('\n') +
      '\n\nPor favor confírmennos disponibilidad, valor total y tiempo de despacho, y envíen la factura a nombre de Reiki Energía Solar SAS citando la ' + numero + '. Gracias.'
    );
  }

  function enlazarCompras(body) {
    body.querySelectorAll('[data-pc-oc]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var nombre = b.getAttribute('data-pc-oc');
        var p = pc.datos.porProveedor.find(function (x) {
          return x.proveedor === nombre;
        });
        if (!p) return;
        var lineas = p.lineas.filter(function (l) {
          return l.estado === 'por_pedir' && l.pago !== 'sin_pago';
        });
        if (!lineas.length) return;
        var c = contactoProv(nombre);
        if (!c || !c.celular) {
          alert('No hay WhatsApp de ' + nombre + '. Agrégalo en "Contactos de proveedores" (al final de esta página).');
          return;
        }
        if (!window.confirm('Se enviará a ' + nombre + ' una orden de compra con ' + lineas.length + ' línea(s) y quedarán marcadas como pedidas. ¿Continuar?')) return;
        var w = window.open('about:blank', '_blank');
        try {
          var j = await S().api('oc-numero', { proveedor: nombre });
          var url = 'https://wa.me/' + c.celular + '?text=' + encodeURIComponent(textoOrdenCompra(p, j.numero));
          if (w) w.location.href = url;
          else window.open(url, '_blank');
          guardar(
            lineas.map(function (l) {
              return { id: l.id, idx: l.idx, estado: 'pedido', nota: j.numero };
            }),
            'Orden ' + j.numero + ' enviada. Marcando como pedidas…'
          );
        } catch (err) {
          if (w) w.close();
          alert('No se pudo generar la orden de compra: ' + err.message);
        }
      });
    });
    body.querySelectorAll('[data-item-bodega]').forEach(function (sel) {
      sel.addEventListener('change', async function () {
        var k = sel.getAttribute('data-item-bodega').split('|');
        var stt = $('pc-status');
        stt.textContent = 'Guardando bodega…';
        try {
          await S().api('item-bodega', { id: k[0], idx: Number(k[1]), bodegaId: sel.value });
          stt.textContent = 'Bodega de recogida guardada.';
          cargarCompras();
        } catch (err) {
          stt.textContent = 'No se pudo guardar: ' + err.message;
        }
      });
    });
    var bg = body.querySelector('[data-ct-guardar]');
    if (bg)
      bg.addEventListener('click', async function () {
        var cambios = {};
        body.querySelectorAll('[data-pc-ct]').forEach(function (f) {
          cambios[f.getAttribute('data-pc-ct')] = { nombre: f.querySelector('[data-ct-nombre]').value, celular: f.querySelector('[data-ct-cel]').value };
        });
        var np = body.querySelector('[data-ct-nuevo]').value.trim();
        if (np) cambios[np] = { nombre: body.querySelector('[data-ct-nuevo-nombre]').value, celular: body.querySelector('[data-ct-nuevo-cel]').value };
        var stt = $('pc-status');
        stt.textContent = 'Guardando contactos…';
        try {
          var j = await S().api('prov-contactos', { contactos: cambios });
          pc.datos.contactos = j.contactos || {};
          pintarCompras();
          stt.textContent = 'Contactos guardados.';
        } catch (err) {
          stt.textContent = 'No se pudieron guardar: ' + err.message;
        }
      });
    body.querySelectorAll('[data-pc-vista]').forEach(function (b) {
      b.addEventListener('click', function () {
        pc.vista = b.getAttribute('data-pc-vista');
        pintarCompras();
      });
    });
    var sp = $('pc-prov');
    if (sp)
      sp.addEventListener('change', function () {
        pc.proveedor = sp.value;
        pintarCompras();
      });
    body.querySelectorAll('[data-pc-filtro]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-pc-filtro');
        pc.proveedor = pc.proveedor === v ? '' : v;
        pintarCompras();
      });
    });
    body.querySelectorAll('[data-abrir]').forEach(function (b) {
      b.addEventListener('click', function () {
        S().abrir(b.getAttribute('data-abrir'));
      });
    });
    body.querySelectorAll('[data-pc-estado]').forEach(function (s) {
      s.addEventListener('change', function () {
        var k = s.getAttribute('data-pc-estado').split('|');
        var nota = body.querySelector('[data-pc-nota="' + k[0] + '|' + k[1] + '"]');
        guardar([{ id: k[0], idx: Number(k[1]), estado: s.value, nota: nota ? nota.value : undefined }]);
      });
    });
    body.querySelectorAll('[data-pc-nota]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var k = inp.getAttribute('data-pc-nota').split('|');
        var s = body.querySelector('[data-pc-estado="' + k[0] + '|' + k[1] + '"]');
        guardar([{ id: k[0], idx: Number(k[1]), estado: s ? s.value : 'pedido', nota: inp.value }]);
      });
    });
    body.querySelectorAll('[data-pc-todo]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-pc-todo');
        var v = pc.datos.ventas.find(function (x) {
          return x.id === id;
        });
        if (!v) return;
        guardar(
          v.items
            .filter(function (it) {
              return it.estado === 'por_pedir' && (!pc.proveedor || it.proveedor === pc.proveedor);
            })
            .map(function (it) {
              return { id: id, idx: it.idx, estado: 'pedido' };
            }),
          'Marcando como pedidos…'
        );
      });
    });
    body.querySelectorAll('[data-pc-copiar]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = pc.datos.porProveedor.find(function (x) {
          return x.proveedor === b.getAttribute('data-pc-copiar');
        });
        if (!p) return;
        copiar(textoPedido(p)).then(function () {
          b.innerHTML = '<i class="fas fa-check" aria-hidden="true"></i> Copiado';
          setTimeout(function () {
            b.innerHTML = '<i class="fas fa-copy" aria-hidden="true"></i> Copiar pedido';
          }, 2000);
        });
      });
    });
    body.querySelectorAll('[data-pc-pedir]').forEach(function (b) {
      b.addEventListener('click', function () {
        var nombre = b.getAttribute('data-pc-pedir');
        var p = pc.datos.porProveedor.find(function (x) {
          return x.proveedor === nombre;
        });
        if (!p) return;
        var ref = $('pc-ref-' + nombre.replace(/\W/g, ''));
        guardar(
          p.lineas
            .filter(function (l) {
              return l.estado === 'por_pedir' && l.pago !== 'sin_pago';
            })
            .map(function (l) {
              return { id: l.id, idx: l.idx, estado: 'pedido', nota: ref && ref.value ? ref.value : undefined };
            }),
          'Marcando como pedidos…'
        );
      });
    });
  }

  window.reikiPanes = window.reikiPanes || {};
  window.reikiPanes.inicio = cargarInicio;
  window.reikiPanes.compras = cargarCompras;
})();
