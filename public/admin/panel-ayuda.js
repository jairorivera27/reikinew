/*
 * Ayuda del panel: guía por rol, qué significa cada campo y glosario.
 * Es la única fuente de los textos de ayuda: los formularios toman de aquí la pista corta de cada campo.
 */
(function () {
  'use strict';

  // nombre del campo en el formulario → pista corta (debajo del campo), ejemplo, si es obligatorio y por qué importa
  var CAMPOS = {
    titulo: { etiqueta: 'Nombre de la venta', corta: 'Si lo dejas vacío se usa el nombre del cliente.', ejemplo: 'Finca La Esperanza', porque: 'Es el título de la tarjeta. Sirve para distinguir dos ventas del mismo cliente.' },
    cot: { etiqueta: 'N.º de cotización', corta: 'De aquí sale el número de pedido.', ejemplo: 'CT-191226-001', obligatorio: true, porque: 'Une la cotización, la venta y el pedido. CT-191226-001 se convierte en PED-191226-001.' },
    total: { etiqueta: 'Valor total', corta: 'Con IVA y envío, sin puntos ni comas.', ejemplo: '4850000', obligatorio: true, porque: 'Contra este valor se calcula el saldo. Si está mal, la venta nunca queda pagada o queda pagada antes de tiempo.' },
    condiciones: { etiqueta: 'Condiciones de pago', corta: 'Porcentajes pactados. 60/30/10 = anticipo, instalación, final.', ejemplo: '60/30/10', porque: 'Dice cuándo se puede cobrar cada parte de un proyecto.' },
    c_nombre: { etiqueta: 'Nombre / razón social', corta: 'Igual a como aparece en la cédula o el RUT.', obligatorio: true, porque: 'Va en la factura electrónica. Si no coincide con el documento, toca anularla con nota crédito.' },
    c_documento: { etiqueta: 'Cédula / NIT', corta: 'Solo números. El NIT, con el dígito de verificación.', ejemplo: '900123456-7', obligatorio: true, porque: 'Sin documento no se puede facturar.' },
    c_correo: { etiqueta: 'Correo de facturación', corta: 'Aquí llegan la factura y los avisos del pedido.', ejemplo: 'cliente@correo.com', obligatorio: true, porque: 'Si está mal escrito, el cliente no recibe la factura, la guía ni la encuesta.' },
    c_celular: { etiqueta: 'Celular', corta: '10 dígitos, sin +57.', ejemplo: '3001234567', obligatorio: true, porque: 'Lo usan la transportadora para entregar y el panel para abrir WhatsApp.' },
    c_ciudad: { etiqueta: 'Ciudad y departamento', corta: 'Con coma: municipio, departamento.', ejemplo: 'La Macarena, Meta', obligatorio: true, porque: 'Sin el departamento no se puede facturar ni cotizar el flete.' },
    c_direccion: { etiqueta: 'Dirección de entrega', corta: 'Completa: barrio, torre, apto o referencia.', ejemplo: 'Cra 10 # 20-30, barrio Centro', obligatorio: true, porque: 'Se imprime en la guía. Una dirección incompleta devuelve el paquete y se paga el flete dos veces.' },
    e_transportadora: { etiqueta: 'Transportadora', corta: 'Se llena sola al comprar la guía en el panel.', porque: 'Escríbela solo si la guía se hizo por fuera.' },
    e_guia: { etiqueta: 'Número de guía', corta: 'Se llena solo al comprar la guía en el panel.', porque: 'Con él el cliente rastrea el envío.' },
    f_numero: { etiqueta: 'Número de factura', corta: 'Se llena solo al emitir la factura. No lo inventes.', ejemplo: 'RK48', porque: 'Al guardarlo, la etapa Factura se cierra y el cliente recibe un correo.' },
    costosAdicionales: { etiqueta: 'Otros costos', corta: 'Uso interno. El cliente no lo ve.', porque: 'Entra en el cálculo del margen real.' },
    monto: { etiqueta: 'Monto del pago', corta: 'Lo que llegó, sin puntos.', ejemplo: '2500000', obligatorio: true, porque: 'Se suma a lo pagado y baja el saldo.' },
    fecha: { etiqueta: 'Fecha del pago', corta: 'Día en que entró el dinero.', porque: 'Debe coincidir con el extracto del banco.' },
    referencia: { etiqueta: 'Referencia del pago', corta: 'Número del comprobante.', porque: 'Permite encontrar el pago en el banco y evita registrarlo dos veces.' },
  };

  var ROLES = { comercial: 'Comercial', compras: 'Compras y logística' };

  var PASOS = {
    comercial: [
      ['Revisa Inicio.', 'Empieza por “Para hacer hoy”: seguimientos, pagos por verificar y cotizaciones sin enviar.'],
      ['Envía la cotización y haz seguimiento.', 'Pestaña Cotizaciones → abre la tarjeta → Enviar al cliente. Después de cada llamada o mensaje usa “Registrar seguimiento” y pon la próxima fecha.'],
      ['Márcala como Aceptada cuando el cliente diga que sí.', 'La venta se crea sola con el cliente, los equipos y el total. Si no compró, márcala Rechazada con el motivo.'],
      ['Completa los datos del cliente.', 'Abre la venta y llena los campos con asterisco. La etapa se cierra sola cuando no falta ninguno.'],
      ['Registra y verifica el pago.', 'Marca “Ya está en la cuenta” solo si lo viste en el banco. Wompi, Addi y SUMAS se verifican solos.'],
      ['Revisa la factura.', 'La prefactura se crea sola en Alegra. Compara cliente, equipos y total antes de emitirla: la DIAN no permite borrarla.'],
      ['Listo: pasa a Compras.', 'Al cerrar tu parte se genera el número de pedido y Compras recibe la tarjeta. No tienes que avisar.'],
    ],
    compras: [
      ['Abre “Por comprar”.', 'Ahí están los equipos de cada pedido. Solo ves ventas que Comercial ya terminó y que tienen número de pedido.'],
      ['Confirma disponibilidad.', 'Abre el pedido → “Preguntar” le escribe al proveedor por WhatsApp. Cuando responda, marca “Tiene todo” o, equipo por equipo, “Lo tiene en…” o “Agotado”.'],
      ['Haz la orden de compra.', 'En “Por comprar” → vista “Por proveedor” → Enviar orden de compra. Queda numerada y los equipos pasan a “Pedido al proveedor”.'],
      ['Marca lo que llega.', 'Cambia cada equipo a “Recibido” cuando el proveedor lo tenga listo o lo entregue.'],
      ['Confirma los datos con el cliente.', 'Usa el botón de WhatsApp: dirección, quién recibe y celular. Al poner la etapa “En curso” sale el correo de confirmación.'],
      ['Compra la guía.', 'Escoge la bodega, revisa peso y medidas, cotiza el flete y compra. Pide confirmación porque la guía se paga.'],
      ['Manda el rótulo y vigila la entrega.', 'Envía el rótulo a la bodega. El rastreo cierra la entrega cuando la transportadora la reporta.'],
    ],
  };

  var CUIDADO = {
    comercial: [
      'Marcar un pago como verificado sin verlo en el banco: Compras empieza a pedir equipos con dinero que no ha llegado.',
      'Emitir la factura con datos errados: solo se corrige con nota crédito.',
      'Cerrar etapas a mano: varias envían un correo al cliente. El panel te avisa antes de enviarlo.',
      'Usar “Pasar a Compras ahora” sin necesidad: es para casos acordados con el administrador.',
      'Descuentos o precios distintos a la cotización: se aprueban primero con el administrador.',
    ],
    compras: [
      'Comprar una guía sin revisar peso y medidas: la transportadora cobra la diferencia.',
      'Comprar dos guías para lo mismo: cada una se cobra. Si te equivocas, anula la que sobra.',
      'Escribirle al cliente el nombre del proveedor o el costo: es información interna.',
      'Marcar “Pedido al proveedor” sin haber enviado la orden: el equipo desaparece de lo pendiente y nadie lo pide.',
      'Cambiar el proveedor por uno más caro: se consulta primero con el administrador.',
    ],
  };

  var GLOSARIO = [
    ['Cotización (CT-…)', 'Propuesta con equipos y precio. Es el número con el que trabaja Comercial.'],
    ['Venta', 'Cotización aceptada. Tiene etapas, pagos, factura y envío.'],
    ['Pedido (PED-…)', 'La misma venta cuando ya pasó a Compras. Lleva los mismos números de la cotización.'],
    ['Etapa', 'Cada paso de la venta. Pendiente: no ha empezado. En curso: se está haciendo. Hecho: terminó. No aplica: esta venta no lo necesita.'],
    ['Saldo', 'Lo que falta por pagar: total menos pagos verificados.'],
    ['Pago por verificar', 'El cliente dice que pagó, pero nadie lo ha visto en el banco.'],
    ['Prefactura', 'Factura en borrador en Alegra. No tiene validez hasta que se emite.'],
    ['Emitir', 'Enviar la factura a la DIAN. No se puede deshacer.'],
    ['Orden de compra', 'Pedido formal y numerado de Reiki al proveedor.'],
    ['Bodega de recogida', 'Lugar de donde sale cada equipo. Si salen de dos bodegas, se hacen dos guías.'],
    ['Guía', 'Documento de la transportadora con su número de rastreo.'],
    ['Rótulo', 'Etiqueta que se pega en cada caja.'],
    ['Flete', 'Valor del transporte.'],
    ['Pre-orden', 'Equipo sin existencias hoy en el proveedor: hay que confirmar la fecha antes de prometerla.'],
    ['NPS', 'De 0 a 10, cuánto nos recomendaría el cliente. 9 y 10 recomiendan; de 0 a 6 hay que llamarlos.'],
    ['RETIE', 'Certificación obligatoria de la instalación eléctrica.'],
    ['AGPE', 'Trámite ante el operador de red para generar energía propia y entregar excedentes.'],
  ];

  var DE_ROL = {
    comercial: ['cot', 'titulo', 'total', 'condiciones', 'c_nombre', 'c_documento', 'c_correo', 'c_celular', 'c_ciudad', 'c_direccion', 'monto', 'fecha', 'referencia', 'f_numero', 'costosAdicionales'],
    compras: ['c_direccion', 'c_ciudad', 'c_celular', 'e_transportadora', 'e_guia'],
  };
  var OTROS_CAMPOS = {
    comercial: [
      ['Próximo seguimiento', 'Fecha para volver a contactar al cliente.', 'Ese día la cotización aparece en “Para hacer hoy”. Sin fecha, se olvida.'],
      ['¿Qué dijo el cliente?', 'Resumen corto de la conversación.', 'Cualquiera del equipo puede continuar la venta.'],
      ['Motivo de rechazo', 'Por qué no compró.', 'Muestra si perdemos por precio, por tiempo o por disponibilidad.'],
      ['Nota interna de la etapa', 'Aclaración para el equipo.', 'El cliente no la ve.'],
    ],
    compras: [
      ['Proveedor', 'Quién vende el equipo.', 'Agrupa las órdenes de compra. “Por confirmar” no se puede pedir.'],
      ['Costo unitario', 'Lo que cobra el proveedor, por unidad.', 'Con él se calcula la ganancia. Es información interna.'],
      ['Compra (estado)', 'Por pedir, Pedido al proveedor, Recibido o No se compra.', 'Mueve el equipo entre listas y cierra solo la etapa de compra.'],
      ['Referencia', 'Número de la orden o de la factura del proveedor.', 'Sirve para reclamar garantías.'],
      ['Recoge en', 'Bodega de donde sale el equipo.', 'Es el origen de la guía. Si está mal, la transportadora va a otro lugar.'],
      ['Cajas, Kg c/u, largo, ancho y alto', 'Peso y medidas de cada caja, en kilos y centímetros.', 'De aquí sale el precio del flete. El panel los estima; corrígelos si tienes la caja real.'],
      ['Recogida en la bodega', 'Día y horas en que pasa la transportadora.', 'La bodega debe estar abierta y con las cajas rotuladas.'],
    ],
  };

  function esc(s) {
    return window.reikiSeg.esc(s);
  }
  function tarjeta(titulo, cuerpo) {
    return '<section class="in-card"><h2 class="in-h">' + esc(titulo) + '</h2>' + cuerpo + '</section>';
  }

  function pintar(box, rolUsuario, ver) {
    if (!box) return;
    var rol = ROLES[rolUsuario] ? rolUsuario : ver || 'comercial';
    var selector =
      rolUsuario === 'admin'
        ? '<div class="ay-roles" role="group" aria-label="Guía de">' +
          Object.keys(ROLES)
            .map(function (r) {
              return '<button type="button" class="ct-chip' + (r === rol ? ' is-active' : '') + '" data-ay-rol="' + r + '">' + esc(ROLES[r]) + '</button>';
            })
            .join('') +
          '</div>'
        : '';
    var filas = DE_ROL[rol]
      .map(function (k) {
        var c = CAMPOS[k];
        return '<tr><td>' + esc(c.etiqueta) + (c.obligatorio ? ' <b class="seg-req">*</b>' : '') + '</td><td>' + esc(c.corta) + (c.ejemplo ? ' <small class="pc-muted">Ej.: ' + esc(c.ejemplo) + '</small>' : '') + '</td><td>' + esc(c.porque) + '</td></tr>';
      })
      .concat(
        OTROS_CAMPOS[rol].map(function (c) {
          return '<tr><td>' + esc(c[0]) + '</td><td>' + esc(c[1]) + '</td><td>' + esc(c[2]) + '</td></tr>';
        })
      )
      .join('');
    box.innerHTML =
      '<header class="pc-head"><h2>Ayuda: ' + esc(ROLES[rol]) + '</h2><p>Cómo se trabaja en el panel, qué va en cada campo y qué cuidar.</p></header>' +
      selector +
      tarjeta(
        'Tu trabajo, paso a paso',
        '<ol class="ay-pasos">' +
          PASOS[rol]
            .map(function (p) {
              return '<li><b>' + esc(p[0]) + '</b> ' + esc(p[1]) + '</li>';
            })
            .join('') +
          '</ol>'
      ) +
      tarjeta(
        'Cuidado con esto',
        '<ul class="ay-lista">' +
          CUIDADO[rol]
            .map(function (x) {
              return '<li>' + esc(x) + '</li>';
            })
            .join('') +
          '</ul>'
      ) +
      tarjeta(
        'Qué va en cada campo',
        '<p class="in-sub2"><b class="seg-req">*</b> Obligatorio.</p><div class="table-wrap"><table class="ay-tabla"><thead><tr><th>Campo</th><th>Qué escribir</th><th>Por qué importa</th></tr></thead><tbody>' + filas + '</tbody></table></div>'
      ) +
      tarjeta(
        'Palabras del panel',
        '<div class="table-wrap"><table class="ay-tabla"><tbody>' +
          GLOSARIO.map(function (g) {
            return '<tr><td>' + esc(g[0]) + '</td><td>' + esc(g[1]) + '</td></tr>';
          }).join('') +
          '</tbody></table></div>'
      );
    box.querySelectorAll('[data-ay-rol]').forEach(function (b) {
      b.addEventListener('click', function () {
        pintar(box, rolUsuario, b.getAttribute('data-ay-rol'));
      });
    });
  }

  window.reikiAyuda = {
    campo: function (n) {
      return CAMPOS[n] || null;
    },
    pintar: pintar,
  };
})();
