import { afterEach, describe, expect, it, vi } from "vitest";

// "server-only" refuse d'être importé hors d'un composant serveur Next.js.
vi.mock("server-only", () => ({}));

const { askGemini, askAssistant } = await import("@/lib/assistant");

type Call = { url: string; init: RequestInit };
function mockFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }));
  return calls;
}
const reply = (parts: { text: string; thought?: boolean }[], finishReason = "STOP") => ({
  candidates: [{ content: { parts, role: "model" }, finishReason }],
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("askGemini", () => {
  it("envoie le contexte en instruction système, l'historique en rôles user/model et la clé en en-tête", async () => {
    const calls = mockFetch(200, reply([{ text: "Bonjour !" }]));
    const answer = await askGemini(
      [
        { role: "user", content: "salam" },
        { role: "assistant", content: "Salam !" },
        { role: "user", content: "chhal sreft ?" },
      ],
      '{"comptes":[]}',
      "cle-de-test",
    );
    expect(answer).toBe("Bonjour !");
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toContain(":generateContent");
    expect(url).not.toContain("cle-de-test"); // jamais dans l'URL
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("cle-de-test");
    const body = JSON.parse(init.body as string);
    expect(body.systemInstruction.parts[0].text).toContain("Kounachi");
    expect(body.systemInstruction.parts[0].text).toContain('{"comptes":[]}');
    expect(body.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
    expect(body.contents[2].parts[0].text).toBe("chhal sreft ?");
  });

  it("ignore les parties de réflexion et assemble le texte", async () => {
    mockFetch(200, reply([{ text: "je réfléchis", thought: true }, { text: "Vous avez " }, { text: "dépensé 120 DH." }]));
    expect(await askGemini([{ role: "user", content: "?" }], "{}", "k")).toBe("Vous avez dépensé 120 DH.");
  });

  it("signale une réponse tronquée", async () => {
    mockFetch(200, reply([{ text: "Début" }], "MAX_TOKENS"));
    expect(await askGemini([{ role: "user", content: "?" }], "{}", "k")).toBe("Début\n\n(Réponse tronquée.)");
  });

  it("répond poliment si la demande est bloquée", async () => {
    mockFetch(200, { promptFeedback: { blockReason: "SAFETY" } });
    expect(await askGemini([{ role: "user", content: "?" }], "{}", "k")).toMatch(/reformuler/);
  });

  it("quota gratuit atteint partout : 2 essais par modèle puis erreur explicite, sans le corps de la réponse", async () => {
    const calls = mockFetch(429, { error: { message: "détail interne" } });
    await expect(askGemini([{ role: "user", content: "?" }], "{}", "k", { retryDelayMs: 0 })).rejects.toThrow(
      "quota gratuit atteint (429)",
    );
    expect(calls).toHaveLength(4);
    expect(calls.map((c) => c.url.split("/models/")[1])).toEqual([
      "gemini-flash-latest:generateContent",
      "gemini-flash-latest:generateContent",
      "gemini-flash-lite-latest:generateContent",
      "gemini-flash-lite-latest:generateContent",
    ]);
  });

  it("clé invalide (403) : pas de nouvel essai, statut seulement", async () => {
    const calls = mockFetch(403, { error: { message: "API key not valid" } });
    await expect(askGemini([{ role: "user", content: "?" }], "{}", "k", { retryDelayMs: 0 })).rejects.toThrow(
      /^Gemini : erreur HTTP 403$/,
    );
    expect(calls).toHaveLength(1);
  });

  it("modèle surchargé (503) : bascule sur le modèle de secours", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      return url.includes("flash-lite")
        ? new Response(JSON.stringify(reply([{ text: "Réponse de secours" }])), { status: 200 })
        : new Response("{}", { status: 503 });
    }));
    expect(await askGemini([{ role: "user", content: "?" }], "{}", "k", { retryDelayMs: 0 })).toBe("Réponse de secours");
    expect(urls).toHaveLength(3);
  });

  it("délai dépassé : nouvel essai", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (n++ === 0) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      return new Response(JSON.stringify(reply([{ text: "ok" }])), { status: 200 });
    }));
    expect(await askGemini([{ role: "user", content: "?" }], "{}", "k", { retryDelayMs: 0 })).toBe("ok");
    expect(n).toBe(2);
  });
});

describe("askAssistant", () => {
  it("utilise Gemini quand GEMINI_API_KEY est définie", async () => {
    vi.stubEnv("GEMINI_API_KEY", "cle-env");
    const calls = mockFetch(200, reply([{ text: "ok" }]));
    expect(await askAssistant([{ role: "user", content: "?" }], "{}")).toBe("ok");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("cle-env");
  });
});
