import { exigirFinanzas } from "@/lib/acceso";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await exigirFinanzas();
  return children;
}
