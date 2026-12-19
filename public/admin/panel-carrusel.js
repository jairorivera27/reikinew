/*
 * Etapas en carrusel: el detalle de cada venta muestra una etapa a la vez, con solo las partes del panel que
 * esa etapa necesita (datos del cliente, pagos, disponibilidad, envío, factura…). Las etapas se cierran solas
 * cuando sus datos quedan completos (lo hace el servidor) y el carrusel pasa a la siguiente.
 */
(function () {
  var S = function () {
    return window.reikiSeg;
  };
  var vista = {}; // id → { key, estado, todo }
  var ICONO = { hecho: '✓', en_curso: '•', no_aplica: '–' };

  function corto(l) {
    var t = String(l || '').replace(/^(Verificación|Generación|Envío|Confirmación|Coordinación) de(l)? (la |los )?/i, '');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function abierta(et) {
    return et.estado !== 'hecho' && et.estado !== 'no_aplica';
  }

  function siguienteAbierta(etapas, desde) {
    for (var i = desde + 1; i < etapas.length; i++) if (abierta(etapas[i])) return i;
    for (var j = 0; j < etapas.length; j++) if (abierta(etapas[j])) return j;
    return -1;
  }

  function esEquipo(it) {
    return !(it.compra && it.compra.estado === 'no_aplica') && it.sku !== 'ENVIO' && !/env[ií]o/i.test(it.nombre || '');
  }

  async function bodegas() {
    try {
      var j = await S().api('envia-estado');
      return j.bodegas || {};
    } catch (e) {
      return {};
    }
  }

  async function contactos() {
    try {
      var j = await S().api('prov-contactos');
      return j.contactos || {};
    } catch (e) {
      return {};
    }
  }

  function refDe(it) {
    if (it.codigoProveedor) return it.codigoProveedor;
    var t = String(it.nombre || '').split(/\s+/).filter(function (w) {
      return w.length >= 5 && /[A-Z]/.test(w) && /\d/.test(w) && !/[a-z]/.test(w);
    });
    return t[0] || '';
  }

  function botonesWa(e, cs) {
    var esc = S().esc;
    var norm = function (x) {
      return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    };
    var porProv = {};
    (e.items || []).forEach(function (it) {
      if (!esEquipo(it) || it.bodega || (it.agotadoEn || []).indexOf(it.proveedor || 'Por confirmar') >= 0) return;
      var p = it.proveedor || 'Por confirmar';
      (porProv[p] = porProv[p] || []).push(it);
    });
    return Object.keys(porProv)
      .map(function (p) {
        var k = Object.keys(cs).find(function (x) {
          return norm(x) === norm(p);
        });
        var c = k ? cs[k] : null;
        var items = porProv[p];
        var saludo = 'Hola' + (c && c.nombre ? ' ' + c.nombre.split(' ')[0] : '') + ', ¿cómo estás? ';
        var txt =
          saludo +
          (items.length > 1 ? '¿Tienes disponibles estos productos?' : '¿Tienes disponible este producto?') +
          '\n\n' +
          items
            .map(function (it) {
              var r = refDe(it);
              return '• ' + it.nombre + (r ? ' — Ref.: ' + r : '') + ' (' + it.cantidad + ' und.)';
            })
            .join('\n') +
          '\n\nGracias. Reiki Energía Solar.';
        var url = (c && c.celular ? 'https://wa.me/' + c.celular : 'https://wa.me/') + '?text=' + encodeURIComponent(txt);
        if (p === 'Por confirmar') return '<p class="pc-muted">' + items.length + ' equipo(s) sin proveedor: asígnalo en "Ver toda la venta" → Equipos y proveedores.</p>';
        return (
          '<a class="btn seg-mini pc-wa' + (c && c.celular ? '' : ' pc-wa--sin') + '" target="_blank" rel="noopener" href="' + esc(url) + '"><i class="fab fa-whatsapp" aria-hidden="true"></i> Preguntar a ' + esc(p) + (c && c.nombre ? ' (' + esc(c.nombre.split(' ')[0]) + ')' : '') + ' · ' + items.length + ' equipo' + (items.length > 1 ? 's' : '') + '</a>' +
          (c && c.celular ? '' : ' <small class="pc-muted">sin número: agrégalo en Por comprar → Contactos de proveedores</small>')
        );
      })
      .join(' ');
  }

  var PROVEEDORES_BASE = ['Autosolar', 'Ingesolar', 'E&M', 'Solaire', 'Suneo Energy', 'Improinde', 'Biosolar', 'GEE Renovables', 'Amara NZero', 'Hardy Solar Energy'];

  function refNombre(it) {
    var t = String(it.nombre || '').split(/\s+/).filter(function (w) {
      return w.length >= 5 && /[A-Z]/.test(w) && /\d/.test(w) && !/[a-z]/.test(w);
    });
    return t[0] || '';
  }

  /** Fila "Buscar con otro proveedor" de un equipo agotado: WhatsApp a cada proveedor que no lo ha negado y selector para asignarlo. */
  function htmlOtroProveedor(it, idx, cs, b, alts) {
    var esc = S().esc;
    var norm = function (x) {
      return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    };
    var vistos = {};
    var todos = [];
    PROVEEDORES_BASE.concat(Object.keys(cs)).concat(Object.keys(b).map(function (k) {
      return b[k].proveedor;
    })).forEach(function (p) {
      if (p && !vistos[norm(p)]) {
        vistos[norm(p)] = 1;
        todos.push(p);
      }
    });
    var agot = (it.agotadoEn || []).map(norm);
    var otros = todos.filter(function (p) {
      return agot.indexOf(norm(p)) < 0;
    });
    var r = refNombre(it);
    var dinero = function (v) {
      return v ? '$' + Number(v).toLocaleString('es-CO') : 'sin precio';
    };
    var listas = (alts || []).length
      ? '<ul class="car-alts">' +
        alts
          .map(function (a) {
            return (
              '<li><b>' + esc(a.proveedor) + '</b>: ' + (a.url ? '<a href="' + esc(a.url) + '" target="_blank" rel="noopener">' + esc(a.nombre) + '</a>' : esc(a.nombre)) +
              (a.sku ? ' <small>(' + esc(a.sku) + ')</small>' : '') + ' · ' + dinero(a.costo) + ' · ' +
              (a.stock === true ? '<span class="oc-badge oc-badge--ok">en stock</span>' : a.stock === false ? '<span class="oc-badge">agotado</span>' : 'stock sin dato') +
              '</li>'
            );
          })
          .join('') +
        '</ul>'
      : '<p class="pc-muted">No aparece en las listas de precios guardadas de otros proveedores; pregunta por WhatsApp.</p>';
    var wa = otros
      .map(function (p) {
        var k = Object.keys(cs).find(function (x) {
          return norm(x) === norm(p);
        });
        var c = k ? cs[k] : null;
        if (!c || !c.celular) return '';
        var txt =
          'Hola ' + (c.nombre ? c.nombre.split(' ')[0] : '') + ', ¿cómo estás? ¿Tienes disponible este producto (o uno equivalente)?\n\n• ' +
          it.nombre + (r ? ' — Ref.: ' + r : '') + ' (' + it.cantidad + ' und.)\n\nGracias. Reiki Energía Solar.';
        return '<a class="btn seg-mini pc-wa" target="_blank" rel="noopener" href="' + esc('https://wa.me/' + c.celular + '?text=' + encodeURIComponent(txt)) + '"><i class="fab fa-whatsapp" aria-hidden="true"></i> ' + esc(p) + '</a>';
      })
      .filter(Boolean)
      .join(' ');
    var sel =
      '<select data-car-prov="' + idx + '" aria-label="Nuevo proveedor de ' + esc(it.nombre) + '"><option value="">Lo tiene… (asignar proveedor)</option>' +
      otros.map(function (p) {
        return '<option value="' + esc(p) + '">' + esc(p) + '</option>';
      }).join('') +
      '</select>';
    return (
      '<tr class="car-agotado"><td></td><td colspan="3"><b>Agotado en ' + esc((it.agotadoEn || []).join(', ')) + '.</b> En las listas de precios de otros proveedores:' + listas + 'Preguntar por WhatsApp: ' +
      (wa || '<span class="pc-muted">sin contactos con WhatsApp</span>') + '<br>' + sel + '</td></tr>'
    );
  }

  function hace(iso) {
    var h = (Date.now() - Date.parse(iso)) / 3600000;
    if (!(h >= 0)) return '';
    if (h < 1) return 'hace ' + Math.max(1, Math.round(h * 60)) + ' min';
    if (h < 48) return 'hace ' + Math.round(h) + ' h';
    return 'hace ' + Math.round(h / 24) + ' días';
  }

  /** Disponibilidad agrupada por proveedor: un bloque por proveedor con su WhatsApp, "Tiene todo" y cada equipo con "Lo tiene" / "Agotado". */
  async function htmlDisponibilidad(e) {
    var esc = S().esc;
    var res = await Promise.all([contactos(), bodegas(), S().api('disp-info', { id: e.id }).catch(function () { return { stock: [] }; })]);
    var cs = res[0];
    var b = res[1];
    var stock = res[2].stock || [];
    var ids = Object.keys(b);
    var norm = function (x) {
      return String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
    };
    var alts = {};
    await Promise.all(
      (e.items || []).map(async function (it, idx) {
        if (!esEquipo(it) || (it.agotadoEn || []).indexOf(it.proveedor || 'Por confirmar') < 0) return;
        try {
          var j = await S().api('prov-alternativas', { nombre: it.nombre, sku: it.sku, excluir: it.agotadoEn });
          alts[idx] = j.alternativas || [];
        } catch (err) {
          alts[idx] = [];
        }
      })
    );
    var grupos = {};
    var orden = [];
    (e.items || []).forEach(function (it, idx) {
      if (!esEquipo(it)) return;
      var p = it.proveedor || 'Por confirmar';
      if (!grupos[p]) {
        grupos[p] = [];
        orden.push(p);
      }
      grupos[p].push({ it: it, idx: idx });
    });
    var badgeStock = function (st) {
      if (!st) return '<span class="disp-tag">sin dato en la revisión diaria</span>';
      if (st.stock === false) return '<span class="disp-tag disp-tag--mal">agotado en la revisión diaria</span>';
      if (st.stockBajo) return '<span class="disp-tag disp-tag--ojo">stock bajo (≤3)</span>';
      return '<span class="disp-tag disp-tag--ok">en stock en la revisión diaria</span>';
    };
    var bloques = orden.map(function (p) {
      var filas = grupos[p];
      var k = Object.keys(cs).find(function (x) {
        return norm(x) === norm(p);
      });
      var c = k ? cs[k] : null;
      var sug = ids.filter(function (x) {
        return norm(b[x].proveedor) && norm(b[x].proveedor) === norm(p);
      });
      var pend = filas.filter(function (f) {
        return !f.it.bodega && !(f.it.compra && /pedido|recibido/.test(f.it.compra.estado)) && (f.it.agotadoEn || []).indexOf(p) < 0;
      });
      var consult = pend.map(function (f) { return f.it.consultadoAt; }).filter(Boolean).sort()[0];
      var estado = !pend.length
        ? '<span class="disp-estado disp-estado--ok">✓ Confirmado</span>'
        : consult
          ? '<span class="disp-estado' + ((Date.now() - Date.parse(consult)) / 3600000 > 4 ? ' disp-estado--tarde' : '') + '">Preguntado ' + esc(hace(consult)) + ', esperando respuesta</span>'
          : '<span class="disp-estado disp-estado--nuevo">Sin preguntar</span>';
      var acciones = '';
      if (pend.length && p !== 'Por confirmar') {
        var txt =
          'Hola' + (c && c.nombre ? ' ' + c.nombre.split(' ')[0] : '') + ', ¿cómo estás? ' +
          (pend.length > 1 ? '¿Tienes disponibles estos productos?' : '¿Tienes disponible este producto?') + '\n\n' +
          pend.map(function (f) {
            var r = refDe(f.it);
            return '• ' + f.it.nombre + (r ? ' — Ref.: ' + r : '') + ' (' + f.it.cantidad + ' und.)';
          }).join('\n') + '\n\nGracias. Reiki Energía Solar.';
        acciones =
          (c && c.celular
            ? '<a class="btn seg-mini pc-wa" data-disp-wa="' + esc(p) + '" target="_blank" rel="noopener" href="' + esc('https://wa.me/' + c.celular + '?text=' + encodeURIComponent(txt)) + '"><i class="fab fa-whatsapp" aria-hidden="true"></i> ' + (consult ? 'Volver a preguntar' : 'Preguntar') + (c.nombre ? ' a ' + esc(c.nombre.split(' ')[0]) : '') + '</a>'
            : '<small class="pc-muted">Sin WhatsApp de ' + esc(p) + ': agrégalo en Por comprar → Contactos de proveedores.</small>') +
          ' <button type="button" class="btn btn-primary seg-mini" data-disp-todo="' + esc(p) + '"' + (sug.length ? '' : ' disabled title="Este proveedor no tiene bodega registrada"') + '>✓ Tiene todo</button>';
      }
      if (p === 'Por confirmar') acciones = '<small class="pc-muted">Asigna el proveedor en "Ver toda la venta" → Equipos y proveedores.</small>';
      var lineas = filas.map(function (f) {
        var it = f.it;
        var idx = f.idx;
        var agotadoAqui = (it.agotadoEn || []).indexOf(p) >= 0;
        var pedido = it.compra && /pedido|recibido/.test(it.compra.estado);
        var der;
        if (it.bodega) {
          der =
            '<span class="oc-badge oc-badge--ok">✓ Lo tiene</span> <small>recoge en</small> <select class="disp-sel" data-car-bodega="' + idx + '" aria-label="Bodega de ' + esc(it.nombre) + '"><option value="">Quitar (no confirmado)</option>' +
            ids.map(function (x) {
              return '<option value="' + esc(x) + '"' + (x === it.bodega ? ' selected' : '') + '>' + esc(b[x].nombre) + '</option>';
            }).join('') + '</select>';
        } else if (pedido) {
          der = '<span class="oc-badge oc-badge--ok">Ya pedido al proveedor</span>';
        } else if (agotadoAqui) {
          der = '<span class="oc-badge">Agotado aquí</span>';
        } else {
          der =
            (sug.length === 1
              ? '<button type="button" class="btn btn-secondary seg-mini" data-disp-si="' + idx + '" data-bodega="' + esc(sug[0]) + '">✓ Lo tiene</button>'
              : '<select class="disp-sel" data-car-bodega="' + idx + '" aria-label="Bodega de ' + esc(it.nombre) + '"><option value="">✓ Lo tiene en…</option>' +
                ids.map(function (x) {
                  return '<option value="' + esc(x) + '">' + esc(b[x].nombre) + (sug.indexOf(x) >= 0 ? ' (sugerida)' : '') + '</option>';
                }).join('') + '</select>') +
            ' <button type="button" class="btn btn-ghost seg-mini" data-car-agotado="' + idx + '">Agotado</button>';
        }
        return (
          '<tr><td>' + esc(it.cantidad) + '</td><td>' + esc(it.nombre) + '<br>' + badgeStock(stock[idx]) +
          ((it.agotadoEn || []).length && !agotadoAqui ? ' <small class="pc-muted">agotado antes en ' + esc(it.agotadoEn.join(', ')) + '</small>' : '') +
          '</td><td class="disp-acc">' + der + '</td></tr>' +
          (agotadoAqui ? htmlOtroProveedor(it, idx, cs, b, alts[idx]) : '')
        );
      }).join('');
      return (
        '<section class="disp-prov"><header><b>' + esc(p) + '</b>' + (c && c.nombre ? ' <small>' + esc(c.nombre) + '</small>' : '') + ' ' + estado + '</header>' +
        (acciones ? '<div class="disp-acciones">' + acciones + '</div>' : '') +
        '<div class="table-wrap car-dispo"><table><tbody>' + lineas + '</tbody></table></div></section>'
      );
    });
    return (
      bloques.join('') +
      '<p class="pc-muted">1) <b>Preguntar</b> abre WhatsApp con todos los equipos pendientes de ese proveedor y deja anotada la hora. 2) Cuando responda: <b>Tiene todo</b> o, equipo por equipo, <b>Lo tiene</b> / <b>Agotado</b> (agotado muestra otros proveedores que lo tienen). Al confirmar todos, la etapa se cierra sola.</p>'
    );
  }

  async function montar(body, e) {
    if (!body || !e || !(e.etapas || []).length) return;
    var esc = S().esc;
    var etapas = e.etapas;
    var v = vista[e.id] || {};
    var idx = etapas.findIndex(function (x) {
      return x.key === v.key;
    });
    // Si la etapa que se estaba viendo se cerró (al guardar), pasar sola a la siguiente abierta
    if (idx >= 0 && v.estado && abierta({ estado: v.estado }) && !abierta(etapas[idx])) {
      var sig = siguienteAbierta(etapas, idx);
      if (sig >= 0) idx = sig;
    }
    if (idx < 0) idx = etapas.findIndex(abierta);
    if (idx < 0) idx = etapas.length - 1;
    var et = etapas[idx];
    vista[e.id] = { key: et.key, estado: et.estado, todo: v.todo };

    // Navegación por etapas
    var nav =
      '<nav class="car-nav" aria-label="Etapas">' +
      etapas
        .map(function (x, i) {
          return '<button type="button" class="car-chip car-chip--' + x.estado + (i === idx ? ' car-chip--actual' : '') + '" data-car-ir="' + i + '" title="' + esc(x.label) + '"><b>' + (ICONO[x.estado] || i + 1) + '</b>' + esc(corto(x.label)) + '</button>';
        })
        .join('') +
      '</nav>';
    var estadoTxt = { pendiente: 'Pendiente', en_curso: 'En curso', hecho: 'Hecha', no_aplica: 'No aplica' }[et.estado] || et.estado;
    var card =
      '<div class="car-card"><p class="modal-kicker">Etapa ' + (idx + 1) + ' de ' + etapas.length + ' · <span class="car-estado">' + esc(estadoTxt) + '</span></p><h3>' + esc(et.label) + '</h3><p class="pc-muted">' + esc(et.ayuda || (S().ayudaEtapa ? S().ayudaEtapa(e.tipo, et.key) : '')) + '</p><div data-car-extra></div></div>';
    var botones =
      '<div class="car-botones"><button type="button" class="btn btn-ghost seg-mini" data-car-ant' + (idx === 0 ? ' disabled' : '') + '>← Anterior</button>' +
      '<span>' +
      (abierta(et) ? '<button type="button" class="btn btn-primary seg-mini" data-car-hecha>Marcar hecha y seguir →</button> ' : '') +
      '<button type="button" class="btn btn-secondary seg-mini" data-car-sig' + (idx === etapas.length - 1 ? ' disabled' : '') + '>Siguiente →</button></span></div>' +
      '<p><button type="button" class="btn btn-ghost seg-mini" data-car-todo>' + (v.todo ? 'Ver por etapas' : 'Ver toda la venta') + '</button></p>';

    var callout = body.querySelector('.seg-callout');
    var wrap = document.createElement('div');
    wrap.className = 'car-wrap';
    wrap.innerHTML = nav + card + botones;
    if (callout) callout.replaceWith(wrap);
    else body.insertBefore(wrap, body.firstChild.nextSibling);
    // Con muchas etapas la barra se desplaza: dejar siempre a la vista la actual
    var barra = wrap.querySelector('.car-nav');
    var actual = wrap.querySelector('.car-chip--actual');
    if (barra && actual) barra.scrollLeft = actual.offsetLeft - barra.offsetLeft - (barra.clientWidth - actual.offsetWidth) / 2;

    // Mostrar solo lo que la etapa necesita
    if (!v.todo) {
      Array.prototype.forEach.call(body.children, function (n) {
        if (n === wrap || n.classList.contains('seg-paso-box') || n.classList.contains('modal-kicker') || n.id === 'seg-modal-title' || n.classList.contains('modal-when')) return;
        if (n.hasAttribute('data-pasos-etapas')) {
          // Solo el renglón de la etapa actual (estado, nota, fecha para el cliente)
          n.querySelector('h3').textContent = 'Estado y nota de la etapa';
          n.querySelectorAll('li.seg-step').forEach(function (li, i) {
            if (i !== idx) li.classList.add('car-oculto');
          });
          return;
        }
        var pasos = (n.getAttribute && n.getAttribute('data-pasos')) || '';
        if (pasos.split(/\s+/).indexOf(et.key) < 0) n.classList.add('car-oculto');
      });
    }

    var extra = wrap.querySelector('[data-car-extra]');
    if (et.key === 'disponibilidad') {
      extra.innerHTML = '<p class="pc-muted">Cargando equipos…</p>';
      extra.innerHTML = await htmlDisponibilidad(e);
      extra.querySelectorAll('[data-car-bodega]').forEach(function (sel) {
        sel.addEventListener('change', async function () {
          sel.disabled = true;
          try {
            var j = await S().api('item-bodega', { id: e.id, idx: Number(sel.getAttribute('data-car-bodega')), bodegaId: sel.value });
            S().upsert(j.expediente);
            S().abrir(e.id);
          } catch (err) {
            sel.disabled = false;
            alert(err.message);
          }
        });
      });
    }

    if (et.key === 'disponibilidad') {
      var accion = async function (el, datos) {
        el.disabled = true;
        try {
          var j = await S().api('item-proveedor', Object.assign({ id: e.id }, datos));
          S().upsert(j.expediente);
          S().abrir(e.id);
        } catch (err) {
          el.disabled = false;
          alert(err.message);
        }
      };
      var refrescar = function (j) {
        S().upsert(j.expediente);
        S().abrir(e.id);
      };
      extra.querySelectorAll('[data-disp-si]').forEach(function (bt) {
        bt.addEventListener('click', async function () {
          bt.disabled = true;
          try {
            refrescar(await S().api('item-bodega', { id: e.id, idx: Number(bt.getAttribute('data-disp-si')), bodegaId: bt.getAttribute('data-bodega') }));
          } catch (err) {
            bt.disabled = false;
            alert(err.message);
          }
        });
      });
      extra.querySelectorAll('[data-disp-todo]').forEach(function (bt) {
        bt.addEventListener('click', async function () {
          bt.disabled = true;
          try {
            refrescar(await S().api('prov-confirmar', { id: e.id, proveedor: bt.getAttribute('data-disp-todo') }));
          } catch (err) {
            bt.disabled = false;
            alert(err.message);
          }
        });
      });
      extra.querySelectorAll('[data-disp-wa]').forEach(function (a) {
        a.addEventListener('click', function () {
          // Abre WhatsApp y anota la hora de la consulta (sin bloquear el enlace)
          S().api('prov-consultado', { id: e.id, proveedor: a.getAttribute('data-disp-wa') })
            .then(function (j) {
              S().upsert(j.expediente);
              setTimeout(function () { S().abrir(e.id); }, 400);
            })
            .catch(function () {});
        });
      });
      extra.querySelectorAll('[data-car-agotado]').forEach(function (bt) {
        bt.addEventListener('click', function () {
          accion(bt, { idx: Number(bt.getAttribute('data-car-agotado')), agotado: true });
        });
      });
      extra.querySelectorAll('[data-car-prov]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          if (sel.value) accion(sel, { idx: Number(sel.getAttribute('data-car-prov')), proveedor: sel.value });
        });
      });
    }

    var ir = function (i, todo) {
      var x = etapas[Math.max(0, Math.min(etapas.length - 1, i))];
      vista[e.id] = { key: x.key, estado: x.estado, todo: todo == null ? v.todo : todo };
      S().abrir(e.id);
      var m = document.querySelector('#seg-modal .modal-card, #seg-modal');
      if (m && m.scrollTo) m.scrollTo(0, 0);
    };
    wrap.querySelectorAll('[data-car-ir]').forEach(function (b) {
      b.addEventListener('click', function () {
        ir(Number(b.getAttribute('data-car-ir')));
      });
    });
    wrap.querySelector('[data-car-ant]').addEventListener('click', function () {
      ir(idx - 1);
    });
    wrap.querySelector('[data-car-sig]').addEventListener('click', function () {
      ir(idx + 1);
    });
    wrap.querySelector('[data-car-todo]').addEventListener('click', function () {
      ir(idx, !v.todo);
    });
    var bh = wrap.querySelector('[data-car-hecha]');
    if (bh)
      bh.addEventListener('click', function () {
        var sel = body.querySelector('[data-etapa="' + et.key + '"]');
        if (!sel) return;
        vista[e.id] = { key: et.key, estado: et.estado, todo: v.todo };
        bh.disabled = true;
        sel.addEventListener('cancelado', function () { bh.disabled = false; }, { once: true });
        sel.value = 'hecho';
        sel.dispatchEvent(new Event('change'));
      });
  }

  window.reikiCarrusel = { montar: montar };
})();
