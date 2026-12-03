// Carte de l'archipel : constantes partagées (client + serveur).
export const CARTE_TOOL_ID = "carte";

/** Bleu mer : couleur du site quand le Navire n'est amarré nulle part. */
export const SEA_COLOR = "#3fb0e6";

/**
 * Teintes proposées pour les îles. Toutes assez claires pour un texte sombre posé dessus (boutons),
 * et assez lumineuses sur le fond noir. La couleur de l'île sert à la carte, aux noms d'îles et aux illustrations.
 */
export const ISLE_COLORS = [
  { id: "#3fb0e6", name: "Mer" },
  { id: "#7fd6cf", name: "Brume" },
  { id: "#9fd6ff", name: "Givre" },
  { id: "#7ee08a", name: "Jungle" },
  { id: "#f2d25a", name: "Soufre" },
  { id: "#ff8a4c", name: "Braise" },
  { id: "#ff9fbf", name: "Corail" },
  { id: "#c3a6ff", name: "Améthyste" },
] as const;

export const isIsleColor = (c: unknown): c is string => typeof c === "string" && ISLE_COLORS.some((x) => x.id === c);

/** Les trois types de points de la carte. */
export const POINT_KINDS = {
  isle: { label: "Île", add: "Nouvelle île" },
  town: { label: "Ville", add: "Nouvelle ville" },
  place: { label: "Lieu", add: "Nouveau lieu" },
} as const;
export type PointKindId = keyof typeof POINT_KINDS;
export const isPointKind = (v: unknown): v is PointKindId => typeof v === "string" && v in POINT_KINDS;
/** Type d'un point : les anciennes données sans type sont des îles. */
export const kindOf = (p: { kind?: string | null }): PointKindId => (isPointKind(p.kind) ? p.kind : "isle");

/** Types de lieux (forêt, montagne…), chacun avec son pictogramme sur la carte. */
export const PLACE_KINDS = { forest: "Forêt", mountain: "Montagne", ruin: "Ruine", other: "Autre" } as const;
export type PlaceKindId = keyof typeof PLACE_KINDS;
export const isPlaceKind = (v: unknown): v is PlaceKindId => typeof v === "string" && v in PLACE_KINDS;

/** Moyens de voyage : en bateau, à pied, ou par téléportation (aucun trait sur la carte). */
export const TRAVELS = {
  sea: { label: "En bateau", short: "Bateau", how: "en bateau" },
  foot: { label: "À pied", short: "À pied", how: "à pied" },
  tp: { label: "Téléportation", short: "Téléport.", how: "par téléportation" },
} as const;
export type TravelId = keyof typeof TRAVELS;
export const isTravelId = (v: unknown): v is TravelId => typeof v === "string" && v in TRAVELS;

type PointLike = { id: string; kind?: string | null; parentId?: string | null; color: string; image?: string | null };

/** L'île d'un point : lui-même pour une île, son île pour une ville ou un lieu rattaché. */
export function isleOf<T extends PointLike>(p: T, byId: Map<string, T>): T | undefined {
  if (kindOf(p) === "isle") return p;
  const parent = p.parentId ? byId.get(p.parentId) : undefined;
  return parent && kindOf(parent) === "isle" ? parent : undefined;
}

/** Couleur et illustration d'un point : celles de son île pour une ville ou un lieu (sa propre image passe avant). */
export function lookOf<T extends PointLike>(p: T, byId: Map<string, T>): { color: string; image: string | null } {
  const isle = isleOf(p, byId);
  return { color: isle?.color ?? p.color, image: p.image ?? isle?.image ?? null };
}

/**
 * Points dont les échoppes sont ouvertes quand le Navire est au point `harborId` : ce point,
 * et s'il s'agit d'une île, les villes et lieux qu'elle contient.
 */
export function openShopPoints(harborId: string | null | undefined, points: PointLike[]): Set<string> {
  if (!harborId) return new Set();
  const harbor = points.find((p) => p.id === harborId);
  if (!harbor) return new Set();
  const ids = new Set([harbor.id]);
  if (kindOf(harbor) === "isle") for (const p of points) if (p.parentId === harbor.id) ids.add(p.id);
  return ids;
}
export const isleColorName = (c: string) => ISLE_COLORS.find((x) => x.id === c)?.name ?? "Mer";

/** Carte provisoire de l'archipel (sans noms), en attendant la vraie carte du MJ. */
export const PLACEHOLDER_MAP = "/cartes/archipel-provisoire.svg";

/** Image de carte acceptée : un chemin du site (« /cartes/… ») ou une URL https. */
export function cleanMapImage(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 500) return null;
  if (s.startsWith("/") && !s.startsWith("//") && !/[\\\s"'<>]/.test(s)) return s;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export const ISLAND_STATUS = {
  hidden: { label: "Caché", hint: "Le MJ seul le voit." },
  seen: { label: "Aperçu", hint: "Les joueurs voient son nom, pas encore visité." },
  visited: { label: "Visité", hint: "Une étape déjà vécue." },
} as const;
export type IslandStatusId = keyof typeof ISLAND_STATUS;
export const isIslandStatus = (v: unknown): v is IslandStatusId => typeof v === "string" && v in ISLAND_STATUS;

/** Forme de l'île : un contour irrégulier tiré de son identifiant (toujours le même pour la même île). */
export function islandShape(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) % 1000) / 1000;
  const n = 9;
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const r = 0.72 + rnd() * 0.38;
    return [Math.cos(a) * r, Math.sin(a) * r * 0.72] as const;
  });
  // Courbe lissée passant par les milieux des segments.
  const mid = (a: readonly number[], b: readonly number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const f = (v: number) => v.toFixed(3);
  let d = "";
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const m = mid(p, pts[(i + 1) % n]);
    if (i === 0) {
      const m0 = mid(pts[n - 1], p);
      d += `M${f(m0[0])} ${f(m0[1])}`;
    }
    d += ` Q${f(p[0])} ${f(p[1])} ${f(m[0])} ${f(m[1])}`;
  }
  return `${d} Z`;
}

/** Teintes des régions : vives, pour se distinguer les unes des autres sur la carte de l'archipel. */
export const REGION_COLORS = [
  { id: "#ff3b3b", name: "Écarlate" },
  { id: "#ff9f1a", name: "Ambre" },
  { id: "#ffe14d", name: "Safran" },
  { id: "#3dd13d", name: "Émeraude" },
  { id: "#00e0c0", name: "Lagon" },
  { id: "#7fa6ff", name: "Azur" },
  { id: "#b04dff", name: "Pourpre" },
  { id: "#ff4fa3", name: "Rose" },
  { id: "#ff7a1a", name: "Rouille" },
  { id: "#e8f4ff", name: "Neige" },
  { id: "#d0d0d0", name: "Brume" },
] as const;
export const isRegionColor = (c: unknown): c is string => typeof c === "string" && REGION_COLORS.some((x) => x.id === c);

/** Contour d'une région : 3 à 60 points en % (0 à 100), sous forme plate [x1, y1, x2, y2…]. Vide : pas encore placée. */
export function cleanPoints(v: unknown): number[] | null {
  if (Array.isArray(v) && v.length === 0) return [];
  if (!Array.isArray(v) || v.length % 2 !== 0 || v.length < 6 || v.length > 120) return null;
  const out: number[] = [];
  for (const n of v) {
    const x = Number(n);
    if (!Number.isFinite(x)) return null;
    out.push(Math.min(100, Math.max(0, Math.round(x * 10) / 10)));
  }
  return out;
}

/** Paires [x, y] d'un contour plat. */
export const pairs = (pts: number[]) => Array.from({ length: pts.length / 2 }, (_, i) => ({ x: pts[2 * i], y: pts[2 * i + 1] }));

/** Centre d'une région (barycentre de la surface du polygone ; moyenne des points s'il est dégénéré). */
export function centerOf(pts: number[]): { x: number; y: number } {
  const p = pairs(pts);
  if (p.length === 0) return { x: 50, y: 50 };
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    const f = q.x * r.y - r.x * q.y;
    a += f;
    cx += (q.x + r.x) * f;
    cy += (q.y + r.y) * f;
  }
  if (Math.abs(a) < 1e-6) return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}
