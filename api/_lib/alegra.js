/**
 * Alegra (facturación electrónica) desde el panel: prefactura en BORRADOR (sin emitir a la DIAN).
 * El usuario la revisa y la emite en Alegra; luego el panel lee el número RK, cierra la etapa de factura
 * y registra el pago en Alegra.
 *
 * Env (Vercel): ALEGRA_EMAIL, ALEGRA_TOKEN (Alegra → Configuración → API - Integraciones).
 * Opcionales: ALEGRA_NUMERACION (15 = RK electrónica), ALEGRA_BANCO (3 = Banco 1),
 *             ALEGRA_IVA19 (4), ALEGRA_IVA_EXCLUIDO (2), ALEGRA_APP_URL.
 */
import { ubicacionOficial } from './validar-cliente.js';
const API = 'https://api.alegra.com/api/v1';
const cfg = () => ({
  email: String(process.env.ALEGRA_EMAIL || '').trim(),
  token: String(process.env.ALEGRA_TOKEN || '').trim(),
  numeracion: String(process.env.ALEGRA_NUMERACION || '15'),
  banco: String(process.env.ALEGRA_BANCO || '3'),
  iva19: String(process.env.ALEGRA_IVA19 || '4'),
  excluido: String(process.env.ALEGRA_IVA_EXCLUIDO || '2'),
  app: String(process.env.ALEGRA_APP_URL || 'https://app.alegra.com').replace(/\/$/, ''),
  plantilla: String(process.env.ALEGRA_PLANTILLA || '2'), // 2 = Clásico (Carta electrónica), la de factura electrónica
});

export function alegraConfigurado() {
  const c = cfg();
  return Boolean(c.email && c.token);
}

export function urlFactura(id) {
  return `${cfg().app}/invoice/view/id/${encodeURIComponent(id)}`;
}

async function alegra(method, path, body) {
  const c = cfg();
  if (!c.email || !c.token) throw new Error('Falta conectar Alegra: agrega ALEGRA_EMAIL y ALEGRA_TOKEN en Vercel.');
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${c.email}:${c.token}`).toString('base64'),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  let j = null;
  try {
    j = txt ? JSON.parse(txt) : null;
  } catch {
    j = { message: txt.slice(0, 200) };
  }
  if (!r.ok) {
    const m0 = j && (j.message || j.error || j.errors);
    const msg = (m0 && (typeof m0 === 'string' ? m0 : m0.message || JSON.stringify(m0))) || `HTTP ${r.status}`;
    console.error('[alegra]', method, path, r.status, txt.slice(0, 800));
    const e = new Error(`Alegra ${r.status}: ${String(msg).slice(0, 300)}`);
    e.status = r.status;
    throw e;
  }
  return j;
}

/* ---------------- IVA por ítem (reglas de Reiki) ---------------- */
const EXCLUIDOS = /(panel|m[oó]dulo fotovolt|inversor|microinversor|reflector|luminaria|l[aá]mpara solar|bomba solar|bombeo|controlador de bomba|variador.*bomba)/i;
const ESTRUCTURA = /(estructura|riel|soporte para panel|kit de montaje)/i;
const GRAVADOS = /(bater[ií]a|medidor|\btc\b|transformador de corriente|breaker|interruptor|dps|supresor|protecci|cable|conector|mc4|estructura|riel|tablero|caja|fusible|wifi|wi-fi|dongle|accesorio|env[ií]o|flete|transporte|mano de obra|instalaci|retie|legalizaci|ingenier)/i;

export function ivaDeItem(it, modo = 'tienda') {
  if (it.iva === 0 || it.iva === 19) return it.iva;
  if (modo === 'todo') return 19;
  const n = `${it.nombre || ''} ${it.categoria || ''}`;
  const cat = String(it.categoria || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/accesorio|protecci|cable|bater|monitoreo|medidor|conector/.test(cat)) return 19;
  if (EXCLUIDOS.test(n) && !/estructura|riel|cable|breaker|dps|supresor/i.test(n)) return 0;
  if (GRAVADOS.test(n)) return 19;
  return 19;
}

/** Elige el modo de IVA ('tienda' o 'todo') que reproduce el total del expediente. */
export function lineasFactura(exp) {
  // Alegra no acepta líneas en $0 (obsequios / incluidos): se mencionan en la anotación de la factura.
  const items = (exp.items || []).filter((it) => Number(it.precioUnit) > 0 && Number(it.cantidad) > 0);
  const sinCosto = (exp.items || []).filter((it) => !(Number(it.precioUnit) > 0) && Number(it.cantidad) > 0).map((it) => `${it.cantidad} ${it.nombre}`);
  const calc = (modo) => {
    const lineas = items.map((it) => {
      const iva = ivaDeItem(it, modo === 'tiendaFinal' ? 'tienda' : modo);
      // La tienda vende las estructuras a precio final (IVA incluido): en la factura la base es precio / 1,19.
      const incluido = modo === 'tiendaFinal' && iva === 19 && ESTRUCTURA.test(`${it.nombre || ''} ${it.categoria || ''}`);
      const precioUnit = incluido ? Math.round((it.precioUnit / 1.19) * 100) / 100 : it.precioUnit;
      const base = precioUnit * it.cantidad;
      return { ...it, precioUnit, iva, base, impuesto: incluido ? it.precioUnit * it.cantidad - base : Math.round(base * (iva / 100)) };
    });
    const total = lineas.reduce((a, l) => a + l.base + l.impuesto, 0);
    return { modo, lineas, total };
  };
  const objetivo = Number(exp.total) || 0;
  const a = calc('tienda');
  const f = calc('tiendaFinal');
  const b = calc('todo');
  const dif = (x) => Math.abs(x.total - objetivo);
  let elegido = a;
  if (objetivo) {
    if (dif(f) < dif(elegido)) elegido = f;
    if (dif(b) < dif(elegido)) elegido = b;
  }
  return { ...elegido, objetivo, diferencia: objetivo ? elegido.total - objetivo : 0, sinCosto };
}

/* ---------------- contacto ---------------- */
// Nombres oficiales DIVIPOLA (los que usa Alegra/DIAN) que difieren del nombre común del municipio.
const NOMBRE_DIVIPOLA = { 'Norte de Santander|Cúcuta': 'San José de Cúcuta' };
function partirCiudad(c) {
  const u = ubicacionOficial(c);
  let city = u.city || '';
  const department = u.department || '';
  let ok = u.ok;
  if (/^san jos[eé] de c[uú]cuta$/i.test(city.trim())) {
    city = 'San José de Cúcuta';
    ok = true;
  } else city = NOMBRE_DIVIPOLA[`${department}|${city}`] || city;
  return { city, department, ok };
}

/** Busca/crea el cliente en Alegra y corrige su ciudad y departamento a los nombres oficiales. */
export async function asegurarContacto(exp) {
  return contactoDe(exp);
}

async function contactoDe(exp) {
  const cl = exp.cliente || {};
  const doc = String(cl.documento || '').replace(/[^\dkK-]/g, '');
  if (!doc) throw new Error('El cliente no tiene cédula o NIT en el expediente.');
  const num = doc.split('-')[0].replace(/\D/g, '');
  const encontrados = await alegra('GET', `/contacts?identification=${encodeURIComponent(num)}&limit=10`);
  const lista = Array.isArray(encontrados) ? encontrados : encontrados?.data || [];
  if (lista.length) {
    // el más reciente con correo
    lista.sort((x, y) => String(y.created_at || y.id).localeCompare(String(x.created_at || x.id)));
    const ct = lista.find((x) => x.email) || lista[0];
    // Ciudad/departamento escritos distinto a la lista oficial (p. ej. en mayúsculas): la DIAN los rechaza al emitir.
    const a = ct.address || {};
    const fuente = a.city && a.department ? `${a.city}, ${a.department}` : cl.ciudad;
    const of = partirCiudad(fuente);
    if (of.ok && (of.city !== a.city || of.department !== a.department)) {
      try {
        await alegra('PUT', `/contacts/${encodeURIComponent(ct.id)}`, {
          name: ct.name,
          identificationObject: ct.identificationObject,
          kindOfPerson: ct.kindOfPerson,
          regime: ct.regime,
          address: { address: a.address || cl.direccion || '', city: of.city, department: of.department, country: 'Colombia' },
        });
        ct.address = { ...a, city: of.city, department: of.department };
      } catch (err) {
        console.warn('[alegra] corregir ciudad del contacto', err?.message || err);
      }
    }
    return { contacto: ct, creado: false };
  }
  // Alegra exige dirección, ciudad y departamento para crear el cliente
  const faltan = [];
  if (!String(cl.direccion || '').trim()) faltan.push('la dirección');
  if (!partirCiudad(cl.ciudad).ok) faltan.push('la ciudad como "Municipio, Departamento" (con el nombre oficial del municipio)');
  if (faltan.length) throw new Error(`Para crear el cliente en Alegra falta ${faltan.join(' y ')} en los datos de la venta.`);
  const esNit = (cl.tipoDoc || '').toUpperCase() === 'NIT' || num.length === 9 || /s\.?a\.?s|ltda|s\.?a\.|e\.?s\.?p|bic|asociaci|comunidad|cooperativa|fundaci|\but\b/i.test(cl.nombre || '');
  const { city, department } = partirCiudad(cl.ciudad);
  const cuerpo = {
    name: cl.nombre,
    identificationObject: esNit ? { type: 'NIT', number: num, dv: doc.includes('-') ? doc.split('-')[1] : undefined } : { type: 'CC', number: num },
    kindOfPerson: esNit ? 'LEGAL_ENTITY' : 'PERSON_ENTITY',
    regime: esNit ? 'COMMON_REGIME' : 'SIMPLIFIED_REGIME',
    email: cl.correo || undefined,
    mobile: String(cl.celular || '').replace(/\D/g, '').slice(-10) || undefined,
    address: { address: cl.direccion || '', city, department, country: 'Colombia' },
    type: ['client'],
  };
  if (!esNit) {
    const p = String(cl.nombre || '').trim().split(/\s+/);
    cuerpo.nameObject = p.length >= 4 ? { firstName: p[0], secondName: p[1], lastName: p[2], secondLastName: p.slice(3).join(' ') } : p.length === 3 ? { firstName: p[0], lastName: p[1], secondLastName: p[2] } : { firstName: p[0] || '', lastName: p.slice(1).join(' ') };
  }
  const c = await alegra('POST', '/contacts', cuerpo);
  return { contacto: c, creado: true };
}

/* ---------------- ítems ---------------- */
/** Unidad de medida DIAN: "service" para envío/instalación/mano de obra, "unit" para equipos. */
function unidadDe(nombre) {
  return /env[ií]o|flete|transporte|instalaci|mano de obra|servicio|visita|retie|tr[aá]mite|legalizaci/i.test(String(nombre || '')) ? 'service' : 'unit';
}

/** Alegra no deja emitir la factura electrónica si un ítem no tiene unidad de medida: se la pone si le falta. */
async function asegurarUnidad(itemId, nombre) {
  const it = await alegra('GET', `/items/${encodeURIComponent(itemId)}`);
  if (it?.inventory?.unit) return { id: String(itemId), ok: true, cambio: false };
  const unit = unidadDe(nombre || it?.name);
  try {
    await alegra('PUT', `/items/${encodeURIComponent(itemId)}`, { inventory: { unit } });
    return { id: String(itemId), ok: true, cambio: true, unit };
  } catch (err) {
    return { id: String(itemId), ok: false, error: err?.message || String(err) };
  }
}

/** Revisa los ítems de una factura (borrador) y les pone la unidad de medida que les falte. */
export async function repararUnidadesFactura(alegraId) {
  const f = await alegra('GET', `/invoices/${encodeURIComponent(alegraId)}`);
  const out = [];
  for (const it of f.items || []) {
    if (!it.id) continue;
    out.push(await asegurarUnidad(it.id, it.name));
  }
  return out;
}

/** Pone en el borrador la plantilla de impresión de factura electrónica (Clásico FE) si tiene otra. */
export async function ajustarPlantillaFactura(alegraId) {
  const c = cfg();
  const f = await alegra('GET', `/invoices/${encodeURIComponent(alegraId)}`);
  if (String(f?.printingTemplate?.id || '') === String(c.plantilla)) return { ok: true, cambio: false };
  try {
    await alegra('PUT', `/invoices/${encodeURIComponent(alegraId)}`, {
      date: f.date,
      dueDate: f.dueDate,
      client: { id: Number(f.client?.id) },
      numberTemplate: f.numberTemplate?.id ? { id: Number(f.numberTemplate.id) } : undefined,
      paymentForm: f.paymentForm || 'CASH',
      paymentMethod: f.paymentMethod || undefined,
      anotation: f.anotation || undefined,
      status: f.status || 'draft',
      printingTemplate: { id: Number(c.plantilla) },
      items: (f.items || []).map((it) => ({
        id: Number(it.id),
        price: Number(it.price),
        quantity: Number(it.quantity),
        discount: Number(it.discount) || 0,
        reference: it.reference || undefined,
        description: it.description || '',
        tax: (it.tax || []).map((t) => ({ id: Number(t.id) })),
      })),
    });
    return { ok: true, cambio: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/** Alegra acepta referencias de máximo 50 caracteres (los slugs de la tienda pueden ser más largos). */
function refAlegra(sku) {
  return String(sku || '').trim().slice(0, 50).replace(/-+$/, '');
}

async function itemDe(linea) {
  const c = cfg();
  const ref = refAlegra(linea.sku);
  const tax = linea.iva === 0 ? c.excluido : c.iva19;
  if (ref) {
    try {
      const r = await alegra('GET', `/items?reference=${encodeURIComponent(ref)}&limit=5`);
      const lista = Array.isArray(r) ? r : r?.data || [];
      const hit = lista.find((x) => String(x.reference || '').trim() === ref && x.status !== 'inactive');
      if (hit) {
        if (!hit.inventory || !hit.inventory.unit) await asegurarUnidad(hit.id, hit.name);
        return hit.id;
      }
    } catch {
      /* se crea */
    }
  }
  const nuevo = await alegra('POST', '/items', {
    name: String(linea.nombre).slice(0, 150),
    reference: ref || undefined,
    price: linea.precioUnit,
    tax: [{ id: Number(tax) }],
    description: '',
    inventory: { unit: unidadDe(linea.nombre) },
  });
  if (!nuevo?.inventory?.unit) await asegurarUnidad(nuevo.id, linea.nombre);
  return nuevo.id;
}

/* ---------------- prefactura (borrador) ---------------- */
/** Crea la prefactura; con alegraId reescribe ese mismo borrador (mismo número) con los datos actuales de la venta. */
export async function crearBorrador(exp, alegraId) {
  const c = cfg();
  const L = lineasFactura(exp);
  if (!L.lineas.length) throw new Error('La venta no tiene ítems para facturar.');
  const { contacto, creado } = await contactoDe(exp);
  const items = [];
  for (const l of L.lineas) {
    const id = await itemDe(l);
    items.push({
      id: Number(id),
      price: l.precioUnit,
      quantity: l.cantidad,
      reference: refAlegra(l.sku) || undefined,
      description: '',
      tax: [{ id: Number(l.iva === 0 ? c.excluido : c.iva19) }],
    });
  }
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const pagos = (exp.pagos || []).filter((p) => p.estado === 'verificado');
  const medio = pagos.length ? String(pagos[pagos.length - 1].medio || '').toLowerCase() : '';
  const ref = exp.cotizacion?.numero ? `Cotización ${exp.cotizacion.numero}` : '';
  // Si ya hay un borrador de esta venta en Alegra (p. ej. de un intento que Alegra rechazó pero guardó), se reutiliza
  if (!alegraId) alegraId = await borradorDeVenta(exp.id).catch(() => '');
  const cuerpo = {
    status: 'draft',
    date: hoy,
    dueDate: hoy,
    client: { id: Number(contacto.id) },
    numberTemplate: { id: Number(c.numeracion) },
    printingTemplate: { id: Number(c.plantilla) },
    paymentForm: 'CASH',
    paymentMethod: /consign|dep[oó]sito/.test(medio) ? 'BANK_DEPOSIT' : /efectivo/.test(medio) ? 'CASH' : 'DEBIT_TRANSFER',
    items,
    anotation: [ref, `Venta ${exp.id}`, L.sinCosto && L.sinCosto.length ? `Incluye sin costo: ${L.sinCosto.join(', ')}` : ''].filter(Boolean).join(' · ').slice(0, 300),
  };
  let inv;
  try {
    inv = await alegra(alegraId ? 'PUT' : 'POST', alegraId ? `/invoices/${encodeURIComponent(alegraId)}` : '/invoices', cuerpo);
  } catch (err) {
    // "La factura quedó en borrador…" (límite del plan): Alegra sí guardó el borrador; se recupera para no duplicarlo
    const id = /borrador/i.test(String(err.message)) ? alegraId || (await borradorDeVenta(exp.id).catch(() => '')) : '';
    if (!id) throw err;
    inv = await alegra('GET', `/invoices/${encodeURIComponent(id)}`);
    inv.avisoAlegra = String(err.message).replace(/^Alegra \d+:\s*/, '');
  }
  return {
    alegraId: String(inv.id),
    aviso: inv.avisoAlegra || '',
    url: urlFactura(inv.id),
    total: Number(inv.total) || L.total,
    totalPanel: L.objetivo,
    diferencia: (Number(inv.total) || L.total) - L.objetivo,
    modoIva: L.modo,
    contacto: { id: String(contacto.id), nombre: contacto.name, creado },
    lineas: L.lineas.map((l) => ({ nombre: l.nombre, cantidad: l.cantidad, base: l.base, iva: l.iva })),
  };
}

/** Borrador en Alegra de una venta del panel (se reconoce por "Venta <id>" en las observaciones). Devuelve el más reciente. */
export async function borradorDeVenta(expId) {
  const lista = await alegra('GET', '/invoices?status=draft&limit=30&order_field=id&order_direction=DESC');
  const hit = (Array.isArray(lista) ? lista : []).find((f) => new RegExp(`Venta ${String(expId).replace(/[-]/g, '\\-')}(\\b|$)`).test(String(f.anotation || '')));
  return hit ? String(hit.id) : '';
}

/** Borra un borrador (nunca una factura emitida). */
export async function borrarBorrador(alegraId) {
  const f = await alegra('GET', `/invoices/${encodeURIComponent(alegraId)}`);
  if (f.status !== 'draft') throw new Error(`La factura ${alegraId} no es un borrador (${f.status}); no se borra.`);
  await alegra('DELETE', `/invoices/${encodeURIComponent(alegraId)}`);
  return { borrado: String(alegraId), anotation: f.anotation || '' };
}

/** Borradores recientes con su venta (para limpiar duplicados). */
export async function borradoresRecientes() {
  const lista = await alegra('GET', '/invoices?status=draft&limit=30&order_field=id&order_direction=DESC');
  return (Array.isArray(lista) ? lista : []).map((f) => ({ id: String(f.id), cliente: f.client?.name, total: Number(f.total) || 0, anotation: f.anotation || '', fecha: f.datetime || f.date }));
}

/** Emite (timbra) a la DIAN una factura en borrador. Devuelve la respuesta de Alegra; quien llama confirma con leerFactura. */
export async function emitirFactura(alegraId) {
  const j = await alegra('POST', '/invoices/stamp', { ids: [String(alegraId)] });
  const lista = Array.isArray(j) ? j : j?.data || j?.invoices || [j];
  const err = lista.map((x) => x && (x.error || x.errors || x.message)).filter(Boolean);
  return { raw: j, detalle: err.length ? (typeof err[0] === 'string' ? err[0] : JSON.stringify(err[0])) : '' };
}

/** Lee la factura en Alegra: ¿sigue en borrador o ya se emitió? */
export async function leerFactura(alegraId) {
  const f = await alegra('GET', `/invoices/${encodeURIComponent(alegraId)}`);
  const emitida = f.status !== 'draft' && Boolean(f.numberTemplate && (f.numberTemplate.fullNumber || f.numberTemplate.number));
  return {
    alegraId: String(f.id),
    estado: f.status,
    emitida,
    numero: f.numberTemplate?.fullNumber || (f.numberTemplate?.number ? `${f.numberTemplate.prefix || ''}${f.numberTemplate.number}` : ''),
    fecha: f.date,
    total: Number(f.total) || 0,
    saldo: Number(f.balance) || 0,
    dian: f.stamp?.legalStatus || '',
    clienteId: f.client?.id ? String(f.client.id) : '',
    pagado: Number(f.totalPaid) || 0,
    pagoIds: (f.payments || []).map((p) => String(p.id)),
  };
}

/** Registra en Alegra el pago de la factura (cuando el panel ya lo tiene verificado). */
export async function registrarPago(factura, exp, monto) {
  const c = cfg();
  const valor = Math.min(Number(monto) || factura.saldo, factura.saldo);
  if (!(valor > 0)) return null;
  const pagos = (exp.pagos || []).filter((p) => p.estado === 'verificado');
  const fecha = pagos.length ? String(pagos[pagos.length - 1].fecha || '').slice(0, 10) : '';
  const medio = pagos.length ? String(pagos[pagos.length - 1].medio || '').toLowerCase() : '';
  const p = await alegra('POST', '/payments', {
    date: fecha || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
    bankAccount: { id: Number(c.banco) },
    paymentMethod: /efectivo/.test(medio) ? 'cash' : /consign|dep[oó]sito/.test(medio) ? 'deposit' : 'transfer',
    type: 'in',
    client: { id: Number(factura.clienteId) },
    invoices: [{ id: Number(factura.alegraId), amount: valor }],
    observations: `Pago de la venta ${exp.id}${exp.cotizacion?.numero ? ' · ' + exp.cotizacion.numero : ''}`,
  });
  return { id: String(p.id), monto: valor };
}
