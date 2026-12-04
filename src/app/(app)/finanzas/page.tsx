import { redirect } from "next/navigation";
import { getActiveOrgContext } from "@/lib/org-context";
import { cargarFinanzas } from "@/lib/finanzas/datos";
import { SaludFinanciera } from "./salud-financiera";

export const dynamic = "force-dynamic";
// "Actualizar" recorre QuickBooks: cuentas, libro mayor de cada banco,
// facturas abiertas. Sin esto Vercel corta en el default.
export const maxDuration = 300;

export default async function FinanzasPage() {
  const ctx = await getActiveOrgContext();
  if (!ctx) redirect("/onboarding");
  if (!ctx.finanzas) redirect("/");
  const datos = await cargarFinanzas(ctx.orgId);
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Panama" });

  return (
    <div className="min-h-full bg-canvas">
      <SaludFinanciera datos={datos} orgId={ctx.orgId} hoy={hoy} />
    </div>
  );
}
