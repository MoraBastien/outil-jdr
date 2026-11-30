"use server";
// Actions serveur de la chronique : une frise des séances par groupe. Le MJ écrit, les membres lisent.

import { requireUser, canUseTool } from "@/lib/auth";
import { getArcs, getCharacters, getChronicle, getCodex, getGraves, getGroups, getIslands, getPolls, getQuests, getUsers, randomUUID, updateDb, type ArcStatus, type ChronicleMoment, type CodexFamily, type CodexState, type Db, type User } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { groupHasTool, visibleGroups } from "@/lib/groups";
import { tableToday } from "@/tools/planning/summary";
import type { CharacterState } from "@/tools/character/types";
import type { QuestSummaryData } from "@/tools/quests/QuestSummary";
import { detectedEvents, type DetectedEvent } from "./events";
import { CHRONICLE_TOOL_ID, MAX_MOMENTS, isMomentKind } from "./meta";
import { looksLike, normName, parseLinks, type QuestEvent, type SummaryLink } from "./links";
import { CODEX_FAMILIES, isCodexFamily, isCodexState } from "@/tools/codex/meta";

export type MomentView = ChronicleMoment & { mine: boolean };
export type SessionView = {
  id: string;
  number: number;
  date: string;
  title: string;
  summary: string;
  draft: boolean;
  /** Île de l'escale (outil « Carte »). */
  island: { id: string; name: string; color: string } | null;
  /** Arc narratif de la séance (null : hors arc). */
  arcId: string | null;
  moments: MomentView[];
  /** Quêtes lancées ou terminées à cette séance (outil « Quêtes »). `hidden` : cachée des joueurs (MJ seulement). */
  quests: { id: string; title: string; event: "start" | "done" | "failed"; hidden: boolean }[];
};
/** Arc narratif. Les arcs préparés (« planned ») ne sont envoyés qu'au MJ. */
export type ArcView = { id: string; number: number; title: string; pitch: string; summary: string; status: ArcStatus };
export type ChronicleGroup = {
  id: string;
  name: string;
  /** Les plus récentes d'abord. */
  sessions: SessionView[];
  /** Dans l'ordre de création. */
  arcs: ArcView[];
  /** MJ : personnages du groupe (vivants et morts), pour les associer aux moments. */
  characters: { id: string; name: string; owner: string; dead: boolean }[];
  /** Résumés des quêtes présentes dans la frise (ouverts d'un clic). */
  questSummaries: QuestSummaryData[];
  /** MJ : montées de niveau et morts pas encore racontées. */
  pending: DetectedEvent[];
  /** MJ : date proposée pour une nouvelle séance (dernière session confirmée du planning). */
  suggestedDate: string;
  /** MJ : îles de la carte du groupe, pour rattacher une séance à son escale. */
  islands: { id: string; name: string }[];
  /** MJ : île où mouille le Navire (proposée pour une nouvelle séance). */
  harborId: string | null;
  /** Entrées du Codex que les liens du résumé peuvent ouvrir (vide si le Codex est coupé pour ce groupe). */
  codexLinks: CodexLinkTarget[];
};
export type ChronicleView = { isAdmin: boolean; groups: ChronicleGroup[] };

/** Entrée du Codex vers laquelle un lien [[…]] du résumé peut pointer (cachées : MJ seulement). */
export type CodexLinkTarget = { id: string; name: string };

/** Récapitulatif d'un lien du résumé, préparé avant la publication. */
export type LinkProposal = SummaryLink & {
  key: string;
  /** Codex : l'entrée de même nom, et si elle a déjà appris quelque chose à cette séance. */
  entry: { id: string; name: string; family: CodexFamily; state: CodexState; linkedHere: boolean } | null;
  /** Codex : entrées au nom proche (« Halvar » / « Maître Halvar »). */
  similar: { id: string; name: string; family: CodexFamily; state: CodexState }[];
  /** Codex, nouvelle entrée : famille devinée d'après le nom, et l'île de même nom. */
  guess: { family: CodexFamily; islandId: string | null };
  /** Quête : celle de même titre (ou de titre proche), et si cette séance l'a déjà lancée ou close. */
  quest: { id: string; title: string; status: "todo" | "open" | "done" | "failed"; visible: boolean; linkedHere: boolean } | null;
  similarQuests: { id: string; title: string }[];
};

/** Choix du MJ pour un lien, appliqué à la publication. */
export type LinkDecision =
  | { raw: string; label: string; kind: "codex"; action: "skip" }
  | { raw: string; label: string; kind: "codex"; action: "link"; entryId: string; state: CodexState; learned: string }
  | { raw: string; label: string; kind: "codex"; action: "create"; name: string; family: CodexFamily; state: CodexState; learned: string; islandId: string | null }
  | { raw: string; label: string; kind: "quest"; action: "skip" }
  | { raw: string; label: string; kind: "quest"; action: "link"; questId: string; event: QuestEvent }
  | { raw: string; label: string; kind: "quest"; action: "create"; title: string; event: QuestEvent; giver: string; description: string };
export type ChronicleResult = { ok: true; view: ChronicleView } | { ok: false; error: string };

export type SessionInput = {
  id?: string | null;
  groupId: string;
  date: string;
  title: string;
  summary: string;
  draft: boolean;
  islandId?: string | null;
  /** Absent pour une nouvelle séance : l'arc en cours. */
  arcId?: string | null;
  moments: { kind: string; text: string; characterIds: string[]; source?: string }[];
  /** Choix du récapitulatif des liens [[…]] (à la publication). */
  links?: LinkDecision[];
};

export type ArcInput = { id?: string | null; groupId: string; title: string; pitch: string; summary: string; status: ArcStatus };
const ARC_STATUSES: readonly ArcStatus[] = ["planned", "open", "closed"];

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

async function requireToolUser(): Promise<User> {
  const user = await requireUser();
  if (!canUseTool(user, CHRONICLE_TOOL_ID)) throw new Error("Accès refusé à cet outil.");
  return user;
}

async function view(user: User): Promise<ChronicleView> {
  const [allGroups, sessions, chars, graves, users, polls, quests, islands, allArcs, codex] = await Promise.all([
    getGroups(),
    getChronicle(),
    getCharacters(),
    getGraves(),
    getUsers(),
    getPolls(),
    getQuests(),
    getIslands(),
    getArcs(),
    getCodex(),
  ]);
  const isAdmin = user.role === "admin";
  const today = tableToday();
  const mineIds = new Set(chars.filter((c) => c.ownerId === user.id).map((c) => c.id));

  return {
    isAdmin,
    groups: visibleGroups(user, allGroups).map((g) => {
      const arcs = allArcs.filter((a) => a.groupId === g.id && (isAdmin || a.status !== "planned")).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const arcIds = new Set(arcs.map((a) => a.id));
      // Numérotation dans l'ordre chronologique (les brouillons comptent : le MJ les voit à leur place).
      const ordered = sessions
        .filter((s) => s.groupId === g.id && (isAdmin || !s.draft))
        .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
      const list: SessionView[] = ordered
        .map((s, i) => ({
          id: s.id,
          number: i + 1,
          date: s.date,
          title: s.title,
          summary: s.summary,
          draft: s.draft,
          island: (() => {
            const i = islands.find((x) => x.id === s.islandId && (isAdmin || x.status !== "hidden"));
            return i ? { id: i.id, name: i.name, color: i.color } : null;
          })(),
          arcId: s.arcId && arcIds.has(s.arcId) ? s.arcId : null,
          moments: s.moments.map((m) => ({ ...m, mine: m.characters.some((c) => mineIds.has(c.id)) })),
          quests: quests
            .filter((q) => q.groupId === g.id && (isAdmin || q.visible) && q.status !== "todo")
            .flatMap((q) => [
              ...(q.startSessionId === s.id ? [{ id: q.id, title: q.title, event: "start" as const, hidden: !q.visible }] : []),
              ...(q.endSessionId === s.id && (q.status === "done" || q.status === "failed")
                ? [{ id: q.id, title: q.title, event: q.status, hidden: !q.visible }]
                : []),
            ]),
        }))
        .reverse();

      const confirmed = polls
        .filter((p) => p.groupId === g.id && p.status === "confirmed")
        .map((p) => p.slots.find((s) => s.id === p.confirmedSlotId)?.date)
        .filter((d): d is string => Boolean(d && d <= today))
        .sort();
      return {
        id: g.id,
        name: g.name,
        sessions: list,
        arcs: arcs.map((a, i) => ({ id: a.id, number: i + 1, title: a.title, pitch: a.pitch, summary: a.summary, status: a.status })),
        questSummaries: quests
          .filter((q) => q.groupId === g.id && (isAdmin || q.visible) && q.status !== "todo")
          .map((q) => {
            const ref = (id: string | null) => {
              const i = ordered.findIndex((s) => s.id === id);
              return i >= 0 ? { number: i + 1, title: ordered[i].title } : null;
            };
            return {
              id: q.id,
              title: q.title,
              description: q.description,
              giver: q.giver,
              reward: q.reward,
              status: q.status,
              visible: q.visible,
              start: ref(q.startSessionId),
              end: q.status === "done" || q.status === "failed" ? ref(q.endSessionId) : null,
              characters: q.characters.map((c) => c.name),
            };
          }),
        characters: isAdmin
          ? chars
              .filter((c) => c.groupId === g.id)
              .map((c) => ({ id: c.id, name: (c.state as CharacterState).name, owner: users.find((u) => u.id === c.ownerId)?.name ?? "?", dead: Boolean(c.deadAt) }))
              .sort((a, b) => Number(a.dead) - Number(b.dead) || a.name.localeCompare(b.name, "fr"))
          : [],
        pending: isAdmin ? detectedEvents(g.id, chars, graves, sessions) : [],
        suggestedDate: confirmed.at(-1) ?? today,
        islands: isAdmin ? islands.filter((i) => i.groupId === g.id).map((i) => ({ id: i.id, name: i.name })) : [],
        harborId: isAdmin ? (g.harborIslandId ?? null) : null,
        codexLinks:
          isAdmin || (canUseTool(user, "codex") && groupHasTool(g, "codex"))
            ? codex.filter((e) => e.groupId === g.id && (isAdmin || e.state !== "hidden")).map((e) => ({ id: e.id, name: e.name }))
            : [],
      };
    }),
  };
}

async function adminChange(fn: (db: Parameters<Parameters<typeof updateDb>[0]>[0]) => string | null): Promise<ChronicleResult> {
  const user = await requireToolUser();
  if (user.role !== "admin") return { ok: false, error: "Réservé au MJ." };
  const error = await updateDb(fn);
  return error ? { ok: false, error } : { ok: true, view: await view(user) };
}

export async function getChronicleAction(): Promise<ChronicleView> {
  return view(await requireToolUser());
}

/** Crée (sans `id`) ou modifie une séance. */
export async function saveSessionAction(input: SessionInput): Promise<ChronicleResult> {
  const groupId = String(input?.groupId ?? "");
  const date = String(input?.date ?? "").trim();
  const title = String(input?.title ?? "").trim().slice(0, 120);
  const summary = String(input?.summary ?? "").trim().slice(0, 8000);
  const raw = Array.isArray(input?.moments) ? input.moments : [];
  if (!DATE.test(date)) return { ok: false, error: "Indique la date de la séance." };
  if (!title) return { ok: false, error: "Donne un titre à la séance." };
  if (raw.length > MAX_MOMENTS) return { ok: false, error: `${MAX_MOMENTS} moments maximum par séance.` };

  return adminChange((db) => {
    if (!(db.groups ?? []).some((g) => g.id === groupId)) return "Groupe introuvable.";
    const groupChars = (db.characters ?? []).filter((c) => c.groupId === groupId);
    const moments: ChronicleMoment[] = [];
    for (const m of raw) {
      const text = String(m?.text ?? "").trim().slice(0, 300);
      if (!text) continue; // ligne laissée vide : ignorée
      const ids = Array.isArray(m?.characterIds) ? m.characterIds.map(String) : [];
      const kind = isMomentKind(String(m?.kind)) ? String(m.kind) : "other";
      moments.push({
        id: randomUUID(),
        kind,
        text,
        characters: groupChars.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, name: (c.state as CharacterState).name })),
        ...(m?.source ? { source: String(m.source).slice(0, 120) } : {}),
      });
    }
    const now = new Date().toISOString();
    const list = (db.chronicle ??= []);
    const islandId = input.islandId && (db.islands ?? []).some((i) => i.id === input.islandId && i.groupId === groupId) ? String(input.islandId) : null;
    const draft = Boolean(input.draft);
    // Arc : celui demandé s'il est lancé (en cours ou terminé) ; pour une nouvelle séance sans choix, l'arc en cours.
    const groupArcs = (db.arcs ?? []).filter((a) => a.groupId === groupId && a.status !== "planned");
    const arcId =
      input.arcId === undefined && !input.id
        ? (groupArcs.find((a) => a.status === "open")?.id ?? null)
        : (groupArcs.find((a) => a.id === input.arcId)?.id ?? null);
    let id = input.id ? String(input.id) : "";
    let published = !draft;
    if (input.id) {
      const s = list.find((x) => x.id === input.id);
      if (!s) return "Séance introuvable.";
      published = s.draft && !draft; // brouillon qu'on publie maintenant
      Object.assign(s, { groupId, date, title, summary, moments, draft, islandId, arcId, updatedAt: now });
    } else {
      id = randomUUID();
      list.push({ id, groupId, date, title, summary, moments, draft, islandId, arcId, createdAt: now, updatedAt: now });
    }
    // Récapitulatif des liens [[…]] : entrées du Codex et quêtes créées, complétées ou closes à cette séance.
    if (!draft && Array.isArray(input.links) && input.links.length) {
      const s = list.find((x) => x.id === id)!;
      s.summary = applyLinks(db, groupId, id, s.summary, input.links, now);
    }
    // Une escale racontée : l'île devient « visitée ».
    const island = islandId ? (db.islands ?? []).find((i) => i.id === islandId) : undefined;
    if (island && !draft && island.status !== "visited") island.status = "visited";
    if (published) logActivity(db, { groupId, kind: "chronicle", text: `Le journal de bord est publié : « ${title} »${island ? `, à ${island.name}` : ""}.`, href: "/outils/chronique", key: `chronicle:${id}` });
    return null;
  });
}

const PERSON = /^(capitaine|ma[iî]tre(sse)?|fr[eè]re|s[oœ]eur|dame|sire|seigneur|roi|reine|prince(sse)?|p[eè]re|m[eè]re|le vieux|la vieille|lady|lord|docteur|baron(ne)?|comte(sse)?|duc|duchesse)\b/i;
const FACTION = /^(la |les |l')?(guilde|ordre|confr[ée]rie|cercle|compagnie|pavillons?|clan|culte|[ée]glise|conseil|garde|flotte|ligue|maison|famille|bande)\b/i;
const PLACE = /^(l'|le |la |les )?([îi]le|[îi]les|port|cap|mont|for[eê]t|r[ée]cif|baie|village|cit[ée]|temple|tour|phare|grotte|crypte|marais|anse|fort|ch[aâ]teau|taverne|auberge|march[ée]|ruines?|lac|rivi[eè]re|col|plaine|pic|d[ée]troit|archipel)\b/i;
function guessFamily(name: string): CodexFamily {
  if (PERSON.test(name)) return "personnages";
  if (FACTION.test(name)) return "factions";
  if (PLACE.test(name)) return "lieux";
  if (/^les\s+\S+s\b/i.test(name)) return "peuples";
  return "personnages";
}

/** Prépare le récapitulatif des liens [[…]] d'un résumé, avant publication (MJ). */
export async function previewLinksAction(groupId: string, sessionId: string | null, summary: string): Promise<LinkProposal[]> {
  const user = await requireToolUser();
  if (user.role !== "admin") return [];
  const [codex, quests, islands] = await Promise.all([getCodex(), getQuests(), getIslands()]);
  const entries = codex.filter((e) => e.groupId === groupId);
  const groupQuests = quests.filter((q) => q.groupId === groupId);
  const groupIslands = islands.filter((i) => i.groupId === groupId);
  return parseLinks(String(summary ?? "").slice(0, 8000)).map((l) => {
    const key = `${l.kind}:${normName(l.target)}:${l.event ?? ""}`;
    const exact = l.kind === "codex" ? entries.find((e) => normName(e.name) === normName(l.target)) : undefined;
    const isle = groupIslands.find((i) => normName(i.name) === normName(l.target));
    const q = l.kind === "quest" ? (groupQuests.find((x) => normName(x.title) === normName(l.target)) ?? null) : null;
    return {
      ...l,
      key,
      entry: exact
        ? { id: exact.id, name: exact.name, family: exact.family, state: exact.state, linkedHere: Boolean(sessionId) && (exact.learned.some((x) => x.sessionId === sessionId) || exact.sessionId === sessionId) }
        : null,
      similar: l.kind === "codex" && !exact ? entries.filter((e) => looksLike(e.name, l.target)).slice(0, 3).map((e) => ({ id: e.id, name: e.name, family: e.family, state: e.state })) : [],
      guess: { family: isle ? "lieux" : guessFamily(l.target), islandId: isle?.id ?? null },
      quest: q
        ? {
            id: q.id,
            title: q.title,
            status: q.status,
            visible: q.visible,
            linkedHere: Boolean(sessionId) && (l.event === "start" ? q.startSessionId === sessionId && q.status !== "todo" : q.endSessionId === sessionId && q.status === l.event),
          }
        : null,
      similarQuests: l.kind === "quest" && !q ? groupQuests.filter((x) => looksLike(x.title, l.target)).slice(0, 3).map((x) => ({ id: x.id, title: x.title })) : [],
    };
  });
}

const RANK: Record<CodexState, number> = { hidden: 0, heard: 1, known: 2 };
const clip = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);

/** Applique les choix du récapitulatif ; renvoie le résumé, liens réécrits vers le nom exact (« [[Maître Halvar|Halvar]] »). */
function applyLinks(db: Db, groupId: string, sessionId: string, summary: string, links: LinkDecision[], now: string): string {
  const told: string[] = [];
  let text = summary;
  const rewrite = (raw: string, target: string, label: string, prefix = "") => {
    if (!raw || !text.includes(raw)) return;
    const shown = clip(label, 160) || target;
    const link = normName(shown) === normName(target) && shown === target ? `[[${prefix}${target}]]` : `[[${prefix}${target}|${shown}]]`;
    text = text.split(raw).join(link);
  };
  for (const d of links.slice(0, 60)) {
    if (!d || d.action === "skip") continue;
    if (d.kind === "codex") {
      const entries = (db.codex ??= []);
      const state: CodexState = isCodexState(d.state) ? d.state : "known";
      const learned = clip(d.learned, 1000);
      if (d.action === "link") {
        const e = entries.find((x) => x.id === d.entryId && x.groupId === groupId);
        if (!e) continue;
        if (RANK[state] > RANK[e.state]) {
          e.state = state;
          e.sessionId = sessionId;
          told.push(e.name);
        }
        if (learned && e.state === "known" && !e.learned.some((x) => x.sessionId === sessionId && x.text === learned)) e.learned.push({ id: randomUUID(), sessionId, text: learned });
        e.updatedAt = now;
        rewrite(d.raw, e.name, d.label);
      } else if (d.action === "create") {
        const name = clip(d.name, 120);
        if (!name) continue;
        const family: CodexFamily = isCodexFamily(d.family) ? d.family : "personnages";
        const existing = entries.find((x) => x.groupId === groupId && normName(x.name) === normName(name));
        if (existing) {
          rewrite(d.raw, existing.name, d.label);
          continue;
        }
        const islandId = d.islandId && (db.islands ?? []).some((i) => i.id === d.islandId && i.groupId === groupId) ? d.islandId : null;
        entries.push({
          id: randomUUID(),
          groupId,
          family,
          kind: CODEX_FAMILIES.find((f) => f.id === family)?.kind ?? "",
          name,
          rumor: "",
          body: "",
          secret: "",
          state,
          sessionId: state === "hidden" ? null : sessionId,
          learned: learned && state === "known" ? [{ id: randomUUID(), sessionId, text: learned }] : [],
          islandId,
          related: [],
          questIds: [],
          createdAt: now,
          updatedAt: now,
        });
        if (state !== "hidden") told.push(name);
        rewrite(d.raw, name, d.label);
      }
    } else {
      const quests = (db.quests ??= []);
      const event: QuestEvent = d.event === "done" || d.event === "failed" ? d.event : "start";
      const prefix = event === "start" ? "quête: " : event === "done" ? "quête finie: " : "quête échouée: ";
      let q = d.action === "link" ? quests.find((x) => x.id === d.questId && x.groupId === groupId) : undefined;
      if (d.action === "create") {
        const title = clip(d.title, 120);
        if (!title) continue;
        q = quests.find((x) => x.groupId === groupId && normName(x.title) === normName(title));
        if (!q) {
          q = { id: randomUUID(), groupId, title, description: clip(d.description, 2000), giver: clip(d.giver, 120), reward: "", visible: true, status: "todo", startSessionId: null, endSessionId: null, characters: [], createdAt: now, updatedAt: now };
          quests.push(q);
        }
      }
      if (!q) continue;
      const was = q.status;
      if (event === "start") {
        if (q.status === "todo") {
          q.status = "open";
          q.visible = true;
          q.startSessionId = sessionId;
        }
      } else {
        q.status = event;
        q.endSessionId = sessionId;
        if (!q.startSessionId) q.startSessionId = sessionId;
      }
      q.updatedAt = now;
      if (q.status !== was && q.visible) {
        const line = q.status === "open" ? `Nouvelle quête : ${q.title}.` : q.status === "done" ? `Quête accomplie : ${q.title} !` : `Quête échouée : ${q.title}.`;
        logActivity(db, { groupId, kind: "quest", text: line, href: `/outils/quetes?quete=${q.id}`, key: `quest:${q.id}` });
      }
      rewrite(d.raw, q.title, d.label, prefix);
    }
  }
  if (told.length > 0) {
    const line = told.length === 1 ? `Codex : nouvelle entrée, ${told[0]}.` : `Codex : ${told.length} nouvelles entrées (${told.slice(0, 3).join(", ")}${told.length > 3 ? "…" : ""}).`;
    logActivity(db, { groupId, kind: "codex", text: line, href: "/outils/codex", key: `codex:${sessionId}` });
  }
  return text.slice(0, 8000);
}

export async function deleteSessionAction(id: string): Promise<ChronicleResult> {
  return adminChange((db) => {
    db.chronicle = (db.chronicle ?? []).filter((s) => s.id !== id);
    // Les quêtes rattachées à cette séance restent, mais hors frise.
    for (const q of db.quests ?? []) {
      if (q.startSessionId === id) q.startSessionId = null;
      if (q.endSessionId === id) q.endSessionId = null;
    }
    return null;
  });
}


/** Crée (sans `id`) ou modifie un arc : titre, accroche, résumé et état. Un seul arc en cours par groupe. */
export async function saveArcAction(input: ArcInput): Promise<ChronicleResult> {
  const groupId = String(input?.groupId ?? "");
  const title = String(input?.title ?? "").trim().slice(0, 120);
  const pitch = String(input?.pitch ?? "").trim().slice(0, 600);
  const summary = String(input?.summary ?? "").trim().slice(0, 8000);
  const status = ARC_STATUSES.includes(input?.status) ? input.status : "planned";
  if (!title) return { ok: false, error: "Donne un titre à l'arc." };

  return adminChange((db) => {
    if (!(db.groups ?? []).some((g) => g.id === groupId)) return "Groupe introuvable.";
    const list = (db.arcs ??= []);
    const arc = input.id ? list.find((a) => a.id === input.id && a.groupId === groupId) : undefined;
    if (input.id && !arc) return "Arc introuvable.";
    if (status === "open" && list.some((a) => a.groupId === groupId && a.status === "open" && a.id !== arc?.id))
      return "Un arc est déjà en cours : clos-le avant d'en lancer un autre.";
    if (arc && status === "planned" && (db.chronicle ?? []).some((s) => s.arcId === arc.id))
      return "Cet arc a déjà des séances : il ne peut plus redevenir caché.";

    const now = new Date().toISOString();
    const before = arc?.status;
    let id = arc?.id ?? "";
    if (arc) Object.assign(arc, { title, pitch, summary, status, updatedAt: now });
    else {
      id = randomUUID();
      list.push({ id, groupId, title, pitch, summary, status, createdAt: now, updatedAt: now });
    }
    if (status !== before && status === "open")
      logActivity(db, { groupId, kind: "chronicle", text: `Un nouvel arc commence : « ${title} ».`, href: "/outils/chronique", key: `arc-open:${id}` });
    if (status !== before && status === "closed")
      logActivity(db, { groupId, kind: "chronicle", text: `L'arc « ${title} » s'achève.`, href: "/outils/chronique", key: `arc-close:${id}` });
    return null;
  });
}

/** Supprime un arc : ses séances restent dans la chronique, hors arc. */
export async function deleteArcAction(id: string): Promise<ChronicleResult> {
  return adminChange((db) => {
    db.arcs = (db.arcs ?? []).filter((a) => a.id !== id);
    for (const s of db.chronicle ?? []) if (s.arcId === id) s.arcId = null;
    return null;
  });
}
