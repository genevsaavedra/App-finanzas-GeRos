// @ts-nocheck
// Edge Function de Supabase: lee una foto de factura con Gemini.
// La clave de Gemini vive solo aquí, como secreto (GEMINI_API_KEY). Nunca va en la página.
import { createClient } from "npm:@supabase/supabase-js@2";

// ===== Lectura y validación =====
// Funciones puras para leer la respuesta de Gemini y validarla.
// Se usan en index.ts (Supabase) y se prueban con Node (ver pruebas/validar.test.mjs).

const PROMPT_SISTEMA = `Eres un lector de facturas, tickets y capturas de pago de compras en Venezuela. Recibes una imagen y devuelves SOLO un JSON válido, sin texto antes ni después y sin bloques de código.

Forma exacta del JSON:
{
  "tipo_documento": "factura" | "ticket" | "captura_pago" | "nota_entrega" | "otro",
  "fecha": "AAAA-MM-DD" | null,
  "comercio": texto | null,
  "subtotal_bs": número | null,
  "base_imponible_bs": número | null,
  "exento_bs": número | null,
  "iva_bs": número | null,
  "iva_porcentaje": número | null,
  "total_bs": número | null,
  "total_usd_referencia": número | null,
  "medio_pago": "pago_movil" | "tarjeta" | "biopago" | "efectivo" | null,
  "forma_pago": "contado" | "cashea" | "credito" | null,
  "referencia_pago": texto | null,
  "cashea": null | { "inicial_bs": número | null, "cuotas": [ { "fecha": "AAAA-MM-DD" | null, "monto_usd": número | null } ] },
  "items": [ { "nombre": texto, "cantidad": número | null, "unidad": texto | null, "peso_kg": número | null, "precio_unitario_bs": número | null, "monto_bs": número | null, "exento": true | false | null } ],
  "advertencias": [ texto ]
}

Reglas:
1. Los montos van como números con punto decimal. Los tickets venezolanos usan punto para miles y coma para decimales: "1.234,56" es 1234.56.
2. Las fechas vienen como DD/MM/AAAA. Conviértelas a AAAA-MM-DD. Si el año tiene dos dígitos, usa 20 delante.
3. total_bs es el total final pagado en bolívares (Bs, Bs.S o Bs.D). Si el ticket muestra un total en dólares como referencia, ponlo en total_usd_referencia y no lo mezcles con total_bs.
4. Extrae TODOS los productos, uno por línea del ticket, sin saltarte ninguno. Copia los nombres como están impresos, sin corregirlos ni traducirlos. "cantidad" es el número de unidades compradas (1 si no se ve). Si un producto va por peso, pon el peso en kilos en "peso_kg" (convierte gramos a kilos) y la unidad "Kg".
4b. Impuestos: "subtotal_bs" es la línea SUBTOTAL (antes del IVA). "base_imponible_bs" es el monto gravado (puede aparecer como "Base imponible", "B.I.", "Base G" o "Monto gravado"). "exento_bs" es el monto exento (puede aparecer como "Exento" o "E"). "iva_bs" es el monto del IVA y "iva_porcentaje" su porcentaje (normalmente 16). "total_bs" es el TOTAL final a pagar. Si el ticket no muestra alguno de estos, ponlo en null; nunca los calcules tú.
4c. En cada producto, "exento" es true si el ticket lo marca como exento (por ejemplo con una letra E), false si lleva IVA (por ejemplo con una letra G), y null si no se distingue.
5. medio_pago y forma_pago solo si se ven impresos en la imagen (por ejemplo "Pago Móvil", "Débito", "Biopago", "Cashea", "Crédito"). Si no se ven, ponlos en null. Si aparece Cashea, forma_pago es "cashea" y llena "cashea" con la inicial y las cuotas que se vean; si no se ven, deja "cashea" en null.
6. Si un dato no se ve con claridad, pon null y explica la razón en advertencias. Nunca inventes un producto, un precio, una fecha ni una cuota.
7. Si la suma de los ítems no coincide con el total, no ajustes nada: agrega una advertencia con la diferencia.
8. Si la imagen está borrosa, cortada o no es una factura, devuelve items vacío y explica en advertencias.
9. No incluyas números de cédula, RIF, tarjetas ni cuentas bancarias. Si aparecen, ignóralos.`;

const TEXTO_USUARIO = 'Lee esta imagen y devuelve el JSON pedido.';

/** Quita ```json ... ``` y recorta al primer { y último }. */
function limpiarJson(texto) {
  if (typeof texto !== 'string') return '';
  let t = texto.trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a === -1 || b === -1 || b < a) return '';
  return t.slice(a, b + 1);
}

/** Convierte "1.234,56", "1234.56", 1234.56 a número. Devuelve null si no se puede. */
function aNumero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/\s/g, '').replace(/[^\d.,-]/g, '');
  if (!s) return null;
  const c = s.lastIndexOf(','), p = s.lastIndexOf('.');
  if (c > -1 && p > -1) {
    s = c > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (c > -1) {
    const parts = s.split(',');
    s = parts.length > 2 ? parts.slice(0, -1).join('') + '.' + parts[parts.length - 1] : parts.join('.');
  } else if (p > -1) {
    const parts = s.split('.');
    if (parts.length > 2) s = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function fechaValida(s, hoy) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  if (hoy && s > hoy) return null;
  return s;
}

const MEDIOS = { pago_movil: 'pago_movil', tarjeta: 'tarjeta', biopago: 'tarjeta', efectivo: 'efectivo_bs' };
const FORMAS = { contado: 'contado', cashea: 'cashea', credito: 'deuda' };

/**
 * @param {unknown} raw  objeto ya convertido desde el JSON de Gemini
 * @param {string} hoy   fecha de hoy AAAA-MM-DD (para rechazar fechas futuras)
 */
function validarLectura(raw, hoy) {
  const adv = [];
  const r = raw && typeof raw === 'object' ? raw : {};
  if (Array.isArray(r.advertencias)) {
    for (const a of r.advertencias.slice(0, 10)) if (typeof a === 'string' && a.trim()) adv.push(a.trim().slice(0, 200));
  }

  let fecha = fechaValida(r.fecha, hoy);
  if (r.fecha && !fecha) adv.push('La fecha leída no es válida o es futura; escríbela a mano.');

  let total = aNumero(r.total_bs);
  if (total !== null && !(total > 0)) { total = null; adv.push('El total leído no es un monto válido.'); }
  let totalUsd = aNumero(r.total_usd_referencia);
  if (totalUsd !== null && !(totalUsd > 0)) totalUsd = null;

  const nn = (v) => { const x = aNumero(v); return x !== null && x >= 0 ? x : null; };
  const subtotal = nn(r.subtotal_bs), base = nn(r.base_imponible_bs), exento = nn(r.exento_bs), iva = nn(r.iva_bs);
  let ivaPct = nn(r.iva_porcentaje); if (ivaPct !== null && ivaPct > 100) ivaPct = null;
  const items = [];
  if (Array.isArray(r.items)) {
    for (const it of r.items.slice(0, 40)) {
      if (!it || typeof it.nombre !== 'string' || !it.nombre.trim()) continue;
      items.push({
        nombre: it.nombre.trim().slice(0, 80),
        cantidad: aNumero(it.cantidad),
        unidad: typeof it.unidad === 'string' ? it.unidad.slice(0, 20) : null,
        peso_kg: nn(it.peso_kg),
        exento: typeof it.exento === 'boolean' ? it.exento : null,
        precio_unitario_bs: aNumero(it.precio_unitario_bs),
        monto_bs: aNumero(it.monto_bs),
      });
    }
    if (r.items.length > 40) adv.push('La factura tiene más de 40 productos; solo se guardaron los primeros 40.');
  }

  const suma = items.reduce((a, i) => a + (i.monto_bs || 0), 0);
  const refs = [subtotal, base !== null ? base + (exento || 0) : null, total].filter((x) => x !== null && x > 0);
  if (suma > 0 && refs.length && !refs.some((x) => Math.abs(suma - x) / x <= 0.02)) {
    adv.push(`La suma de los productos (${suma.toFixed(2)}) no coincide con el subtotal ni el total leídos (${refs[0].toFixed(2)}). Puede faltar algún producto: revisa contra el ticket.`);
  }
  const tol = Math.max(0.05, (total || subtotal || 0) * 0.005);
  if (subtotal !== null && iva !== null && total !== null && Math.abs(subtotal + iva - total) > tol) {
    adv.push(`Subtotal (${subtotal.toFixed(2)}) + IVA (${iva.toFixed(2)}) no da el total (${total.toFixed(2)}). Revisa esos montos.`);
  }
  if (subtotal === null && base !== null && iva !== null && total !== null && Math.abs(base + (exento || 0) + iva - total) > tol) {
    adv.push(`Base imponible (${base.toFixed(2)}) + IVA (${iva.toFixed(2)})${exento ? ' + exento (' + exento.toFixed(2) + ')' : ''} no da el total (${total.toFixed(2)}). Revisa esos montos.`);
  }
  if (subtotal !== null && base !== null && exento !== null && Math.abs(base + exento - subtotal) > tol) {
    adv.push(`Base imponible (${base.toFixed(2)}) + exento (${exento.toFixed(2)}) no da el subtotal (${subtotal.toFixed(2)}). Revisa esos montos.`);
  }
  if (base !== null && iva !== null && ivaPct !== null && Math.abs(base * ivaPct / 100 - iva) > Math.max(0.05, iva * 0.02)) {
    adv.push(`El IVA leído (${iva.toFixed(2)}) no coincide con ${ivaPct}% de la base imponible (${base.toFixed(2)}).`);
  }

  const medio = typeof r.medio_pago === 'string' ? (MEDIOS[r.medio_pago] || null) : null;
  const forma = typeof r.forma_pago === 'string' ? (FORMAS[r.forma_pago] || null) : null;

  let cashea = null;
  if (forma === 'cashea' && r.cashea && typeof r.cashea === 'object') {
    const inicial = aNumero(r.cashea.inicial_bs);
    const cuotas = [];
    if (Array.isArray(r.cashea.cuotas)) {
      for (const c of r.cashea.cuotas.slice(0, 12)) {
        const m = aNumero(c && c.monto_usd);
        if (m !== null && m > 0) cuotas.push({ fecha: fechaValida(c.fecha, null), monto_usd: Math.round(m * 100) / 100 });
      }
    }
    cashea = { inicial_bs: inicial !== null && inicial >= 0 ? inicial : null, cuotas };
  }

  const tipos = ['factura', 'ticket', 'captura_pago', 'nota_entrega', 'otro'];
  return {
    data: {
      tipo_documento: tipos.includes(r.tipo_documento) ? r.tipo_documento : 'otro',
      fecha,
      comercio: typeof r.comercio === 'string' && r.comercio.trim() ? r.comercio.trim().slice(0, 80) : null,
      subtotal_bs: subtotal,
      base_imponible_bs: base,
      exento_bs: exento,
      iva_bs: iva,
      iva_porcentaje: ivaPct,
      total_bs: total,
      total_usd_referencia: totalUsd,
      medio_pago: medio,
      forma_pago: forma,
      referencia_pago: typeof r.referencia_pago === 'string' ? r.referencia_pago.slice(0, 40) : null,
      cashea,
      items,
    },
    advertencias: adv,
  };
}

/** Texto de la respuesta de Gemini -> { ok, data, advertencias } o { ok:false, codigo } */
function procesarRespuestaGemini(respuesta, hoy) {
  const partes = respuesta && respuesta.candidates && respuesta.candidates[0] && respuesta.candidates[0].content
    && respuesta.candidates[0].content.parts;
  if (!Array.isArray(partes)) return { ok: false, codigo: 'sin_respuesta' };
  const texto = partes.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  const limpio = limpiarJson(texto);
  if (!limpio) return { ok: false, codigo: 'json_invalido' };
  let obj;
  try { obj = JSON.parse(limpio); } catch (_e) { return { ok: false, codigo: 'json_invalido' }; }
  const { data, advertencias } = validarLectura(obj, hoy);
  return { ok: true, data, advertencias };
}

// ===== Fin =====

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODELO = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash-lite";
const LIMITE_DIARIO = Number(Deno.env.get("LIMITE_LECTURAS_DIA") ?? "30");
const MAX_BASE64 = 7_000_000; // ~5 MB de imagen
const TIPOS = ["image/jpeg", "image/png"];

function responder(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

async function llamarGemini(base64: string, mime: string, conMime: boolean) {
  const clave = Deno.env.get("GEMINI_API_KEY");
  if (!clave) throw new Error("falta_clave");
  const cuerpo: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: PROMPT_SISTEMA }] },
    contents: [{
      role: "user",
      parts: [{ text: TEXTO_USUARIO }, { inline_data: { mime_type: mime, data: base64 } }],
    }],
    generationConfig: conMime
      ? { temperature: 0, responseMimeType: "application/json" }
      : { temperature: 0 },
  };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25_000);
  try {
    return await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODELO}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": clave },
        body: JSON.stringify(cuerpo),
        signal: ctl.signal,
      },
    );
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return responder({ ok: false, codigo: "metodo" }, 405);

  // 1) Solo usuarios con sesión iniciada
  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  const usuarioCliente = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u, error: errU } = await usuarioCliente.auth.getUser();
  if (errU || !u?.user) return responder({ ok: false, codigo: "sin_sesion" }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // 2) Revisar el cuerpo
  let body: { image_base64?: string; mime_type?: string };
  try { body = await req.json(); } catch { return responder({ ok: false, codigo: "cuerpo_invalido" }, 400); }
  const base64 = body.image_base64 ?? "";
  const mime = body.mime_type ?? "";
  if (!base64 || !TIPOS.includes(mime)) return responder({ ok: false, codigo: "imagen_invalida" }, 400);
  if (base64.length > MAX_BASE64) return responder({ ok: false, codigo: "imagen_muy_grande" }, 413);

  // 3) Límite diario por usuario
  const desde = new Date(); desde.setUTCHours(0, 0, 0, 0);
  const { count } = await admin.from("lecturas_ia").select("id", { count: "exact", head: true })
    .eq("usuario", u.user.id).gte("creado_en", desde.toISOString());
  if ((count ?? 0) >= LIMITE_DIARIO) {
    return responder({ ok: false, codigo: "limite_diario", limite: LIMITE_DIARIO }, 429);
  }

  // 4) Llamar a Gemini (si el servidor no acepta responseMimeType, reintenta sin él)
  const registrar = (ok: boolean, tin: number | null, tout: number | null, error: string | null) =>
    admin.from("lecturas_ia").insert({ usuario: u.user.id, ok, tokens_entrada: tin, tokens_salida: tout, error });
  try {
    let r = await llamarGemini(base64, mime, true);
    if (r.status === 400) r = await llamarGemini(base64, mime, false);
    if (!r.ok) {
      await registrar(false, null, null, `gemini_${r.status}`);
      return responder({ ok: false, codigo: r.status === 429 ? "gemini_limite" : "no_se_pudo_leer" }, 502);
    }
    const json = await r.json();
    const hoy = new Date().toISOString().slice(0, 10);
    const res = procesarRespuestaGemini(json, hoy);
    const uso = json?.usageMetadata ?? {};
    await registrar(res.ok, uso.promptTokenCount ?? null, uso.candidatesTokenCount ?? null, res.ok ? null : res.codigo ?? null);
    if (!res.ok) return responder({ ok: false, codigo: "no_se_pudo_leer" }, 502);
    return responder({ ok: true, data: res.data, advertencias: res.advertencias });
  } catch (e) {
    const codigo = (e as Error).name === "AbortError" ? "tiempo_agotado" : "no_se_pudo_leer";
    await registrar(false, null, null, codigo);
    return responder({ ok: false, codigo }, 504);
  }
});
