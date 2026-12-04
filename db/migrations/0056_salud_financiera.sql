-- 0056: Salud financiera — saldos de banco, conciliaciones y libros, con un
-- permiso propio.
--
-- Quién la ve: NO es un rol ni una sección. Owner y admin ven todas las
-- secciones por diseño (0050), y acá eso no sirve: hay admins que no deben ver
-- los bancos. Es un permiso aparte, `org_members.finanzas`, que solo el OWNER
-- puede dar o quitar. Sin el trigger de abajo, cualquier admin podría dárselo
-- a sí mismo: las políticas de org_members dejan a un admin editar a cualquier
-- miembro.
--
-- Tres capas por cuenta, que nunca se mezclan:
--   - banco (tiempo real): lo que dice el banco, de un PDF/PNG que se sube
--     (fin_saldos_banco);
--   - última conciliación: fecha de corte y saldo conciliado, leídos de
--     QuickBooks o del reporte de conciliación que se sube (fin_conciliaciones);
--   - libros: el saldo de la cuenta en QuickBooks, en la foto del último
--     Actualizar (fin_estado).
--
-- Nadie pierde ni gana acceso al correr esto: la columna nace en false. El
-- permiso se da aparte (no va en esta migración: son datos, no esquema).

-- ── 1. El permiso ────────────────────────────────────────────────────────────

alter table cotiza.org_members
  add column if not exists finanzas boolean not null default false;

comment on column cotiza.org_members.finanzas is
  'Ve Salud financiera (bancos). Solo el owner lo da o lo quita. Independiente del rol y de secciones.';

create or replace function cotiza.ve_finanzas(_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from cotiza.org_members m
    where m.org_id = _org_id
      and m.user_id = auth.uid()
      and m.finanzas
  );
$$;

-- Las rutas del bucket empiezan con el org_id. Un nombre que no lo cumple no
-- es de nadie: false, en vez de un error de cast en medio de una política.
create or replace function cotiza.ve_finanzas_ruta(_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  _org uuid;
begin
  begin
    _org := split_part(_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return cotiza.ve_finanzas(_org);
end;
$$;

-- Solo el owner toca `finanzas`. Sin usuario en la sesión (SQL editor, service
-- role) se permite: así se da el permiso la primera vez.
create or replace function cotiza.cuidar_permiso_finanzas()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.finanzas and cotiza.org_role(new.org_id) is distinct from 'owner' then
      raise exception 'Solo el owner puede dar acceso a Salud financiera';
    end if;
  elsif new.finanzas is distinct from old.finanzas
        and cotiza.org_role(new.org_id) is distinct from 'owner' then
    raise exception 'Solo el owner puede dar o quitar acceso a Salud financiera';
  end if;
  return new;
end;
$$;

drop trigger if exists org_members_finanzas on cotiza.org_members;
create trigger org_members_finanzas
  before insert or update on cotiza.org_members
  for each row execute function cotiza.cuidar_permiso_finanzas();

-- ── 2. Cuentas: cómo leer cada una ───────────────────────────────────────────
-- Las cuentas salen de QuickBooks; acá solo va lo que QuickBooks no sabe: si
-- es una cuenta con sobregiro y hasta cuánto, si es inversión (plazo fijo) o
-- caja, y si se muestra.

create table if not exists cotiza.fin_cuentas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references cotiza.organizations(id) on delete cascade,
  qbo_account_id text not null,
  nombre text not null,
  tipo text not null default 'corriente'
    check (tipo in ('corriente', 'sobregiro', 'inversion', 'caja', 'otra')),
  limite_sobregiro numeric(14, 2) check (limite_sobregiro is null or limite_sobregiro >= 0),
  visible boolean not null default true,
  orden int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, qbo_account_id)
);

drop trigger if exists fin_cuentas_updated_at on cotiza.fin_cuentas;
create trigger fin_cuentas_updated_at
  before update on cotiza.fin_cuentas
  for each row execute function cotiza.set_updated_at();

-- ── 3. Banco en tiempo real (lo que se sube) ─────────────────────────────────

create table if not exists cotiza.fin_saldos_banco (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references cotiza.organizations(id) on delete cascade,
  qbo_account_id text not null,
  fecha date not null,
  -- Saldo de la cuenta según el banco. Negativo = sobregiro usado.
  saldo numeric(14, 2) not null,
  -- Lo que el banco muestra como disponible (en sobregiro incluye la línea).
  disponible numeric(14, 2),
  limite_sobregiro numeric(14, 2),
  archivo_path text,
  archivo_nombre text,
  -- Lo que leyó la IA, tal cual, para poder auditar lo confirmado.
  lectura jsonb,
  creado_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_saldos_banco_cuenta
  on cotiza.fin_saldos_banco (org_id, qbo_account_id, fecha desc, created_at desc);

-- ── 4. Conciliaciones ────────────────────────────────────────────────────────

create table if not exists cotiza.fin_conciliaciones (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references cotiza.organizations(id) on delete cascade,
  qbo_account_id text not null,
  fecha_corte date not null,
  -- Saldo final del estado de cuenta con el que se concilió.
  saldo_estado numeric(14, 2) not null,
  -- Saldo conciliado en libros (cleared balance), si el reporte lo trae.
  saldo_conciliado numeric(14, 2),
  fuente text not null check (fuente in ('quickbooks', 'reporte', 'manual')),
  archivo_path text,
  archivo_nombre text,
  lectura jsonb,
  creado_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, qbo_account_id, fecha_corte, fuente)
);

-- ── 5. Foto de QuickBooks (libros) del último Actualizar ─────────────────────
-- Una fila por organización: saldos en libros, cierre por mes, flujo de caja,
-- cuentas por pagar y por cobrar por vencimiento, gasto mensual y lo que haya
-- devuelto la herramienta de conciliaciones. Abrir la página lee esto; solo
-- Actualizar consulta QuickBooks.

create table if not exists cotiza.fin_estado (
  org_id uuid primary key references cotiza.organizations(id) on delete cascade,
  actualizado timestamptz not null default now(),
  datos jsonb not null
);

-- ── 6. RLS: solo quien tiene el permiso, en todo ─────────────────────────────

alter table cotiza.fin_cuentas enable row level security;
alter table cotiza.fin_saldos_banco enable row level security;
alter table cotiza.fin_conciliaciones enable row level security;
alter table cotiza.fin_estado enable row level security;

drop policy if exists fin_cuentas_rw on cotiza.fin_cuentas;
create policy fin_cuentas_rw on cotiza.fin_cuentas for all
  using (cotiza.ve_finanzas(org_id)) with check (cotiza.ve_finanzas(org_id));

drop policy if exists fin_saldos_banco_rw on cotiza.fin_saldos_banco;
create policy fin_saldos_banco_rw on cotiza.fin_saldos_banco for all
  using (cotiza.ve_finanzas(org_id)) with check (cotiza.ve_finanzas(org_id));

drop policy if exists fin_conciliaciones_rw on cotiza.fin_conciliaciones;
create policy fin_conciliaciones_rw on cotiza.fin_conciliaciones for all
  using (cotiza.ve_finanzas(org_id)) with check (cotiza.ve_finanzas(org_id));

drop policy if exists fin_estado_rw on cotiza.fin_estado;
create policy fin_estado_rw on cotiza.fin_estado for all
  using (cotiza.ve_finanzas(org_id)) with check (cotiza.ve_finanzas(org_id));

-- ── 7. Archivos: bucket privado, por organización ────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cotiza-finanzas', 'cotiza-finanzas', false, 15728640,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists cotiza_finanzas_select on storage.objects;
create policy cotiza_finanzas_select on storage.objects for select to authenticated
  using (bucket_id = 'cotiza-finanzas' and cotiza.ve_finanzas_ruta(name));

drop policy if exists cotiza_finanzas_insert on storage.objects;
create policy cotiza_finanzas_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cotiza-finanzas' and cotiza.ve_finanzas_ruta(name));

drop policy if exists cotiza_finanzas_update on storage.objects;
create policy cotiza_finanzas_update on storage.objects for update to authenticated
  using (bucket_id = 'cotiza-finanzas' and cotiza.ve_finanzas_ruta(name))
  with check (bucket_id = 'cotiza-finanzas' and cotiza.ve_finanzas_ruta(name));

drop policy if exists cotiza_finanzas_delete on storage.objects;
create policy cotiza_finanzas_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cotiza-finanzas' and cotiza.ve_finanzas_ruta(name));

notify pgrst, 'reload schema';
