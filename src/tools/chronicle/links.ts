// Liens du résumé de séance (client + serveur), écrits entre doubles crochets :
//   [[Maître Halvar]]                     → entrée du Codex
//   [[Maître Halvar|le vieux marin]]      → même entrée, affichée « le vieux marin »
//   [[quête: Le phare éteint]]            → quête lancée à cette séance (créée si elle n'existe pas)
//   [[quête finie: …]] / [[quête échouée: …]] → quête terminée à cette séance
// À la publication, le MJ valide un récapitulatif : entrées créées ou complétées, quêtes lancées ou closes.

export type LinkKind = "codex" | "quest";
export type QuestEvent = "start" | "done" | "failed";
export type SummaryLink = {
  /** Texte exact entre les crochets, crochets compris (pour le réécrire). */
  raw: string;
  kind: LinkKind;
  /** Nom de l'entrée ou titre de la quête visé. */
  target: string;
  /** Texte affiché dans le résumé (le nom, sauf alias « cible|affiché »). */
  label: string;
  event: QuestEvent | null;
  /** Phrase du résumé où apparaît le lien, sans crochets : sert de « ce que le groupe a appris ». */
  sentence: string;
};

const LINK = /\[\[([^\[\]\n]{1,160})\]\]/g;
const QUEST = /^\s*qu[êe]te(?:\s+(finie|termin[ée]e|accomplie|r[ée]ussie|[ée]chou[ée]e|rat[ée]e))?\s*:\s*(.+)$/i;

const eventOf = (word: string | undefined): QuestEvent => {
  if (!word) return "start";
  return /chou|rat/i.test(word) ? "failed" : "done";
};

/** Le résumé sans crochets : ce que lisent les joueurs hors de la chronique (accueil, widget, aperçus). */
export function plainSummary(text: string): string {
  return text.replace(LINK, (_m, inner: string) => labelOf(inner));
}

function labelOf(inner: string): string {
  const [target, alias] = splitAlias(inner);
  const q = target.match(QUEST);
  return (alias ?? (q ? q[2] : target)).trim();
}

function splitAlias(inner: string): [string, string | null] {
  const i = inner.indexOf("|");
  return i < 0 ? [inner, null] : [inner.slice(0, i), inner.slice(i + 1)];
}

/** Les liens du résumé, dans l'ordre, sans doublons (même type et même cible). */
export function parseLinks(text: string): SummaryLink[] {
  const out: SummaryLink[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(LINK)) {
    const [target0, alias] = splitAlias(m[1]);
    const q = target0.match(QUEST);
    const kind: LinkKind = q ? "quest" : "codex";
    const target = (q ? q[2] : target0).trim();
    if (!target) continue;
    const event = q ? eventOf(q[1]) : null;
    const key = `${kind}:${normName(target)}:${event ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ raw: m[0], kind, target, label: (alias ?? target).trim(), event, sentence: sentenceAround(text, m.index ?? 0) });
  }
  return out;
}

/** Découpe le résumé en morceaux de texte et en liens, pour l'afficher avec des liens cliquables. */
export type SummaryPart = { text: string } | { link: SummaryLink };
export function summaryParts(text: string): SummaryPart[] {
  const parts: SummaryPart[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    const [target0, alias] = splitAlias(m[1]);
    const q = target0.match(QUEST);
    const target = (q ? q[2] : target0).trim();
    parts.push({ link: { raw: m[0], kind: q ? "quest" : "codex", target, label: (alias ?? target).trim(), event: q ? eventOf(q[1]) : null, sentence: "" } });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

function sentenceAround(text: string, at: number): string {
  const before = text.slice(0, at);
  const start = Math.max(before.lastIndexOf(". "), before.lastIndexOf("! "), before.lastIndexOf("? "), before.lastIndexOf("\n"));
  const rest = text.slice(at);
  const endRel = rest.search(/[.!?](\s|$)|\n/);
  const raw = text.slice(start < 0 ? 0 : start + 1, endRel < 0 ? text.length : at + endRel + 1);
  const s = plainSummary(raw).replace(/\s+/g, " ").trim();
  return s.length > 300 ? `${s.slice(0, 297)}…` : s;
}

/** Nom comparable : minuscules, sans accents, sans ponctuation ni espaces superflus. */
export function normName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SMALL = new Set(["le", "la", "les", "l", "de", "du", "des", "d", "un", "une", "et"]);
const words = (s: string) => normName(s).split(" ").filter((w) => w.length > 1 && !SMALL.has(w));

/** Noms proches (« Halvar » et « Maître Halvar », « Port Salant » et « Port-Salant ») : pour éviter les doublons. */
export function looksLike(a: string, b: string): boolean {
  const na = normName(a), nb = normName(b);
  if (!na || !nb || na === nb) return na === nb && na !== "";
  const wa = words(a), wb = words(b);
  if (wa.length && wb.length && (wa.every((w) => wb.includes(w)) || wb.every((w) => wa.includes(w)))) return true;
  return na.length > 4 && nb.length > 4 && distance(na, nb) <= (Math.min(na.length, nb.length) > 8 ? 2 : 1);
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}
