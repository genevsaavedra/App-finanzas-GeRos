/* Lógica de dinero de la app. Funciones puras: no tocan la pantalla ni la base de datos.
   Se prueban con Node (pruebas/logic.test.js). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logica = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var L = {};

  /* ---------- catálogos ---------- */
  L.CATEGORIAS_GASTO = [
    ['Víveres', 'Básicos'], ['Frutas y verduras', 'Básicos'], ['Carnes y quesos', 'Básicos'],
    ['Servicios', 'Básicos'], ['Teléfono e internet', 'Básicos'], ['Vehículo', 'Básicos'],
    ['Salud', 'Básicos'], ['Hogar e higiene', 'Básicos'], ['Educación', 'Educación'],
    ['Hormigas', 'Hormigas'], ['Lujos', 'Lujos'], ['Fondos (sobres)', 'Fondos'], ['Otros', 'Otros']
  ];
  L.GRUPOS = ['Básicos', 'Educación', 'Hormigas', 'Lujos', 'Fondos', 'Otros'];
  L.CATEGORIAS_INGRESO = ['Sueldo', 'Freelance', 'Aporte familiar', 'Bono', 'Cambio de efectivo', 'Otro'];
  L.MEDIOS = [
    ['pago_movil', 'Pago móvil'], ['tarjeta', 'Tarjeta'], ['efectivo_bs', 'Efectivo Bs'], ['efectivo_usd', 'Efectivo $']
  ];
  L.nombreMedio = function (k) { for (var i = 0; i < L.MEDIOS.length; i++) if (L.MEDIOS[i][0] === k) return L.MEDIOS[i][1]; return k || ''; };
  L.grupoDe = function (cat) {
    for (var i = 0; i < L.CATEGORIAS_GASTO.length; i++) if (L.CATEGORIAS_GASTO[i][0] === cat) return L.CATEGORIAS_GASTO[i][1];
    return 'Otros';
  };

  /* ---------- números ---------- */
  L.round2 = function (x) { return Math.round((x + Number.EPSILON) * 100) / 100; };

  /** "1.234,56", "1234.56", "2613,34" -> número. NaN si no se puede. */
  L.parseNum = function (s) {
    if (typeof s === 'number') return s;
    if (s == null) return NaN;
    s = String(s).trim().replace(/\s/g, '').replace(/[^\d.,-]/g, '');
    if (!s) return NaN;
    var c = s.lastIndexOf(','), p = s.lastIndexOf('.');
    if (c > -1 && p > -1) s = c > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (c > -1) { var a = s.split(','); s = a.length > 2 ? a.slice(0, -1).join('') + '.' + a[a.length - 1] : a.join('.'); }
    else if (p > -1) { var b = s.split('.'); if (b.length > 2) s = b.slice(0, -1).join('') + '.' + b[b.length - 1]; }
    return parseFloat(s);
  };

  /* ---------- fechas (todas como 'AAAA-MM-DD', en UTC para evitar cambios de hora) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  L.ymdDe = function (d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  L.aFecha = function (s) { var p = s.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); };
  L.sumarDias = function (s, n) { var d = L.aFecha(s); d.setUTCDate(d.getUTCDate() + n); return L.ymdDe(d); };
  L.diasEntre = function (a, b) { return Math.round((L.aFecha(b) - L.aFecha(a)) / 864e5); };
  L.hoy = function (ahora) {
    var d = ahora || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); // fecha local del teléfono
  };

  /** Cobros de un mes: el 15 y el 30 (o el último día si el mes tiene menos de 30). */
  function cobrosDelMes(y, m) { // m: 0-11 (acepta -1 o 12: pasa al año vecino)
    var base = new Date(Date.UTC(y, m, 1)); y = base.getUTCFullYear(); m = base.getUTCMonth();
    var ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return [y + '-' + pad(m + 1) + '-15', y + '-' + pad(m + 1) + '-' + pad(Math.min(30, ultimo))];
  }
  /** Fecha de cobro con la que empieza la quincena que contiene a `fecha`. */
  L.quincenaInicio = function (fecha) {
    var d = L.aFecha(fecha), y = d.getUTCFullYear(), m = d.getUTCMonth();
    var cand = cobrosDelMes(y, m - 1).concat(cobrosDelMes(y, m));
    var inicio = cand[0];
    cand.forEach(function (c) { if (c <= fecha) inicio = c; });
    return inicio;
  };
  /** Último día de la quincena que empieza en `inicio` (el día antes del siguiente cobro). */
  L.quincenaFin = function (inicio) {
    var d = L.aFecha(inicio), y = d.getUTCFullYear(), m = d.getUTCMonth();
    var cand = cobrosDelMes(y, m).concat(cobrosDelMes(y, m + 1));
    var sig = cand.filter(function (c) { return c > inicio; })[0];
    return L.sumarDias(sig, -1);
  };
  L.quincenaAnterior = function (inicio) { return L.quincenaInicio(L.sumarDias(inicio, -1)); };
  L.quincenaSiguiente = function (inicio) { return L.quincenaInicio(L.sumarDias(L.quincenaFin(inicio), 1)); };

  /* ---------- tasas ---------- */
  /** tasas = { 'AAAA-MM-DD': { dolar, euro, binance } }.
      Devuelve la tasa de esa fecha; si no hay, la última anterior; si no, la más cercana posterior. */
  L.tasaDe = function (tasas, fecha, tipo) {
    var claves = Object.keys(tasas || {}).filter(function (k) { return tasas[k] && tasas[k][tipo] > 0; }).sort();
    if (!claves.length) return null;
    if (tasas[fecha] && tasas[fecha][tipo] > 0) return { valor: +tasas[fecha][tipo], fecha: fecha, exacta: true };
    var antes = claves.filter(function (k) { return k < fecha; });
    var k = antes.length ? antes[antes.length - 1] : claves[0];
    return { valor: +tasas[k][tipo], fecha: k, exacta: false };
  };
  /** Referencia en dólares BCV de un monto en Bs. */
  L.refUsd = function (bs, fecha, tasas) {
    var t = L.tasaDe(tasas, fecha, 'dolar');
    if (!t) return { usd: null, estimada: true, sinTasa: true };
    return { usd: bs / t.valor, estimada: !t.exacta, sinTasa: false };
  };

  /** Reparte un saldo en dólares en n cuotas, una cada `dias` días desde `primera`. La última absorbe los centavos. */
  L.cuotasIguales = function (saldoUsd, n, primera, dias) {
    dias = dias || 15; n = Math.max(1, Math.floor(n));
    var base = Math.floor(saldoUsd / n * 100) / 100, out = [], acum = 0;
    for (var i = 0; i < n; i++) {
      var monto = i === n - 1 ? L.round2(saldoUsd - acum) : base;
      acum += monto;
      out.push({ numero: i + 1, fecha: L.sumarDias(primera, dias * i), monto_usd: monto });
    }
    return out;
  };

  /* ---------- armar lo que se guarda ---------- */
  function limpio(s) { return (s == null ? '' : String(s)).trim(); }

  /**
   * Compra o gasto. Todos los montos ya vienen en números:
   *  total_bs, tasa_dolar (dólar BCV del día), forma_pago: 'contado' | 'cashea' | 'deuda'
   *  contado: medio_pago, tasa_tipo, tasa
   *  cashea:  { inicial_bs, medio_inicial, cuotas: [{fecha, monto_usd}] }
   *  deuda:   { acreedor: 'manolo'|'otro', nombre, moneda, tasa_moneda, fecha_limite, nota, prioridad, abono_bs, medio_abono }
   */
  L.armarGasto = function (f) {
    var err = [], adv = [], deudas = [];
    var total = f.total_bs, forma = f.forma_pago;
    if (!f.fecha) err.push('Falta la fecha.');
    if (!limpio(f.categoria)) err.push('Elige la categoría.');
    if (!(total > 0)) err.push('Escribe el total de la factura.');
    if (!(f.tasa_dolar > 0)) err.push('Falta la tasa del dólar BCV de ese día.');
    var desc = limpio(f.descripcion) || limpio(f.comercio) || 'Compra';
    var mov = {
      fecha: f.fecha, tipo: 'gasto', descripcion: desc, categoria: f.categoria || null, comercio: limpio(f.comercio) || null,
      forma_pago: forma || null, total_bs: total > 0 ? L.round2(total) : null,
      registrado_por: f.registrado_por || null, foto_path: f.foto_path || null, items: f.items || null,
      estado: 'listo', deuda_id: null
    };
    if (total > 0 && f.tasa_dolar > 0) mov.ref_usd = L.round2(total / f.tasa_dolar);
    var tasaD = f.tasa_dolar;

    if (forma === 'contado') {
      if (!f.medio_pago) err.push('Elige el medio de pago.');
      if (!(f.tasa > 0)) err.push('Falta la tasa con la que se pagó.');
      mov.medio_pago = f.medio_pago || null; mov.tasa_tipo = f.tasa_tipo || 'dolar'; mov.tasa = f.tasa || null;
      mov.pagado_hoy_bs = mov.total_bs; mov.pagado_hoy_usd = mov.ref_usd;
    } else if (forma === 'cashea') {
      var c = f.cashea || {}, ini = c.inicial_bs > 0 ? c.inicial_bs : 0, cuotas = c.cuotas || [];
      if (total > 0 && ini >= total) err.push('La inicial debe ser menor que el total de la compra.');
      if (ini > 0 && !c.medio_inicial) err.push('Elige con qué medio pagaste la inicial.');
      if (!cuotas.length) err.push('Agrega al menos una cuota.');
      cuotas.forEach(function (q, i) {
        if (!(q.monto_usd > 0)) err.push('La cuota ' + (i + 1) + ' no tiene monto.');
        if (!q.fecha) err.push('La cuota ' + (i + 1) + ' no tiene fecha.');
      });
      mov.medio_pago = ini > 0 ? c.medio_inicial : null; mov.tasa_tipo = 'dolar'; mov.tasa = tasaD || null;
      mov.pagado_hoy_bs = L.round2(ini); mov.pagado_hoy_usd = tasaD > 0 ? L.round2(ini / tasaD) : null;
      if (total > 0 && tasaD > 0) {
        var financiado = (total - ini) / tasaD;
        var suma = cuotas.reduce(function (a, q) { return a + (q.monto_usd || 0); }, 0);
        if (cuotas.length && Math.abs(suma - financiado) > Math.max(0.1, financiado * 0.02)) {
          adv.push('Las cuotas suman $' + L.round2(suma) + ' y lo financiado es $' + L.round2(financiado) + '. Revisa los montos.');
        }
      }
      cuotas.forEach(function (q, i) {
        deudas.push({
          nombre: 'Cashea · ' + desc + ' · cuota ' + (i + 1) + ' de ' + cuotas.length,
          acreedor_tipo: 'cashea', acreedor_nombre: 'Cashea', monto: L.round2(q.monto_usd), moneda: 'USD',
          fecha_limite: q.fecha || null, prioridad: 1, nota: null, cuota_num: i + 1, cuotas_total: cuotas.length
        });
      });
    } else if (forma === 'deuda') {
      var d = f.deuda || {}, abono = d.abono_bs > 0 ? d.abono_bs : 0;
      if (d.acreedor !== 'manolo' && d.acreedor !== 'otro') err.push('Elige a quién se le debe.');
      if (d.acreedor === 'otro' && !limpio(d.nombre)) err.push('Escribe el nombre de a quién se le debe.');
      if (total > 0 && abono >= total) err.push('El abono debe ser menor que el total.');
      if (abono > 0 && !d.medio_abono) err.push('Elige con qué medio pagaste el abono.');
      var moneda = d.acreedor === 'otro' && d.moneda === 'EUR' ? 'EUR' : 'USD';
      if (!(d.tasa_moneda > 0)) err.push('Falta la tasa para convertir la deuda a ' + (moneda === 'EUR' ? 'euros' : 'dólares') + '.');
      mov.medio_pago = abono > 0 ? d.medio_abono : null; mov.tasa_tipo = moneda === 'EUR' ? 'euro' : 'dolar'; mov.tasa = d.tasa_moneda || null;
      mov.pagado_hoy_bs = L.round2(abono); mov.pagado_hoy_usd = tasaD > 0 ? L.round2(abono / tasaD) : null;
      var quien = d.acreedor === 'manolo' ? 'Manolo' : limpio(d.nombre);
      if (total > 0 && d.tasa_moneda > 0) {
        deudas.push({
          nombre: quien + ' · ' + desc, acreedor_tipo: d.acreedor === 'manolo' ? 'manolo' : 'otro', acreedor_nombre: quien,
          monto: L.round2((total - abono) / d.tasa_moneda), moneda: moneda, fecha_limite: d.fecha_limite || null,
          prioridad: d.acreedor === 'manolo' ? 2 : (d.prioridad || 3), nota: limpio(d.nota) || null, cuota_num: null, cuotas_total: null
        });
      }
    } else {
      err.push('Elige cómo se pagó la compra.');
    }
    return { errores: err, advertencias: adv, movimiento: mov, deudas: deudas };
  };

  /** Pago de una deuda. monto: en Bs, o en $ si el medio es efectivo_usd. */
  L.armarPagoDeuda = function (f) {
    var err = [], adv = [], deu = f.deuda || {};
    var usd = f.medio_pago === 'efectivo_usd';
    if (!deu.id) err.push('Elige la deuda que estás pagando.');
    if (!f.fecha) err.push('Falta la fecha.');
    if (!f.medio_pago) err.push('Elige el medio de pago.');
    if (!(f.monto > 0)) err.push('Escribe el monto.');
    if (!(f.tasa_dolar > 0)) err.push('Falta la tasa del dólar BCV de ese día.');
    var totalBs = null, tasa = f.tasa, tipo = f.tasa_tipo, unidades = null;
    if (f.monto > 0 && f.tasa_dolar > 0) {
      if (usd) {
        totalBs = f.monto * f.tasa_dolar; tasa = f.tasa_dolar; tipo = 'dolar';
        if (deu.moneda === 'EUR') {
          if (!(f.tasa_euro > 0)) err.push('Falta la tasa del euro BCV para pasar los dólares a euros.');
          else unidades = f.monto * f.tasa_dolar / f.tasa_euro;
        } else unidades = f.monto;
      } else {
        totalBs = f.monto;
        if (!(tasa > 0)) err.push('Falta la tasa con la que se pagó.');
        else unidades = totalBs / tasa;
        if (deu.moneda === 'USD' && tipo === 'euro') adv.push('Esta deuda es en dólares y elegiste la tasa del euro.');
        if (deu.moneda === 'EUR' && tipo === 'dolar') adv.push('Esta deuda es en euros: usa la tasa euro BCV o Binance.');
      }
    }
    if (unidades != null && deu.saldo != null && unidades > deu.saldo + 0.05) {
      adv.push('El pago (' + (deu.moneda === 'EUR' ? '€' : '$') + L.round2(unidades) + ') es mayor que el saldo (' + (deu.moneda === 'EUR' ? '€' : '$') + L.round2(deu.saldo) + ').');
    }
    var ref = totalBs != null && f.tasa_dolar > 0 ? L.round2(totalBs / f.tasa_dolar) : null;
    return {
      errores: err, advertencias: adv, deudas: [],
      movimiento: {
        fecha: f.fecha, tipo: 'pago_deuda', descripcion: limpio(f.descripcion) || ('Pago: ' + (deu.nombre || 'deuda')),
        categoria: 'Pago de deuda', forma_pago: null, medio_pago: f.medio_pago || null,
        total_bs: totalBs != null ? L.round2(totalBs) : null, pagado_hoy_bs: totalBs != null ? L.round2(totalBs) : null,
        tasa_tipo: tipo || null, tasa: tasa || null, ref_usd: ref, pagado_hoy_usd: ref,
        monto_unidades: unidades != null ? L.round2(unidades) : null, deuda_id: deu.id || null,
        registrado_por: f.registrado_por || null, foto_path: f.foto_path || null, items: null, estado: 'listo'
      }
    };
  };

  L.armarIngreso = function (f) {
    var err = [], usd = f.medio_pago === 'efectivo_usd';
    if (!f.fecha) err.push('Falta la fecha.');
    if (!f.categoria) err.push('Elige el tipo de ingreso.');
    if (!f.medio_pago) err.push('Elige dónde entró el dinero.');
    if (!(f.monto > 0)) err.push('Escribe el monto.');
    if (!(f.tasa_dolar > 0)) err.push('Falta la tasa del dólar BCV de ese día.');
    var totalBs = null, tasa = f.tasa, tipo = f.tasa_tipo;
    if (f.monto > 0 && f.tasa_dolar > 0) {
      if (usd) { totalBs = f.monto * f.tasa_dolar; tasa = f.tasa_dolar; tipo = 'dolar'; }
      else { totalBs = f.monto; if (!(tasa > 0)) err.push('Falta la tasa.'); }
    }
    var ref = totalBs != null && f.tasa_dolar > 0 ? L.round2(totalBs / f.tasa_dolar) : null;
    return {
      errores: err, advertencias: [], deudas: [],
      movimiento: {
        fecha: f.fecha, tipo: 'ingreso', descripcion: limpio(f.descripcion) || f.categoria || 'Ingreso', categoria: f.categoria || null,
        forma_pago: null, medio_pago: f.medio_pago || null, total_bs: totalBs != null ? L.round2(totalBs) : null,
        pagado_hoy_bs: null, tasa_tipo: tipo || null, tasa: tasa || null, ref_usd: ref, pagado_hoy_usd: null,
        monto_unidades: null, deuda_id: null, registrado_por: f.registrado_por || null, foto_path: null, items: null, estado: 'listo'
      }
    };
  };

  /* ---------- resumen de una quincena (todo en $ BCV) ---------- */
  L.resumen = function (movs, desde, hasta) {
    var r = { ingresos: 0, compras: 0, salioCompras: 0, pagosDeuda: 0, aCredito: 0, porCategoria: {}, porGrupo: {} };
    (movs || []).forEach(function (m) {
      if (m.estado === 'pendiente' || m.fecha < desde || m.fecha > hasta) return;
      var ref = +m.ref_usd || 0, hoy = +m.pagado_hoy_usd || 0;
      if (m.tipo === 'ingreso') r.ingresos += ref;
      else if (m.tipo === 'pago_deuda') r.pagosDeuda += ref;
      else if (m.tipo === 'gasto') {
        r.compras += ref; r.salioCompras += hoy; r.aCredito += Math.max(0, ref - hoy);
        var c = m.categoria || 'Otros', g = L.grupoDe(c);
        r.porCategoria[c] = (r.porCategoria[c] || 0) + ref; r.porGrupo[g] = (r.porGrupo[g] || 0) + ref;
      }
    });
    r.salio = r.salioCompras + r.pagosDeuda;
    r.queda = r.ingresos - r.salio;
    ['ingresos', 'compras', 'salioCompras', 'pagosDeuda', 'aCredito', 'salio', 'queda'].forEach(function (k) { r[k] = L.round2(r[k]); });
    Object.keys(r.porCategoria).forEach(function (k) { r.porCategoria[k] = L.round2(r.porCategoria[k]); });
    Object.keys(r.porGrupo).forEach(function (k) { r.porGrupo[k] = L.round2(r.porGrupo[k]); });
    return r;
  };

  L.estadoTope = function (usado, tope) {
    if (!(tope > 0)) return 'dentro';
    var p = usado / tope;
    return p > 1 ? 'pasado' : (p >= 0.8 ? 'cerca' : 'dentro');
  };

  /** Para comparar nombres de productos sin importar mayúsculas ni tildes. */
  L.normalizar = function (s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  };

  return L;
});
