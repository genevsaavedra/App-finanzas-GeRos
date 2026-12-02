-- ============================================================
-- Cuentas de la casa (versión Supabase + Gemini)
-- Pega TODO este archivo en Supabase > SQL Editor > Run.
-- Se puede correr una sola vez. Si lo corres otra vez, las tablas
-- ya existentes se saltan y no se pierde nada.
-- ============================================================

-- ---------- TASAS (una fila por día) ----------
create table if not exists public.tasas (
  fecha date primary key,
  dolar   numeric(14,4) check (dolar   is null or dolar   > 0),
  euro    numeric(14,4) check (euro    is null or euro    > 0),
  binance numeric(14,4) check (binance is null or binance > 0),
  actualizado_en timestamptz not null default now()
);

-- ---------- DEUDAS ----------
-- acreedor_tipo: 'cashea' (cuotas), 'manolo' o 'otro' (con nombre).
-- Una compra con Cashea crea una fila por cuota. Una compra "a deuda"
-- crea una sola fila.
create table if not exists public.deudas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  acreedor_tipo text not null check (acreedor_tipo in ('cashea','manolo','otro')),
  acreedor_nombre text not null,
  monto numeric(14,2) not null check (monto > 0),
  moneda text not null default 'USD' check (moneda in ('USD','EUR')),
  fecha_limite date,
  prioridad smallint not null default 2 check (prioridad between 1 and 4),
  nota text,
  compra_id uuid,                 -- movimiento (compra) que la originó
  cuota_num smallint,
  cuotas_total smallint,
  creado_en timestamptz not null default now()
);

-- ---------- MOVIMIENTOS ----------
-- tipo 'gasto'      : total_bs = valor de la compra. pagado_hoy_bs = lo que salió
--                     de caja ese día (contado = todo, Cashea = la inicial,
--                     deuda = el abono si hubo).
-- tipo 'ingreso'    : total_bs = lo que entró.
-- tipo 'pago_deuda' : total_bs = lo que se pagó; monto_unidades = lo que se
--                     descuenta de la deuda, en la moneda de la deuda.
create table if not exists public.movimientos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  tipo text not null check (tipo in ('gasto','ingreso','pago_deuda')),
  descripcion text,
  categoria text,
  comercio text,
  forma_pago text check (forma_pago in ('contado','cashea','deuda')),
  medio_pago text check (medio_pago in ('pago_movil','tarjeta','efectivo_bs','efectivo_usd')),
  total_bs numeric(16,2) check (total_bs is null or total_bs >= 0),
  pagado_hoy_bs numeric(16,2) check (pagado_hoy_bs is null or pagado_hoy_bs >= 0),
  tasa_tipo text check (tasa_tipo in ('dolar','euro','binance')),
  tasa numeric(14,4) check (tasa is null or tasa > 0),
  ref_usd numeric(14,2),            -- total en $ BCV del día
  pagado_hoy_usd numeric(14,2),     -- salida de caja en $ BCV
  monto_unidades numeric(14,2),     -- solo pagos de deuda
  deuda_id uuid references public.deudas(id) on delete set null,
  registrado_por text,
  foto_path text,
  items jsonb,
  estado text not null default 'listo' check (estado in ('listo','pendiente')),
  creado_en timestamptz not null default now(),
  creado_por uuid default auth.uid()
);
create index if not exists movimientos_fecha_idx on public.movimientos (fecha desc);
create index if not exists movimientos_tipo_idx on public.movimientos (tipo);
create index if not exists movimientos_deuda_idx on public.movimientos (deuda_id);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'deudas_compra_fk') then
    alter table public.deudas
      add constraint deudas_compra_fk foreign key (compra_id)
      references public.movimientos(id) on delete cascade;
  end if;
end $$;

-- ---------- LISTA DE COMPRAS ----------
create table if not exists public.lista_compras (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  tipo text not null default 'base' check (tipo in ('base','extra','higiene')),
  cantidad numeric(10,3) not null default 1,
  unidad text,
  marcado boolean not null default false,
  orden integer not null default 0
);

-- ---------- PRODUCTOS (maestro con precios de referencia) ----------
create table if not exists public.productos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  categoria text,
  presentacion text,
  comercio_habitual text,
  precio_referencia_usd numeric(10,2)
);
create index if not exists productos_nombre_idx on public.productos (lower(nombre));

-- ---------- CONFIG ----------
create table if not exists public.config (
  clave text primary key,
  valor text not null
);

-- ---------- LECTURAS DE IA (para saber cuánto se usa) ----------
create table if not exists public.lecturas_ia (
  id bigint generated always as identity primary key,
  creado_en timestamptz not null default now(),
  usuario uuid,
  ok boolean not null,
  tokens_entrada integer,
  tokens_salida integer,
  error text
);
create index if not exists lecturas_ia_usuario_idx on public.lecturas_ia (usuario, creado_en desc);

-- ---------- VISTA: saldo de cada deuda ----------
create or replace view public.saldo_deudas
with (security_invoker = true) as
select d.*,
       coalesce(p.pagado, 0)::numeric(14,2)                       as pagado,
       greatest(d.monto - coalesce(p.pagado, 0), 0)::numeric(14,2) as saldo
from public.deudas d
left join (
  select deuda_id, sum(monto_unidades) as pagado
  from public.movimientos
  where tipo = 'pago_deuda' and deuda_id is not null
  group by deuda_id
) p on p.deuda_id = d.id;

-- ============================================================
-- SEGURIDAD: solo usuarios con sesión iniciada (los 2 del hogar).
-- Desactiva el registro público en Authentication > Providers > Email
-- (Allow new users to sign up = apagado) y crea los 2 usuarios a mano.
-- ============================================================
alter table public.tasas         enable row level security;
alter table public.deudas        enable row level security;
alter table public.movimientos   enable row level security;
alter table public.lista_compras enable row level security;
alter table public.productos     enable row level security;
alter table public.config        enable row level security;
alter table public.lecturas_ia   enable row level security;

do $$
declare t text;
begin
  foreach t in array array['tasas','deudas','movimientos','lista_compras','productos','config'] loop
    execute format('drop policy if exists "hogar_todo" on public.%I', t);
    execute format('create policy "hogar_todo" on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- lecturas_ia: cada quien ve las suyas; las escribe solo la función (service role).
drop policy if exists "lecturas_propias" on public.lecturas_ia;
create policy "lecturas_propias" on public.lecturas_ia
  for select to authenticated using (usuario = auth.uid());

-- ---------- FOTOS DE FACTURAS (carpeta privada) ----------
insert into storage.buckets (id, name, public)
values ('facturas', 'facturas', false)
on conflict (id) do nothing;

drop policy if exists "facturas_hogar" on storage.objects;
create policy "facturas_hogar" on storage.objects
  for all to authenticated
  using (bucket_id = 'facturas')
  with check (bucket_id = 'facturas');
