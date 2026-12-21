# Admin de pedidos (Reiki)

Stack compatible con el sitio actual:

- **Frontend:** Astro (página SPA en cliente) en `/admin/pedidos`
- **API:** Vercel Serverless (`api/checkout.js` router)
- **Datos:** Upstash Redis / Vercel KV (`checkout-order-store`)
- **PDF:** plantilla de cotización existente (`cotizacion-download`)

## Estructura

```
src/pages/admin/pedidos.astro          # Dashboard (login + kanban + modal)
data/admin-pedidos-mocks.json          # Datos demo solares
api/checkout.js                        # Router de acciones
api/_lib/admin-auth.js
api/_lib/handlers/orders-search.js
api/_lib/handlers/order-status.js
api/_lib/handlers/order-pdf.js
api/_lib/checkout-order-store.js
```

## Acceso

1. URL: https://reikisolar.com.co/admin/pedidos
2. Usuario: `admin` (o `ADMIN_ORDERS_USER`)
3. Contraseña: la que el administrador puso en **Usuarios → Cambiar mi contraseña de administrador**. Antes de ponerla, vale `ADMIN_ORDERS_SECRET` de Vercel; después, esa clave queda anulada.
   Si se olvida: cambiar `ADMIN_ORDERS_SECRET` en Vercel por un valor nuevo y volver a desplegar; con ese valor se entra otra vez como `admin`.
4. Botón **Ver demo** carga mocks sin API

## Estados de gestión (`workflowStatus`)

- `nuevo` → columna Nuevo
- `en_revision` → En revisión
- `cerrado` → Cerrado

(Separado del estado de pago Wompi/Addi: `pending`, `approved`, etc.)
