export default function Cargando() {
  return (
    <div role="status" className="min-h-screen bg-canvas px-4 py-6 md:px-8">
      <span className="sr-only">Cargando el reporte de QuickBooks</span>
      <div aria-hidden="true" className="mx-auto max-w-[1280px] space-y-6 motion-safe:animate-pulse">
        <div className="h-7 w-64 rounded-lg bg-slate-200" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white" />
          ))}
        </div>
        <div className="h-56 rounded-2xl bg-white" />
        <div className="h-80 rounded-2xl bg-white" />
      </div>
    </div>
  );
}
