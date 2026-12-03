// Stockage très simple : un seul document JSON, dans Redis (Vercel) ou dans data/db.json (local).
// Suffisant pour une table de JDR.
import { promises as fs } from "fs";
import path from "path";
import { randomUUID, randomInt } from "crypto";
import { createClient } from "redis";

export type Role = "admin" | "player";
export type PlayerKind = "player" | "entity";

export type ProfileField = { label: string; value: string };

export type User = {
  id: string;
  name: string;
  code: string;
  role: Role;
  /** Identifiants des outils accessibles (voir src/tools/registry.ts). Ignoré pour l'admin. */
  tools: string[];
  /** Écho de l'homunculus du joueur (Atelier de Rigel), fixé par le MJ. Absent = 1. */
  echo?: number;
  /**
   * Type de joueur. « entity » : le joueur incarne une entité (Atelier de Rigel, thème « Astre déchu », fiche de
   * l'entité, homunculus actif). Absent : ancien compte, déduit de l'ancienne case « Atelier de Rigel » (voir entity.ts).
   */
  kind?: PlayerKind;
  /**
   * Joueurs de l'Atelier de Rigel : ils incarnent une entité qui crée des homunculus pour rejoindre le groupe.
   * Leur « Fiche de personnage » est la fiche de l'entité (elle remplace la fiche D&D). Pour l'instant : le nom
   * (ici) et l'Écho (`echo` ci-dessus). TODO(entité) : fiche complète quand les règles seront finies.
   */
  entitySheet?: { name: string; updatedAt: string };
  /** Groupes de jeu du joueur (voir `groups`). Donnent accès au planning et aux fiches de personnage. */
  groupIds?: string[];
  /** MJ seulement, jamais enregistré : groupe choisi dans le sélecteur du haut (cookie, posé par getCurrentUser). */
  focusGroupId?: string | null;
  /** Joueur seulement, jamais enregistré : outils coupés par le MJ dans tous ses groupes (posé par getCurrentUser). */
  offTools?: string[];
  /**
   * Disponibilités habituelles, par jour de la semaine (index 0 = dimanche, comme Date.getDay()).
   * Servent à pré-remplir les réponses aux sondages du planning. `null` = pas d'habitude.
   */
  weekly?: (PollAnswer | null)[];
  profile: {
    fields: ProfileField[];
    notes: string;
  };
};

/** Fiche d'homunculus (outil « Atelier de Rigel »). `state` = HomunculusState sérialisé. */
export type StoredHomunculus = {
  id: string;
  ownerId: string;
  state: unknown;
  echo: number;
  complete: boolean;
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
};

/** Journal des jets faits côté serveur (anti-triche : une fiche ne peut utiliser que des jets enregistrés ici). */
export type DiceLogEntry = {
  userId: string;
  tool: string;
  kind: string;
  values: number[];
  createdAt: string;
};

/** Planning des sessions : un sondage de dates proposé par le MJ. */
export type PollAnswer = "yes" | "maybe" | "no";
/** Créneau en heure locale de la table : date "AAAA-MM-JJ", heures "HH:MM" (fin facultative, peut passer minuit). */
export type PollSlot = { id: string; date: string; start: string; end: string | null };
export type Poll = {
  id: string;
  /** Groupe concerné (absent pour les sondages créés avant les groupes). */
  groupId?: string;
  title: string;
  note: string;
  slots: PollSlot[];
  /** userId → (slotId → réponse) */
  responses: Record<string, Record<string, PollAnswer>>;
  /** userId → créneaux dont la réponse a été pré-remplie d'après ses disponibilités habituelles. */
  autoFilled?: Record<string, string[]>;
  status: "open" | "confirmed" | "closed";
  confirmedSlotId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Fiche de personnage D&D (outil « personnage »). `state` = CharacterState sérialisé. */
export type StoredCharacter = {
  id: string;
  ownerId: string;
  /** Groupe (campagne) du personnage : un joueur a une fiche par groupe. Absent pour les anciennes fiches. */
  groupId?: string;
  state: unknown;
  /** Niveau autorisé par le MJ (le joueur peut monter jusqu'à ce niveau). */
  grantedLevel: number;
  /** Date de la mort, déclarée par le MJ : la fiche n'est plus modifiable (voir `graves`). */
  deadAt?: string;
  /** Copie de la fiche à chaque niveau atteint (archive du MJ). */
  snapshots: { level: number; at: string; state: unknown }[];
  /** Choix du prochain niveau, préparés par le joueur avant que le MJ ne l'accorde. */
  prepared?: PreparedLevelUp;
  /** Ce que le joueur doit reporter dans Foundry après sa dernière montée de niveau. */
  foundryTodo?: FoundryTodo;
  createdAt: string;
  updatedAt: string;
};

export type PreparedLevelUp = { level: number; answers: Record<string, string[]>; hpMode: "average" | "roll"; at: string };
export type FoundryTodo = { level: number; items: { text: string; done: boolean }[] };

/** Personnage du coffre proposé au MJ pour rejoindre une campagne. `state` = copie figée au moment de la proposition. */
export type Proposal = {
  id: string;
  ownerId: string;
  groupId: string;
  draftId: string;
  state: unknown;
  message: string;
  status: "pending" | "refused";
  /** Réponse du MJ en cas de refus. */
  reason?: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * Concept de personnage : un joueur décrit l'idée de son personnage (espèce et classe facultatives),
 * et son MJ l'aide à créer la fiche. « done » quand le MJ l'a traité ou que la fiche est créée.
 */
export type CharacterConcept = {
  id: string;
  ownerId: string;
  groupId: string;
  speciesId: string | null;
  classId: string | null;
  text: string;
  status: "pending" | "done";
  createdAt: string;
  updatedAt: string;
};

/** Tombe du cimetière d'une campagne : garde la mémoire d'un personnage mort. */
export type Grave = {
  id: string;
  groupId: string;
  characterId: string;
  ownerId: string;
  name: string;
  /** « Elfe roublard · niv. 3 », figé au moment de la mort. */
  label: string;
  epitaph: string;
  diedAt: string;
};

/** Moment marquant d'une séance (chronique). `characters` : noms figés au moment de l'écriture. */
export type ChronicleMoment = {
  id: string;
  kind: string;
  text: string;
  characters: { id: string; name: string }[];
  /** Événement détecté automatiquement (ex. "levelup:<idFiche>:3", "death:<idFiche>"), pour ne pas le proposer deux fois. */
  source?: string;
};
/** Une séance racontée dans la chronique d'un groupe. */
export type ChronicleSession = {
  id: string;
  groupId: string;
  /** "AAAA-MM-JJ" */
  date: string;
  title: string;
  summary: string;
  moments: ChronicleMoment[];
  /** Brouillon : visible du MJ seulement. */
  draft: boolean;
  /** Île de l'escale (outil « Carte ») : la suite des séances trace la route du Navire. */
  islandId?: string | null;
  /** Arc narratif de la séance. Absent ou null : séance hors arc. */
  arcId?: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Arc narratif d'un groupe (chronique) : une histoire de plusieurs séances.
 * planned : préparé par le MJ, invisible des joueurs ; open : en cours (un seul par groupe) ; closed : terminé, avec son résumé.
 */
export type ArcStatus = "planned" | "open" | "closed";
export type Arc = {
  id: string;
  groupId: string;
  title: string;
  /** Accroche, affichée sous le titre. */
  pitch: string;
  /** Résumé écrit en clôturant l'arc. */
  summary: string;
  status: ArcStatus;
  createdAt: string;
  updatedAt: string;
};

/**
 * Quête d'un groupe, écrite par le MJ (outil « Quêtes »).
 * Cachée : visible du MJ seulement. Une quête lancée (en cours) apparaît dans la frise, à la séance `startSessionId` ;
 * sa conclusion (accomplie / échouée) à la séance `endSessionId`.
 */
export type Quest = {
  id: string;
  groupId: string;
  title: string;
  description: string;
  /** Qui l'a confiée (PNJ, lieu…). */
  giver: string;
  reward: string;
  visible: boolean;
  status: "todo" | "open" | "done" | "failed";
  startSessionId: string | null;
  endSessionId: string | null;
  /** Personnages concernés (noms figés). */
  characters: { id: string; name: string }[];
  createdAt: string;
  updatedAt: string;
};

/**
 * Entrée du Codex d'un groupe : ce que les joueurs savent du monde (peuple, personnage, faction, lieu, mystère).
 * `state` : hidden (préparée, MJ seul), heard (le nom et la rumeur), known (le texte et ce qui a été appris).
 * `sessionId` : séance où l'entrée a été dévoilée pour la dernière fois (pastille « Nouveau »).
 * `secret` : notes du MJ, jamais envoyées aux joueurs.
 */
export type CodexState = "hidden" | "heard" | "known";
export type CodexFamily = "peuples" | "personnages" | "factions" | "lieux" | "objets";
export type CodexEntry = {
  id: string;
  groupId: string;
  family: CodexFamily;
  /** Précision libre : « Peuple », « Personnage », « Mystère »… */
  kind: string;
  name: string;
  rumor: string;
  body: string;
  secret: string;
  state: CodexState;
  sessionId: string | null;
  /** « Ce que le groupe a appris », séance par séance. */
  learned: { id: string; sessionId: string | null; text: string }[];
  /** Lieu sur la carte (outil « Carte »). */
  islandId: string | null;
  related: string[];
  questIds: string[];
  createdAt: string;
  updatedAt: string;
};
/** Note d'un joueur sur une entrée du Codex, signée par son personnage (nom figé). */
export type CodexNote = { id: string; entryId: string; groupId: string; userId: string; author: string; text: string; createdAt: string };

/**
 * Groupe de jeu (une table, une campagne). Les membres sont les joueurs dont `groupIds` contient son id.
 * `harborIslandId` : point de la carte où se trouve le Navire (ses échoppes sont ouvertes, et celles des villes de l'île
 *   s'il mouille à une île) ; null : le Navire n'est nulle part (en mer, ou absent du scénario). Il bouge sans l'équipage.
 * `itinerary` : les étapes du voyage posées sur la carte, dans l'ordre ; la dernière est l'endroit où se trouve le groupe.
 *   Absent (anciennes données) : la route se déduit des séances de la chronique, toutes en mer.
 * `nextTravel` : comment le groupe gagnera la prochaine étape annoncée.
 * `nextIslandId` : prochaine escale annoncée.
 * `mapImage` : image de fond de la carte globale de l'archipel (chemin dans `public/` ou URL https). Absent : carte dessinée par le site.
 * `shipName` : nom du navire du groupe (outil « Équipage »). Absent : « le Navire ».
 */
/** Moyen de déplacement pour gagner une étape : en bateau, à pied, ou par téléportation (sans trait sur la carte). */
export type Travel = "sea" | "foot" | "tp";
/**
 * Une étape du voyage du groupe (outil « Carte »). `via` : points de passage du trajet depuis l'étape précédente,
 * en % de la carte (x1, y1, x2, y2…), quand les deux étapes sont sur la même carte.
 */
export type ItineraryStep = { islandId: string; travel: Travel; at: string; via?: number[] };
export type Group = {
  id: string;
  name: string;
  createdAt: string;
  harborIslandId?: string | null;
  nextIslandId?: string | null;
  nextTravel?: Travel | null;
  itinerary?: ItineraryStep[];
  mapImage?: string | null;
  shipName?: string | null;
  /** Outils optionnels coupés par le MJ pour ce groupe (voir OPTIONAL_TOOL_IDS). Absent : tous actifs. */
  disabledTools?: string[];
};

/**
 * Membre d'équipage du navire d'un groupe (outil « Équipage »).
 * `notes` : note du MJ, jamais envoyée aux joueurs. `hidden` : membre que seul le MJ voit.
 */
export type CrewMember = {
  id: string;
  groupId: string;
  name: string;
  nickname: string;
  role: string;
  trait: string;
  notes: string;
  hidden: boolean;
  createdAt: string;
  updatedAt: string;
};

/**
 * Point de la carte d'un groupe (outil « Carte ») : une île, une ville (toujours sur une île) ou un lieu (forêt, montagne,
 * ruine…, rattaché ou non à une île). Position en % de sa carte (0 à 100).
 * hidden : connu du MJ seulement ; seen : aperçu (nom visible) ; visited : escale vécue.
 * Les anciennes données n'ont pas de `kind` : ce sont des îles.
 */
export type IslandStatus = "hidden" | "seen" | "visited";
export type PointKind = "isle" | "town" | "place";
export type PlaceKind = "forest" | "mountain" | "ruin" | "other";
export type Island = {
  id: string;
  groupId: string;
  name: string;
  /** Couleur de l'île (une des teintes proposées), reprise par le thème du site quand le Navire y mouille. */
  color: string;
  x: number;
  y: number;
  status: IslandStatus;
  description: string;
  /** Région où se trouve le point : sa position est alors en % de la carte de la région. Absent : sur la carte globale. */
  regionId?: string | null;
  /** Type de point. Absent : une île. */
  kind?: PointKind;
  /** Île qui contient cette ville ou ce lieu. */
  parentId?: string | null;
  /** Type de lieu (points `place`). */
  placeKind?: PlaceKind | null;
  /** Illustration de l'île sur le tableau de bord (chemin dans `public/` ou URL https). Absent : scène dessinée par le site. */
  image?: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Région de l'archipel d'un groupe (outil « Carte ») : un onglet de la carte, avec sa propre image (par exemple faite
 * sur Inkarnate) où l'on place ses îles, villes et lieux.
 * `points` : contour de la région sur la carte globale, en % (x1, y1, x2, y2…) ; vide : pas encore placée sur la carte globale.
 * `mapImage` : chemin dans `public/` ou URL https.
 */
export type Region = {
  id: string;
  groupId: string;
  name: string;
  color: string;
  status: IslandStatus;
  description: string;
  points: number[];
  mapImage?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Objet vendu dans une échoppe. Prix en pièces de cuivre (1 po = 100 pc). `stock` null : illimité. */
export type ShopItem = { id: string; name: string; desc: string; priceCp: number; stock: number | null };
/** Échoppe d'une île (outil « Marché ») : ouverte quand le Navire mouille sur son île. */
export type Shop = {
  id: string;
  groupId: string;
  islandId: string;
  name: string;
  kind: string;
  blurb: string;
  items: ShopItem[];
  createdAt: string;
  updatedAt: string;
};
/** Achat au marché (payé avec les pièces de la fiche). Le MJ peut l'annuler (remboursement + retrait de l'équipement). */
export type Purchase = {
  id: string;
  groupId: string;
  islandId: string;
  shopId: string;
  userId: string;
  characterId: string;
  lines: { itemId: string; name: string; qty: number; priceCp: number }[];
  totalCp: number;
  /** Ligne ajoutée à l'équipement de la fiche (retirée en cas d'annulation). */
  equipmentLine: string;
  createdAt: string;
  cancelledAt?: string;
};

/**
 * Journal « Activité à bord » d'un groupe : ce qui s'est passé entre les séances (achats, présences, journal publié…).
 * Écrit côté serveur seulement ; `key` évite les doublons (ex. une seule ligne par joueur et par sondage).
 */
export type Activity = {
  id: string;
  groupId: string;
  /** Auteur (joueur), absent pour le MJ ou le Navire. */
  actorId?: string;
  kind: "purchase" | "presence" | "chronicle" | "quest" | "codex" | "levelup" | "character" | "death" | "harbor" | "shop";
  text: string;
  href?: string;
  key?: string;
  at: string;
};

export type Db = {
  users: User[];
  groups?: Group[];
  homunculi?: StoredHomunculus[];
  diceLog?: DiceLogEntry[];
  polls?: Poll[];
  characters?: StoredCharacter[];
  /** Coffre : les essais de création des joueurs (hors groupe, niveau libre). */
  vault?: StoredCharacter[];
  graves?: Grave[];
  proposals?: Proposal[];
  concepts?: CharacterConcept[];
  chronicle?: ChronicleSession[];
  arcs?: Arc[];
  quests?: Quest[];
  codex?: CodexEntry[];
  codexNotes?: CodexNote[];
  islands?: Island[];
  regions?: Region[];
  shops?: Shop[];
  crew?: CrewMember[];
  purchases?: Purchase[];
  activity?: Activity[];
};

// ---------------------------------------------------------------------------
// Stockage
// - Si une URL Redis est définie (Vercel) : tout le document est stocké sous une seule clé Redis.
// - Sinon (en local, VPS) : fichier data/db.json, comme avant.
// ---------------------------------------------------------------------------

const DB_PATH = path.join(process.cwd(), "data", "db.json");
const REDIS_KEY = "jdr:db";

// KV_REDIS_URL : nom créé par Vercel avec le préfixe « KV ». REDIS_URL : nom par défaut.
const REDIS_URL = process.env.KV_REDIS_URL ?? process.env.REDIS_URL;

type RedisClient = ReturnType<typeof createClient>;

// Une seule connexion, réutilisée entre les requêtes tant que l'instance reste active.
const globalForRedis = globalThis as unknown as { jdrRedis?: Promise<RedisClient> };

function getRedis(): Promise<RedisClient> | null {
  if (!REDIS_URL) return null;
  if (!globalForRedis.jdrRedis) {
    const client = createClient({ url: REDIS_URL });
    client.on("error", (e) => console.error("Redis :", e));
    globalForRedis.jdrRedis = client.connect().catch((e) => {
      globalForRedis.jdrRedis = undefined; // on retentera à la prochaine requête
      throw e;
    }) as Promise<RedisClient>;
  }
  return globalForRedis.jdrRedis;
}

function initialDb(): Db {
  return {
    users: [
      {
        id: randomUUID(),
        name: "Maître du jeu",
        code: process.env.ADMIN_CODE ?? "MJ-SECRET",
        role: "admin",
        tools: [],
        profile: { fields: [], notes: "" },
      },
    ],
  };
}

/** Le document tel qu'il est stocké (JSON brut), pour détecter une modification concurrente. */
type Snapshot = { db: Db; raw: string | null };

async function readSnapshot(): Promise<Snapshot> {
  const pending = getRedis();
  if (pending) {
    const redis = await pending;
    let raw = await redis.get(REDIS_KEY);
    if (raw === null) {
      // Premier lancement : on crée la base avec le compte MJ (NX = seulement si absente).
      await redis.set(REDIS_KEY, JSON.stringify(initialDb(), null, 2), { condition: "NX" });
      raw = await redis.get(REDIS_KEY);
    }
    return { db: JSON.parse(raw as string) as Db, raw };
  }

  try {
    const raw = await fs.readFile(DB_PATH, "utf8");
    return { db: JSON.parse(raw) as Db, raw };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    const db = initialDb();
    await writeFile(db);
    return { db, raw: null };
  }
}

async function writeFile(db: Db): Promise<void> {
  await fs.mkdir(path.dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, DB_PATH);
}

// Écrit seulement si personne n'a modifié la base depuis la lecture (opération atomique côté Redis).
const COMPARE_AND_SET = `
local current = redis.call("GET", KEYS[1])
if current == ARGV[1] then
  redis.call("SET", KEYS[1], ARGV[2])
  return 1
end
return 0
`;

async function load(): Promise<Db> {
  return (await readSnapshot()).db;
}

// Les écritures sont sérialisées dans ce processus pour éviter que deux requêtes s'écrasent.
let queue: Promise<unknown> = Promise.resolve();

export function updateDb<T>(fn: (db: Db) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const pending = getRedis();
    if (!pending) {
      const { db } = await readSnapshot();
      const result = await fn(db);
      await writeFile(db);
      return result;
    }

    // Sur Vercel, plusieurs instances tournent en parallèle : si la base a changé entre la
    // lecture et l'écriture, on relit et on rejoue la modification.
    const redis = await pending;
    for (let attempt = 0; attempt < 10; attempt++) {
      const { db, raw } = await readSnapshot();
      const result = await fn(db);
      const written = await redis.eval(COMPARE_AND_SET, {
        keys: [REDIS_KEY],
        arguments: [raw as string, JSON.stringify(db, null, 2)],
      });
      if (Number(written) === 1) return result;
    }
    throw new Error("Base de données trop sollicitée, réessaie dans un instant.");
  });
  queue = run.catch(() => {});
  return run;
}

export async function getHomunculi(ownerId: string): Promise<StoredHomunculus[]> {
  return ((await load()).homunculi ?? [])
    .filter((h) => h.ownerId === ownerId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getAllHomunculi(): Promise<StoredHomunculus[]> {
  return ((await load()).homunculi ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getCharacters(): Promise<StoredCharacter[]> {
  return (await load()).characters ?? [];
}

export async function getVault(ownerId: string): Promise<StoredCharacter[]> {
  return ((await load()).vault ?? []).filter((c) => c.ownerId === ownerId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getGraves(): Promise<Grave[]> {
  return ((await load()).graves ?? []).sort((a, b) => b.diedAt.localeCompare(a.diedAt));
}

export async function getGroups(): Promise<Group[]> {
  return ((await load()).groups ?? []).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

export async function getConcepts(): Promise<CharacterConcept[]> {
  return (await load()).concepts ?? [];
}

export async function getProposals(): Promise<Proposal[]> {
  return (await load()).proposals ?? [];
}

export async function getChronicle(): Promise<ChronicleSession[]> {
  return (await load()).chronicle ?? [];
}

export async function getArcs(): Promise<Arc[]> {
  return (await load()).arcs ?? [];
}

export async function getQuests(): Promise<Quest[]> {
  return (await load()).quests ?? [];
}

export async function getCodex(): Promise<CodexEntry[]> {
  return (await load()).codex ?? [];
}

export async function getCodexNotes(): Promise<CodexNote[]> {
  return (await load()).codexNotes ?? [];
}

export async function getIslands(): Promise<Island[]> {
  return (await load()).islands ?? [];
}

export async function getRegions(): Promise<Region[]> {
  return (await load()).regions ?? [];
}

export async function getShops(): Promise<Shop[]> {
  return (await load()).shops ?? [];
}

export async function getCrew(): Promise<CrewMember[]> {
  return (await load()).crew ?? [];
}

export async function getPurchases(): Promise<Purchase[]> {
  return (await load()).purchases ?? [];
}

export async function getActivity(groupId: string, limit = 20): Promise<Activity[]> {
  return ((await load()).activity ?? [])
    .filter((a) => a.groupId === groupId)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

export async function getPolls(): Promise<Poll[]> {
  return (await load()).polls ?? [];
}

export async function getDiceLog(userId: string, tool: string): Promise<DiceLogEntry[]> {
  return ((await load()).diceLog ?? []).filter((d) => d.userId === userId && d.tool === tool);
}

export async function getUsers(): Promise<User[]> {
  return (await load()).users;
}

export async function getUserById(id: string): Promise<User | undefined> {
  return (await load()).users.find((u) => u.id === id);
}

export const normalizeCode = (code: string) => code.trim().toUpperCase();

export async function getUserByCode(code: string): Promise<User | undefined> {
  const wanted = normalizeCode(code);
  if (!wanted) return undefined;
  return (await load()).users.find((u) => normalizeCode(u.code) === wanted);
}

/** Code lisible, sans caractères ambigus (0/O, 1/I/L). */
export function generateCode(length = 6): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export { randomUUID };