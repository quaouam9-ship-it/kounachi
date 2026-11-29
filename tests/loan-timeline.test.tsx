// Lot I (suite) : chronologie des versements — les versements « Hors compte »
// sont identifiés et ont un bouton Annuler confirmé ; ceux reliés à un compte
// n'en ont pas (ils se suppriment depuis l'historique).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LoanTimeline } from "../src/app/(app)/carnet/loan-timeline";
import { I18nProvider } from "../src/components/i18n-provider";
import { DICTS } from "../src/lib/i18n/dict";
import type { TimelineEntry } from "../src/lib/loans";

const entries: TimelineEntry[] = [
  { kind: "off", id: "11111111-1111-4111-8111-111111111111", amount: 150, occurred_on: "2026-11-20", note: "Espèces" },
  { kind: "account", id: "22222222-2222-4222-8222-222222222222", amount: 200, occurred_on: "2026-11-05", account_id: "A1" },
];

function render(lang: "fr" | "ar", list = entries, unrecorded = 0) {
  const t = DICTS[lang];
  const cancelAction = vi.fn(async () => ({}));
  const html = renderToStaticMarkup(
    <I18nProvider lang={lang}>
      <LoanTimeline
        entries={list}
        unrecorded={unrecorded}
        person="Oncle Driss"
        t={t}
        currency="MAD"
        locale={lang === "ar" ? "ar-MA" : "fr-MA"}
        formatDate={(d) => d.split("-").reverse().join("/")}
        accountName={() => "Banque H"}
        cancelAction={cancelAction}
      />
    </I18nProvider>,
  );
  return { html, t, cancelAction };
}

describe.each(["fr", "ar"] as const)("chronologie des versements (%s)", (lang) => {
  it("identifie le versement hors compte et lui seul a un bouton Annuler accessible", () => {
    const { html, t } = render(lang);
    expect(html).toContain(t.carnet.timeline.replace("{count}", "2"));
    expect(html).toContain(t.carnet.offAccountTag);
    expect(html.match(/name="id"/g)).toHaveLength(1);
    expect(html).toContain('value="11111111-1111-4111-8111-111111111111"');
    expect(html).not.toContain('value="22222222-2222-4222-8222-222222222222"');
    // Bouton : libellé visible + nom accessible précis (montant et date).
    expect(html).toContain(t.carnet.cancelRepayment);
    expect(html).toMatch(new RegExp(`aria-label="[^"]*${t.carnet.cancelRepaymentLabel.split(" {")[0]}`));
    expect(html).toContain("20/11/2026");
    // Montants avec <Money> (nombre isolé LTR), ligne reliée au compte nommée.
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("Banque H");
    expect(html).toContain(t.carnet.accountRepaymentHint.replace(/'/g, "&#x27;"));
    // Confirmation courte et sans ambiguïté : « Non, garder » / « Oui, annuler ».
    expect(html).toContain(t.carnet.keepRepayment);
    expect(html).toContain(t.carnet.cancelRepaymentYes);
    expect(html).toContain(t.carnet.cancelRepaymentTitle);
  });

  it("rien à afficher sans versement", () => {
    expect(render(lang, [], 0).html).toBe("");
  });

  it("part non justifiée d'anciennes données : visible, sans bouton", () => {
    const { html } = render(lang, [], 80);
    expect(html).not.toContain('name="id"');
    expect(html).toContain('dir="ltr"');
  });
});
