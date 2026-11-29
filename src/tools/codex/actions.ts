"use server";
// Actions serveur du Codex : le MJ écrit les entrées et les dévoile au fil des séances ;
// les joueurs lisent ce que leur groupe sait et y laissent leurs notes.
// Les joueurs ne reçoivent jamais une entrée cachée, ni le texte d'une entrée seulement entendue, ni les notes du MJ.

import { requireUser, canUseTool } from "@/lib/auth";
import {
  getCharacters,
  getChronicle,
  getCodex,
  getCodexNotes,
  getGroups,
  getIslands,
  getQuests,
  getRegions,
  randomUUID,
  updateDb,
  type CodexEntry,
  type CodexFamily,
  type CodexState,
  type Db,
  type User,
} from "@/lib/db";
import { userGroupIds, visibleGroups } from "@/lib/groups";
import { crewName, logActivity } from "@/lib/activity";
import { CODEX_TOOL_ID, isCodexFamily, isCodexState } from "./meta";

export type CodexSessionRef = { id: string; number: number; title: string; date: string };
export type CodexEntryView = {
  id: string;
  family: CodexFamily;
  kind: string;
  name: string;
  state: CodexState;
  /** Vide pour un joueur tant que l'entrée n'est pas connue. */
  rumor: string;
  body: string;
  /** MJ seulement (vide pour un joueur). */
  secret: string;
  session: CodexSessionRef | null;
  /** Dévoilée à la dernière séance du groupe. */
  fresh: boolean;
  learned: { id: string; session: CodexSessionRef | null; text: string }[];
  place: { islandId: string; name: string; region: string | null; mapImage: string | null } | null;
  related: string[];
  quests: { id: string; title: string; status: string }[];
  notes: { id: string; author: string; text: string; mine: boolean; at: string }[];
  islandId: string | null;
  questIds: string[];
};
export type CodexGroup = {
  id: string;
  name: string;
  entries: CodexEntryView[];
  /** Séances visibles, les plus récentes d'abord. */
  sessions: CodexSessionRef[];
  /** MJ : lieux et quêtes du groupe, pour relier une entrée. */
  islands: { id: string; name: string }[];
  quests: { id: string; title: string }[];
  /** Nom qui signera les notes du joueur connecté (son personnage). */
  signAs: string;
};
export type CodexView = { isAdmin: boolean; groups: CodexGroup[] };
export type CodexResult = { ok: true; view: CodexView } | { ok: false; error: string };
export type CodexEntryInput = {
  id?: string | null;
  groupId: string;
  family: CodexFamily;
  kind: string;
  name: string;
  rumor: string;
  body: string;
  secret: string;
  islandId: string | null;
  related: string[];
  questIds: string[];
};
export type CodexReveal = { entryId: string; state: CodexState; learned?: string };

async function requireToolUser(): Promise<User> {
  const user = await requireUser();
  if (!canUseTool(user, CODEX_TOOL_ID)) throw new Error("Accès refusé à cet outil.");
  return user;
}

async function view(user: User): Promise<CodexView> {
  const [allGroups, entries, notes, sessions, islands, regions, quests, characters] = await Promise.all([
    getGroups(),
    getCodex(),
    getCodexNotes(),
    getChronicle(),
    getIslands(),
    getRegions(),
    getQuests(),
    getCharacters(),
  ]);
  const isAdmin = user.role === "admin";
  // Le personnage en vie du joueur dans le groupe signe ses notes (sinon, son nom).
  const signAs = (groupId: string) => {
    const c = characters.find((x) => x.groupId === groupId && x.ownerId === user.id && !x.deadAt);
    return ((c?.state as { name?: string } | undefined)?.name ?? "").trim() || user.name;
  };

  return {
    isAdmin,
    groups: visibleGroups(user, allGroups).map((g) => {
      const refs: CodexSessionRef[] = sessions
        .filter((s) => s.groupId === g.id && (isAdmin || !s.draft))
        .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
        .map((s, i) => ({ id: s.id, number: i + 1, title: s.title, date: s.date }));
      const ref = (id: string | null) => refs.find((r) => r.id === id) ?? null;
      const latest = refs[refs.length - 1]?.id ?? null;
      const groupIslands = islands.filter((i) => i.groupId === g.id);
      const groupQuests = quests.filter((q) => q.groupId === g.id && (isAdmin || q.visible));
      const shown = entries.filter((e) => e.groupId === g.id && (isAdmin || e.state !== "hidden"));
      const shownIds = new Set(shown.map((e) => e.id));

      return {
        id: g.id,
        name: g.name,
        sessions: [...refs].reverse(),
        islands: isAdmin ? groupIslands.map((i) => ({ id: i.id, name: i.name })).sort((a, b) => a.name.localeCompare(b.name, "fr")) : [],
        quests: isAdmin ? groupQuests.map((q) => ({ id: q.id, title: q.title })) : [],
        signAs: isAdmin ? "Le MJ" : signAs(g.id),
        entries: shown
          .sort((a, b) => a.name.localeCompare(b.name, "fr"))
          .map((e): CodexEntryView => {
            const known = isAdmin || e.state === "known";
            const island = e.islandId ? groupIslands.find((i) => i.id === e.islandId) : undefined;
            const region = island?.regionId ? regions.find((r) => r.id === island.regionId) : undefined;
            return {
              id: e.id,
              family: e.family,
              kind: e.kind,
              name: e.name,
              state: e.state,
              rumor: e.rumor,
              body: known ? e.body : "",
              secret: isAdmin ? e.secret : "",
              session: ref(e.sessionId),
              fresh: e.state !== "hidden" && e.sessionId !== null && e.sessionId === latest,
              learned: known ? e.learned.map((l) => ({ id: l.id, session: ref(l.sessionId), text: l.text })) : [],
              place: island ? { islandId: island.id, name: island.name, region: region?.name ?? null, mapImage: region?.mapImage ?? null } : null,
              related: e.related.filter((id) => shownIds.has(id)),
              quests: groupQuests.filter((q) => e.questIds.includes(q.id)).map((q) => ({ id: q.id, title: q.title, status: q.status })),
              notes: notes
                .filter((n) => n.entryId === e.id)
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                .map((n) => ({ id: n.id, author: n.author, text: n.text, mine: n.userId === user.id, at: n.createdAt })),
              islandId: isAdmin ? e.islandId : null,
              questIds: isAdmin ? e.questIds : [],
            };
          }),
      };
    }),
  };
}

async function change(adminOnly: boolean, fn: (db: Db, now: string, user: User) => string | null): Promise<CodexResult> {
  const user = await requireToolUser();
  if (adminOnly && user.role !== "admin") return { ok: false, error: "Réservé au MJ." };
  const error = await updateDb((db) => fn(db, new Date().toISOString(), user));
  return error ? { ok: false, error } : { ok: true, view: await view(user) };
}

const findEntry = (db: Db, id: string) => (db.codex ?? []).find((e) => e.id === id);
const clip = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export async function getCodexAction(): Promise<CodexView> {
  return view(await requireToolUser());
}

/** Crée (sans `id`, l'entrée naît cachée) ou modifie une entrée. */
export async function saveCodexEntryAction(input: CodexEntryInput): Promise<CodexResult> {
  const name = clip(input?.name, 120);
  if (!name) return { ok: false, error: "Donne un nom à l'entrée." };
  if (!isCodexFamily(input?.family)) return { ok: false, error: "Choisis une famille." };
  const groupId = String(input?.groupId ?? "");
  return change(true, (db, now) => {
    if (!(db.groups ?? []).some((g) => g.id === groupId)) return "Groupe introuvable.";
    const own = (db.codex ?? []).filter((e) => e.groupId === groupId);
    const islandId = input.islandId && (db.islands ?? []).some((i) => i.id === input.islandId && i.groupId === groupId) ? input.islandId : null;
    const fields = {
      family: input.family,
      kind: clip(input.kind, 60),
      name,
      rumor: clip(input.rumor, 1000),
      body: clip(input.body, 8000),
      secret: clip(input.secret, 4000),
      islandId,
      related: (Array.isArray(input.related) ? input.related.map(String) : []).filter((id) => id !== input.id && own.some((e) => e.id === id)),
      questIds: (Array.isArray(input.questIds) ? input.questIds.map(String) : []).filter((id) => (db.quests ?? []).some((q) => q.id === id && q.groupId === groupId)),
    };
    if (input.id) {
      const e = findEntry(db, input.id);
      if (!e || e.groupId !== groupId) return "Entrée introuvable.";
      Object.assign(e, fields, { updatedAt: now });
    } else {
      const e: CodexEntry = { id: randomUUID(), groupId, ...fields, state: "hidden", sessionId: null, learned: [], createdAt: now, updatedAt: now };
      (db.codex ??= []).push(e);
    }
    return null;
  });
}

export async function deleteCodexEntryAction(entryId: string): Promise<CodexResult> {
  return change(true, (db) => {
    db.codex = (db.codex ?? []).filter((e) => e.id !== entryId);
    for (const e of db.codex) e.related = e.related.filter((id) => id !== entryId);
    db.codexNotes = (db.codexNotes ?? []).filter((n) => n.entryId !== entryId);
    return null;
  });
}

/**
 * Dévoile (ou recache) des entrées à une séance : le nouvel état, et ce que le groupe a appris (facultatif).
 * Une entrée qui passe d'un état à un état plus connu est marquée « dévoilée à cette séance ».
 */
export async function revealCodexAction(groupId: string, sessionId: string | null, reveals: CodexReveal[]): Promise<CodexResult> {
  if (!Array.isArray(reveals) || reveals.length === 0) return { ok: false, error: "Rien à dévoiler." };
  return change(true, (db, now) => {
    const session = sessionId ? (db.chronicle ?? []).find((s) => s.id === sessionId && s.groupId === groupId) : null;
    if (sessionId && !session) return "Séance introuvable.";
    const sid = session?.id ?? null;
    const rank: Record<CodexState, number> = { hidden: 0, heard: 1, known: 2 };
    const told: string[] = [];
    for (const r of reveals) {
      const e = findEntry(db, String(r?.entryId));
      if (!e || e.groupId !== groupId || !isCodexState(r.state)) continue;
      const learned = clip(r.learned, 1000);
      if (rank[r.state] > rank[e.state]) {
        e.sessionId = sid;
        told.push(e.name);
      }
      if (r.state === "hidden") e.sessionId = null;
      e.state = r.state;
      if (learned && r.state === "known") e.learned.push({ id: randomUUID(), sessionId: sid, text: learned });
      e.updatedAt = now;
    }
    if (told.length > 0) {
      const text = told.length === 1 ? `Codex : nouvelle entrée, ${told[0]}.` : `Codex : ${told.length} nouvelles entrées (${told.slice(0, 3).join(", ")}${told.length > 3 ? "…" : ""}).`;
      logActivity(db, { groupId, kind: "codex", text, href: "/outils/codex", key: `codex:${sid ?? now}` });
    }
    return null;
  });
}

export async function deleteCodexLearnedAction(entryId: string, learnedId: string): Promise<CodexResult> {
  return change(true, (db, now) => {
    const e = findEntry(db, entryId);
    if (!e) return "Entrée introuvable.";
    e.learned = e.learned.filter((l) => l.id !== learnedId);
    e.updatedAt = now;
    return null;
  });
}

/** Note d'un joueur, signée par son personnage. Seulement sur une entrée que son groupe connaît ou a entendue. */
export async function addCodexNoteAction(entryId: string, text: string): Promise<CodexResult> {
  const body = clip(text, 1500);
  if (!body) return { ok: false, error: "Ta note est vide." };
  return change(false, (db, now, user) => {
    const e = findEntry(db, entryId);
    const member = user.role === "admin" || (e && userGroupIds(user).includes(e.groupId));
    if (!e || !member || (user.role !== "admin" && e.state === "hidden")) return "Entrée introuvable.";
    const author = user.role === "admin" ? "Le MJ" : crewName(db, e.groupId, user.id);
    (db.codexNotes ??= []).push({ id: randomUUID(), entryId: e.id, groupId: e.groupId, userId: user.id, author, text: body, createdAt: now });
    return null;
  });
}

/** Retire une note : son auteur ou le MJ. */
export async function deleteCodexNoteAction(noteId: string): Promise<CodexResult> {
  return change(false, (db, _now, user) => {
    const n = (db.codexNotes ?? []).find((x) => x.id === noteId);
    if (!n) return "Note introuvable.";
    if (user.role !== "admin" && n.userId !== user.id) return "Tu ne peux retirer que tes notes.";
    db.codexNotes = (db.codexNotes ?? []).filter((x) => x.id !== noteId);
    return null;
  });
}
