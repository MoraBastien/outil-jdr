"use server";
// Carte : une carte globale de l'archipel (les régions y sont dessinées) et une carte par région, chacune dans son onglet.
// Sur chaque carte, trois types de points : îles, villes (toujours sur une île) et lieux (forêt, montagne, ruine…).
// Le MJ trace le voyage du groupe étape par étape (en bateau, à pied ou par téléportation), annonce la prochaine étape
// et déplace le Navire, qui peut bouger sans l'équipage. Le groupe se trouve à sa dernière étape.

import { requireUser, canUseTool } from "@/lib/auth";
import { getChronicle, getGroups, getIslands, getRegions, getShops, randomUUID, updateDb, type Db, type Group, type Island, type Region, type Travel, type User } from "@/lib/db";
import { visibleGroups } from "@/lib/groups";
import { logActivity } from "@/lib/activity";
import {
  CARTE_TOOL_ID,
  centerOf,
  cleanMapImage,
  cleanPoints,
  isIsleColor,
  isIslandStatus,
  isPlaceKind,
  isPointKind,
  isRegionColor,
  isTravelId,
  kindOf,
  openShopPoints,
  REGION_COLORS,
  SEA_COLOR,
  TRAVELS,
  type IslandStatusId,
  type PlaceKindId,
  type PointKindId,
} from "./meta";
import { itineraryOf, routeOf, type RouteStep } from "./route";

export type IslandView = {
  id: string;
  name: string;
  /** Île, ville ou lieu. */
  kind: PointKindId;
  /** Île qui contient cette ville ou ce lieu (null : aucune, ou cachée aux joueurs). */
  parentId: string | null;
  /** Type de lieu (forêt, montagne…), pour les lieux. */
  placeKind: PlaceKindId | null;
  color: string;
  x: number;
  y: number;
  status: IslandStatusId;
  description: string;
  /** Carte du point : sa région ; null : la carte globale. */
  regionId: string | null;
  /** Illustration du tableau de bord (null : scène dessinée par le site). */
  image: string | null;
  /** Séances vécues sur ce point (numéro dans la chronique). */
  visits: { number: number; title: string; date: string }[];
  shops: number;
};
export type RegionView = {
  id: string;
  name: string;
  color: string;
  status: IslandStatusId;
  description: string;
  /** Contour plat en % de la carte globale ; vide : pas encore placée sur la carte globale. */
  points: number[];
  center: { x: number; y: number } | null;
  mapImage: string | null;
};
export type MapGroup = {
  id: string;
  name: string;
  islands: IslandView[];
  regions: RegionView[];
  /** Étapes du voyage, dans l'ordre, chacune gagnée en bateau, à pied ou par téléportation (sans répétition consécutive). */
  route: RouteStep[];
  /** Lieu où se trouve le groupe : sa dernière étape. */
  groupAt: string | null;
  /** Point où se trouve le Navire (null : nulle part). */
  harborId: string | null;
  /** Points dont les échoppes sont ouvertes (le Navire et, s'il est à une île, ses villes et lieux). */
  openShops: string[];
  nextId: string | null;
  nextTravel: Travel;
  /** Image de fond de la carte globale (absent : carte dessinée par le site). */
  mapImage: string | null;
  shipName: string | null;
};
export type MapView = { isAdmin: boolean; groups: MapGroup[] };
export type MapResult = { ok: true; view: MapView } | { ok: false; error: string };
export type IslandInput = {
  id?: string | null;
  groupId: string;
  /** Carte du point (null : la carte globale). */
  regionId?: string | null;
  kind?: PointKindId;
  /** Île qui contient la ville ou le lieu. */
  parentId?: string | null;
  placeKind?: PlaceKindId | null;
  name: string;
  color: string;
  x: number;
  y: number;
  status: string;
  description: string;
  /** Illustration du tableau de bord : chemin du site ou adresse https (vide : scène dessinée par le site). */
  image?: string | null;
  /** Création seulement : le point devient une étape du voyage (absent : point seul). */
  step?: Travel | null;
};
export type RegionInput = { id?: string | null; groupId: string; name: string; color: string; status: string; description: string; points: number[]; mapImage: string | null };

async function requireToolUser(): Promise<User> {
  const user = await requireUser();
  if (!canUseTool(user, CARTE_TOOL_ID)) throw new Error("Accès refusé à cet outil.");
  return user;
}

const isTravel = (v: unknown): v is Travel => isTravelId(v);
const how = (t: Travel) => TRAVELS[t].how;

/** Points de passage : au plus 30 paires de coordonnées en % (0 à 100). */
function cleanVia(v: unknown): number[] {
  if (!Array.isArray(v) || v.length % 2 !== 0 || v.length > 60) return [];
  const out: number[] = [];
  for (const n of v) {
    const x = Number(n);
    if (!Number.isFinite(x)) return [];
    out.push(Math.min(100, Math.max(0, Math.round(x * 10) / 10)));
  }
  return out;
}

/**
 * Les étapes d'un groupe, prêtes à être modifiées : la première fois, elles reprennent la route des séances
 * (toutes en bateau), pour que les anciennes données ne perdent pas leur route.
 */
function stepsOf(db: Db, g: Group) {
  if (!g.itinerary) {
    const own = new Set((db.islands ?? []).filter((i) => i.groupId === g.id).map((i) => i.id));
    const now = new Date().toISOString();
    g.itinerary = routeOf(g.id, db.chronicle ?? [], true, (id) => own.has(id)).map((islandId) => ({ islandId, travel: "sea" as const, at: now }));
  }
  return g.itinerary;
}

/** Le groupe gagne une étape : elle s'ajoute au voyage, le point devient « visité ». */
function goTo(db: Db, g: Group, island: Island, travel: Travel, via: number[] = []) {
  const steps = stepsOf(db, g);
  const last = steps.at(-1);
  if (last?.islandId === island.id) return "Le groupe est déjà à cet endroit.";
  const prev = last ? (db.islands ?? []).find((i) => i.id === last.islandId) : undefined;
  // Les points de passage n'ont de sens que sur une même carte, et jamais pour une téléportation.
  const sameMap = prev && (prev.regionId ?? null) === (island.regionId ?? null);
  steps.push({ islandId: island.id, travel, at: new Date().toISOString(), ...(travel !== "tp" && sameMap && via.length ? { via } : {}) });
  island.status = "visited";
  if (g.nextIslandId === island.id) g.nextIslandId = null;
  logActivity(db, { groupId: g.id, kind: "harbor", text: `Le groupe a gagné ${island.name} ${how(travel)}.`, href: "/outils/carte", key: "step" });
  return null;
}

const clamp = (n: unknown) => Math.min(98, Math.max(2, Math.round(Number(n) * 10) / 10 || 50));

async function view(user: User): Promise<MapView> {
  const [allGroups, islands, regions, sessions, shops] = await Promise.all([getGroups(), getIslands(), getRegions(), getChronicle(), getShops()]);
  const isAdmin = user.role === "admin";
  const groups: MapGroup[] = [];
  for (const g of visibleGroups(user, allGroups)) {
    const regs = regions.filter((r) => r.groupId === g.id && (isAdmin || r.status !== "hidden"));
    const regIds = new Set(regs.map((r) => r.id));
    const own = islands.filter((i) => i.groupId === g.id);
    const byId = new Map(own.map((i) => [i.id, i]));
    // Un point d'une région cachée reste caché aux joueurs, comme une ville d'une île cachée.
    const shown = (i: Island): boolean => {
      if (isAdmin) return true;
      if (i.status === "hidden" || (i.regionId && !regIds.has(i.regionId))) return false;
      const parent = i.parentId ? byId.get(i.parentId) : undefined;
      return !parent || parent.status !== "hidden";
    };
    const visible = own.filter(shown);
    const ids = new Set(visible.map((i) => i.id));
    const ordered = sessions
      .filter((s) => s.groupId === g.id && (isAdmin || !s.draft))
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    const route = itineraryOf(g, sessions, isAdmin, (id) => ids.has(id));
    const harborId = g.harborIslandId && ids.has(g.harborIslandId) ? g.harborIslandId : null;
    groups.push({
      id: g.id,
      name: g.name,
      islands: visible.map((i) => ({
        id: i.id,
        name: i.name,
        kind: kindOf(i),
        parentId: i.parentId && ids.has(i.parentId) ? i.parentId : null,
        placeKind: isPlaceKind(i.placeKind) ? i.placeKind : null,
        color: i.color,
        x: i.x,
        y: i.y,
        status: i.status,
        description: i.description,
        regionId: i.regionId && regIds.has(i.regionId) ? i.regionId : null,
        image: i.image ?? null,
        visits: ordered.flatMap((s, n) => (s.islandId === i.id ? [{ number: n + 1, title: s.title, date: s.date }] : [])),
        shops: shops.filter((s) => s.islandId === i.id).length,
      })),
      regions: regs.map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        status: r.status,
        description: r.description,
        points: r.points ?? [],
        center: r.points?.length ? centerOf(r.points) : null,
        mapImage: r.mapImage ?? null,
      })),
      route,
      groupAt: route.at(-1)?.id ?? null,
      harborId,
      openShops: [...openShopPoints(harborId, own)].filter((id) => ids.has(id)),
      nextId: g.nextIslandId && ids.has(g.nextIslandId) ? g.nextIslandId : null,
      nextTravel: g.nextTravel ?? "sea",
      mapImage: g.mapImage ?? null,
      shipName: g.shipName ?? null,
    });
  }
  return { isAdmin, groups };
}

export async function getMapAction(): Promise<MapView> {
  return view(await requireToolUser());
}

async function adminChange(fn: (db: Db) => string | null): Promise<MapResult> {
  const user = await requireToolUser();
  if (user.role !== "admin") return { ok: false, error: "Réservé au MJ." };
  const error = await updateDb(fn);
  return error ? { ok: false, error } : { ok: true, view: await view(user) };
}

/** Crée (sans `id`) ou modifie un point : île, ville (sur une île) ou lieu (rattaché ou non à une île). */
export async function saveIslandAction(input: IslandInput): Promise<MapResult> {
  const kind: PointKindId = isPointKind(input?.kind) ? input.kind : "isle";
  const label = kind === "town" ? "la ville" : kind === "place" ? "le lieu" : "l'île";
  const name = String(input?.name ?? "").trim().slice(0, 60);
  const description = String(input?.description ?? "").trim().slice(0, 1200);
  const color = isIsleColor(input?.color) ? input.color : SEA_COLOR;
  const status = isIslandStatus(input?.status) ? input.status : "seen";
  if (!name) return { ok: false, error: `Donne un nom à ${label}.` };
  const rawImage = kind === "isle" && typeof input?.image === "string" ? input.image.trim() : "";
  const image = rawImage ? cleanMapImage(rawImage) : null;
  if (rawImage && !image) return { ok: false, error: "Image invalide : un chemin du site (/iles/mon-ile.jpg) ou une adresse https." };
  const regionId = input?.regionId ? String(input.regionId) : null;
  const parentId = kind !== "isle" && input?.parentId ? String(input.parentId) : null;
  const placeKind = kind === "place" ? (isPlaceKind(input?.placeKind) ? input.placeKind : "other") : null;
  if (kind === "town" && !parentId) return { ok: false, error: "Une ville est toujours sur une île : choisis son île." };
  const step = !input?.id && isTravel(input?.step) ? input.step : null;
  return adminChange((db) => {
    const group = (db.groups ?? []).find((g) => g.id === input.groupId);
    if (!group) return "Groupe introuvable.";
    if (regionId && !(db.regions ?? []).some((r) => r.id === regionId && r.groupId === input.groupId)) return "Région introuvable.";
    const list = (db.islands ??= []);
    if (parentId) {
      if (parentId === input.id) return "Un point ne peut pas être sur lui-même.";
      const parent = list.find((i) => i.id === parentId && i.groupId === input.groupId);
      if (!parent || kindOf(parent) !== "isle") return "L'île choisie est introuvable.";
    }
    const now = new Date().toISOString();
    const fields = { name, description, color, status, regionId, kind, parentId, placeKind, image };
    if (input.id) {
      const i = list.find((x) => x.id === input.id && x.groupId === input.groupId);
      if (!i) return "Point introuvable.";
      // Une île qui contient des villes ou des lieux reste une île.
      if (kindOf(i) === "isle" && kind !== "isle" && list.some((x) => x.parentId === i.id)) return `${i.name} contient des villes ou des lieux : elle reste une île.`;
      Object.assign(i, fields, { x: clamp(input.x), y: clamp(input.y), updatedAt: now });
    } else {
      const island: Island = { id: randomUUID(), groupId: input.groupId, ...fields, x: clamp(input.x), y: clamp(input.y), createdAt: now, updatedAt: now };
      list.push(island);
      if (step) return goTo(db, group, island, step);
    }
    return null;
  });
}

/** Déplace un point sur sa carte. */
export async function moveIslandAction(id: string, x: number, y: number): Promise<MapResult> {
  return adminChange((db) => {
    const i = (db.islands ?? []).find((p) => p.id === id);
    if (!i) return "Point introuvable.";
    Object.assign(i, { x: clamp(x), y: clamp(y), updatedAt: new Date().toISOString() });
    return null;
  });
}

/** Supprime un point et ses échoppes ; le détache des séances, du voyage, et des villes et lieux qu'il contenait. */
export async function deleteIslandAction(id: string): Promise<MapResult> {
  return adminChange((db) => {
    const island = (db.islands ?? []).find((i) => i.id === id);
    if (!island) return "Point introuvable.";
    db.islands = (db.islands ?? []).filter((i) => i.id !== id);
    for (const i of db.islands) if (i.parentId === id) i.parentId = null;
    db.shops = (db.shops ?? []).filter((s) => s.islandId !== id);
    for (const s of db.chronicle ?? []) if (s.islandId === id) s.islandId = null;
    for (const g of db.groups ?? []) {
      if (g.harborIslandId === id) g.harborIslandId = null;
      if (g.nextIslandId === id) g.nextIslandId = null;
      if (g.itinerary) g.itinerary = g.itinerary.filter((s) => s.islandId !== id);
    }
    return null;
  });
}

/** Le Navire va à un point (ou reprend la mer avec `null`), avec ou sans l'équipage : les échoppes du lieu ouvrent. */
export async function setHarborAction(groupId: string, islandId: string | null): Promise<MapResult> {
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    const ship = g.shipName || "Le Navire";
    if (islandId === null) {
      g.harborIslandId = null;
      logActivity(db, { groupId, kind: "harbor", text: `${ship} a levé l'ancre et vogue en pleine mer.`, href: "/outils/carte", key: "harbor" });
      return null;
    }
    const island = (db.islands ?? []).find((i) => i.id === islandId && i.groupId === groupId);
    if (!island) return "Point introuvable.";
    g.harborIslandId = island.id;
    // Les joueurs savent où est leur navire : le point devient au moins « aperçu ».
    if (island.status === "hidden") island.status = "seen";
    logActivity(db, { groupId, kind: "harbor", text: `${ship} a jeté l'ancre à ${island.name}.`, href: "/outils/carte", key: "harbor" });
    return null;
  });
}

/** Le groupe se rend sur un point existant : une nouvelle étape du voyage, avec ses points de passage éventuels. */
export async function goToAction(groupId: string, islandId: string, travel: Travel, via: number[] = []): Promise<MapResult> {
  if (!isTravel(travel)) return { ok: false, error: "Choisis un moyen de voyage." };
  const path = cleanVia(via);
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    const island = (db.islands ?? []).find((i) => i.id === islandId && i.groupId === groupId);
    if (!island) return "Point introuvable.";
    return goTo(db, g, island, travel, path);
  });
}

/** Change le moyen de voyage d'une étape (index dans le voyage). Une téléportation perd ses points de passage. */
export async function setStepTravelAction(groupId: string, index: number, travel: Travel): Promise<MapResult> {
  if (!isTravel(travel)) return { ok: false, error: "Choisis un moyen de voyage." };
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    const step = stepsOf(db, g)[index];
    if (!step) return "Étape introuvable.";
    step.travel = travel;
    if (travel === "tp") delete step.via;
    return null;
  });
}

/** Échange une étape avec sa voisine (`-1` : la remonte, `1` : la descend). Les tracés touchés sont effacés. */
export async function moveStepAction(groupId: string, index: number, dir: -1 | 1): Promise<MapResult> {
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    const steps = stepsOf(db, g);
    const to = index + (dir === -1 ? -1 : 1);
    if (!steps[index] || !steps[to]) return "Cette étape ne peut pas aller plus loin.";
    [steps[index], steps[to]] = [steps[to], steps[index]];
    const lo = Math.min(index, to);
    for (const k of [lo, lo + 1, lo + 2]) if (steps[k]) delete steps[k].via;
    return null;
  });
}

/** Retire la dernière étape (une erreur de saisie) : le groupe revient à l'étape précédente. */
export async function removeLastStepAction(groupId: string): Promise<MapResult> {
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    const steps = stepsOf(db, g);
    if (!steps.length) return "Aucune étape à retirer.";
    steps.pop();
    return null;
  });
}

/** Annonce la prochaine étape (`null` : aucune) et comment le groupe la gagnera. */
export async function setNextAction(groupId: string, islandId: string | null, travel: Travel = "sea"): Promise<MapResult> {
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    if (islandId === null) {
      g.nextIslandId = null;
      return null;
    }
    const island = (db.islands ?? []).find((i) => i.id === islandId && i.groupId === groupId);
    if (!island) return "Point introuvable.";
    g.nextIslandId = island.id;
    g.nextTravel = isTravel(travel) ? travel : "sea";
    if (island.status === "hidden") island.status = "seen";
    logActivity(db, { groupId, kind: "harbor", text: `Prochaine étape annoncée : ${island.name}, ${how(g.nextTravel)}.`, href: "/outils/carte", key: "next" });
    return null;
  });
}

/** Change l'image de fond de la carte globale (`null` : revenir à la carte dessinée par le site). */
export async function setMapImageAction(groupId: string, image: string | null): Promise<MapResult> {
  const clean = image === null ? null : cleanMapImage(image);
  if (image !== null && !clean) return { ok: false, error: "Image invalide : un chemin du site (/cartes/ma-carte.jpg) ou une adresse https." };
  return adminChange((db) => {
    const g = (db.groups ?? []).find((x) => x.id === groupId);
    if (!g) return "Groupe introuvable.";
    g.mapImage = clean;
    return null;
  });
}

/** Crée (sans `id`) ou modifie une région : son onglet, l'image de sa carte et son contour sur la carte globale (vide : pas placée). */
export async function saveRegionAction(input: RegionInput): Promise<MapResult> {
  const name = String(input?.name ?? "").trim().slice(0, 60);
  const description = String(input?.description ?? "").trim().slice(0, 2000);
  const color = isRegionColor(input?.color) ? input.color : REGION_COLORS[0].id;
  const status = isIslandStatus(input?.status) ? input.status : "seen";
  const points = cleanPoints(input?.points ?? []);
  const rawImage = typeof input?.mapImage === "string" ? input.mapImage.trim() : "";
  const mapImage = rawImage ? cleanMapImage(rawImage) : null;
  if (!name) return { ok: false, error: "Donne un nom à la région." };
  if (!points) return { ok: false, error: "Le contour de la région doit avoir au moins 3 points." };
  if (rawImage && !mapImage) return { ok: false, error: "Image invalide : un chemin du site (/cartes/regions/ma-region.jpg) ou une adresse https." };
  return adminChange((db) => {
    if (!(db.groups ?? []).some((g) => g.id === input.groupId)) return "Groupe introuvable.";
    const now = new Date().toISOString();
    const list = (db.regions ??= []);
    if (input.id) {
      const r = list.find((x) => x.id === input.id && x.groupId === input.groupId);
      if (!r) return "Région introuvable.";
      Object.assign(r, { name, description, color, status, points, mapImage, updatedAt: now });
    } else {
      const region: Region = { id: randomUUID(), groupId: input.groupId, name, description, color, status, points, mapImage, createdAt: now, updatedAt: now };
      list.push(region);
    }
    return null;
  });
}

/** Supprime une région. Ses points reviennent sur la carte globale, au centre de l'ancienne région. */
export async function deleteRegionAction(id: string): Promise<MapResult> {
  return adminChange((db) => {
    const region = (db.regions ?? []).find((r) => r.id === id);
    if (!region) return "Région introuvable.";
    const c = centerOf(region.points ?? []);
    const moved = new Set<string>();
    for (const i of db.islands ?? [])
      if (i.regionId === id) {
        Object.assign(i, { regionId: null, x: clamp(c.x), y: clamp(c.y), updatedAt: new Date().toISOString() });
        moved.add(i.id);
      }
    // Les tracés dessinés sur la carte de la région n'ont plus de sens.
    for (const g of db.groups ?? []) for (const s of g.itinerary ?? []) if (moved.has(s.islandId)) delete s.via;
    db.regions = (db.regions ?? []).filter((r) => r.id !== id);
    return null;
  });
}
