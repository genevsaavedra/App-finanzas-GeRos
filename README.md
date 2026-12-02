# Cuentas de la casa (Supabase + Gemini)

App para Gene y Ros: gastos, ingresos, deudas (Cashea, Manolo, otras) y fotos de facturas leídas con Gemini.

## Cómo se registra una factura
1. Botón **+** → Gasto → sube la foto → **Leer con Gemini** (los campos amarillos los llenó la IA; revísalos).
2. Anota las **3 tasas del día** (dólar BCV, euro BCV, Binance). Se guardan para esa fecha.
3. **¿Cómo se pagó?**
   - **Al contado**: medio (Pago móvil, Tarjeta, Efectivo Bs, Efectivo $) y con qué tasa pagaste.
   - **Cashea**: inicial + con qué medio la pagaste + número de cuotas (fecha y monto editables).
   - **A deuda**: Manolo, u **otra persona/tienda** (nombre, dólares o euros, fecha límite, nota) y un abono opcional.
4. Si la foto no se lee: **Guardar solo la foto** y la completas luego desde Historial.

## Puesta en marcha (en orden)
1. Crea un proyecto en supabase.com.
2. SQL Editor: ejecuta `supabase/schema.sql`, luego `supabase/seed.sql` y `supabase/seed_productos.sql`.
3. Authentication → Providers → Email: **desactiva "Allow new users to sign up"**. Authentication → Users → crea 2 usuarios (tú y Ros) con correo y clave.
4. Clave de Gemini (aistudio.google.com): en Supabase → Edge Functions → Secrets agrega `GEMINI_API_KEY`. Opcional: `GEMINI_MODEL` (por defecto `gemini-3.5-flash-lite`) y `LIMITE_LECTURAS_DIA` (30). **La clave nunca va en config.js ni en el chat.**
5. Sube la función `supabase/functions/leer-factura` (index.ts y validar.js) con la CLI de Supabase: `supabase functions deploy leer-factura` (deja activada la verificación de sesión/JWT).
6. Verifica el nombre del modelo en la documentación de Gemini (cambia con frecuencia) y prueba la función con curl antes de usar la app.
7. Project Settings → API: copia la URL y la **anon key** en `config.js`. Nunca la `service_role`.
8. Sube a tu hosting: index.html, app.js, logic.js, styles.css, config.js, icon.svg, manifest.webmanifest (necesita https).
9. En el teléfono: abre la página, entra y usa "Añadir a pantalla de inicio".

## Pruebas incluidas
`node pruebas/logic.test.js` y `node pruebas/validar.test.mjs` (lógica de dinero y lectura de Gemini).
`pruebas/ui.test.js` prueba la pantalla con una base simulada (necesita Playwright).
