/**
 * SUMAS Pay — Payment Transfer Flow (crédito digital con OTP).
 *
 * Flujo:
 *   1. POST /auth/oauth/token                       → Bearer (mTLS + client_credentials)
 *   2. POST /payment-transfer/customer              → valida cliente, envía OTP, devuelve redirectUrl (10 min)
 *   3. Cliente paga en SUMAS y vuelve a CallbackUrl (?nut=)
 *   4. Webhook firmado (HMAC-SHA256) y/o GET /payment-transfer/transaction/{nut}/status/
 *
 * Env:
 *   SUMAS_ENV=qa|production
 *   SUMAS_CLIENT_ID, SUMAS_CLIENT_SECRET
 *   SUMAS_CERT_B64, SUMAS_KEY_B64   (PEM en base64; en local se usan secrets/sumas/*.crt|*.key)
 *   SUMAS_WEBHOOK_SECRET            (el que se registra con SUMAS junto a la webhook_url)
 *   SUMAS_LOCATION_ID, SUMAS_TERMINAL_ID, SUMAS_CASHIER_ID, SUMAS_SERVICE_NUMBER, SUMAS_CHANNEL_NAME (opcionales)
 *   SUMAS_CUOTAS="1-36"             (cuotas que se ofrecen en el carrito; lista o rangos)
 *   SUMAS_MONTO_MIN=300000, SUMAS_MONTO_MAX=4500000  (rango de compra que SUMAS financia)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';

const PATHS = {
  token: '/api/digital-credits-sumas/auth/oauth/token',
  customer: '/api/digital-credits-sumas/payment-transfer/customer',
  status: (nut) => `/api/digital-credits-sumas/payment-transfer/transaction/${encodeURIComponent(nut)}/status/`,
  health: '/api/digital-credits-sumas-admin/healthcheck',
};

function envStr(name, fallback = '') {
  return String(process.env[name] ?? fallback).trim();
}

export function getSumasConfig() {
  const env = envStr('SUMAS_ENV', 'qa').toLowerCase();
  const isProd = env === 'production' || env === 'prod' || env === 'prd';
  return {
    isProd,
    serviceMode: isProd ? 'PRD' : 'QA',
    // QA documentado por SUMAS. La URL de producción la entrega SUMAS: se exige SUMAS_BASE_URL.
    baseUrl: envStr('SUMAS_BASE_URL') || (isProd ? '' : 'https://apicreditosqa.sumas.co'),
    clientId: envStr('SUMAS_CLIENT_ID'),
    clientSecret: envStr('SUMAS_CLIENT_SECRET'),
    webhookSecret: envStr('SUMAS_WEBHOOK_SECRET'),
    locationId: envStr('SUMAS_LOCATION_ID', 'WEB'),
    terminalId: envStr('SUMAS_TERMINAL_ID', 'TIENDA-WEB'),
    cashierId: envStr('SUMAS_CASHIER_ID', 'WEB'),
    serviceNumber: envStr('SUMAS_SERVICE_NUMBER', 'Tienda Reiki Solar'),
    channelName: envStr('SUMAS_CHANNEL_NAME', 'PaymentTransferFlow'),
    siteUrl: envStr('SUMAS_SITE_URL') || envStr('SITE_URL') || 'https://reikisolar.com.co',
    cuotas: getSumasCuotas(),
    ...getSumasMontos(),
  };
}

/** Cuotas permitidas. Acepta lista y rangos: "1-36" o "3,6,12" o "1-12,18,24". */
export function getSumasCuotas() {
  const out = [];
  for (const part of envStr('SUMAS_CUOTAS', '1-36').split(',')) {
    const m = part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      for (let n = parseInt(m[1], 10); n <= parseInt(m[2], 10); n++) out.push(n);
    } else {
      out.push(parseInt(part, 10));
    }
  }
  const list = out.filter((n) => Number.isInteger(n) && n > 0 && n <= 60);
  return list.length ? Array.from(new Set(list)).sort((a, b) => a - b) : [6];
}

/** Monto mínimo y máximo (COP) que SUMAS financia por compra. */
export function getSumasMontos() {
  const min = parseInt(envStr('SUMAS_MONTO_MIN', '300000'), 10);
  const max = parseInt(envStr('SUMAS_MONTO_MAX', '4500000'), 10);
  return { montoMin: Number.isFinite(min) ? min : 300000, montoMax: Number.isFinite(max) ? max : 4500000 };
}

/** Certificado de cliente (mTLS): base64 en env (Vercel) o archivos en secrets/sumas (local). */
function loadClientCert() {
  const fromB64 = (name) => {
    const v = envStr(name);
    if (!v) return null;
    const txt = v.includes('-----BEGIN') ? v.replace(/\\n/g, '\n') : Buffer.from(v, 'base64').toString('utf8');
    return txt.includes('-----BEGIN') ? txt : null;
  };
  let cert = fromB64('SUMAS_CERT_B64');
  let key = fromB64('SUMAS_KEY_B64');
  if (!cert || !key) {
    const dir = envStr('SUMAS_CERT_DIR') || path.join(process.cwd(), 'secrets', 'sumas');
    try {
      const files = fs.readdirSync(dir);
      const crt = files.find((f) => f.endsWith('.crt'));
      const k = files.find((f) => f.endsWith('.key'));
      if (!cert && crt) cert = fs.readFileSync(path.join(dir, crt), 'utf8');
      if (!key && k) key = fs.readFileSync(path.join(dir, k), 'utf8');
    } catch {
      /* sin archivos locales */
    }
  }
  return cert && key ? { cert, key } : null;
}

let agentCache = null;
function getAgent() {
  if (agentCache) return agentCache;
  const pair = loadClientCert();
  if (!pair) {
    throw Object.assign(new Error('Falta el certificado mTLS de SUMAS (SUMAS_CERT_B64 / SUMAS_KEY_B64).'), {
      code: 'SUMAS_NO_CERT',
    });
  }
  agentCache = new https.Agent({ cert: pair.cert, key: pair.key, keepAlive: true });
  return agentCache;
}

export function isSumasConfigured() {
  const cfg = getSumasConfig();
  return Boolean(cfg.clientId && cfg.clientSecret && loadClientCert());
}

function sumasRequest(method, urlPath, { body, token, timeoutMs = 20000 } = {}) {
  const cfg = getSumasConfig();
  if (!cfg.baseUrl) {
    return Promise.reject(
      Object.assign(new Error('Falta SUMAS_BASE_URL para producción.'), { code: 'SUMAS_NOT_CONFIGURED' })
    );
  }
  const url = new URL(urlPath, cfg.baseUrl);
  const payload = body ? JSON.stringify(body) : null;
  const headers = { Accept: 'application/json', 'User-Agent': 'ReikiSolar/1.0' };
  if (payload) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  if (token) headers.Authorization = `Bearer ${token}`;

  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, agent: getAgent(), timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data;
        try {
          data = text ? JSON.parse(text) : {};
        } catch {
          data = { raw: text.slice(0, 500) };
        }
        resolve({ status: res.statusCode || 0, data });
      });
    });
    req.on('timeout', () => req.destroy(new Error('SUMAS no respondió a tiempo.')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const tokenCache = globalThis.__reikiSumasToken || { value: '', exp: 0 };
globalThis.__reikiSumasToken = tokenCache;

export async function getSumasToken({ force = false } = {}) {
  if (!force && tokenCache.value && Date.now() < tokenCache.exp) return tokenCache.value;
  const cfg = getSumasConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw Object.assign(new Error('Faltan SUMAS_CLIENT_ID / SUMAS_CLIENT_SECRET.'), { code: 'SUMAS_NOT_CONFIGURED' });
  }
  const { status, data } = await sumasRequest('POST', PATHS.token, {
    body: { client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: 'client_credentials' },
  });
  const token = data?.accessToken || data?.access_token;
  if (status !== 200 || !token) {
    throw new Error(`SUMAS OAuth ${status}: ${data?.error_description || data?.messageDetail || data?.error || 'sin token'}`);
  }
  const ttl = Number(data.expiresIn || data.expires_in || 1800);
  tokenCache.value = String(token);
  tokenCache.exp = Date.now() + Math.max(60, ttl - 120) * 1000; // renovar 2 min antes
  return tokenCache.value;
}

/** Llama con token; si el token expiró (401) lo renueva una vez. */
async function authed(method, urlPath, opts = {}) {
  let token = await getSumasToken();
  let r = await sumasRequest(method, urlPath, { ...opts, token });
  if (r.status === 401) {
    token = await getSumasToken({ force: true });
    r = await sumasRequest(method, urlPath, { ...opts, token });
  }
  return r;
}

/** Fecha local de Bogotá en formato YYYY-MM-DDTHH:mm:ss */
export function bogotaIsoNow(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value])
  );
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}:${p.second}`;
}

/** NUT: único por pedido. Usamos el orderId limpio (máx. 100). */
export function nutFromOrderId(orderId) {
  return String(orderId || '')
    .replace(/[^A-Za-z0-9-]/g, '')
    .slice(0, 100);
}

/**
 * Inicia la transacción: SUMAS valida cupo, envía OTP y devuelve redirectUrl.
 * @returns {Promise<{ok:boolean,status:number,redirectUrl?:string,traceId:string,nut:string,messageCode?:number,messageDetail?:string,clientName?:string}>}
 */
export async function createSumasTransaction({ orderId, amount, customerId, phone, installments, callbackUrl, extra }) {
  const cfg = getSumasConfig();
  const nut = nutFromOrderId(orderId);
  const traceId = crypto.randomUUID();
  const body = {
    ServiceNumber: cfg.serviceNumber,
    ServiceMode: cfg.serviceMode,
    ServiceMethod: 'Customer',
    ChannelName: cfg.channelName,
    Transaction: {
      Nut: nut,
      LocationId: cfg.locationId,
      TerminalId: cfg.terminalId,
      TransactionId: nut.slice(0, 50),
      TransactionDate: bogotaIsoNow(),
      CashierId: cfg.cashierId,
      Amount: Math.round(Number(amount) || 0),
    },
    Customer: {
      DocumentType: 1,
      CustomerId: String(customerId || '').replace(/\D/g, '').slice(0, 50),
      Installments: parseInt(installments, 10) || cfg.cuotas[0],
      // Por defecto NO se envía el celular: SUMAS manda el OTP al número registrado del cliente
      // (más seguro y evita fallas si el cliente escribe otro número). SUMAS_ENVIAR_CELULAR=1 lo reactiva.
      ...(phone && envStr('SUMAS_ENVIAR_CELULAR') === '1'
        ? { PhoneNumber: String(phone).replace(/\D/g, '').slice(-10) }
        : {}),
      ...(extra ? { Otros: JSON.stringify(extra) } : {}),
    },
    TraceId: traceId,
    CallbackUrl: callbackUrl,
  };

  const { status, data } = await authed('POST', PATHS.customer, { body });
  return {
    ok: status === 200 && data?.response !== false && Boolean(data?.redirectUrl),
    status,
    nut,
    traceId,
    redirectUrl: data?.redirectUrl || null,
    clientName: data?.clientName || null,
    messageCode: data?.messageCode ?? null,
    messageDetail: data?.messageDetail || data?.message || null,
    raw: data,
  };
}

/** Estado de la transacción: pending | approved | rejected | unknown */
export async function getSumasTransactionStatus(nut) {
  const { status, data } = await authed('GET', PATHS.status(nut));
  // QA responde los campos en la raíz (la doc dice data.*). Ojo: messageCode 1020 "Transacción aprobada"
  // viene aunque status sea "rejected": el estado real es SOLO el campo `status`.
  const d = data?.data && typeof data.data === 'object' ? data.data : data || {};
  return {
    found: status === 200,
    httpStatus: status,
    status: status === 404 ? 'not_found' : String(d.status || d.estado || 'unknown').toLowerCase(),
    statusLabel: d.status_label || null,
    amount: d.amount != null ? Math.round(Number(d.amount)) : null,
    nut: d.nut || nut,
    traceId: d.trace_id || null,
    customerId: d.customer_id || null,
    installments: d.installments ?? null,
    creditNumberSumas: d.credit_number_sumas || null,
    messageCode: d.message_code ?? null,
    messageDetail: d.message_detail || null,
  };
}

export async function sumasHealthcheck() {
  const r = await sumasRequest('GET', PATHS.health);
  return r.status === 200 && r.data?.status === true;
}

/** Serializa como Python json.dumps(obj, sort_keys=True) (separadores ", " y ": ", ASCII escapado). */
function pyJsonDumps(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
  if (typeof value === 'string') {
    return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  }
  if (Array.isArray(value)) return '[' + value.map(pyJsonDumps).join(', ') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => pyJsonDumps(k) + ': ' + pyJsonDumps(value[k])).join(', ') + '}';
}

function sortedCompact(value) {
  if (Array.isArray(value)) return value.map(sortedCompact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortedCompact(value[k])]));
  }
  return value;
}

/**
 * Verifica X-Sumas-Signature (sha256=<hex>) sobre el payload ordenado por clave.
 * @returns {'valid'|'invalid'|'no_secret'}
 */
export function verifySumasSignature(payload, signatureHeader, rawBody = '') {
  const secret = getSumasConfig().webhookSecret;
  if (!secret) return 'no_secret';
  const sig = String(signatureHeader || '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sig)) return 'invalid';
  const candidates = [pyJsonDumps(payload), JSON.stringify(sortedCompact(payload))];
  if (rawBody) candidates.push(rawBody);
  const ok = candidates.some((s) => {
    const expected = crypto.createHmac('sha256', secret).update(s, 'utf8').digest('hex');
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'));
  });
  return ok ? 'valid' : 'invalid';
}

/** Mensaje amigable para el cliente según messageCode de SUMAS. */
export function sumasFriendlyError(code, detail) {
  const map = {
    3001: 'El valor de la compra está fuera del rango que SUMAS financia.',
    3002: 'Ese número de cuotas no está disponible. Elige otro.',
    3003: 'No encontramos tu cédula registrada en SUMAS. Verifica el número o paga con otro medio.',
    3004: 'Tu cuenta SUMAS tiene un bloqueo para pagos. Comunícate con SUMAS.',
    3005: 'Tu cupo SUMAS no alcanza para este valor. Prueba con menos productos o paga con otro medio.',
    4013: 'Tienes una transacción SUMAS en curso. Espera unos minutos e intenta de nuevo.',
    2005: 'SUMAS no pudo enviar el código OTP en este momento. Intenta de nuevo en unos minutos.',
  };
  return map[Number(code)] || detail || 'SUMAS no pudo procesar la solicitud.';
}
