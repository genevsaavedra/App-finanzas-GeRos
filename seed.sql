-- ============================================================
-- Datos iniciales. Corre esto DESPUÉS de schema.sql.
-- REVISA las deudas antes de correrlo: deja solo las que todavía debes.
-- Las fechas pasadas del plan (Cashea 30 oct y 7 nov, danza 30 oct y 13 nov)
-- no están incluidas porque ya debían estar pagadas. Si alguna sigue
-- pendiente, agrégala desde la app en Deudas > Agregar deuda.
-- ============================================================

insert into public.config (clave, valor) values
  ('tope_viveres', '65')
on conflict (clave) do nothing;

-- ---------- DEUDAS ----------
insert into public.deudas (nombre, acreedor_tipo, acreedor_nombre, monto, moneda, fecha_limite, prioridad, nota, cuota_num, cuotas_total) values
  ('Cashea cuota 3 de 3',            'cashea', 'Cashea',          17.33, 'USD', '2026-11-21', 1, 'Pago inmediato en la fecha', 3, 3),
  ('Víveres a Manolo (saldo)',       'manolo', 'Manolo',          35.50, 'USD', null,         2, 'Queda tras abonar $100 el 30 oct. Si ya pagaste la cuota del 15 nov, borra esta fila.', null, null),
  ('Legalización de documentos',     'manolo', 'Manolo',          52.00, 'USD', null,         2, null, null, null),
  ('Abogada (prima)',                'otro',   'Abogada (prima)', 100.00, 'EUR', null,         3, 'Sin fecha fija', null, null),
  ('Otra abogada',                   'otro',   'Abogada',         100.00, 'EUR', null,         3, 'Confirmar si tiene fecha límite', null, null),
  ('Víveres de la tienda',           'otro',   'Tienda de víveres', 410.00, 'USD', '2027-12-31', 4, 'Plazo hasta el próximo año', null, null);

-- ---------- LISTA DE COMPRAS BASE (por quincena) ----------
insert into public.lista_compras (nombre, tipo, cantidad, unidad, orden) values
  ('Harina PAN',      'base', 8, 'paquetes', 1),
  ('Huevos',          'base', 6, 'cartones', 2),
  ('Arroz',           'base', 3, 'kg',       3),
  ('Atún',            'base', 5, 'latas',    4),
  ('Leche en polvo',  'base', 2, 'kg',       5),
  ('Avena',           'base', 2, 'kg',       6),
  ('Salsa de tomate', 'base', 2, 'unidades', 7),
  ('Mayonesa',        'base', 2, 'unidades', 8),
  ('Aceite',          'base', 1, 'unidades', 9),
  ('Manteca',         'base', 1, 'unidades', 10),
  ('Mantequilla',     'base', 1, 'unidades', 11),
  ('Caraotas',        'base', 1, 'kg',       12),
  ('Lentejas',        'base', 1, 'kg',       13),
  ('Cepillo dental',  'higiene', 2, 'unidades', 20),
  ('Toallín',         'higiene', 2, 'unidades', 21);
