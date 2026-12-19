/* Cuentas de la casa — pantalla. Usa Logica (logic.js) para todo lo de dinero. */
(function () {
  'use strict';
  var L = window.Logica, CFG = window.APP_CONFIG || {};
  var $ = function (s) { return document.querySelector(s); };
  var app = $('#app'), tabs = $('#tabs'), sheet = $('#sheet'), toastEl = $('#toast');

  function esc(s) {
    var m = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": '#39' };
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&' + m[c] + ';'; });
  }
  function num(x) { var v = L.parseNum(x); return isFinite(v) ? v : 0; }
  function usd(x) { return x == null || isNaN(x) ? '—' : (x < 0 ? '-$' : '$') + Math.abs(x).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function bs(x) { return x == null || isNaN(x) ? '—' : 'Bs ' + Number(x).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function unid(x, m) { return (m === 'EUR' ? '€' : '$') + Number(x).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fechaCorta(s) { if (!s) return ''; var p = s.split('-'); return p[2] + '/' + p[1]; }
  function fechaLarga(s) { var m = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']; var p = s.split('-'); return +p[2] + ' ' + m[+p[1] - 1] + ' ' + p[0]; }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function toast(msg, err) { toastEl.textContent = msg; toastEl.className = 'toast' + (err ? ' err' : ''); toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { toastEl.hidden = true; }, 3200); }

  /* ---------- Supabase ---------- */
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) {
    app.innerHTML = '<div class="card login"><h2>Falta configurar</h2><p class="muted">Abre <b>config.js</b> y pega la URL y la anon key de tu proyecto de Supabase (ver README).</p></div>';
    return;
  }
  if (!window.supabase) { app.innerHTML = '<div class="card login"><h2>No cargó la librería</h2><p class="muted">Revisa tu conexión a internet y recarga.</p></div>'; return; }
  var sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

  /* ---------- estado ---------- */
  var S = {
    user: null, por: store('por') || (CFG.PERSONAS || [])[0] || '', tab: 'resumen', qInicio: L.quincenaInicio(L.hoy()), resumenModo: 'quincena',
    filtro: 'todos', busq: '', fIni: '', fFin: '',
    movs: [], deudas: [], tasas: {}, lista: [], productos: [], cfg: { tope_viveres: 65 },
    vComercios: [], vMensual: [], vDeudasRes: [],
    thumbs: {}, cargando: false, error: '', f: null, editLista: false, loginMsg: ''
  };
  var tasaClaves = ['dolar', 'euro', 'binance'];
  var tasaNombre = { dolar: 'Dólar BCV', euro: 'Euro BCV', binance: 'Binance' };

  async function loadAll() {
    S.cargando = true; S.error = '';
    try {
      var r = await Promise.all([
        sb.from('movimientos').select('*').order('fecha', { ascending: false }).order('creado_en', { ascending: false }).limit(3000),
        sb.from('saldo_deudas').select('*').order('fecha_limite', { ascending: true, nullsFirst: false }),
        sb.from('tasas').select('*').order('fecha', { ascending: false }).limit(400),
        sb.from('lista_compras').select('*').order('orden', { ascending: true }),
        sb.from('productos').select('*').order('nombre', { ascending: true }).limit(2000),
        sb.from('config').select('*'),
        sb.from('v_gastos_comercio_mes').select('*').limit(200),
        sb.from('v_resumen_mensual').select('*').limit(24),
        sb.from('v_deudas_resumen').select('*')
      ]);
      for (var i = 0; i < r.length; i++) if (r[i].error) throw r[i].error;
      S.movs = r[0].data || []; S.deudas = r[1].data || [];
      S.tasas = {}; (r[2].data || []).forEach(function (t) { S.tasas[t.fecha] = { dolar: t.dolar, euro: t.euro, binance: t.binance }; });
      S.lista = r[3].data || []; S.productos = r[4].data || [];
      (r[5].data || []).forEach(function (c) { if (c.clave === 'tope_viveres') S.cfg.tope_viveres = +c.valor || 65; });
      S.vComercios = r[6].data || [];
      S.vMensual = r[7].data || [];
      S.vDeudasRes = r[8].data || [];
    } catch (e) { S.error = 'No pude cargar los datos: ' + (e.message || e); }
    S.cargando = false; render();
  }

  /* ---------- sesión ---------- */
  async function iniciar() {
    var r = await sb.auth.getSession();
    S.user = r.data && r.data.session ? r.data.session.user : null;
    sb.auth.onAuthStateChange(function (_e, ses) { var u = ses ? ses.user : null; var cambio = (!!u) !== (!!S.user); S.user = u; if (cambio) { if (u) loadAll(); else render(); } });
    if (S.user) loadAll(); else render();
    document.addEventListener('visibilitychange', function () { if (!document.hidden && S.user && !S.f) loadAll(); });
  }

  /* ---------- helpers de datos ---------- */
  function movsDe(i) { return L.resumen(S.movs, i, L.quincenaFin(i)); }
  function tasasHoy() { return S.tasas; }
  function ultimaTasa(tipo, fecha) { return L.tasaDe(S.tasas, fecha, tipo); }
  function pendientes() { return S.movs.filter(function (m) { return m.estado === 'pendiente'; }); }
  function urlFoto(path) {
    if (!path) return Promise.resolve(null);
    if (S.thumbs[path]) return Promise.resolve(S.thumbs[path]);
    return sb.storage.from('facturas').createSignedUrl(path, 3600).then(function (r) { if (r.data && r.data.signedUrl) { S.thumbs[path] = r.data.signedUrl; return r.data.signedUrl; } return null; }).catch(function () { return null; });
  }
  function cargarMiniaturas() {
    document.querySelectorAll('img[data-foto]').forEach(function (img) {
      if (img.getAttribute('src')) return;
      urlFoto(img.getAttribute('data-foto')).then(function (u) { if (u) img.setAttribute('src', u); });
    });
  }

  /* ---------- pantallas ---------- */
  function render() {
    if (!S.user) { tabs.hidden = true; return renderLogin(); }
    tabs.hidden = false;
    document.querySelectorAll('.tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === S.tab; b.classList.toggle('on', on);
      var dot = b.querySelector('.dot'); if (dot) dot.remove();
      if (b.getAttribute('data-tab') === 'historial' && pendientes().length) b.insertAdjacentHTML('beforeend', '<span class="dot">' + pendientes().length + '</span>');
    });
    var h = '<div class="top"><div><div class="brand">Cuentas de la casa <span class="sub">v10</span></div><div class="sub">Hola, ' + esc(S.por || '') + ' · <button class="btn small ghost" data-act="salir">Salir</button></div></div>' +
      '<div class="sub">' + (S.cargando ? 'Actualizando…' : '') + '</div></div>';
    if (S.error) h += '<div class="banner err"><span>' + esc(S.error) + '</span><button class="btn small" data-act="recargar">Reintentar</button></div>';
    h += ({ resumen: pantallaResumen, compras: pantallaCompras, deudas: pantallaDeudas, historial: pantallaHistorial }[S.tab] || pantallaResumen)();
    app.innerHTML = h;
    cargarMiniaturas();
  }

  function renderLogin() {
    app.innerHTML = '<form class="card login" data-form="login"><div class="brand">Cuentas de la casa</div><p class="sub">Entra con el correo y la clave que creaste en Supabase.</p>' +
      '<label class="lb" for="em">Correo</label><input class="in" id="em" type="email" autocomplete="username" required>' +
      '<label class="lb" for="pw">Clave</label><input class="in" id="pw" type="password" autocomplete="current-password" required>' +
      '<label class="lb" for="qp">¿Quién eres?</label><select class="in" id="qp">' + (CFG.PERSONAS || ['Yo']).map(function (p) { return '<option' + (p === S.por ? ' selected' : '') + '>' + esc(p) + '</option>'; }).join('') + '</select>' +
      (S.loginMsg ? '<div class="msg">' + esc(S.loginMsg) + '</div>' : '') +
      '<div class="actions"><button class="btn primary" type="submit">Entrar</button></div></form>';
  }

  function rangoResumen() {
    if (S.resumenModo === 'mes') {
      var d = L.aFecha(S.qInicio), y = d.getUTCFullYear(), m = d.getUTCMonth();
      var ini = L.ymdDe(new Date(Date.UTC(y, m, 1)));
      var fin = L.ymdDe(new Date(Date.UTC(y, m + 1, 0)));
      var meses = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
      return { ini: ini, fin: fin, lbl: meses[m] + ' ' + y };
    }
    var f = L.quincenaFin(S.qInicio);
    return { ini: S.qInicio, fin: f, lbl: fechaCorta(S.qInicio) + ' → ' + fechaCorta(f) };
  }

  function svgDona(grupos, porGrupo, total) {
    if (!grupos.length || !(total > 0)) return '';
    var colores = ['var(--accent)', 'var(--good)', 'var(--warn)', 'var(--bad)', '#4E79A7', '#7A6FA0'];
    var r = 48, cx = 64, cy = 64, circ = 2 * Math.PI * r, offset = 0;
    var segs = grupos.map(function (g, idx) {
      var val = porGrupo[g] || 0, frac = val / total, dash = frac * circ;
      var col = colores[idx % colores.length];
      var s = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="18" stroke-dasharray="' + dash.toFixed(2) + ' ' + circ.toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '"></circle>';
      offset += dash;
      return s;
    }).join('');
    var leg = grupos.map(function (g, idx) {
      var val = porGrupo[g] || 0, pct = Math.round(val / total * 100);
      var col = colores[idx % colores.length];
      return '<div class="leg-item"><div class="leg-lbl"><span class="leg-dot" style="background:' + col + '"></span><span>' + esc(g) + '</span></div><span class="num">' + pct + '% · ' + usd(val) + '</span></div>';
    }).join('');
    return '<div class="donut-wrap"><svg class="donut-svg" viewBox="0 0 128 128" aria-label="Distribución de gastos">' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="var(--surface2)" stroke-width="18"></circle>' +
      segs + '</svg><div class="donut-legend">' + leg + '</div></div>';
  }

  function pantallaResumen() {
    var rg = rangoResumen(), i = rg.ini, fin = rg.fin, r = L.resumen(S.movs, i, fin), h = '';
    var hoy = L.hoy(), tDolar = ultimaTasa('dolar', fin);
    var aBs = function (u) { return tDolar && tDolar.valor > 0 ? '<div class="bs">' + bs(u * tDolar.valor) + '</div>' : ''; };

    h += '<div class="card">' +
      '<div class="seg" style="margin-bottom:10px">' +
        '<button type="button" class="' + (S.resumenModo === 'quincena' ? 'on' : '') + '" data-act="modoRes" data-v="quincena">Quincena</button>' +
        '<button type="button" class="' + (S.resumenModo === 'mes' ? 'on' : '') + '" data-act="modoRes" data-v="mes">Mes</button>' +
      '</div>' +
      '<div class="qnav"><button class="btn small" data-act="qprev" aria-label="Anterior">‹</button><div class="lbl">' + rg.lbl + '</div><button class="btn small" data-act="qnext" aria-label="Siguiente">›</button></div>' +
      '<div class="tiles" style="margin-top:12px">' +
      '<div class="tile k-in"><div class="k">Entró</div><div class="v">' + usd(r.ingresos) + '</div>' + aBs(r.ingresos) + '</div>' +
      '<div class="tile k-out"><div class="k">Salió</div><div class="v">' + usd(r.salio) + '</div>' + aBs(r.salio) + '</div>' +
      '<div class="tile k-left"><div class="k">Queda</div><div class="v">' + usd(r.queda) + '</div>' + aBs(r.queda) + '</div>' +
      '<div class="tile k-cred"><div class="k">A crédito</div><div class="v">' + usd(r.aCredito) + '</div>' + aBs(r.aCredito) + '</div></div>' +
      '<p class="sub" style="margin-top:8px">Todo en $ al dólar BCV del día. “Salió” es lo que de verdad pagaste; “A crédito” es lo que quedó debiéndose.</p></div>';

    var viv = r.porCategoria['Víveres'] || 0, tope = S.cfg.tope_viveres * (S.resumenModo === 'mes' ? 2 : 1), est = L.estadoTope(viv, tope);
    var vivPct = tope > 0 ? Math.min(100, Math.round(viv / tope * 100)) : 0;
    h += '<div class="card"><div class="rowx"><h3>Víveres</h3><span class="pill ' + (est === 'pasado' ? 'bad' : est === 'cerca' ? 'warn' : 'good') + '">' + vivPct + '% · ' + usd(viv) + ' de ' + usd(tope) + '</span></div>' +
      '<div class="bar ' + (est === 'pasado' ? 'bad' : est === 'cerca' ? 'warn' : 'good') + '"><i style="width:' + vivPct + '%"></i></div>' +
      (S.resumenModo === 'mes' ? '<div class="sub" style="margin-top:6px">Tope mensual auto-ajustado (2× quincena).</div>' : '') + '</div>';

    var grupos = L.GRUPOS.filter(function (g) { return r.porGrupo[g] > 0; });
    h += '<div class="card"><h3>En qué se fue (compras)</h3>';
    if (!grupos.length) h += '<div class="empty"><b>Todavía nada</b>Registra una compra con el botón +.</div>';
    else {
      h += svgDona(grupos, r.porGrupo, r.compras);
      grupos.forEach(function (g) {
        var cats = Object.keys(r.porCategoria).filter(function (c) { return L.grupoDe(c) === g; }).sort(function (a, b) { return r.porCategoria[b] - r.porCategoria[a]; });
        h += '<div class="grp"><div class="gh"><b>' + esc(g) + '</b><span class="num">' + usd(r.porGrupo[g]) + '</span></div><div class="bar"><i style="width:' + (r.compras > 0 ? r.porGrupo[g] / r.compras * 100 : 0) + '%"></i></div>' +
          '<div class="sub">' + cats.map(function (c) { return esc(c) + ' ' + usd(r.porCategoria[c]); }).join(' · ') + '</div></div>';
      });
    }
    h += '</div>';

    var prox = S.deudas.filter(function (d) { return d.saldo > 0 && d.fecha_limite && d.fecha_limite <= fin; }).slice(0, 6);
    h += '<div class="card"><h3>Deudas que vencen en este periodo o antes</h3>';
    if (!prox.length) h += '<div class="empty">Nada pendiente para este periodo.</div>';
    prox.forEach(function (d) { h += '<div class="li" data-act="pagarDeuda" data-id="' + d.id + '"><div class="l"><div class="t">' + esc(d.nombre) + '</div><div class="m">' + fechaLarga(d.fecha_limite) + '</div></div><div class="r num">' + unid(d.saldo, d.moneda) + '</div></div>'; });
    h += '</div>';

    var faltan = tasaClaves.filter(function (k) { var t = S.tasas[hoy]; return !(t && t[k] > 0); });
    h += '<div class="card"><h3>Monitor de divisas</h3>' + (faltan.length ? '<div class="banner" style="margin-top:0"><span>Faltan hoy: ' + faltan.map(function (k) { return tasaNombre[k]; }).join(', ') + '.</span></div>' : '') +
      '<div class="fx-grid">' + tasaClaves.map(function (k) {
        var t = ultimaTasa(k, hoy);
        return '<div class="fx-card"><div class="k">' + tasaNombre[k] + '</div><div class="v">' + (t ? t.valor.toLocaleString('es-VE', { minimumFractionDigits: 2 }) : '—') + '</div>' + (t && !t.exacta ? '<div class="sub" style="font-size:11px">del ' + fechaCorta(t.fecha) + '</div>' : '') + '</div>';
      }).join('') + '</div></div>';

    var pe = pendientes().length;
    if (pe) h += '<div class="banner"><span>Tienes ' + pe + ' factura' + (pe > 1 ? 's' : '') + ' por anotar.</span><button class="btn small" data-act="tab" data-tab="historial">Ver</button></div>';

    if (S.resumenModo === 'mes') {
      var mesKey = rg.ini.slice(0, 7);
      var topCom = S.vComercios.filter(function (c) { return c.mes === mesKey; }).slice(0, 5);
      h += '<div class="card"><h3>Top comercios de ' + rg.lbl + '</h3>';
      if (!topCom.length) h += '<div class="empty">Sin gastos en este mes.</div>';
      topCom.forEach(function (c) {
        h += '<div class="rowx" style="padding:4px 0"><span>' + esc(c.comercio) + ' <span class="sub">(' + c.visitas + ' visita' + (c.visitas > 1 ? 's' : '') + ')</span></span><span class="num">' + usd(c.total_usd) + '</span></div>';
      });
      h += '</div>';
    }
    return h;
  }

  function pantallaCompras() {
    var grupos = [['base', 'Lo de siempre'], ['extra', 'Extras'], ['higiene', 'Higiene']], h = '';
    var marcados = S.lista.filter(function (x) { return x.marcado; }).length, est = 0;
    S.lista.forEach(function (x) { var p = productoDe(x.nombre); if (p && p.precio_referencia_usd) est += p.precio_referencia_usd * x.cantidad; });
    h += '<div class="card"><div class="rowx"><div><h3 style="margin:0">Lista de compras</h3><div class="sub">' + marcados + ' de ' + S.lista.length + ' · estimado ' + usd(est) + '</div></div>' +
      '<button class="btn small" data-act="editarLista">' + (S.editLista ? 'Listo' : 'Editar') + '</button></div></div>';
    grupos.forEach(function (g) {
      var xs = S.lista.filter(function (x) { return x.tipo === g[0]; });
      if (!xs.length && !S.editLista) return;
      h += '<div class="card"><h3>' + g[1] + '</h3>';
      xs.forEach(function (x) {
        var p = productoDe(x.nombre);
        h += '<div class="check' + (x.marcado ? ' done' : '') + '"><div class="box" data-act="marcar" data-id="' + x.id + '" role="checkbox" aria-checked="' + !!x.marcado + '" tabindex="0">' + (x.marcado ? '✓' : '') + '</div>' +
          '<div class="nm">' + esc(x.nombre) + (p && p.precio_referencia_usd ? ' <span class="sub">~' + usd(p.precio_referencia_usd) + '</span>' : '') + '</div>';
        if (S.editLista) h += '<div class="qty"><button data-act="cant" data-id="' + x.id + '" data-d="-1">−</button><span class="num">' + x.cantidad + '</span><button data-act="cant" data-id="' + x.id + '" data-d="1">+</button><button data-act="quitarItem" data-id="' + x.id + '" aria-label="Quitar">×</button></div>';
        else h += '<div class="q">×' + x.cantidad + (x.unidad ? ' ' + esc(x.unidad) : '') + '</div>';
        h += '</div>';
      });
      if (S.editLista) h += '<form class="rowx" style="margin-top:8px;gap:8px" data-form="item" data-tipo="' + g[0] + '"><input class="in" name="n" list="dl-prod" placeholder="Agregar…" autocomplete="off"><button class="btn small primary" type="submit">+</button></form>';
      h += '</div>';
    });
    h += '<datalist id="dl-prod">' + S.productos.slice(0, 600).map(function (p) { return '<option value="' + esc(p.nombre) + '">'; }).join('') + '</datalist>';
    h += '<div class="actions"><button class="btn" data-act="nuevaQuincena">Nueva quincena (desmarcar todo)</button></div>';
    return h;
  }
  function productoDe(nombre) {
    var k = L.normalizar(nombre);
    for (var i = 0; i < S.productos.length; i++) if (L.normalizar(S.productos[i].nombre) === k) return S.productos[i];
    return null;
  }

  function pantallaDeudas() {
    var h = '', grupos = [['cashea', 'Cashea'], ['manolo', 'Manolo'], ['otro', 'Otras deudas']];
    var activas = S.deudas.filter(function (d) { return d.saldo > 0; });
    var totU = 0, totE = 0; activas.forEach(function (d) { if (d.moneda === 'EUR') totE += +d.saldo; else totU += +d.saldo; });
    h += '<div class="card"><div class="tiles"><div class="tile accent"><div class="k">Debes en $</div><div class="v">' + usd(totU) + '</div></div><div class="tile"><div class="k">Debes en €</div><div class="v">€' + totE.toLocaleString('es-VE', { minimumFractionDigits: 2 }) + '</div></div></div>' +
      '<div class="actions"><button class="btn" data-act="pagarDeuda">Registrar un pago</button><button class="btn" data-act="deudaNueva">Anotar deuda</button></div></div>';
    grupos.forEach(function (g) {
      var xs = S.deudas.filter(function (d) { return d.acreedor_tipo === g[0]; });
      if (!xs.length) return;
      h += '<div class="card"><h3>' + g[1] + '</h3>';
      xs.forEach(function (d) {
        var pct = d.monto > 0 ? Math.min(100, d.pagado / d.monto * 100) : 0, listo = d.saldo <= 0;
        var venc = d.fecha_limite && !listo ? (d.fecha_limite < L.hoy() ? '<span class="pill bad">vencida ' + fechaCorta(d.fecha_limite) + '</span>' : '<span class="pill ' + (L.diasEntre(L.hoy(), d.fecha_limite) <= 7 ? 'warn' : '') + '">' + fechaCorta(d.fecha_limite) + '</span>') : '';
        h += '<div class="li" data-act="detalleDeuda" data-id="' + d.id + '"><div class="l"><div class="t">' + esc(d.nombre) + '</div><div class="m">' + (listo ? 'Pagada' : 'de ' + unid(d.monto, d.moneda)) + ' ' + venc + '</div><div class="bar" style="margin-top:4px;width:140px"><i style="width:' + pct + '%"></i></div></div><div class="r num">' + (listo ? '✓' : unid(d.saldo, d.moneda)) + '</div></div>';
      });
      h += '</div>';
    });
    if (!S.deudas.length) h += '<div class="card"><div class="empty"><b>Sin deudas</b>Cuando registres una compra con Cashea o a deuda, aparecerá aquí.</div></div>';
    return h;
  }

  var FILTROS = [['todos', 'Todos'], ['pend', 'Por anotar'], ['gasto', 'Gastos'], ['ingreso', 'Ingresos'], ['pago_deuda', 'Deudas']];
  function pantallaHistorial() {
    var q = L.normalizar(S.busq || '');
    var xs = S.movs.filter(function (m) {
      if (S.filtro === 'pend' && m.estado !== 'pendiente') return false;
      if (S.filtro !== 'todos' && S.filtro !== 'pend' && m.tipo !== S.filtro) return false;
      if (S.fIni && m.fecha < S.fIni) return false;
      if (S.fFin && m.fecha > S.fFin) return false;
      if (q) {
        var txt = L.normalizar((m.descripcion || '') + ' ' + (m.comercio || '') + ' ' + (m.categoria || ''));
        if (txt.indexOf(q) === -1) return false;
      }
      return true;
    });
    var h = '<div class="card">' +
      '<div class="chips">' + FILTROS.map(function (f) { return '<button class="chip' + (S.filtro === f[0] ? ' on' : '') + '" data-act="filtro" data-v="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">' +
        '<input class="in" style="flex:1;min-width:140px" id="hBusq" placeholder="Buscar comercio o gasto…" value="' + esc(S.busq) + '">' +
        '<input class="in" style="width:130px" type="date" id="hIni" value="' + esc(S.fIni) + '" aria-label="Desde">' +
        '<input class="in" style="width:130px" type="date" id="hFin" value="' + esc(S.fFin) + '" aria-label="Hasta">' +
        ((S.busq || S.fIni || S.fFin) ? '<button class="btn small" data-act="limpiarFiltros">Limpiar</button>' : '') +
      '</div></div><div class="card">';
    if (!xs.length) h += '<div class="empty"><b>No hay movimientos</b>' + (S.cargando ? 'Cargando…' : 'Aquí aparece todo lo que registres.') + '</div>';
    xs.slice(0, 200).forEach(function (m) {
      var pen = m.estado === 'pendiente', signo = m.tipo === 'ingreso' ? '+' : '';
      var det = [fechaCorta(m.fecha), m.tipo === 'pago_deuda' ? 'pago de deuda' : (m.categoria || ''), m.forma_pago === 'cashea' ? 'Cashea' : m.forma_pago === 'deuda' ? 'a deuda' : '', m.medio_pago ? L.nombreMedio(m.medio_pago) : '', m.registrado_por || ''].filter(Boolean).join(' · ');
      h += '<div class="li" data-act="detalleMov" data-id="' + m.id + '">' + (m.foto_path ? '<img class="thumb" alt="" data-foto="' + esc(m.foto_path) + '">' : '') +
        '<div class="l" style="flex:1"><div class="t">' + esc(m.descripcion || m.comercio || 'Movimiento') + (pen ? ' <span class="pill warn">por anotar</span>' : '') + '</div><div class="m">' + esc(det) + '</div></div>' +
        '<div class="r num">' + (pen ? '' : signo + usd(m.ref_usd) + (m.forma_pago && m.forma_pago !== 'contado' && m.tipo === 'gasto' ? '<div class="sub">hoy ' + usd(m.pagado_hoy_usd) + '</div>' : '')) + '</div></div>';
    });
    h += '</div><div class="actions"><button class="btn" data-act="csv">Descargar CSV</button></div>';
    return h;
  }

  /* ---------- registrar ---------- */
  function nuevoForm(tipo) {
    var f = {
      tipo: tipo || 'gasto', fecha: L.hoy(), forma: 'contado', medio: '', tasa_tipo: 'dolar', total: '', descripcion: '', comercio: '', categoria: 'Víveres',
      t: { dolar: '', euro: '', binance: '' }, tHint: '',
      cashea: { inicial: '', medio: 'pago_movil', n: 3, primera: '', cuotas: [], manual: false },
      deuda: { acreedor: 'manolo', nombre: '', moneda: 'USD', fecha_limite: '', nota: '', abono: '', medio_abono: 'pago_movil' },
      pago: { deuda_id: '', monto: '', medio: 'pago_movil' }, ingCat: 'Sueldo', ingMedio: 'pago_movil', ingMonto: '', ingTasaTipo: 'dolar',
      foto: null, ia: {}, iaAdv: [], items: null, leyendo: false, guardando: false, errores: [], advertencias: [], confirmar: false
    };
    f.cashea.primera = L.sumarDias(f.fecha, 15);
    precargarTasas(f);
    return f;
  }
  function precargarTasas(f) {
    var ex = S.tasas[f.fecha], hints = [];
    tasaClaves.forEach(function (k) {
      if (ex && ex[k] > 0) f.t[k] = String(ex[k]);
      else { var u = ultimaTasa(k, f.fecha); f.t[k] = u ? String(u.valor) : ''; if (u) hints.push(tasaNombre[k]); }
    });
    f.tHint = hints.length ? 'Pusimos la última tasa conocida de ' + hints.join(', ') + '. Cámbiala por la de hoy si no es la misma.' : '';
  }
  function abrirRegistro(tipo, pre) { S.f = nuevoForm(tipo); if (pre) pre(S.f); renderSheet(); }
  function cerrarSheet() { S.f = null; sheet.innerHTML = ''; document.body.style.overflow = ''; }

  function seg(path, opts, valor, extra) {
    return '<div class="seg ' + (extra || '') + '">' + opts.map(function (o) { return '<button type="button" class="' + (valor === o[0] ? 'on' : '') + '" data-act="set" data-f="' + path + '" data-v="' + esc(o[0]) + '">' + esc(o[1]) + '</button>'; }).join('') + '</div>';
  }
  function inp(path, o) {
    o = o || {}; var v = get(S.f, path), cls = 'in' + (S.f.ia[path] ? ' ia' : '');
    return '<input class="' + cls + '" data-f="' + path + '"' + (o.r ? ' data-r="1"' : '') + ' type="' + (o.type || 'text') + '"' + (o.type === 'date' ? '' : ' inputmode="' + (o.mode || 'text') + '"') + ' value="' + esc(v) + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + (o.list ? ' list="' + o.list + '"' : '') + ' autocomplete="off">';
  }
  function get(o, path) { return path.split('.').reduce(function (a, k) { return a == null ? a : a[k]; }, o); }
  function put(o, path, v) { var p = path.split('.'), l = p.pop(), t = p.reduce(function (a, k) { return a[k]; }, o); t[l] = v; }

  function bloqueTasas(f) {
    return '<div class="sec"><h3>Tasas de este día</h3><p class="sub">Se guardan para todos los registros de esta fecha.</p>' +
      (f.tHint ? '<div class="sub" style="color:var(--warn);margin-top:4px">' + esc(f.tHint) + '</div>' : '') +
      '<div class="grid3" style="margin-top:6px">' + tasaClaves.map(function (k) { return '<div><label class="lb" style="margin-top:6px">' + tasaNombre[k] + '</label>' + inp('t.' + k, { mode: 'decimal' }) + '</div>'; }).join('') + '</div></div>';
  }

  function renderSheet() {
    var f = S.f; if (!f) return;
    var h = '<div class="scrim" data-act="cerrarFuera"><div class="panel" role="dialog" aria-modal="true" aria-label="Registrar">';
    h += '<div class="rowx"><h2>Registrar</h2><button class="btn small" data-act="cerrar">Cerrar</button></div>';
    h += '<div style="margin-top:10px">' + seg('tipo', [['gasto', 'Gasto'], ['ingreso', 'Ingreso'], ['pago', 'Pago de deuda']], f.tipo) + '</div>';
    h += '<label class="lb">Fecha</label>' + inp('fecha', { type: 'date', r: true });
    if (f.tipo === 'gasto') h += formGasto(f); else if (f.tipo === 'ingreso') h += formIngreso(f); else h += formPago(f);
    h += '<div id="calc"></div><div id="msgs"></div>';
    h += '<div class="actions"><button class="btn primary" data-act="guardar" id="btnGuardar">Guardar</button>' + (f.tipo === 'gasto' && f.foto && !f.foto.path ? '<button class="btn" data-act="soloFoto">Guardar solo la foto</button>' : '') + '</div>';
    h += '</div></div>';
    sheet.innerHTML = h; document.body.style.overflow = 'hidden';
    refrescar();
  }

  function bloqueFoto(f) {
    var h = '<div class="foto"><b>Foto de la factura</b><div class="sub">Gemini lee la foto y llena los campos; tú revisas antes de guardar.</div>';
    if (f.foto) h += '<img alt="Factura" src="' + f.foto.url + '">';
    h += '<input type="file" accept="image/*" id="fotoIn" ' + (f.foto ? '' : '') + '>' +
      (f.foto ? '<div class="actions" style="margin-top:8px"><button class="btn primary" data-act="leerIA"' + (f.leyendo ? ' disabled' : '') + '>' + (f.leyendo ? 'Leyendo…' : 'Leer con Gemini') + '</button><button class="btn" data-act="quitarFoto">Quitar foto</button></div>' : '') + '</div>';
    if (f.items) h += htmlDesglose(f.items);
    if (f.iaAdv.length) h += '<div class="banner">' + '<span>' + f.iaAdv.map(esc).join('<br>') + '</span></div>';
    return h;
  }

  function htmlDesglose(it) {
    var P = Array.isArray(it) ? it : (it.productos || []), D = Array.isArray(it) ? {} : (it.desglose || {});
    var filas = [['Subtotal (exento)', D.subtotal_bs], ['Base imponible', D.base_imponible_bs], ['Exento', D.exento_bs], ['IVA' + (D.iva_porcentaje != null ? ' ' + D.iva_porcentaje + '%' : ''), D.iva_bs], ['Total', D.total_bs]].filter(function (x) { return x[1] != null; });
    var h = '<div class="sec"><h3>Lo que leyó de la factura</h3>';
    if (filas.length) h += filas.map(function (x) { return '<div class="rowx sub"><span>' + x[0] + '</span><span class="num">' + bs(x[1]) + '</span></div>'; }).join('');
    if (P.length) {
      h += '<div style="margin-top:8px"><b style="font-size:14px">' + P.length + ' producto' + (P.length > 1 ? 's' : '') + '</b></div>' + P.slice(0, 80).map(function (x) {
        var q = [x.cantidad != null ? x.cantidad + (x.peso_kg == null ? ' u' : '') : '', x.peso_kg != null ? x.peso_kg + ' kg' : '', x.precio_unitario_bs != null ? 'a ' + bs(x.precio_unitario_bs) : ''].filter(Boolean).join(' · ');
        var tag = x.exento === true ? '<span class="pill good">Exento</span>' : x.exento === false ? '<span class="pill acc">Con IVA</span>' : '<span class="pill warn">¿IVA?</span>';
        return '<div class="li" style="cursor:default"><div class="l"><div class="t">' + esc(x.nombre || '') + '</div><div class="m">' + esc(q) + ' ' + tag + '</div></div><div class="r num">' + (x.monto_bs != null ? bs(x.monto_bs) : '—') + '</div></div>'; }).join('');
    }
    return h + '</div>';
  }

  function formGasto(f) {
    var cats = L.CATEGORIAS_GASTO.map(function (c) { return '<option' + (c[0] === f.categoria ? ' selected' : '') + '>' + esc(c[0]) + '</option>'; }).join('');
    var h = bloqueFoto(f);
    h += '<label class="lb">Comercio</label>' + inp('comercio');
    h += '<label class="lb">¿Qué compraste? (opcional)</label>' + inp('descripcion', { ph: 'Ej. Víveres con Manolo' });
    h += '<label class="lb">Categoría</label><select class="in" data-f="categoria">' + cats + '</select>';
    h += bloqueTasas(f);
    var usdContado = f.forma === 'contado' && f.medio === 'efectivo_usd';
    h += '<label class="lb">' + (usdContado ? 'Total pagado en $' : 'Total de la factura en Bs') + '</label>' + inp('total', { mode: 'decimal', ph: usdContado ? '0.00' : '0,00' });
    h += '<label class="lb">¿Cómo se pagó?</label>' + seg('forma', [['contado', 'Al contado'], ['cashea', 'Cashea'], ['deuda', 'A deuda']], f.forma);
    if (f.forma === 'contado') {
      h += '<label class="lb">Medio de pago</label>' + seg('medio', L.MEDIOS, f.medio, 'wrap');
      if (f.medio && f.medio !== 'efectivo_usd') h += '<label class="lb">Tasa con la que pagaste</label>' + seg('tasa_tipo', tasaClaves.map(function (k) { return [k, tasaNombre[k]]; }), f.tasa_tipo);
      else if (f.medio === 'efectivo_usd') h += '<p class="sub" style="margin-top:6px">Los dólares se pasan a Bs con el dólar BCV.</p>';
    } else if (f.forma === 'cashea') {
      var c = f.cashea, usdIni = c.medio === 'efectivo_usd';
      h += '<div class="sec"><h3>Cashea</h3>';
      h += '<label class="lb">' + (usdIni ? 'Inicial pagada en $' : 'Inicial pagada hoy en Bs') + ' (0 si no hubo)</label>' + inp('cashea.inicial', { mode: 'decimal', ph: '0' });
      h += '<label class="lb">Medio con que pagaste la inicial</label>' + seg('cashea.medio', L.MEDIOS, c.medio, 'wrap');
      h += '<label class="lb">Número de cuotas</label><div class="stepper"><button type="button" data-act="cuotasN" data-d="-1" aria-label="Menos">−</button><span class="n">' + c.n + '</span><button type="button" data-act="cuotasN" data-d="1" aria-label="Más">+</button></div>';
      h += '<label class="lb">Fecha de la primera cuota</label>' + inp('cashea.primera', { type: 'date' });
      h += '<div class="rowx" style="margin-top:12px"><b style="font-size:14px">Cuotas (en $)</b><button type="button" class="btn small" data-act="repartir">Repartir igual</button></div><div id="cuotasBox">' + htmlCuotas(f) + '</div></div>';
    } else {
      var d = f.deuda, usdAb = d.medio_abono === 'efectivo_usd';
      h += '<div class="sec"><h3>Deuda</h3><label class="lb">¿A quién se le debe?</label>' + seg('deuda.acreedor', [['manolo', 'Manolo'], ['otro', 'Otra persona o tienda']], d.acreedor);
      if (d.acreedor === 'otro') {
        h += '<label class="lb">Nombre del acreedor</label>' + inp('deuda.nombre', { ph: 'Ej. Abogada, tienda…' });
        h += '<label class="lb">La deuda se cuenta en</label>' + seg('deuda.moneda', [['USD', 'Dólares (dólar BCV)'], ['EUR', 'Euros (euro BCV)']], d.moneda);
      }
      h += '<label class="lb">Fecha límite para pagar (opcional)</label>' + inp('deuda.fecha_limite', { type: 'date' });
      h += '<label class="lb">Nota (opcional)</label>' + inp('deuda.nota', { ph: 'Acuerdo, condiciones…' });
      h += '<label class="lb">Abono hoy ' + (usdAb ? 'en $' : 'en Bs') + ' (0 si no hubo)</label>' + inp('deuda.abono', { mode: 'decimal', ph: '0' });
      h += '<label class="lb">Medio del abono</label>' + seg('deuda.medio_abono', L.MEDIOS, d.medio_abono, 'wrap') + '</div>';
    }
    return h;
  }
  function htmlCuotas(f) {
    return f.cashea.cuotas.map(function (q, i) {
      return '<div class="cuota"><b>Cuota ' + (i + 1) + '</b>' + '<input class="in" type="date" data-f="cashea.cuotas.' + i + '.fecha" data-cu="1" value="' + esc(q.fecha) + '">' +
        '<input class="in" inputmode="decimal" data-f="cashea.cuotas.' + i + '.monto_usd" data-cu="1" value="' + esc(q.monto_usd) + '" aria-label="Monto cuota ' + (i + 1) + ' en dólares"></div>';
    }).join('');
  }
  function formIngreso(f) {
    var usdIn = f.ingMedio === 'efectivo_usd';
    var h = bloqueTasas(f);
    h += '<label class="lb">Tipo de ingreso</label><select class="in" data-f="ingCat">' + L.CATEGORIAS_INGRESO.map(function (c) { return '<option' + (c === f.ingCat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>';
    h += '<label class="lb">Descripción (opcional)</label>' + inp('descripcion');
    h += '<label class="lb">¿Dónde entró?</label>' + seg('ingMedio', L.MEDIOS, f.ingMedio, 'wrap');
    h += '<label class="lb">' + (usdIn ? 'Monto en $' : 'Monto en Bs') + '</label>' + inp('ingMonto', { mode: 'decimal' });
    if (!usdIn) h += '<label class="lb">Tasa para convertir</label>' + seg('ingTasaTipo', tasaClaves.map(function (k) { return [k, tasaNombre[k]]; }), f.ingTasaTipo);
    return h;
  }
  function formPago(f) {
    var act = S.deudas.filter(function (d) { return d.saldo > 0; });
    var sel = act.find(function (d) { return d.id === f.pago.deuda_id; });
    var usdP = f.pago.medio === 'efectivo_usd';
    var h = '<label class="lb">Deuda que pagas</label><select class="in" data-f="pago.deuda_id" data-r="1"><option value="">Elige…</option>' +
      act.map(function (d) { return '<option value="' + d.id + '"' + (d.id === f.pago.deuda_id ? ' selected' : '') + '>' + esc(d.nombre) + ' — ' + unid(d.saldo, d.moneda) + '</option>'; }).join('') + '</select>';
    h += bloqueTasas(f);
    h += '<label class="lb">Medio de pago</label>' + seg('pago.medio', L.MEDIOS, f.pago.medio, 'wrap');
    h += '<label class="lb">' + (usdP ? 'Monto en $' : 'Monto en Bs') + '</label>' + inp('pago.monto', { mode: 'decimal' });
    if (sel) h += '<button type="button" class="btn small" style="margin-top:8px" data-act="llenarSaldo">Llenar con el saldo (' + unid(sel.saldo, sel.moneda) + ')</button>';
    if (!usdP) h += '<label class="lb">Tasa con la que pagaste</label>' + seg('tasa_tipo', tasaClaves.map(function (k) { return [k, tasaNombre[k]]; }), f.tasa_tipo);
    h += '<label class="lb">Nota (opcional)</label>' + inp('descripcion');
    return h;
  }

  /* armar a partir del formulario */
  function armar(f) {
    var T = { dolar: num(f.t.dolar), euro: num(f.t.euro), binance: num(f.t.binance) }, por = S.por;
    if (f.tipo === 'gasto') {
      var inBs = function (v, medio) { return medio === 'efectivo_usd' ? v * T.dolar : v; };
      var total = f.forma === 'contado' ? inBs(num(f.total), f.medio) : num(f.total);
      var o = {
        fecha: f.fecha, categoria: f.categoria, comercio: f.comercio, descripcion: f.descripcion, total_bs: total, tasa_dolar: T.dolar,
        forma_pago: f.forma, registrado_por: por, foto_path: f.foto && f.foto.path || null, items: f.items
      };
      if (f.forma === 'contado') { o.medio_pago = f.medio; o.tasa_tipo = f.medio === 'efectivo_usd' ? 'dolar' : f.tasa_tipo; o.tasa = T[o.tasa_tipo]; }
      else if (f.forma === 'cashea') {
        o.cashea = {
          inicial_bs: inBs(num(f.cashea.inicial), f.cashea.medio), medio_inicial: f.cashea.medio,
          cuotas: f.cashea.cuotas.map(function (q) { return { fecha: q.fecha, monto_usd: num(q.monto_usd) }; })
        };
      } else {
        var d = f.deuda;
        o.deuda = {
          acreedor: d.acreedor, nombre: d.nombre, moneda: d.moneda, tasa_moneda: d.acreedor === 'otro' && d.moneda === 'EUR' ? T.euro : T.dolar,
          fecha_limite: d.fecha_limite, nota: d.nota, abono_bs: inBs(num(d.abono), d.medio_abono), medio_abono: d.medio_abono
        };
      }
      return L.armarGasto(o);
    }
    if (f.tipo === 'ingreso') {
      return L.armarIngreso({ fecha: f.fecha, categoria: f.ingCat, descripcion: f.descripcion, medio_pago: f.ingMedio, monto: num(f.ingMonto), tasa_tipo: f.ingTasaTipo, tasa: T[f.ingTasaTipo], tasa_dolar: T.dolar, registrado_por: por });
    }
    var sel = S.deudas.find(function (d) { return d.id === f.pago.deuda_id; }) || {};
    return L.armarPagoDeuda({
      fecha: f.fecha, descripcion: f.descripcion, deuda: { id: sel.id, moneda: sel.moneda, saldo: sel.saldo, nombre: sel.nombre }, medio_pago: f.pago.medio,
      monto: num(f.pago.monto), tasa_tipo: f.tasa_tipo, tasa: T[f.tasa_tipo], tasa_dolar: T.dolar, tasa_euro: T.euro, registrado_por: por
    });
  }

  /** Recalcula el cuadro de resumen y los mensajes sin tocar los campos que se están escribiendo. */
  function refrescar() {
    var f = S.f; if (!f) return;
    var r = armar(f), m = r.movimiento, box = $('#calc'), msgs = $('#msgs'); if (!box) return;
    var h = '';
    if (f.tipo === 'gasto') {
      if (m.ref_usd != null) {
        h += 'Compra: <b>' + usd(m.ref_usd) + '</b> (' + bs(m.total_bs) + ')';
        if (f.forma !== 'contado') h += '<br>Pagado hoy: <b>' + usd(m.pagado_hoy_usd) + '</b>';
        if (r.deudas.length) h += '<br>Queda a deber: <b>' + r.deudas.map(function (x) { return unid(x.monto, x.moneda); }).join(' + ') + '</b>' + (f.forma === 'deuda' ? ' a ' + esc(r.deudas[0].acreedor_nombre) : ' en ' + r.deudas.length + ' cuota' + (r.deudas.length > 1 ? 's' : ''));
      }
    } else if (m.ref_usd != null) h += (f.tipo === 'ingreso' ? 'Entra: ' : 'Sale: ') + '<b>' + usd(m.ref_usd) + '</b> (' + bs(m.total_bs) + ')' + (m.monto_unidades != null && f.tipo === 'pago' ? '<br>Baja la deuda en <b>' + unid(m.monto_unidades, (S.deudas.find(function (d) { return d.id === f.pago.deuda_id; }) || {}).moneda) + '</b>' : '');
    box.innerHTML = h ? '<div class="calc">' + h + '</div>' : '';
    var ms = '';
    if (f.errores.length) ms += f.errores.map(function (e) { return '<div class="msg">' + esc(e) + '</div>'; }).join('');
    if (f.advertencias.length) ms += f.advertencias.map(function (e) { return '<div class="msg warn">⚠ ' + esc(e) + '</div>'; }).join('');
    msgs.innerHTML = ms;
    var b = $('#btnGuardar'); if (b) { b.textContent = f.guardando ? 'Guardando…' : (f.confirmar ? 'Guardar de todos modos' : 'Guardar'); b.disabled = f.guardando; }
  }

  function recalcularCuotas(f, forzar) {
    var c = f.cashea; if (c.manual && !forzar) return;
    var tD = num(f.t.dolar), total = num(f.total), ini = num(c.inicial) * (c.medio === 'efectivo_usd' ? tD : 1);
    if (!(tD > 0) || !(total > 0)) { if (!c.cuotas.length || forzar) c.cuotas = L.cuotasIguales(0.01 * c.n, c.n, c.primera).map(function (q) { q.monto_usd = ''; return q; }); return; }
    var fin = Math.max(0, (total - ini) / tD);
    c.cuotas = L.cuotasIguales(fin, c.n, c.primera);
    if (forzar) c.manual = false;
  }
  function pintarCuotas() { var b = $('#cuotasBox'); if (b && S.f) b.innerHTML = htmlCuotas(S.f); }

  /* ---------- foto ---------- */
  function reducirFoto(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var max = 2200, s = Math.min(1, max / Math.max(img.width, img.height)), cv = document.createElement('canvas');
        cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
        cv.toBlob(function (b) { if (!b) return no(new Error('No pude procesar la foto.')); var rd = new FileReader(); rd.onload = function () { ok({ blob: b, url: URL.createObjectURL(b), b64: String(rd.result).split(',')[1], path: null }); }; rd.readAsDataURL(b); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('No pude abrir esa imagen.')); };
      img.src = url;
    });
  }
  var ERR_IA = {
    sin_sesion: 'Tu sesión venció. Cierra y vuelve a entrar.', limite_diario: 'Llegaste al límite de lecturas de hoy. Guarda la foto y anótala a mano.',
    imagen_muy_grande: 'La foto es muy pesada.', imagen_invalida: 'Formato de imagen no soportado.', gemini_limite: 'Gemini dice que se acabó la cuota gratis por ahora. Intenta más tarde.',
    no_se_pudo_leer: 'Gemini respondió, pero no pude leer la factura. Revisa el modelo y la clave en Supabase, o guarda solo la foto.',
    tiempo_agotado: 'Gemini tardó demasiado. Intenta otra vez.', sin_funcion: 'No encuentro la función en Supabase. ¿Ya la subiste (deploy)?'
  };
  async function leerIA() {
    var f = S.f; if (!f || !f.foto || f.leyendo) return;
    f.leyendo = true; renderSheet();
    try {
      var r = await sb.functions.invoke(CFG.FUNCION_LECTURA || 'leer-factura', { body: { image_base64: f.foto.b64, mime_type: 'image/jpeg' } });
      var data = r.data;
      if (r.error && !data) { try { data = await r.error.context.json(); } catch (e) { data = { ok: false, codigo: 'sin_funcion', error: String((r.error && (r.error.name + ' ' + r.error.message)) || '') + (r.error && r.error.context && r.error.context.status ? ' HTTP ' + r.error.context.status : ''), }; } }
      if (!data || !data.ok) { toast((ERR_IA[data && data.codigo] || 'No pude leer la factura.') + (data && (data.codigo || data.error) ? ' [' + [data.codigo, data.error].filter(Boolean).join(': ').slice(0, 160) + ']' : ''), true); }
      else aplicarIA(f, data.data, data.advertencias || []);
    } catch (e) { toast('No pude conectar con la lectura de facturas.', true); }
    f.leyendo = false; if (S.f === f) renderSheet();
  }
  function aplicarIA(f, d, adv) {
    f.ia = {}; f.iaAdv = (adv || []).slice();
    var marca = function (p) { f.ia[p] = true; };
    if (d.fecha) { f.fecha = d.fecha; precargarTasas(f); marca('fecha'); }
    if (d.comercio) { f.comercio = d.comercio; marca('comercio'); }
    var desg = {}; ['subtotal_bs', 'base_imponible_bs', 'exento_bs', 'iva_bs', 'iva_porcentaje', 'total_bs'].forEach(function (k) { if (d[k] != null) desg[k] = d[k]; });
    if ((d.items && d.items.length) || Object.keys(desg).length) f.items = { productos: d.items || [], desglose: desg };
    if (d.forma_pago) f.forma = d.forma_pago;
    var medio = d.medio_pago;
    if (f.forma === 'contado') { if (medio) f.medio = medio; if (d.total_bs) { f.total = String(d.total_bs); marca('total'); } }
    else { if (d.total_bs) { f.total = String(d.total_bs); marca('total'); } }
    if (f.forma === 'cashea') {
      var c = d.cashea || {};
      if (c.inicial_bs > 0) { f.cashea.inicial = String(c.inicial_bs); marca('cashea.inicial'); }
      if (medio) f.cashea.medio = medio;
      if (c.cuotas && c.cuotas.length) {
        f.cashea.n = c.cuotas.length; f.cashea.manual = true; f.cashea.primera = c.cuotas[0].fecha || f.cashea.primera;
        f.cashea.cuotas = c.cuotas.map(function (q) { return { fecha: q.fecha || '', monto_usd: String(q.monto_usd) }; });
      } else recalcularCuotas(f, true);
    }
    if (f.forma === 'deuda') { f.deuda.acreedor = ''; f.iaAdv.push('La factura parece ser a crédito: elige a quién se le debe.'); if (medio) f.deuda.medio_abono = medio; }
    if (d.referencia_pago) f.descripcion = f.descripcion || '';
    toast('Listo: revisa los campos amarillos antes de guardar.');
  }

  /* ---------- guardar ---------- */
  async function guardar() {
    var f = S.f; if (!f || f.guardando) return;
    var r = armar(f); f.errores = r.errores; f.advertencias = r.advertencias;
    if (r.errores.length) { f.confirmar = false; refrescar(); return; }
    if (r.advertencias.length && !f.confirmar) { f.confirmar = true; refrescar(); return; }
    f.guardando = true; refrescar();
    var movId = null;
    try {
      var m = r.movimiento;
      if (f.foto && !f.foto.path) {
        var path = S.user.id + '/' + Date.now() + '.jpg';
        var up = await sb.storage.from('facturas').upload(path, f.foto.blob, { contentType: 'image/jpeg' });
        if (up.error) throw new Error('No pude subir la foto: ' + up.error.message);
        f.foto.path = path;
      }
      if (f.foto && f.foto.path) m.foto_path = f.foto.path;
      var ins = await sb.from('movimientos').insert(m).select('id').single();
      if (ins.error) throw new Error(ins.error.message);
      movId = ins.data.id;
      if (r.deudas.length) {
        var di = await sb.from('deudas').insert(r.deudas.map(function (x) { return Object.assign({}, x, { compra_id: movId }); }));
        if (di.error) { await sb.from('movimientos').delete().eq('id', movId); movId = null; throw new Error(di.error.message); }
      }
      if (f.pendienteId) await sb.from('movimientos').delete().eq('id', f.pendienteId);
      await guardarTasas(f);
      var aprendido = '';
      try { aprendido = await aprenderDeFactura(f, m); } catch (e) { /* no es crítico */ }
      cerrarSheet(); toast('Guardado ✓' + aprendido); await loadAll();
    } catch (e) {
      f.guardando = false; f.errores = ['No se guardó: ' + (e.message || e)]; refrescar();
    }
  }
  /** Con los productos leídos: actualiza precios de referencia, agrega productos nuevos y marca lo comprado en la lista. */
  function palabras(t) { return L.normalizar(t).split(' ').filter(function (w) { return w.length > 2; }); }
  function coincide(corto, largo) { var a = palabras(corto), b = palabras(largo); return a.length > 0 && a.every(function (w) { return b.indexOf(w) > -1; }); }
  async function aprenderDeFactura(f, m) {
    var it = f.items; if (!it || Array.isArray(it) || !it.productos || !it.productos.length) return '';
    var T = num(f.t.dolar); if (!(T > 0)) return '';
    var pct = it.desglose && it.desglose.iva_porcentaje, nuevos = 0, actual = 0, marcados = 0;
    var prods = S.productos.slice(), lista = S.lista.slice();
    for (var i = 0; i < Math.min(80, it.productos.length); i++) {
      var x = it.productos[i], bsUnit = x.precio_unitario_bs != null ? x.precio_unitario_bs : (x.monto_bs != null ? x.monto_bs / (x.peso_kg || x.cantidad || 1) : null);
      if (!x.nombre || !(bsUnit > 0)) continue;
      var usdUnit = L.round2(bsUnit * (x.exento === false && pct > 0 ? 1 + pct / 100 : 1) / T);
      if (!(usdUnit > 0)) continue;
      var p = prods.find(function (q) { return L.normalizar(q.nombre) === L.normalizar(x.nombre); }) || prods.find(function (q) { return coincide(q.nombre, x.nombre); });
      if (p) { var r1 = await sb.from('productos').update({ precio_referencia_usd: usdUnit, comercio_habitual: f.comercio || p.comercio_habitual || null }).eq('id', p.id); if (!r1.error) actual++; }
      else { var r2 = await sb.from('productos').insert({ nombre: x.nombre, categoria: f.categoria, comercio_habitual: f.comercio || null, precio_referencia_usd: usdUnit }).select().single(); if (!r2.error) { nuevos++; prods.push(r2.data); } }
      for (var j = 0; j < lista.length; j++) {
        var li = lista[j];
        if (!li.marcado && coincide(li.nombre, x.nombre)) { var r3 = await sb.from('lista_compras').update({ marcado: true }).eq('id', li.id); if (!r3.error) { li.marcado = true; marcados++; } }
      }
    }
    var out = []; if (actual) out.push(actual + ' precios actualizados'); if (nuevos) out.push(nuevos + ' productos nuevos'); if (marcados) out.push(marcados + ' marcados en la lista');
    return out.length ? ' · ' + out.join(', ') : '';
  }
  async function guardarTasas(f) {
    var ex = S.tasas[f.fecha] || {}, row = { fecha: f.fecha }, hay = false;
    tasaClaves.forEach(function (k) { var v = num(f.t[k]); row[k] = v > 0 ? v : (ex[k] || null); if (v > 0 && v !== +ex[k]) hay = true; });
    if (hay) { var r = await sb.from('tasas').upsert(row); if (r.error) toast('Se guardó el movimiento, pero no las tasas.', true); }
  }
  async function soloFoto() {
    var f = S.f; if (!f || !f.foto || f.guardando) return;
    f.guardando = true; refrescar();
    try {
      var path = S.user.id + '/' + Date.now() + '.jpg';
      var up = await sb.storage.from('facturas').upload(path, f.foto.blob, { contentType: 'image/jpeg' });
      if (up.error) throw new Error(up.error.message);
      var ins = await sb.from('movimientos').insert({ fecha: f.fecha, tipo: 'gasto', descripcion: 'Factura por anotar', estado: 'pendiente', foto_path: path, registrado_por: S.por });
      if (ins.error) { await sb.storage.from('facturas').remove([path]); throw new Error(ins.error.message); }
      cerrarSheet(); toast('Foto guardada: la anotas después desde Historial.'); await loadAll();
    } catch (e) { f.guardando = false; f.errores = ['No se guardó: ' + (e.message || e)]; refrescar(); }
  }

  /* ---------- detalle / edición ---------- */
  function detalleMov(id) {
    var m = S.movs.find(function (x) { return x.id === id; }); if (!m) return;
    var pen = m.estado === 'pendiente', h = '<div class="scrim" data-act="cerrarFuera"><div class="panel"><div class="rowx"><h2>' + esc(m.descripcion || 'Movimiento') + '</h2><button class="btn small" data-act="cerrar">Cerrar</button></div>';
    if (m.foto_path) h += '<img alt="Factura" data-foto="' + esc(m.foto_path) + '" class="foto" style="width:100%;max-height:260px;object-fit:contain;margin-top:10px">';
    h += '<div class="calc">' + [fechaLarga(m.fecha), m.categoria, m.comercio, m.forma_pago === 'cashea' ? 'Cashea' : m.forma_pago === 'deuda' ? 'A deuda' : '', m.medio_pago ? L.nombreMedio(m.medio_pago) : '', m.total_bs != null ? bs(m.total_bs) : '', m.ref_usd != null ? usd(m.ref_usd) + ' BCV' : '', m.tasa ? 'tasa ' + m.tasa + ' (' + (tasaNombre[m.tasa_tipo] || '') + ')' : '', m.registrado_por ? 'por ' + m.registrado_por : ''].filter(Boolean).map(esc).join('<br>') + '</div>';
    if (m.items && (Array.isArray(m.items) ? m.items.length : (m.items.productos || m.items.desglose))) h += htmlDesglose(m.items);
    if (!pen) { h += '<label class="lb">Categoría</label><select class="in" id="eCat">' + L.CATEGORIAS_GASTO.map(function (c) { return '<option' + (c[0] === m.categoria ? ' selected' : '') + '>' + esc(c[0]) + '</option>'; }).join('') + '</select><label class="lb">Descripción</label><input class="in" id="eDes" value="' + esc(m.descripcion || '') + '">'; }
    h += '<div class="actions">' + (pen ? '<button class="btn primary" data-act="completar" data-id="' + id + '">Completar (anotarla)</button>' : (m.tipo === 'gasto' ? '<button class="btn primary" data-act="guardarMeta" data-id="' + id + '">Guardar cambios</button>' : '')) +
      '<button class="btn danger" data-act="borrarMov" data-id="' + id + '">Borrar</button></div><p class="sub">Para cambiar montos: borra y vuelve a registrar.</p></div></div>';
    sheet.innerHTML = h; cargarMiniaturasSheet();
  }
  function cargarMiniaturasSheet() { sheet.querySelectorAll('img[data-foto]').forEach(function (img) { urlFoto(img.getAttribute('data-foto')).then(function (u) { if (u) img.src = u; }); }); }

  function detalleDeuda(id) {
    var d = S.deudas.find(function (x) { return x.id === id; }); if (!d) return;
    var pagos = S.movs.filter(function (m) { return m.deuda_id === id; });
    var h = '<div class="scrim" data-act="cerrarFuera"><div class="panel"><div class="rowx"><h2>' + esc(d.nombre) + '</h2><button class="btn small" data-act="cerrar">Cerrar</button></div>' +
      '<div class="calc">Deuda: ' + unid(d.monto, d.moneda) + '<br>Pagado: ' + unid(d.pagado, d.moneda) + '<br>Saldo: <b>' + unid(d.saldo, d.moneda) + '</b>' + (d.fecha_limite ? '<br>Límite: ' + fechaLarga(d.fecha_limite) : '') + '<br>A: ' + esc(d.acreedor_nombre) + (d.nota ? '<br>' + esc(d.nota) : '') + '</div>';
    if (pagos.length) h += '<div class="sec"><h3>Pagos</h3>' + pagos.map(function (p) { return '<div class="sub">' + fechaCorta(p.fecha) + ' · ' + unid(p.monto_unidades || 0, d.moneda) + ' · ' + L.nombreMedio(p.medio_pago) + '</div>'; }).join('') + '</div>';
    h += '<div class="actions">' + (d.saldo > 0 ? '<button class="btn primary" data-act="pagarDeuda" data-id="' + id + '">Registrar pago</button>' : '') + '<button class="btn danger" data-act="borrarDeuda" data-id="' + id + '">Borrar deuda</button></div></div></div>';
    sheet.innerHTML = h;
  }
  function deudaNueva() {
    sheet.innerHTML = '<div class="scrim" data-act="cerrarFuera"><form class="panel" data-form="deuda"><div class="rowx"><h2>Anotar deuda</h2><button type="button" class="btn small" data-act="cerrar">Cerrar</button></div>' +
      '<p class="sub">Para una compra nueva usa el botón +. Esto es para deudas que ya existían.</p>' +
      '<label class="lb">¿A quién?</label><select class="in" name="tipo"><option value="manolo">Manolo</option><option value="otro">Otra persona o tienda</option><option value="cashea">Cashea</option></select>' +
      '<label class="lb">Nombre (si no es Manolo/Cashea)</label><input class="in" name="quien"><label class="lb">Concepto</label><input class="in" name="nombre" required>' +
      '<label class="lb">Monto</label><input class="in" name="monto" inputmode="decimal" required><label class="lb">Moneda</label><select class="in" name="moneda"><option>USD</option><option>EUR</option></select>' +
      '<label class="lb">Fecha límite (opcional)</label><input class="in" type="date" name="limite"><div id="msgs"></div><div class="actions"><button class="btn primary" type="submit">Guardar</button></div></form></div>';
  }

  /* ---------- CSV ---------- */
  function csv() {
    var cols = ['fecha', 'tipo', 'descripcion', 'categoria', 'comercio', 'forma_pago', 'medio_pago', 'total_bs', 'pagado_hoy_bs', 'tasa_tipo', 'tasa', 'ref_usd', 'pagado_hoy_usd', 'registrado_por'];
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var t = [cols.join(',')].concat(S.movs.map(function (m) { return cols.map(function (c) { return q(m[c]); }).join(','); })).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + t], { type: 'text/csv' })); a.download = 'movimientos.csv'; document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- eventos ---------- */
  var ACT = {
    tab: function (el) { S.tab = el.getAttribute('data-tab'); render(); window.scrollTo(0, 0); },
    recargar: loadAll, salir: async function () { await sb.auth.signOut(); S.user = null; S.movs = []; render(); },
    modoRes: function (el) { S.resumenModo = el.getAttribute('data-v'); render(); },
    qprev: function () {
      if (S.resumenModo === 'mes') { var d = L.aFecha(S.qInicio); S.qInicio = L.ymdDe(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))); }
      else S.qInicio = L.quincenaAnterior(S.qInicio);
      render();
    },
    qnext: function () {
      if (S.resumenModo === 'mes') { var d = L.aFecha(S.qInicio); S.qInicio = L.ymdDe(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))); }
      else S.qInicio = L.quincenaSiguiente(S.qInicio);
      render();
    },
    filtro: function (el) { S.filtro = el.getAttribute('data-v'); render(); },
    limpiarFiltros: function () { S.busq = ''; S.fIni = ''; S.fFin = ''; render(); },
    abrirRegistro: function () { abrirRegistro('gasto'); },
    cerrar: function () { cerrarSheet(); },
    cerrarFuera: function (el, ev) { if (ev.target === el) cerrarSheet(); },
    set: function (el) {
      var f = S.f, p = el.getAttribute('data-f'), v = el.getAttribute('data-v'); if (!f) return;
      put(f, p, v); f.confirmar = false;
      if (p === 'tipo') { f.errores = []; f.advertencias = []; }
      if (p === 'forma' && v === 'cashea') recalcularCuotas(f);
      if (p === 'cashea.medio') recalcularCuotas(f);
      renderSheet();
    },
    cuotasN: function (el) { var f = S.f, c = f.cashea; c.n = Math.min(12, Math.max(1, c.n + (+el.getAttribute('data-d')))); c.manual = false; recalcularCuotas(f, true); renderSheet(); },
    repartir: function () { recalcularCuotas(S.f, true); renderSheet(); },
    leerIA: leerIA, guardar: guardar, soloFoto: soloFoto,
    quitarFoto: function () { S.f.foto = null; S.f.ia = {}; S.f.iaAdv = []; renderSheet(); },
    llenarSaldo: function () { var f = S.f, d = S.deudas.find(function (x) { return x.id === f.pago.deuda_id; }); if (!d) return; var tD = num(f.t.dolar), tE = num(f.t.euro), t = num(f.t[f.tasa_tipo]);
      if (f.pago.medio === 'efectivo_usd') f.pago.monto = String(d.moneda === 'EUR' && tD > 0 ? L.round2(d.saldo * tE / tD) : d.saldo);
      else { var tt = d.moneda === 'EUR' ? (f.tasa_tipo === 'dolar' ? tE : t) : (f.tasa_tipo === 'euro' ? tD : t); f.pago.monto = tt > 0 ? String(L.round2(d.saldo * tt)) : ''; }
      renderSheet(); },
    pagarDeuda: function (el) { var id = el.getAttribute('data-id'); abrirRegistro('pago', function (f) { f.pago.deuda_id = id || ''; }); },
    detalleDeuda: function (el) { detalleDeuda(el.getAttribute('data-id')); },
    detalleMov: function (el) { detalleMov(el.getAttribute('data-id')); },
    deudaNueva: deudaNueva,
    completar: function (el) {
      var m = S.movs.find(function (x) { return x.id === el.getAttribute('data-id'); }); if (!m) return;
      sheet.innerHTML = ''; S.f = nuevoForm('gasto'); S.f.fecha = m.fecha; precargarTasas(S.f);
      S.f.foto = { path: m.foto_path, url: S.thumbs[m.foto_path] || '', blob: null, b64: null, pendienteId: m.id };
      urlFoto(m.foto_path).then(function (u) { if (S.f && S.f.foto && S.f.foto.path === m.foto_path) { S.f.foto.url = u || ''; var im = sheet.querySelector('.foto img'); if (im && u) im.src = u; } });
      S.f.pendienteId = m.id; renderSheet();
    },
    guardarMeta: async function (el) {
      var id = el.getAttribute('data-id'), r = await sb.from('movimientos').update({ categoria: $('#eCat').value, descripcion: $('#eDes').value.trim() }).eq('id', id);
      if (r.error) toast('No se pudo guardar.', true); else { cerrarSheet(); toast('Cambios guardados ✓'); loadAll(); }
    },
    borrarMov: async function (el) {
      if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = 'Toca otra vez para borrar'; return; }
      var id = el.getAttribute('data-id'), m = S.movs.find(function (x) { return x.id === id; });
      var r = await sb.from('movimientos').delete().eq('id', id);
      if (r.error) return toast('No se pudo borrar.', true);
      if (m && m.foto_path) sb.storage.from('facturas').remove([m.foto_path]);
      cerrarSheet(); toast('Borrado'); loadAll();
    },
    borrarDeuda: async function (el) {
      if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = 'Toca otra vez para borrar'; return; }
      var r = await sb.from('deudas').delete().eq('id', el.getAttribute('data-id'));
      if (r.error) return toast('No se pudo borrar.', true);
      cerrarSheet(); toast('Deuda borrada'); loadAll();
    },
    csv: csv,
    marcar: async function (el) { var x = S.lista.find(function (i) { return i.id === el.getAttribute('data-id'); }); if (!x) return; x.marcado = !x.marcado; render(); var r = await sb.from('lista_compras').update({ marcado: x.marcado }).eq('id', x.id); if (r.error) { toast('No se guardó la marca.', true); } },
    editarLista: function () { S.editLista = !S.editLista; render(); },
    cant: async function (el) { var x = S.lista.find(function (i) { return i.id === el.getAttribute('data-id'); }); if (!x) return; x.cantidad = Math.max(1, +x.cantidad + (+el.getAttribute('data-d'))); render(); await sb.from('lista_compras').update({ cantidad: x.cantidad }).eq('id', x.id); },
    quitarItem: async function (el) { var id = el.getAttribute('data-id'); S.lista = S.lista.filter(function (i) { return i.id !== id; }); render(); await sb.from('lista_compras').delete().eq('id', id); },
    nuevaQuincena: async function (el) {
      if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = 'Toca otra vez para desmarcar todo'; return; }
      S.lista.forEach(function (x) { x.marcado = false; }); render(); await sb.from('lista_compras').update({ marcado: false }).eq('marcado', true);
    }
  };

  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act]'); if (!el) return;
    var fn = ACT[el.getAttribute('data-act')]; if (!fn) return;
    if (!ev.target.closest('input,select,textarea,label')) ev.preventDefault();
    Promise.resolve(fn(el, ev)).catch(function (e) { toast('Algo falló: ' + (e.message || e), true); });
  });
  document.addEventListener('keydown', function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.getAttribute && ev.target.getAttribute('role') === 'checkbox') { ev.preventDefault(); ev.target.click(); } });

  function alCambiar(ev, final) {
    var el = ev.target, p = el.getAttribute && el.getAttribute('data-f'), f = S.f;
    if (el.id === 'fotoIn' && final) {
      var file = el.files && el.files[0]; if (!file || !f) return;
      reducirFoto(file).then(function (ft) { f.foto = ft; f.ia = {}; f.iaAdv = []; renderSheet(); }).catch(function (e) { toast(e.message, true); });
      return;
    }
    if (el.id === 'hBusq') { S.busq = el.value; if (final) render(); return; }
    if (el.id === 'hIni' && final) { S.fIni = el.value; render(); return; }
    if (el.id === 'hFin' && final) { S.fFin = el.value; render(); return; }
    if (!p || !f) return;
    put(f, p, el.value); f.confirmar = false; if (f.errores.length) f.errores = [];
    if (p === 'fecha') { if (final) { precargarTasas(f); f.cashea.primera = L.sumarDias(f.fecha, 15); recalcularCuotas(f); renderSheet(); } return; }
    if (el.getAttribute('data-cu')) f.cashea.manual = true;
    else if (f.forma === 'cashea' && (p === 'total' || p === 'cashea.inicial' || p === 'cashea.primera' || p.indexOf('t.') === 0)) { recalcularCuotas(f, p === 'cashea.primera'); pintarCuotas(); }
    if (final && el.getAttribute('data-r')) { renderSheet(); return; }
    refrescar();
  }
  document.addEventListener('input', function (ev) { alCambiar(ev, false); });
  document.addEventListener('change', function (ev) { alCambiar(ev, true); });

  document.addEventListener('submit', async function (ev) {
    var fm = ev.target.getAttribute && ev.target.getAttribute('data-form'); if (!fm) return;
    ev.preventDefault();
    if (fm === 'login') {
      var r = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value });
      S.por = $('#qp').value; store('por', S.por);
      if (r.error) { S.loginMsg = 'Correo o clave incorrectos.'; renderLogin(); }
      else { S.loginMsg = ''; S.user = r.data.user; loadAll(); }
    } else if (fm === 'item') {
      var n = ev.target.n.value.trim(); if (!n) return;
      var tipo = ev.target.getAttribute('data-tipo'), ins = await sb.from('lista_compras').insert({ nombre: n, tipo: tipo, cantidad: 1, orden: S.lista.length + 1 }).select().single();
      if (ins.error) toast('No se pudo agregar.', true); else { S.lista.push(ins.data); render(); }
    } else if (fm === 'deuda') {
      var e = ev.target, tp = e.tipo.value, monto = num(e.monto.value), nombre = e.nombre.value.trim();
      var quien = tp === 'manolo' ? 'Manolo' : tp === 'cashea' ? 'Cashea' : e.quien.value.trim();
      if (!(monto > 0) || !nombre || !quien) { $('#msgs').innerHTML = '<div class="msg">Completa nombre, concepto y monto.</div>'; return; }
      var ri = await sb.from('deudas').insert({ nombre: quien + ' · ' + nombre, acreedor_tipo: tp, acreedor_nombre: quien, monto: monto, moneda: e.moneda.value, fecha_limite: e.limite.value || null, prioridad: tp === 'otro' ? 3 : 2 });
      if (ri.error) { $('#msgs').innerHTML = '<div class="msg">No se guardó: ' + esc(ri.error.message) + '</div>'; return; }
      cerrarSheet(); toast('Deuda anotada ✓'); loadAll();
    }
  });

  iniciar();
})();
