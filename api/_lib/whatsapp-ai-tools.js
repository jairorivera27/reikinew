/**
 * Herramientas del asesor IA de WhatsApp (Claude tool use).
 * Cada herramienta devuelve un objeto plano que se envía a Claude como tool_result (JSON).
 * Las que envían mensajes al cliente (ficha, PDF, link de pago, paso al asesor) lo hacen aquí mismo.
 */
import {
  searchProducts,
  searchProductsLoose,
  getProductById,
  sendProductDetail,
  formatPriceCop,
  recommendProject,
  alternativasAgotadas,
} from './whatsapp-catalog.js';
import {
  addToCart,
  removeFromCart,
  clearCart,
  getCart,
  summarizeCart,
  finalizePdfStub,
  startPurchaseClose,
} from './whatsapp-cart.js';
import { getSession, saveSession } from './whatsapp-session.js';
import {
  notifyOwner,
  postLeadWebhook,
  isBsuid,
  parsePhoneCo,
  formatClientContact,
  getWhatsAppConfig,
} from './whatsapp.js';
import { sendEngineerHandoff } from './whatsapp-atencion.js';
import { asesorDe } from './asesores.js';
import { waCapture } from './whatsapp.js';

const IVA = 0.19;

/** Texto de precio listo para mostrar (mismo criterio que la web y el carrito). */
export function precioTexto(p) {
  const n = Number(p?.precioNum || 0);
  if (!n) return 'Sin precio publicado (lo confirma un asesor)';
  if (p.precioFinal) return `${formatPriceCop(n)} (precio final, IVA incluido)`;
  return `${formatPriceCop(n)} + IVA (total con IVA ${formatPriceCop(n + Math.round(n * IVA))})`;
}

function disponibilidadTexto(stock) {
  const s = String(stock || 'disponible').toLowerCase();
  if (s === 'agotado') return 'agotado';
  if (s === 'pre-orden') return 'pre-orden (se pide al proveedor; el plazo lo confirma el asesor)';
  return 'disponible';
}

function productoParaIa(p) {
  return {
    id: p.slug,
    nombre: p.nombre,
    marca: p.marca || undefined,
    precio: precioTexto(p),
    disponibilidad: disponibilidadTexto(p.stock),
    specs: (p.specs || []).slice(0, 4),
    envio: p.avisoEnvio || 'no incluido; se cotiza según destino',
    link: p.url,
  };
}

export const AI_TOOLS = [
  {
    name: 'buscar_productos',
    description:
      'Busca equipos en el catálogo de la tienda (paneles, inversores, baterías, controladores, protecciones, bombeo, reflectores, accesorios, estructuras, aires acondicionados). Devuelve id, nombre, precio con su IVA, disponibilidad, especificaciones y link. Úsala SIEMPRE antes de dar un precio o decir si hay un equipo.',
    input_schema: {
      type: 'object',
      properties: {
        consulta: {
          type: 'string',
          description: 'Lo que busca el cliente, con marca, potencia o tipo si los dijo (ej. "inversor híbrido 5kW Deye", "panel 550W", "batería litio 48V").',
        },
        categoria: {
          type: 'string',
          enum: [
            'paneles',
            'inversores',
            'baterias',
            'controladores',
            'protecciones',
            'bombeo',
            'reflectores',
            'accesorios',
            'estructuras',
            'aires-acondicionados',
          ],
          description: 'Categoría si es clara.',
        },
        tipo_inversor: {
          type: 'string',
          enum: ['hibrido', 'on-grid', 'off-grid', 'micro'],
          description: 'Solo para inversores, si el cliente lo dijo o se deduce.',
        },
      },
      required: ['consulta'],
    },
  },
  {
    name: 'mostrar_producto',
    description:
      'Envía al cliente la ficha de UN producto (foto, precio, link y botón "Agregar"). Úsala cuando el cliente se interesa por un equipo concreto. Después no repitas toda la ficha en tu texto.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'id del producto (de buscar_productos).' } },
      required: ['id'],
    },
  },
  {
    name: 'agregar_a_cotizacion',
    description: 'Agrega un producto a la cotización (carrito) del cliente.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'id del producto (de buscar_productos).' },
        cantidad: { type: 'integer', minimum: 1, maximum: 99 },
      },
      required: ['id', 'cantidad'],
    },
  },
  {
    name: 'quitar_de_cotizacion',
    description: 'Quita un producto de la cotización. Con id "todo" la vacía.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'id del producto, o "todo".' } },
      required: ['id'],
    },
  },
  {
    name: 'ver_cotizacion',
    description: 'Devuelve los productos, cantidades y totales (con IVA) de la cotización actual.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'generar_pdf_cotizacion',
    description:
      'Genera la cotización formal en PDF con lo que hay en la cotización y se la envía al cliente. Requiere nombre y ciudad del cliente.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        ciudad: { type: 'string' },
        celular: { type: 'string', description: 'Solo si el estado dice que WhatsApp oculta el número.' },
      },
      required: ['nombre', 'ciudad'],
    },
  },
  {
    name: 'enviar_link_pago',
    description:
      'Cuando el cliente quiere comprar/pagar: envía el link de pago en línea (Wompi, Addi, SUMAS), los datos de transferencia y Bre-B, y avisa al equipo comercial. Usa la cotización actual.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre del cliente si lo sabes.' },
        ciudad: { type: 'string', description: 'Ciudad de entrega si la sabes.' },
      },
    },
  },
  {
    name: 'orientar_sistema',
    description:
      'Estimación orientativa del tamaño de un sistema solar (kWp) para un proyecto con instalación. No es una cotización.',
    input_schema: {
      type: 'object',
      properties: {
        ciudad: { type: 'string' },
        consumo_kwh_mes: { type: 'number', description: 'Consumo mensual en kWh, si lo dio.' },
        factura_cop_mes: { type: 'number', description: 'Valor mensual de la factura en pesos, si lo dio (ej. 350000).' },
        objetivo: { type: 'string', enum: ['ahorro', 'respaldo', 'sin_red', 'mixto'] },
        tipo_techo: { type: 'string' },
      },
      required: ['ciudad'],
    },
  },
  {
    name: 'pasar_a_asesor',
    description:
      'Pasa el cliente a la persona de Reiki que lo va a atender (ingeniero o equipo comercial) con un resumen listo, avisa al equipo y le envía al cliente el botón para escribirle. Úsala con proyectos de instalación calificados, posventa (pagos, envíos, garantías, reclamos), cuando el cliente pide una persona o cuando no puedes resolver un tema técnico.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        ciudad: { type: 'string' },
        celular: { type: 'string', description: 'Solo si el estado dice que WhatsApp oculta el número.' },
        motivo: {
          type: 'string',
          enum: ['proyecto_instalacion', 'compra_equipos', 'posventa', 'pide_persona', 'tecnico'],
        },
        prioridad: {
          type: 'string',
          enum: ['alta', 'media', 'baja'],
          description:
            'alta: quiere comprar o instalar pronto, factura alta, empresa/finca o monto grande. media: interés real sin fecha. baja: solo averiguando.',
        },
        resumen: {
          type: 'string',
          description:
            'Resumen útil para el ingeniero en 1-3 frases: qué necesita, dónde, factura o consumo, objetivo, urgencia, presupuesto y equipos de interés si los dijo.',
        },
      },
      required: ['nombre', 'ciudad', 'motivo', 'prioridad', 'resumen'],
    },
  },
];

async function guardarDatosCliente(from, { nombre, ciudad, celular } = {}) {
  const s = await getSession(from);
  if (nombre && String(nombre).trim().length >= 2) s.data.nombre = String(nombre).trim().slice(0, 80);
  if (ciudad && String(ciudad).trim().length >= 2) s.data.ciudad = String(ciudad).trim().slice(0, 80);
  const tel = parsePhoneCo(celular || '');
  if (tel) s.data.telefono = tel;
  await saveSession(from, s);
  return s;
}

function buscar(args) {
  const consulta = String(args.consulta || '').trim();
  if (!consulta) return { encontrados: 0, productos: [] };
  let items = searchProducts(consulta, {
    category: args.categoria,
    inverterType: args.tipo_inversor,
    skipTypeAsk: true,
    limit: 6,
  });
  if (!Array.isArray(items) || items.length === 0) {
    items = searchProductsLoose(consulta, { category: args.categoria, limit: 6 });
  }
  // Primero lo disponible; sin repetir productos con el mismo nombre y precio.
  const orden = { disponible: 0, 'pre-orden': 1, agotado: 2 };
  const vistos = new Set();
  const productos = [...items]
    .sort((a, b) => (orden[a.stock || 'disponible'] ?? 0) - (orden[b.stock || 'disponible'] ?? 0))
    .filter((p) => {
      const k = `${p.nombre}|${p.precioNum}`;
      if (vistos.has(k)) return false;
      vistos.add(k);
      return true;
    })
    .slice(0, 6)
    .map(productoParaIa);
  const agotados = alternativasAgotadas(items.filter((p) => p.stock === 'agotado'));
  return {
    encontrados: productos.length,
    productos,
    alternativas_a_agotados: agotados.length ? agotados : undefined,
    nota: productos.length
      ? 'Muestra máximo 3 opciones (nombre, precio tal cual, disponibilidad). Usa el link o mostrar_producto. No inventes datos fuera de esta lista.'
      : 'No hubo coincidencias. Pide un dato más (marca, potencia, voltaje) o sugiere la tienda https://reikisolar.com.co/tienda.',
  };
}

/**
 * Ejecuta una herramienta.
 * @param {string} name
 * @param {Record<string, any>} args
 * @param {string} from
 * @param {{ simulacion?: boolean }} [ctx]
 */
export async function runAiTool(name, args, from, ctxIn = {}) {
  const cfg = getWhatsAppConfig();
  const store = waCapture.getStore();
  const ctx = store?.simulacion ? { ...ctxIn, simulacion: true } : ctxIn;
  switch (name) {
    case 'buscar_productos':
      return buscar(args || {});

    case 'mostrar_producto': {
      const p = getProductById(args.id);
      if (!p) return { ok: false, error: 'id no encontrado; vuelve a buscar.' };
      await sendProductDetail(from, p, cfg);
      return { ok: true, enviado: 'ficha con foto, precio, link y botón Agregar', producto: productoParaIa(p) };
    }

    case 'agregar_a_cotizacion': {
      const p = getProductById(args.id);
      if (!p) return { ok: false, error: 'id no encontrado; vuelve a buscar.' };
      if (p.stock === 'agotado') {
        const alt = alternativasAgotadas([{ slug: p.slug }]);
        return { ok: false, error: 'Producto agotado; no se agregó.', alternativa: alt[0]?.similar || null };
      }
      const r = await addToCart(from, p.slug, args.cantidad || 1);
      if (!r.ok) return { ok: false, error: r.error };
      return {
        ok: true,
        agregado: `${args.cantidad || 1} × ${p.nombre}`,
        aviso: p.stock === 'pre-orden' ? 'Está en pre-orden: el plazo lo confirma el asesor.' : undefined,
        cotizacion: resumenCotizacion(r.cart),
      };
    }

    case 'quitar_de_cotizacion': {
      if (String(args.id || '').toLowerCase() === 'todo') {
        await clearCart(from);
        return { ok: true, cotizacion: 'vacía' };
      }
      const r = await removeFromCart(from, args.id);
      return r.ok ? { ok: true, cotizacion: resumenCotizacion(r.cart) } : { ok: false, error: r.error };
    }

    case 'ver_cotizacion': {
      const cart = await getCart(from);
      return { ok: true, cotizacion: resumenCotizacion(summarizeCart(cart)) };
    }

    case 'generar_pdf_cotizacion': {
      const cart = await getCart(from);
      if (!cart.items?.length) return { ok: false, error: 'La cotización está vacía; agrega productos primero.' };
      const s = await guardarDatosCliente(from, args);
      if (!s.data.nombre) return { ok: false, error: 'Falta el nombre del cliente.' };
      if (!s.data.ciudad) return { ok: false, error: 'Falta la ciudad del cliente.' };
      if (isBsuid(from) && !parsePhoneCo(s.data.telefono)) {
        return { ok: false, error: 'WhatsApp oculta el número: pide el celular y vuelve a llamar con celular.' };
      }
      if (ctx.simulacion) return { ok: true, enviado: 'PDF (simulado, no se creó)', numero: 'COT-SIMULADA' };
      const r = await finalizePdfStub(from, cfg, { silencioso: true });
      return r?.ok
        ? { ok: true, enviado: `PDF ${r.numero} enviado al cliente`, numero: r.numero, total: r.total }
        : { ok: false, error: 'No se pudo generar el PDF; ya se avisó al equipo. Ofrece pasar_a_asesor.' };
    }

    case 'enviar_link_pago': {
      const cart = await getCart(from);
      if (!cart.items?.length) return { ok: false, error: 'La cotización está vacía; agrega productos primero.' };
      await guardarDatosCliente(from, args);
      if (ctx.simulacion) return { ok: true, enviado: 'link de pago y datos de transferencia (simulado)' };
      const r = await startPurchaseClose(from, cfg, { pausar: false });
      if (r?.agotado) return { ok: false, error: 'Hay productos agotados; ya se le explicó al cliente la alternativa.' };
      if (!r?.ok) return { ok: false, error: 'No se pudo preparar el pago.' };
      return {
        ok: true,
        enviado:
          'Link de pago en línea (Wompi, Addi, SUMAS), transferencia Bancolombia, Bre-B con QR y botón para enviar el comprobante. El equipo ya fue avisado.',
        numero: r.doc?.numero,
      };
    }

    case 'orientar_sistema': {
      let consumo = '';
      if (Number(args.consumo_kwh_mes) > 0) consumo = `${Number(args.consumo_kwh_mes)} kWh`;
      else if (Number(args.factura_cop_mes) > 0) consumo = String(Math.round(Number(args.factura_cop_mes)));
      const obj = { ahorro: 'ahorro', respaldo: 'respaldo', sin_red: 'finca sin red', mixto: 'ambos' }[args.objetivo] || 'ahorro';
      const r = recommendProject({
        consumoMensual: consumo,
        tipoTecho: args.tipo_techo,
        ubicacion: args.ciudad,
        objetivo: obj,
      });
      return {
        tipo_sistema_sugerido: r.resumen,
        kwp_min: r.kwp_min,
        kwp_max: r.kwp_max,
        kwh_mes_estimado: r.kwh_estimado ? Math.round(r.kwh_estimado) : null,
        nota: 'Es orientativo. No des precio de instalación; el diseño y valor final los da el ingeniero sin costo.',
      };
    }

    case 'pasar_a_asesor':
      return pasarAAsesor(from, args || {}, cfg, ctx);

    default:
      return { ok: false, error: 'herramienta desconocida' };
  }
}

function resumenCotizacion(sum) {
  if (!sum || sum.vacio) return 'vacía';
  return {
    productos: sum.items.map((it) => `${it.cantidad} × ${it.nombre} (${it.precio_unitario}${it.precioFinal ? '' : ' + IVA'} c/u)`),
    subtotal: sum.subtotalFmt,
    iva: sum.mostrarIva ? sum.ivaFmt : undefined,
    total: sum.total,
    envio: 'no incluido',
  };
}

const DERIVADO_TTL_MS = 12 * 60 * 60 * 1000;

async function pasarAAsesor(from, args, cfg, ctx) {
  const s = await guardarDatosCliente(from, args);
  const nombre = String(s.data.nombre || '').trim();
  const ciudad = String(s.data.ciudad || '').trim();
  const resumen = String(args.resumen || '').trim();
  if (!nombre) return { ok: false, error: 'Falta el nombre: pídelo (y la ciudad si falta) en un solo mensaje.' };
  if (!ciudad) return { ok: false, error: 'Falta la ciudad: pídela.' };
  if (isBsuid(from) && !parsePhoneCo(s.data.telefono)) {
    return { ok: false, error: 'WhatsApp oculta el número: pide el celular y vuelve a llamar con celular.' };
  }
  if (resumen.length < 10) return { ok: false, error: 'Escribe un resumen útil para el ingeniero.' };

  const yaDerivado = s.data.derivadoAt && Date.now() - Number(s.data.derivadoAt) < DERIVADO_TTL_MS;
  const cart = await getCart(from);
  const sum = summarizeCart(cart);
  const carritoTxt = sum.vacio ? '' : `\nCotización: ${sum.items.map((i) => `${i.cantidad}× ${i.nombre}`).join('; ')} · Total ${sum.total}`;
  const etiqueta = { alta: '🔥 ALTA', media: 'MEDIA', baja: 'baja' }[args.prioridad] || 'MEDIA';
  const motivo = {
    proyecto_instalacion: 'Proyecto con instalación',
    compra_equipos: 'Compra de equipos',
    posventa: 'Posventa',
    pide_persona: 'Pide hablar con una persona',
    tecnico: 'Consulta técnica',
  }[args.motivo] || args.motivo;

  const asesor = await asesorDe(from);
  const aviso =
    `LEAD WhatsApp (asistente IA) · Prioridad ${etiqueta}\n` +
    `Motivo: ${motivo}\n` +
    `${formatClientContact(from, { telefono: s.data.telefono })}\n` +
    `Nombre: ${nombre}\nCiudad: ${ciudad}\n` +
    `Resumen: ${resumen}${carritoTxt}`;

  if (ctx.simulacion) {
    ctx.avisos?.push(aviso);
  } else if (!yaDerivado) {
    const notify = await notifyOwner(aviso, cfg, { asesor });
    await postLeadWebhook({
      tipo: 'derivacion_ia',
      nombre,
      ciudad,
      celular: s.data.telefono || (isBsuid(from) ? 'número oculto' : from),
      identificador: from,
      resumen,
      motivo: args.motivo,
      prioridad: args.prioridad,
      aviso_ok: Boolean(notify?.ok),
      asesor: asesor.display,
    });
  } else {
    // Ya se avisó hace poco: solo un complemento corto para no duplicar el lead.
    await notifyOwner(`Complemento lead ${nombre} (${ciudad}): ${resumen}`, cfg, { asesor });
  }

  s.data.derivadoAt = Date.now();
  s.data.necesidad = resumen.slice(0, 400);
  await saveSession(from, s);

  await sendEngineerHandoff({ to: from, nombre, cotizacionNumero: s.data.lastCotizacionNumero, cfg, asesor });
  return {
    ok: true,
    enviado: `Se avisó al equipo y el cliente recibió el botón para escribir al ${asesor.display}.`,
    nota: 'No repitas el mensaje de cierre. Si el cliente sigue preguntando, sigue ayudándolo aquí.',
  };
}
