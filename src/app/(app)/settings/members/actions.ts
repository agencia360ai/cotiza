"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getActiveOrgContext } from "@/lib/org-context";
import { normalizarSecciones, rolSinRestriccion } from "@/lib/secciones";

type Result = { error: string } | { ok: true };
type Role = "owner" | "admin" | "engineer" | "viewer";

const FALTA_0050 = "Falta la migración 0050 (secciones) — corre el SQL en Supabase y reintenta.";

type OrgCtx = NonNullable<Awaited<ReturnType<typeof getActiveOrgContext>>>;
type RequireAdmin = { kind: "err"; error: string } | { kind: "ok"; ctx: OrgCtx };

async function requireAdmin(): Promise<RequireAdmin> {
  const ctx = await getActiveOrgContext();
  if (!ctx) return { kind: "err", error: "Sin sesión" };
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return { kind: "err", error: "Solo owner/admin pueden gestionar miembros" };
  }
  return { kind: "ok", ctx };
}

// Forma mínima de la tabla nueva (0043), que aún no está en los tipos generados.
type AnyTable = {
  upsert: (v: Record<string, unknown>, o?: { onConflict?: string }) => Promise<{ error: { message: string; code?: string } | null }>;
  delete: () => { eq: (c: string, v: string) => Promise<{ error: { message: string } | null }> };
};

export async function inviteMember(input: {
  email: string;
  password: string;
  role: Role;
  displayName?: string | null;
  secciones?: string[] | null;
}): Promise<Result> {
  const auth = await requireAdmin();
  if (auth.kind === "err") return { error: auth.error };
  const ctx = auth.ctx;

  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) return { error: "Email inválido" };
  if (input.password.length < 8) return { error: "Password mínimo 8 caracteres" };

  const admin = createAdminClient();
  const supabase = await createClient();

  // Owner/admin ven todo por rol: no se les guarda restricción.
  const secciones = rolSinRestriccion(input.role) ? null : normalizarSecciones(input.secciones);
  // Antes de crear la cuenta: si falta la 0050, fallar acá y no dejar un
  // usuario creado sin membresía.
  if (secciones) {
    const { error } = (await admin.from("org_members").select("secciones").limit(1)) as { error: { message: string } | null };
    if (error && /secciones/.test(error.message)) return { error: FALTA_0050 };
  }

  // 1) ¿El usuario ya existe en auth?
  type ListUsersData = { users: { id: string; email?: string | null }[] };
  type AdminAuth = {
    admin: {
      listUsers: (p: { perPage?: number; page?: number }) => Promise<{
        data: ListUsersData | null;
        error: { message: string } | null;
      }>;
      createUser: (p: {
        email: string;
        password: string;
        email_confirm: boolean;
        app_metadata?: Record<string, unknown>;
      }) => Promise<{
        data: { user: { id: string } | null } | null;
        error: { message: string } | null;
      }>;
      deleteUser: (id: string) => Promise<{ error: { message: string } | null }>;
    };
  };
  const adminAuth = (admin.auth as unknown) as AdminAuth;

  let userId: string | null = null;
  let page = 1;
  while (true) {
    const { data, error } = await adminAuth.admin.listUsers({ perPage: 1000, page });
    if (error) return { error: error.message };
    const found = data?.users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (found) {
      userId = found.id;
      break;
    }
    if (!data || data.users.length < 1000) break;
    page += 1;
  }

  // 2) Crearlo si no existía. El candado de dominio de la 0025 vive en un trigger
  // BEFORE INSERT sobre auth.users, así que hay que autorizar el correo ANTES de
  // crearlo: se anota en signup_allowlist (0043). El app_metadata NO sirve para
  // esto — Supabase no lo escribe en ese INSERT, así que el trigger no lo ve.
  if (!userId) {
    // La tabla es nueva (0043) y no está en los tipos generados: se castea el
    // cliente para poder tocarla sin regenerar todo el schema.
    const allowlist = () => (admin as unknown as { from: (t: string) => AnyTable }).from("signup_allowlist");
    const { error: allowErr } = await allowlist().upsert({ email, invited_by: ctx.user.id }, { onConflict: "email" });
    if (allowErr && !/does not exist|schema cache|signup_allowlist/i.test(allowErr.message)) {
      return { error: `No se pudo autorizar el correo: ${allowErr.message}` };
    }

    const { data, error } = await adminAuth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
    });
    if (error || !data?.user) {
      // Se limpia para no dejar autorizado un correo que no llegó a crearse.
      await allowlist().delete().eq("email", email);
      const msg = error?.message ?? "No se pudo crear el usuario";
      return {
        error: /database error/i.test(msg)
          ? `${msg}. Si el correo no es @dicecpanama.com, falta correr la migración 0043 en Supabase.`
          : msg,
      };
    }
    userId = data.user.id;
    // Ya existe el usuario: la autorización cumplió su función. Se borra para que
    // el correo no quede habilitado a registrarse solo si algún día se elimina.
    await allowlist().delete().eq("email", email);
  } else {
    // Existía — actualizar password para el contexto actual
    // (Si el usuario ya tenía cuenta en otra org y le estamos dando una nueva password,
    // sobreescribimos. Ajustable en el futuro.)
    type UpdateUser = (id: string, p: { password: string }) => Promise<{ error: { message: string } | null }>;
    const updateUser = (adminAuth.admin as unknown as { updateUserById: UpdateUser }).updateUserById;
    if (updateUser) await updateUser(userId, { password: input.password });
  }

  void supabase;
  // 3) ¿Ya es miembro de esta org?
  const { data: existing } = await membersTable()
    .select("id")
    .eq("org_id", ctx.orgId)
    .eq("user_id", userId)
    .maybeSingle();

  if (existing?.id) {
    return { error: "Ese usuario ya es miembro de la organización" };
  }

  // 4) Crear membership con admin client (bypass RLS)
  const nombre = input.displayName?.trim() || null;
  const insertar = (row: Record<string, unknown>) =>
    (admin.from("org_members") as unknown as {
      insert: (r: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
    }).insert(row);
  const base = { org_id: ctx.orgId, user_id: userId, role: input.role, ...(secciones ? { secciones } : {}) };
  let { error: memErr } = await insertar({ ...base, display_name: nombre });
  // 0046 pendiente: se crea igual el miembro, solo sin nombre.
  if (memErr && /display_name/.test(memErr.message)) ({ error: memErr } = await insertar(base));
  // Sin la 0050 NO se crea sin restricción: sería darle todo a quien tenía que
  // ver una sola cosa.
  if (memErr && /secciones/.test(memErr.message)) return { error: FALTA_0050 };
  if (memErr) return { error: memErr.message };

  revalidatePath("/settings/members");
  return { ok: true };
}

// Typed wrappers around the admin client for org_members CRUD.
type OrgMembersRow = { id: string; org_id: string; user_id: string; role: Role; created_at: string };
function membersTable() {
  const admin = createAdminClient();
  // The supabase-js client has no generated types here; cast to a minimal shape.
  return admin.from("org_members") as unknown as {
    select: (cols: string, opts?: { count?: "exact"; head?: boolean }) => {
      eq: (c: string, v: string) => {
        eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: Partial<OrgMembersRow> | null }> };
        maybeSingle: () => Promise<{ data: Partial<OrgMembersRow> | null }>;
        single: () => Promise<{ data: Partial<OrgMembersRow> | null }>;
        // for count head queries
        then?: never;
      };
    };
    update: (patch: Partial<OrgMembersRow>) => {
      eq: (c: string, v: string) => {
        eq: (c: string, v: string) => Promise<{ error: { message: string } | null }>;
      };
    };
    delete: () => {
      eq: (c: string, v: string) => {
        eq: (c: string, v: string) => Promise<{ error: { message: string } | null }>;
      };
    };
  };
}

export async function changeMemberRole(memberId: string, role: Role): Promise<Result> {
  const auth = await requireAdmin();
  if (auth.kind === "err") return { error: auth.error };
  const ctx = auth.ctx;

  const { error } = await membersTable().update({ role }).eq("id", memberId).eq("org_id", ctx.orgId);
  if (error) return { error: error.message };

  revalidatePath("/settings/members");
  return { ok: true };
}

export async function removeMember(memberId: string): Promise<Result> {
  const auth = await requireAdmin();
  if (auth.kind === "err") return { error: auth.error };
  const ctx = auth.ctx;

  const { data: member } = await membersTable()
    .select("user_id, role")
    .eq("id", memberId)
    .eq("org_id", ctx.orgId)
    .maybeSingle();

  if (!member || !member.role) return { error: "Miembro no encontrado" };

  if (member.role === "owner") {
    const admin = createAdminClient();
    const { count: ownerCount } = (await admin
      .from("org_members")
      .select("*", { count: "exact", head: true })
      .eq("org_id", ctx.orgId)
      .eq("role", "owner")) as unknown as { count: number | null };
    if ((ownerCount ?? 0) <= 1) {
      return { error: "No puedes quitar al último owner de la organización" };
    }
  }

  const { error } = await membersTable().delete().eq("id", memberId).eq("org_id", ctx.orgId);
  if (error) return { error: error.message };

  revalidatePath("/settings/members");
  return { ok: true };
}

// Teléfono de WhatsApp del miembro (0044). Con él queda autorizado a reenviarle
// al bot la programación del día — la autorización sale de aquí y no de una
// lista suelta que se desincroniza cuando alguien deja la empresa.
export async function setMemberWaPhone(memberId: string, phone: string | null): Promise<Result> {
  const auth = await requireAdmin();
  if (auth.kind === "err") return { error: auth.error };
  const ctx = auth.ctx;

  const limpio = phone?.replace(/\D/g, "") || null;
  if (limpio && limpio.length < 7) return { error: "Número muy corto — usa el formato con código de país (5076…)." };

  // wa_phone es de la 0044 y todavía no está en los tipos generados.
  const { error } = await (membersTable() as unknown as {
    update: (v: Record<string, unknown>) => {
      eq: (c: string, v: string) => { eq: (c: string, v: string) => Promise<{ error: { message: string } | null }> };
    };
  })
    .update({ wa_phone: limpio })
    .eq("id", memberId)
    .eq("org_id", ctx.orgId);
  if (error) {
    return { error: /wa_phone/.test(error.message) ? "Falta la migración 0044 — corre el SQL y reintenta." : error.message };
  }
  revalidatePath("/settings/members");
  revalidatePath("/personal/asistencia");
  return { ok: true };
}

// Nombre visible del miembro (0046). La app nunca pidió un nombre — solo el
// email — y "jfguerra" como etiqueta de encargado en el tablero de Leads es
// ruido. Vacío = volver a mostrar la parte del email antes de la arroba.
export async function setMemberDisplayName(memberId: string, nombre: string | null): Promise<Result> {
  const auth = await requireAdmin();
  if (auth.kind === "err") return { error: auth.error };
  const ctx = auth.ctx;

  const v = nombre?.trim() || null;
  // display_name es de la 0046 y todavía no está en los tipos generados.
  const { error } = await (membersTable() as unknown as {
    update: (v: Record<string, unknown>) => {
      eq: (c: string, v: string) => { eq: (c: string, v: string) => Promise<{ error: { message: string } | null }> };
    };
  })
    .update({ display_name: v })
    .eq("id", memberId)
    .eq("org_id", ctx.orgId);
  if (error) {
    return { error: /display_name/.test(error.message) ? "Falta la migración 0046 — corre el SQL y reintenta." : error.message };
  }
  revalidatePath("/settings/members");
  return { ok: true };
}

// Qué secciones ve el miembro. null = todas.
export async function setMemberSecciones(memberId: string, secciones: string[] | null): Promise<Result> {
  const auth = await requireAdmin();
  if (auth.kind === "err") return { error: auth.error };
  const ctx = auth.ctx;

  const { data: member } = await membersTable().select("role").eq("id", memberId).eq("org_id", ctx.orgId).maybeSingle();
  if (!member?.role) return { error: "Miembro no encontrado" };
  if (rolSinRestriccion(member.role)) return { error: "Owner y admin ven todo siempre — bájale el rol para restringirlo." };

  // secciones es de la 0050 y todavía no está en los tipos generados.
  const { error } = await (membersTable() as unknown as {
    update: (v: Record<string, unknown>) => {
      eq: (c: string, v: string) => { eq: (c: string, v: string) => Promise<{ error: { message: string } | null }> };
    };
  })
    .update({ secciones: normalizarSecciones(secciones) })
    .eq("id", memberId)
    .eq("org_id", ctx.orgId);
  if (error) return { error: /secciones/.test(error.message) ? FALTA_0050 : error.message };

  revalidatePath("/settings/members");
  return { ok: true };
}

/**
 * Acceso a Salud financiera (0056). Solo el OWNER lo da o lo quita, a
 * cualquier miembro, sea cual sea su rol: un admin ve todo lo demás, pero los
 * bancos no. Esto corre con el cliente admin, que el trigger de la base deja
 * pasar, así que la regla del owner se cumple acá.
 */
export async function setMemberFinanzas(memberId: string, finanzas: boolean): Promise<Result> {
  const ctx = await getActiveOrgContext();
  if (!ctx) return { error: "Sin sesión" };
  if (ctx.role !== "owner") return { error: "Solo el owner puede dar o quitar acceso a Salud financiera" };

  const { error } = await (membersTable() as unknown as {
    update: (v: Record<string, unknown>) => {
      eq: (c: string, v: string) => { eq: (c: string, v: string) => Promise<{ error: { message: string } | null }> };
    };
  })
    .update({ finanzas })
    .eq("id", memberId)
    .eq("org_id", ctx.orgId);
  if (error) {
    return { error: /finanzas/.test(error.message) ? "Falta la migración 0056 — corre el SQL y reintenta." : error.message };
  }
  revalidatePath("/settings/members");
  return { ok: true };
}
