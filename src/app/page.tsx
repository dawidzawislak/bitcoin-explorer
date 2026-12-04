import { connection } from "next/server";
import { Suspense } from "react";
import { InvestigationApp } from "@/features/investigation/InvestigationApp";
import { anyRealProviderEnabled, getConfig, mockEnabled } from "@/server/config";

async function App() {
  await connection(); // provider config is read per request, not baked into the static shell
  const c = getConfig();
  const anyReal = anyRealProviderEnabled(c);
  const dataMode = mockEnabled(c) ? (anyReal ? "mixed" : "mock") : "live";
  return <InvestigationApp dataMode={dataMode} />;
}

export default function Home() {
  return (
    <Suspense fallback={<div className="flex h-dvh items-center justify-center text-sm text-muted-foreground">Loading…</div>}>
      <App />
    </Suspense>
  );
}
