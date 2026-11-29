// Contrôle des contrastes de la charte Kounachi v1.1 (WCAG 2.1).
// Usage : npx tsx scripts/check-contrast.ts   (échoue si une paire est sous son seuil)
// Texte : 4,5:1 minimum. Bordures de champ, focus, éléments graphiques : 3:1.

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrast(a: string, b: string) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

type Pair = [label: string, fg: string, bg: string, min: number];

const LIGHT: Pair[] = [
  ["Encre / Ivoire", "#1E2622", "#FAF6EE", 4.5],
  ["Encre / Papier", "#1E2622", "#FFFDF8", 4.5],
  ["Encre douce / Ivoire", "#5C655F", "#FAF6EE", 4.5],
  ["Encre douce / Papier", "#5C655F", "#FFFDF8", 4.5],
  ["Blanc / Sauge 600 (bouton plein)", "#FFFFFF", "#3E7A62", 4.5],
  ["Blanc / Sauge 700", "#FFFFFF", "#2F6250", 4.5],
  ["Sauge 700 / Papier (liens)", "#2F6250", "#FFFDF8", 4.5],
  ["on-sauge-100 : #2F6250 / #DDEBE3", "#2F6250", "#DDEBE3", 4.5],
  ["on-sauge-100 : Encre / #DDEBE3", "#1E2622", "#DDEBE3", 4.5],
  ["Blanc / #A9573A (occasions, daret)", "#FFFFFF", "#A9573A", 4.5],
  ["on-fête : #7A3E26 / #F5E1D4", "#7A3E26", "#F5E1D4", 4.5],
  ["Contour terre cuite : #A9573A / Papier", "#A9573A", "#FFFDF8", 4.5],
  // Étape 3 : pastilles neutres et de fête, repères des jauges (non textuels : 3:1)
  ["Pastille neutre : Encre / Ligne", "#1E2622", "#E8E1D3", 4.5],
  ["Pastille fête : #7A3E26 / #F5E1D4", "#7A3E26", "#F5E1D4", 4.5],
  ["Jauge sauge #4F9A72 / Papier", "#4F9A72", "#FFFDF8", 3],
  ["Jauge terre cuite #C66A4E / Papier", "#C66A4E", "#FFFDF8", 3],
  ["Jauge bleue #5B86A6 / Papier", "#5B86A6", "#FFFDF8", 3],
  ["Frise : tour en cours #2F6250 / Papier", "#2F6250", "#FFFDF8", 3],
  ["on-fête : Encre / #F5E1D4", "#1E2622", "#F5E1D4", 4.5],
  ["on-ambre : Encre / #D9A441 (jamais de blanc)", "#1E2622", "#D9A441", 4.5],
  ["Pastille succès", "#2F6250", "#E3F0E8", 4.5],
  ["Pastille attention", "#7A5814", "#F7EBCF", 4.5],
  ["Pastille alerte", "#8A3F28", "#F6E0D7", 4.5],
  ["Pastille info", "#2F5470", "#E1EAF1", 4.5],
  ["Erreur #8A3F28 / Papier", "#8A3F28", "#FFFDF8", 4.5],
  ["Désactivé #5C655F / #EDE6D8", "#5C655F", "#EDE6D8", 4.5],
  ["Bordure de champ #8C9690 / Papier", "#8C9690", "#FFFDF8", 3],
  ["Bordure d'erreur #C66A4E / Papier", "#C66A4E", "#FFFDF8", 3],
  ["Focus #2F6250 / Ivoire", "#2F6250", "#FAF6EE", 3],
  // Bandeau d'accueil : sauge 700 uni (le dégradé vers #3E7A62 faisait tomber les pastels à ~4:1)
  ["Bandeau : blanc / #2F6250", "#FFFFFF", "#2F6250", 4.5],
  ["Bandeau : revenus #DDEBE3 / #2F6250", "#DDEBE3", "#2F6250", 4.5],
  ["Bandeau : dépenses #F6E0D7 / #2F6250", "#F6E0D7", "#2F6250", 4.5],
  ["Bandeau : épargne #F7EBCF / #2F6250", "#F7EBCF", "#2F6250", 4.5],
  ["Bouton danger : blanc / #8A3F28", "#FFFFFF", "#8A3F28", 4.5],
];

const DARK: Pair[] = [
  ["Craie / Ardoise", "#EEF0EA", "#1F2A2E", 4.5],
  ["Craie / Ardoise carte", "#EEF0EA", "#29363B", 4.5],
  ["Craie douce / Ardoise", "#A9B3AE", "#1F2A2E", 4.5],
  ["Craie douce / Ardoise carte", "#A9B3AE", "#29363B", 4.5],
  ["Ardoise / Sauge 300 (bouton plein sombre)", "#1F2A2E", "#7DBB9A", 4.5],
  ["Sauge 300 / Ardoise carte (liens)", "#7DBB9A", "#29363B", 4.5],
  ["Contour terre cuite sombre : #E39570 / Ardoise carte", "#E39570", "#29363B", 4.5],
  ["Pastille neutre sombre : Craie / #3A484D", "#EEF0EA", "#3A484D", 4.5],
  ["Pastille fête sombre : #F2C3A9 / #4A3328", "#F2C3A9", "#4A3328", 4.5],
  ["Jauge sauge #4F9A72 / Ardoise carte", "#4F9A72", "#29363B", 3],
  ["Jauge terre cuite #D98A6E / Ardoise carte", "#D98A6E", "#29363B", 3],
  ["Jauge bleue #5B86A6 / Ardoise carte", "#5B86A6", "#29363B", 3],
  ["Frise : tour en cours #7DBB9A / Ardoise carte", "#7DBB9A", "#29363B", 3],
  ["Désactivé sombre #B3BCB7 / #3A484D", "#B3BCB7", "#3A484D", 4.5],
  ["Blanc / #A9573A (occasions, daret)", "#FFFFFF", "#A9573A", 4.5],
  ["Pastille succès", "#A8D8BD", "#2F4A40", 4.5],
  ["Pastille attention", "#EBC879", "#4A3F25", 4.5],
  ["Pastille alerte", "#F0B9A3", "#4A3330", 4.5],
  ["Pastille info", "#A9C6DC", "#2C3E4C", 4.5],
  ["Erreur #F0B9A3 / Ardoise carte", "#F0B9A3", "#29363B", 4.5],
  ["Bordure de champ sombre #7F8D87 / Ardoise carte", "#7F8D87", "#29363B", 3],
  ["Bordure d'erreur #D98A6E / Ardoise carte", "#D98A6E", "#29363B", 3],
  ["Focus #A8D8BD / Ardoise", "#A8D8BD", "#1F2A2E", 3],
  // Bandeau d'accueil sombre (dégradé #2F4A40 → #29363B : on teste #2F4A40)
  ["Bandeau : Craie / #2F4A40", "#EEF0EA", "#2F4A40", 4.5],
  ["Bandeau : #A8D8BD / #2F4A40", "#A8D8BD", "#2F4A40", 4.5],
  ["Bandeau : revenus #DDEBE3 / #2F4A40", "#DDEBE3", "#2F4A40", 4.5],
  ["Bandeau : dépenses #F6E0D7 / #2F4A40", "#F6E0D7", "#2F4A40", 4.5],
  ["Bandeau : épargne #F7EBCF / #2F4A40", "#F7EBCF", "#2F4A40", 4.5],
  ["Bouton danger sombre : Ardoise / #F0B9A3", "#1F2A2E", "#F0B9A3", 4.5],
  ["Bouton « Mettre de côté » : blanc / #2F6250", "#FFFFFF", "#2F6250", 4.5],
  ["Bulle de message : blanc / #3E7A62", "#FFFFFF", "#3E7A62", 4.5],
];

let failures = 0;
for (const [theme, pairs] of [["CLAIR", LIGHT], ["SOMBRE", DARK]] as const) {
  console.log(`\n${theme}`);
  for (const [label, fg, bg, min] of pairs) {
    const ratio = contrast(fg, bg);
    const ok = ratio >= min;
    if (!ok) failures++;
    console.log(`${ok ? "OK   " : "ÉCHEC"} ${ratio.toFixed(2).padStart(5)}:1  (min ${min})  ${label}`);
  }
}
console.log(`\n${failures ? `${failures} paire(s) sous le seuil` : "Toutes les paires respectent leur seuil."}`);
process.exit(failures ? 1 : 0);
