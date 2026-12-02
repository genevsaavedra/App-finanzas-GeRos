// Edge Function de Supabase: lee una foto de factura con Gemini.
// La clave de Gemini vive solo aquí, como secreto (GEMINI_API_KEY). Nunca va en la página.
import { createClient } from "npm:@supabase/supabase-js@2";
import { PROMPT_SISTEMA, TEXTO_USUARIO, procesarRespuestaGemini } from "./validar.js";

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
