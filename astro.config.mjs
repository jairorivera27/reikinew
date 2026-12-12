import crypto from 'node:crypto';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { loadEnv } from 'vite';
import { addiApiDevPlugin } from './scripts/lib/addi-api-dev-plugin.mjs';
import { whatsappApiDevPlugin } from './scripts/lib/whatsapp-api-dev-plugin.mjs';

/** Firma Wompi en desarrollo (misma ruta que en Vercel: /api/wompi-integrity). */
function wompiIntegrityDevPlugin() {
  return {
    name: 'wompi-integrity-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathOnly = (req.url || '').split('?')[0];
        if (pathOnly !== '/api/wompi-integrity') {
          next();
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'Solo se admite POST.' }));
          return;
        }
        const env = loadEnv(server.config.mode, server.config.envDir || process.cwd(), '');
        const secret = String(env.WOMPI_INTEGRITY_SECRET || '').trim();
        if (!secret) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: false,
              error: 'Falta WOMPI_INTEGRITY_SECRET en .env (panel Wompi → Desarrolladores → Secreto de integridad).',
            })
          );
          return;
        }
        try {
          const raw = await new Promise((resolve, reject) => {
            const chunks = [];
            req.on('data', (c) => chunks.push(c));
            req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            req.on('error', reject);
          });
          const body = JSON.parse(raw || '{}');
          const reference = body.reference;
          const amountInCents = body.amountInCents;
          const currency = body.currency != null ? String(body.currency) : 'COP';
          if (reference == null || reference === '' || amountInCents == null || Number.isNaN(Number(amountInCents))) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: 'reference y amountInCents son obligatorios.' }));
            return;
          }
          const concat = String(reference) + String(amountInCents) + currency + secret;
          const integrity = crypto.createHash('sha256').update(concat, 'utf8').digest('hex');
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: true, integrity }));
        } catch (_e) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'No se pudo generar la firma de integridad.' }));
        }
      });
    },
  };
}

/**
 * Blog: la página ya muestra el título como H1. Si el artículo empieza con "# Título", ese H1 se quita
 * (era un H1 repetido) y cualquier otro "# " del cuerpo baja a H2. Así cada artículo tiene un solo H1.
 */
function remarkBlogUnSoloH1() {
  return (tree, file) => {
    const ruta = String(file?.path || file?.history?.[0] || '').replace(/\\/g, '/');
    if (!ruta.includes('/content/blog/')) return;
    let antesDeOtroTitulo = true;
    tree.children = tree.children.filter((nodo) => {
      if (nodo.type !== 'heading') return true;
      if (nodo.depth === 1) {
        if (antesDeOtroTitulo) {
          antesDeOtroTitulo = false;
          return false;
        }
        nodo.depth = 2;
      }
      antesDeOtroTitulo = false;
      return true;
    });
  };
}

/**
 * Blog: una tabla con muchas columnas puede ser más ancha que la columna del artículo y ensanchaba toda la
 * página (scroll lateral en tablet; en celular quedaba cortada). Cada <table> del blog queda dentro de
 * <div class="tabla-scroll">, que se desplaza de lado dentro del artículo cuando la tabla no cabe.
 */
function rehypeBlogTablasDesplazables() {
  return (tree, file) => {
    const ruta = String(file?.path || file?.history?.[0] || '').replace(/\\/g, '/');
    if (!ruta.includes('/content/blog/')) return;
    const envolverTablas = (nodo) => {
      if (!Array.isArray(nodo.children)) return;
      nodo.children = nodo.children.map((hijo) => {
        if (hijo.type === 'element' && hijo.tagName === 'table') {
          return { type: 'element', tagName: 'div', properties: { className: ['tabla-scroll'] }, children: [hijo] };
        }
        envolverTablas(hijo);
        return hijo;
      });
    };
    envolverTablas(tree);
  };
}

export default defineConfig({
  output: 'static', // Mantener static - los endpoints API funcionan en desarrollo
  markdown: {
    remarkPlugins: [remarkBlogUnSoloH1],
    rehypePlugins: [rehypeBlogTablasDesplazables],
  },
  site: 'https://www.reikisolar.com.co',
  prefetch: true,
  integrations: [react()],
  compressHTML: true,
  redirects: {
    '/servicios/energia-solar': '/servicios/energia-solar-residencial',
    '/servicios/meditacion-guiada': '/servicios/energia-solar-empresas',
    '/servicios/reiki-tradicional': '/servicios/bombeo-solar',
    '/servicios/limpieza-energetica': '/servicios/energia-solar-movil',
    '/tienda/categoria/monitoreo-medicion': '/tienda/categoria/accesorios',
    '/tienda/categoria/cargadores-para-carro': '/tienda/categoria/accesorios',
    '/tienda/panel-solar-monocristalino-felicity-1kw-3004613': '/tienda/inversor-cargador-felicity-1000-w-12-v-ivcm1012-lv',
  },
  build: {
    inlineStylesheets: 'auto',
    assets: '_assets',
  },
  vite: {
    plugins: [wompiIntegrityDevPlugin(), addiApiDevPlugin(), whatsappApiDevPlugin()],
    build: {
      cssMinify: true,
      minify: 'terser',
      terserOptions: {
        compress: {
          drop_console: true,
          drop_debugger: true,
        },
      },
    },
  },
});
