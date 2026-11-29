// File d'attente des saisies faites HORS CONNEXION (navigateur uniquement).
// Ne contient que ce que la personne a tapé sur cet appareil (montant, type,
// note, date) : aucune donnée du serveur n'est gardée hors ligne.
// Elle est vidée à la déconnexion pour ne jamais passer d'un compte à l'autre.

export type PendingEntry = {
  id: string;
  kind: "income" | "expense";
  amount: string;
  description: string;
  date: string;
};

const KEY = "finance-ai:pending";

export function readPending(): PendingEntry[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.slice(0, 200) : [];
  } catch {
    return [];
  }
}

function write(entries: PendingEntry[]) {
  localStorage.setItem(KEY, JSON.stringify(entries));
  window.dispatchEvent(new Event("finance-ai:pending"));
}

export function addPending(entry: Omit<PendingEntry, "id">) {
  write([...readPending(), { ...entry, id: crypto.randomUUID() }]);
}

export function removePending(id: string) {
  write(readPending().filter((e) => e.id !== id));
}

/** À la déconnexion : efface la file et le cache hors ligne de l'appareil. */
export async function clearOfflineData() {
  try {
    localStorage.removeItem(KEY);
    if ("caches" in window) {
      for (const name of await caches.keys()) await caches.delete(name);
    }
  } catch {
    // rien de bloquant : la déconnexion doit toujours aboutir
  }
}
