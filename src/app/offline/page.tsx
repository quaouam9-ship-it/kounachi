import { Brand } from "@/components/brand";
import { OfflineForm } from "./offline-form";

// Page publique, sans aucune donnée privée : c'est elle que le service worker
// garde en cache pour permettre une saisie sans réseau.
export default function OfflinePage() {
  return (
    <main className="container" style={{ maxWidth: 520 }}>
      <div style={{ margin: "8px 0 18px" }}><Brand href="/dashboard" /></div>
      <OfflineForm />
    </main>
  );
}
