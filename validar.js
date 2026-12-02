// Funciones puras para leer la respuesta de Gemini y validarla.
// Se usan en index.ts (Supabase) y se prueban con Node (ver pruebas/validar.test.mjs).

export const PROMPT_SISTEMA = `Eres un lector de facturas, tickets y capturas de pago de compras en Venezuela. Recibes una imagen y devuelves SOLO un JSON válido, sin texto antes ni después y sin bloques de código.

Forma exacta del JSON:
{
  "tipo_documento": "factura" | "ticket" | "captura_pago" | "nota_entrega" | "otro",
  "fecha": "AAAA-MM-DD" | null,
  "comercio": texto | null,
  "total_bs": número | null,
  "total_usd_referencia": número | null,
  "medio_pago": "pago_movil" | "tarjeta" | "biopago" | "efectivo" | null,
  "forma_pago": "contado" | "cashea" | "credito" | null,
  "referencia_pago": texto | null,
  "cashea": null | { "inicial_bs": número | null, "cuotas": [ { "fecha": "AAAA-MM-DD" | null, "monto_usd": número | null } ] },
  "items": [ { "nombre": texto, "cantidad": número | null, "unidad": texto | null, "precio_unitario_bs": número | null, "monto_bs": número | null } ],
  "advertencias": [ texto ]
}

Reglas:
1. Los montos van como números con punto decimal. Los tickets venezolanos usan punto para miles y coma para decimales: "1.234,56" es 1234.56.
2. Las fechas vienen como DD/MM/AAAA. Conviértelas a AAAA-MM-DD. Si el año tiene dos dígitos, usa 20 delante.
3. total_bs es el total final pagado en bolívares (Bs, Bs.S o Bs.D). Si el ticket muestra un total en dólares como referencia, ponlo en total_usd_referencia y no lo mezcles con total_bs.
4. Copia los nombres de los productos como están impresos, sin corregirlos ni traducirlos. Si un producto va por peso, pon la cantidad en kilos y la unidad "Kg".
5. medio_pago y forma_pago solo si se ven impresos en la imagen (por ejemplo "Pago Móvil", "Débito", "Biopago", "Cashea", "Crédito"). Si no se ven, ponlos en null. Si aparece Cashea, forma_pago es "cashea" y llena "cashea" con la inicial y las cuotas que se vean; si no se ven, deja "cashea" en null.
6. Si un dato no se ve con claridad, pon null y explica la razón en advertencias. Nunca inventes un producto, un precio, una fecha ni una cuota.
7. Si la suma de los ítems no coincide con el total, no ajustes nada: agrega una advertencia con la diferencia.
8. Si la imagen está borrosa, cortada o no es una factura, devuelve items vacío y explica en advertencias.
9. No incluyas números de cédula, RIF, tarjetas ni cuentas bancarias. Si aparecen, ignóralos.`;

export const TEXTO_USUARIO = 'Lee esta imagen y devuelve el JSON pedido.';

/** Quita ```json ... ``` y recorta al primer { y último }. */
export function limpiarJson(texto) {
  if (typeof texto !== 'string') return '';
  let t = texto.trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a === -1 || b === -1 || b < a) return '';
  return t.slice(a, b + 1);
}

/** Convierte "1.234,56", "1234.56", 1234.56 a número. Devuelve null si no se puede. */
export function aNumero(v) {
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
export function validarLectura(raw, hoy) {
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

  const items = [];
  if (Array.isArray(r.items)) {
    for (const it of r.items.slice(0, 40)) {
      if (!it || typeof it.nombre !== 'string' || !it.nombre.trim()) continue;
      items.push({
        nombre: it.nombre.trim().slice(0, 80),
        cantidad: aNumero(it.cantidad),
        unidad: typeof it.unidad === 'string' ? it.unidad.slice(0, 20) : null,
        precio_unitario_bs: aNumero(it.precio_unitario_bs),
        monto_bs: aNumero(it.monto_bs),
      });
    }
    if (r.items.length > 40) adv.push('La factura tiene más de 40 productos; solo se guardaron los primeros 40.');
  }

  const suma = items.reduce((a, i) => a + (i.monto_bs || 0), 0);
  if (total !== null && suma > 0 && Math.abs(suma - total) / total > 0.02) {
    adv.push(`La suma de los productos (${suma.toFixed(2)}) no coincide con el total (${total.toFixed(2)}). Revisa el total contra el ticket.`);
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
export function procesarRespuestaGemini(respuesta, hoy) {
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
