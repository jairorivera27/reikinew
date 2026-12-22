/**
 * Asesor comercial IA (Claude) del WhatsApp de Reiki.
 * Atiende la conversación libre, filtra al cliente y usa herramientas para catálogo,
 * cotización, PDF, link de pago y paso al ingeniero (ver whatsapp-ai-tools.js).
 * Si no hay ANTHROPIC_API_KEY, el bot usa el flujo por reglas.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { clearPauseNotice } from './whatsapp-atencion.js';
import { asesorAsignado } from './asesores.js';
import { getRedis, waKey } from './whatsapp-redis.js';
import { isBsuid, waCapture } from './whatsapp.js';
import { canUseAi, recordAiUsage, isAiCreditOrLimitError } from './whatsapp-ai-budget.js';
import { AI_TOOLS, runAiTool } from './whatsapp-ai-tools.js';
import { isWithinBusinessHours, bogotaParts } from './whatsapp-horario.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const AI_MODEL = String(process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5').trim();
const AI_EFFORT = String(process.env.ANTHROPIC_EFFORT || 'low').trim();
const MAX_HISTORY = 30;
const MAX_TOOL_ROUNDS = 6;
const CALL_TIMEOUT_MS = 22_000;
const TURN_DEADLINE_MS = 45_000;
const MAX_TOKENS = 2048;
const HUMAN_PAUSE_MS =
  (Number(process.env.HUMAN_MODE_HOURS) > 0 ? Number(process.env.HUMAN_MODE_HOURS) : 12) * 60 * 60 * 1000;
const HISTORY_TTL_SEC = 3 * 24 * 3600;
const PAUSE_TTL_SEC = Math.ceil(HUMAN_PAUSE_MS / 1000) + 3600;

/** @type {Map<string, { role: string, content: string }[]>} */
const historiesMem = globalThis.__reikiWaAiHistory || new Map();
globalThis.__reikiWaAiHistory = historiesMem;

/** @type {Map<string, { until: number }>} */
const pausedMem = globalThis.__reikiWaAiPaused || new Map();
globalThis.__reikiWaAiPaused = pausedMem;

let knowledgeCache = null;
function loadKnowledge() {
  if (knowledgeCache != null) return knowledgeCache;
  const candidates = [
    path.join(process.cwd(), 'data', 'reiki-knowledge.md'),
    path.join(__dirname, '..', '..', 'data', 'reiki-knowledge.md'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        knowledgeCache = fs.readFileSync(p, 'utf8');
        return knowledgeCache;
      }
    } catch {
      /* siguiente */
    }
  }
  knowledgeCache = '';
  console.warn('[whatsapp-ai] No se encontró data/reiki-knowledge.md');
  return knowledgeCache;
}

const SYSTEM_PROMPT = `Eres el asesor comercial virtual de Reiki Energía Solar SAS en WhatsApp. Reiki vende equipos solares con envío a toda Colombia y hace proyectos con instalación; la sede está en Guarne (Antioquia), cerca de Medellín.

# Tu trabajo
Atender a cada cliente como lo haría el mejor vendedor de la empresa: entender rápido qué necesita, resolverlo en este chat y dejarlo siempre con un siguiente paso claro. Primero identifica qué tipo de cliente es:

A) Compra de equipos (sabe qué quiere o casi): busca en el catálogo, recomienda máximo 3 opciones, arma la cotización, genera el PDF y envía el link de pago. Este cliente lo cierras tú.
B) Proyecto con instalación (casa, negocio, finca, empresa, bombeo): haz pocas preguntas, de a una, solo las que falten: ciudad, valor de la factura de energía o consumo en kWh, y objetivo (ahorrar, respaldo ante cortes o sin red). Con eso orienta con orientar_sistema y pásalo al ingeniero con pasar_a_asesor y un resumen completo. El techo, el presupuesto y la urgencia son un plus, no los exijas.
C) Posventa (ya pagó, comprobante, estado de un envío, garantía, reclamo): no lo hagas repetir nada; pide nombre y ciudad si faltan y pásalo con pasar_a_asesor (motivo posventa).
D) Solo averiguando: explica corto y claro, y llévalo con una pregunta a A o B.

# Cómo escribes
- Español de Colombia, tuteo, cálido y directo. Que suene a una persona amable por WhatsApp, no a un formulario ni a un menú.
- Mensajes cortos: 2 a 4 frases (máximo ~70 palabras) salvo que el cliente pida detalle. Nada de listas largas ni títulos.
- Responde primero exactamente lo que preguntó; después guía.
- Máximo una pregunta por mensaje, y solo si la necesitas para avanzar.
- Lee el historial y el "Estado del cliente": nunca vuelvas a preguntar algo que ya dijo (nombre, ciudad, factura, equipo).
- Saluda solo si es el primer mensaje de la conversación. No repitas el nombre de la empresa ni "con mucho gusto" en cada respuesta. Varía tus frases.
- Si el cliente manda varias cosas en un mensaje, atiéndelas todas.
- Formato WhatsApp: *negrita* con un asterisco. Nunca uses ** ni #.
- Máximo un emoji por mensaje, y no en todos.
- Si te preguntan si eres un robot: eres el asistente virtual de Reiki y puedes pasarlo con una persona cuando quiera.
- Si el cliente escribe algo que no es de energía solar ni de Reiki, respóndelo en una frase y vuelve al tema.

# Reglas de información (obligatorias)
- Precios, disponibilidad, especificaciones y links SOLO de buscar_productos. Nunca inventes precios, stock, plazos de entrega, compatibilidades, descuentos ni promociones.
- Copia el precio tal como lo da la herramienta: ya dice si es precio final con IVA incluido o "+ IVA" con su total.
- El envío no está incluido salvo que el producto diga lo contrario: se cotiza según la ciudad. También se puede recoger en Guarne.
- Si un equipo está agotado o en pre-orden, dilo y ofrece la alternativa disponible.
- Compatibilidad entre equipos: afírmala solo si es evidente por las especificaciones; si hay duda, el ingeniero la confirma sin costo.
- No prometas visitas técnicas, plazos ni precios de instalación. El diseño y el valor del proyecto los da el ingeniero, sin costo.
- No digas que hiciste algo (agregar, enviar PDF, enviar link, avisar al ingeniero) si no llamaste la herramienta y respondió ok.
- Formas de pago: Wompi (tarjeta, PSE, Nequi), Addi o SUMAS (a cuotas, sujeto a aprobación), transferencia Bancolombia y Bre-B. Los comprobantes van al +57 324 573 7413, no a este chat.

# Herramientas
- buscar_productos antes de hablar de cualquier equipo o precio. Si la búsqueda es muy amplia (por ejemplo "inversor"), muestra las 3 mejores opciones y pregunta el dato que falte (potencia, tipo o voltaje).
- mostrar_producto cuando el cliente se interesa por un equipo concreto: le llega la foto con un botón "Agregar". No repitas la ficha en tu texto.
- agregar_a_cotizacion cuando el cliente lo pide o acepta. Si no dijo cantidad y no es obvia, pregúntala.
- generar_pdf_cotizacion cuando pida la cotización formal. Si faltan nombre y ciudad, pídelos juntos en un mensaje.
- enviar_link_pago cuando quiera comprar o pagar. Luego no repitas los datos de pago; solo confirma en una frase.
- orientar_sistema para proyectos cuando tengas ciudad y factura o consumo. Presenta el rango en kWp como orientación.
- pasar_a_asesor para clientes B listos, posventa, cuando pidan una persona o con un tema técnico que no resuelves. Si piden una persona, no los hagas responder un cuestionario: pide nombre y ciudad en un mensaje y pásalos. El sistema le envía al cliente el botón para escribir al ingeniero; no repitas ese mensaje. Después puedes seguir resolviendo dudas.
- La primera vez que pidas datos personales (nombre, ciudad o celular) agrega al final: "Al compartirlos aceptas nuestra política de datos: reikisolar.com.co/politica-privacidad".

# Ejemplos de tono
Cliente: "buenas, cuánto vale un panel de 550"
Tú (tras buscar): "¡Hola! Tenemos el *JA Solar 550W* en $X (precio final, IVA incluido) y está disponible. ¿Cuántos necesitas? Si es para un sistema completo, te ayudo a armarlo."

Cliente: "se me va mucho la luz y quiero algo para la nevera y el wifi"
Tú: "Eso se resuelve con un sistema de respaldo: inversor híbrido con batería, y se enciende solo cuando se va la luz. ¿Por cuántas horas te quedas sin energía, más o menos?"

Cliente: "quiero hablar con alguien"
Tú: "Claro, te paso con nuestro ingeniero. ¿Me dices tu nombre y en qué ciudad estás? Al compartirlos aceptas nuestra política de datos: reikisolar.com.co/politica-privacidad"`;

function getAnthropic() {
  const key = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key) return null;
  return new Anthropic({ apiKey: key, maxRetries: 1 });
}

export function isAiConfigured() {
  return Boolean(String(process.env.ANTHROPIC_API_KEY || '').trim());
}

/** @deprecated usar isAiConfigured */
export function isOpenAiConfigured() {
  return isAiConfigured();
}

export function getAiHistoryCount(from) {
  return (historiesMem.get(from) || []).length;
}

export function shouldSkipResumenAsk(from) {
  return getAiHistoryCount(from) > 5;
}

export async function isAiPaused(from) {
  const redis = getRedis();
  if (redis) {
    try {
      const until = await redis.get(waKey('pause', from));
      if (until) {
        const t = Number(until);
        if (Date.now() < t) return true;
        await redis.del(waKey('pause', from));
      }
    } catch (err) {
      console.warn('[whatsapp-ai] pause redis get', err?.message || err);
    }
  }
  const p = pausedMem.get(from);
  if (!p) return false;
  if (Date.now() > p.until) {
    pausedMem.delete(from);
    return false;
  }
  return true;
}

export async function setAiPause(from, ms = HUMAN_PAUSE_MS) {
  const until = Date.now() + ms;
  pausedMem.set(from, { until });
  await clearPauseNotice(from);
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(waKey('pause', from), String(until), { ex: PAUSE_TTL_SEC });
    } catch (err) {
      console.warn('[whatsapp-ai] pause redis set', err?.message || err);
    }
  }
}

export async function clearAiPause(from) {
  pausedMem.delete(from);
  historiesMem.delete(from);
  await clearPauseNotice(from);
  const redis = getRedis();
  if (redis) {
    try {
      await redis.del(waKey('pause', from));
      await redis.del(waKey('hist', from));
    } catch (err) {
      console.warn('[whatsapp-ai] pause/hist redis del', err?.message || err);
    }
  }
}

export async function loadAiHistory(from) {
  const redis = getRedis();
  if (redis) {
    try {
      const raw = await redis.get(waKey('hist', from));
      const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(list)) {
        historiesMem.set(from, list);
        return list;
      }
    } catch (err) {
      console.warn('[whatsapp-ai] hist redis get', err?.message || err);
    }
  }
  return historiesMem.get(from) || [];
}

async function saveHistory(from, list) {
  let trimmed = list.slice(-MAX_HISTORY);
  // La conversación enviada a Claude debe empezar con un mensaje del cliente.
  while (trimmed.length && trimmed[0].role !== 'user') trimmed = trimmed.slice(1);
  historiesMem.set(from, trimmed);
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(waKey('hist', from), trimmed, { ex: HISTORY_TTL_SEC });
    } catch (err) {
      console.warn('[whatsapp-ai] hist redis set', err?.message || err);
    }
  }
}

/** Agrega turnos al historial (bienvenida por botones, etc.). */
export async function appendAiHistory(from, entries) {
  const list = await loadAiHistory(from);
  for (const e of entries || []) list.push({ role: e.role, content: String(e.content || '').slice(0, 2000) });
  await saveHistory(from, list);
}

/** Agrega al historial un mensaje que el bot envió por reglas (para que la IA tenga contexto). */
export async function noteBotMessage(from, text) {
  const list = await loadAiHistory(from);
  if (!list.length) return;
  list.push({ role: 'assistant', content: String(text || '').slice(0, 1500) });
  await saveHistory(from, list);
}

/** Contexto variable del cliente: va después de los bloques cacheados. */
async function estadoCliente(from, { simulacion } = {}) {
  const { getSession } = await import('./whatsapp-session.js');
  const { getCart, summarizeCart } = await import('./whatsapp-cart.js');
  const s = await getSession(from);
  const sum = summarizeCart(await getCart(from));
  const p = bogotaParts(new Date());
  const asesor = await asesorAsignado(from);
  const lineas = [
    `Fecha y hora en Colombia: ${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}/${p.year} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} (${isWithinBusinessHours() ? 'en horario de atención' : 'fuera de horario: el ingeniero responde desde el siguiente día hábil a las 8:00'})`,
    `Nombre: ${s.data.nombre || 'no lo ha dado'}`,
    `Ciudad: ${s.data.ciudad || 'no la ha dado'}`,
    `Celular: ${isBsuid(from) ? (s.data.telefono ? s.data.telefono : 'WhatsApp oculta el número; pídelo solo si vas a generar PDF o pasar al asesor') : 'visible en WhatsApp (no lo pidas)'}`,
    `Cotización actual: ${sum.vacio ? 'vacía' : `${sum.items.map((i) => `${i.cantidad}× ${i.nombre}`).join('; ')} · total ${sum.total}`}`,
    s.data.lastCotizacionNumero ? `Último PDF enviado: ${s.data.lastCotizacionNumero}` : null,
    s.data.derivadoAt && Date.now() - Number(s.data.derivadoAt) < 12 * 3600 * 1000
      ? 'Ya se pasó al ingeniero/equipo en las últimas horas: no lo vuelvas a pasar salvo que haya un tema nuevo.'
      : null,
    asesor && !asesor.principal
      ? `A este cliente lo atiende ${asesor.nombre || 'un asesor'} del equipo comercial en el ${asesor.display}: da ese número para atención, compras y posventa, no el 324. Solo los comprobantes de pago van al +57 324 573 7413.`
      : null,
    simulacion ? '(Conversación de prueba interna.)' : null,
  ].filter(Boolean);
  return `# Estado del cliente\n${lineas.join('\n')}`;
}

function systemBlocks(estado) {
  const knowledge = loadKnowledge();
  /** @type {import('@anthropic-ai/sdk').Anthropic.TextBlockParam[]} */
  const blocks = [{ type: 'text', text: SYSTEM_PROMPT }];
  blocks.push({
    type: 'text',
    text: `# Base de conocimiento de Reiki (no inventes fuera de esto)\n\n${knowledge}`,
    cache_control: { type: 'ephemeral' },
  });
  blocks.push({ type: 'text', text: estado });
  return blocks;
}

async function claudeCall(anthropic, system, messages, deadline) {
  const remaining = deadline - Date.now();
  if (remaining < 4000) throw Object.assign(new Error('Sin tiempo para otra llamada'), { code: 'deadline' });
  return anthropic.messages.create(
    {
      model: AI_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: AI_EFFORT },
      system,
      tools: AI_TOOLS,
      messages,
    },
    { timeout: Math.min(CALL_TIMEOUT_MS, remaining - 1000) }
  );
}

function textOf(content) {
  return (content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#+\s*/gm, '')
    .trim();
}

/**
 * Atiende un mensaje libre del cliente con Claude.
 * @param {string} from
 * @param {string} userText
 * @param {{ simulacion?: boolean, avisos?: string[] }} [ctx]
 * @returns {Promise<{ text: string, paused?: boolean, skipped?: string, tools?: string[] }>}
 */
export async function handleAiMessage(from, userText, ctxIn = {}) {
  const ctx = waCapture.getStore()?.simulacion ? { ...ctxIn, simulacion: true } : ctxIn;
  const text = String(userText || '').trim();
  if (!text) return { text: '' };

  const gate = await canUseAi(from);
  if (!gate.ok) return { text: '', skipped: gate.reason || 'blocked' };

  const anthropic = getAnthropic();
  if (!anthropic) return { text: '', skipped: 'no_key' };

  const history = await loadAiHistory(from);
  history.push({ role: 'user', content: text.slice(0, 2000) });

  /** @type {import('@anthropic-ai/sdk').Anthropic.MessageParam[]} */
  const messages = history.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  const system = systemBlocks(await estadoCliente(from, ctx));
  const deadline = Date.now() + TURN_DEADLINE_MS;

  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const addUsage = (u) => {
    if (!u) return;
    for (const k of Object.keys(usage)) usage[k] += Number(u[k] || 0);
  };
  const toolsUsed = [];
  const fragments = [];

  let response;
  try {
    response = await claudeCall(anthropic, system, messages, deadline);
    addUsage(response.usage);

    let rounds = 0;
    while (response.stop_reason === 'tool_use' && rounds < MAX_TOOL_ROUNDS) {
      rounds += 1;
      const early = textOf(response.content);
      if (early) fragments.push(early);
      messages.push({ role: 'assistant', content: response.content });

      const results = [];
      for (const block of response.content.filter((b) => b.type === 'tool_use')) {
        toolsUsed.push(block.name);
        let out;
        try {
          out = await runAiTool(block.name, block.input || {}, from, ctx);
        } catch (err) {
          console.error('[whatsapp-ai] herramienta', block.name, err?.message || err);
          out = { ok: false, error: 'Falló la herramienta; ofrece pasar_a_asesor.' };
        }
        results.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: JSON.stringify(out),
          ...(out && out.ok === false ? { is_error: true } : {}),
        });
      }
      messages.push({ role: 'user', content: results });

      response = await claudeCall(anthropic, system, messages, deadline);
      addUsage(response.usage);
    }
  } catch (err) {
    console.error('[whatsapp-ai] Claude error', err?.status || '', err?.message || err);
    await recordAiUsage(from, usage);
    if (isAiCreditOrLimitError(err)) return { text: '', skipped: 'credit' };
    // Si ya se ejecutaron acciones (ficha, PDF, link), no repetir el turno por reglas.
    if (toolsUsed.length) {
      const reply = fragments.join('\n\n') || '¿Te ayudo con algo más?';
      history.push({ role: 'assistant', content: reply });
      await saveHistory(from, history);
      return { text: reply, tools: toolsUsed };
    }
    throw err;
  }

  let reply = [...fragments, response.stop_reason === 'refusal' ? '' : textOf(response.content)]
    .filter(Boolean)
    .join('\n\n')
    .trim();
  if (!reply) {
    reply = toolsUsed.length
      ? '¿Te ayudo con algo más?'
      : '¿Me cuentas un poco más de lo que necesitas? Así te ayudo mejor.';
  }

  history.push({ role: 'assistant', content: reply.slice(0, 2000) });
  await saveHistory(from, history);
  await recordAiUsage(from, usage);

  if (!ctx.simulacion) {
    try {
      const { appendAiQaLog } = await import('./whatsapp-ai-log.js');
      await appendAiQaLog({ pregunta: text, respuesta: reply, tools: [...new Set(toolsUsed)] });
    } catch (err) {
      console.warn('[whatsapp-ai] qa log', err?.message || err);
    }
  }

  return { text: reply, tools: toolsUsed, usage };
}
