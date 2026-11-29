// Jeu de données d’exemple complet pour « Le Navire » : 2 groupes, 6 joueurs, 7 personnages, chronique,
// quêtes, codex, carte, marché, équipage, planning et activité.
//
// Lancement (depuis la racine du projet) :
//   npx tsx scripts/seed-demo.ts
//
// LOCAL UNIQUEMENT : écrit dans data/db.json et refuse de tourner si une base Redis (Vercel) est configurée.
// ATTENTION : remplace toutes les données, sauf le compte MJ. Une copie de l’ancienne base est gardée dans
// data/db.json.bak. Codes joueurs : GOELAND-CAM, GOELAND-HUG, GOELAND-LEA, GOELAND-MAX, BANCALE-INE, BANCALE-NAT.
import fs from "node:fs";
import { randomUUID as uid } from "node:crypto";
import * as R from "../src/tools/character/rules";
import { getClass } from "../src/tools/character/data/classes";
import { getBackground, getSpecies } from "../src/tools/character/data/origins";
import { getFeat } from "../src/tools/character/data/feats";

if (process.env.KV_REDIS_URL || process.env.REDIS_URL || process.env.VERCEL) {
  throw new Error("Une base Redis (production) est configurée : ce script est réservé à la base locale data/db.json.");
}
const file = process.argv[2] ?? "data/db.json";
if (!fs.existsSync(file)) throw new Error("data/db.json introuvable : lance le site une fois et crée le compte MJ d’abord.");
fs.copyFileSync(file, file + ".bak");
const old = JSON.parse(fs.readFileSync(file, "utf8"));
const admin = old.users.find((u: any) => u.role === "admin");
if (!admin) throw new Error("pas de MJ");

const at = (d: string, t = "20:00") => new Date(`${d}T${t}:00+01:00`).toISOString();

/* ------------------------------------------------------------------ joueurs */
const P = {
  camille: { id: uid(), name: "Camille", code: "GOELAND-CAM" },
  hugo: { id: uid(), name: "Hugo", code: "GOELAND-HUG" },
  lea: { id: uid(), name: "Léa", code: "GOELAND-LEA" },
  maxime: { id: uid(), name: "Maxime", code: "GOELAND-MAX" },
  ines: { id: uid(), name: "Inès", code: "BANCALE-INE" },
  nathan: { id: uid(), name: "Nathan", code: "BANCALE-NAT" },
};
const GA = uid(), GB = uid();
const user = (p: { id: string; name: string; code: string }, groups: string[], weekly?: any) => ({
  id: p.id, name: p.name, code: p.code, role: "player", kind: "player", tools: ["des"], groupIds: groups,
  ...(weekly ? { weekly } : {}), profile: { fields: [], notes: "" },
});
const users = [
  admin,
  user(P.camille, [GA], [null, null, null, null, null, "yes", "maybe"]),
  user(P.hugo, [GA, GB], [null, null, null, null, "yes", "yes", "no"]),
  user(P.lea, [GA]),
  user(P.maxime, [GA], [null, null, null, null, null, "maybe", "yes"]),
  user(P.ines, [GB]),
  user(P.nathan, [GB]),
];

/* ------------------------------------------------------------------ fiches */
type Spec = {
  name: string; classId: string; speciesId: string; backgroundId: string; speciesOptions?: Record<string, string>;
  scores: number[]; // FOR DEX CON INT SAG CHA (jets 4d6)
  bonus: Record<string, number>; prefer?: Record<string, string[]>; levels: { date: string; prefer?: Record<string, string[]> }[];
  created: string; identity: any; notes?: string; coins: any; hpLost?: number; slotsUsed?: number[]; cantrips?: string; spells?: string; extraEquipment?: string; inspiration?: boolean;
};
const ABI = ["str", "dex", "con", "int", "wis", "cha"] as const;

function pickFor(s: any, choice: any, prefer: Record<string, string[]> = {}): string[] {
  if (choice.kind === "asi") return prefer.asi ?? ["asi", "con", "con"];
  const avail = R.availableValues(s, choice).map((o: any) => o.id);
  const count = choice.kind === "subclass" ? 1 : choice.count;
  const want = (prefer[choice.key] ?? []).filter((v) => avail.includes(v));
  for (const v of avail) if (want.length < count && !want.includes(v)) want.push(v);
  return want.slice(0, count);
}
function simulate(s: any, choice: any, vals: string[]) {
  if (choice.kind === "skills") s.skills.push(...vals);
  else if (choice.kind === "expertise") s.expertise.push(...vals);
  else if (choice.kind === "options") s.classChoices[choice.key] = vals;
}

function makeCharacter(spec: Spec) {
  const cls = getClass(spec.classId)!, bg = getBackground(spec.backgroundId)!, sp = getSpecies(spec.speciesId)!;
  const sim = R.emptyState();
  sim.skills.push(...bg.skills);
  const answers: Record<string, string[]> = {};
  for (const c of R.creationClassChoices(cls)) { const v = pickFor(sim, c, spec.prefer); answers[c.key] = v; simulate(sim, c, v); }
  if (sp.skillChoice) { const c = { kind: "skills", key: R.SPECIES_SKILL_KEY, ...sp.skillChoice }; const v = pickFor(sim, c, spec.prefer); answers[c.key] = v; simulate(sim, c, v); }
  if (getFeat(bg.feat)?.skills) { const c = { kind: "skills", key: "skilled", label: "Doué", count: 3, from: "any" }; const v = pickFor(sim, { ...c, key: R.BG_SKILLED_KEY }, spec.prefer); answers[R.BG_SKILLED_KEY] = v; simulate(sim, c, v); }
  if (sp.originFeat) answers[R.ORIGIN_FEAT_KEY] = spec.prefer?.[R.ORIGIN_FEAT_KEY] ?? ["tough"];
  const speciesOptions: Record<string, string> = { ...(spec.speciesOptions ?? {}) };
  for (const o of sp.options ?? []) speciesOptions[o.key] ??= o.options[0].id;
  const base: any = {}; ABI.forEach((a, i) => (base[a] = spec.scores[i]));
  let s = R.buildCharacter({
    name: spec.name, classId: cls.id, speciesId: sp.id, backgroundId: bg.id, speciesOptions, scoreMethod: "roll",
    baseScores: base, backgroundBonus: spec.bonus, answers, identity: spec.identity, notes: spec.notes ?? "",
  });
  s.scoreRolls = 1;
  s.history[0].at = at(spec.created, "18:00");
  const snapshots = [{ level: 1, at: s.history[0].at, state: structuredClone(s) }];
  for (const lv of spec.levels) {
    const next = R.nextLevelFeatures(s);
    const ans: Record<string, string[]> = {};
    for (const c of next.choices) ans[c.key] = pickFor(s, c, lv.prefer);
    s = R.applyLevelUp(s, ans, cls.hitDie / 2 + 1).state;
    s.history[s.history.length - 1].at = at(lv.date, "23:30");
    snapshots.push({ level: s.level, at: at(lv.date, "23:30"), state: structuredClone(s) });
  }
  const d = R.derive(s);
  s.coins = { pp: 0, pe: 0, pa: 0, pc: 0, ...spec.coins };
  s.play.hp = Math.max(1, d.hpMax - (spec.hpLost ?? 0));
  if (spec.slotsUsed && d.spell) s.play.slotsUsed = d.spell.slots.map((n: number, i: number) => Math.min(n, spec.slotsUsed![i] ?? 0));
  s.play.inspiration = Boolean(spec.inspiration);
  if (spec.cantrips) s.cantrips = spec.cantrips;
  if (spec.spells) s.spells = spec.spells;
  if (spec.extraEquipment) s.equipment += `\n${spec.extraEquipment}`;
  return { state: s, snapshots };
}

// Séances du groupe A (vendredis, toutes les deux semaines).
const SA = ["2026-09-11", "2026-09-25", "2026-10-09", "2026-10-23", "2026-11-06", "2026-11-20"];
const SB = ["2026-11-12", "2026-11-26"];

const isolde = makeCharacter({
  name: "Isolde Brisecôte", classId: "fighter", speciesId: "human", backgroundId: "sailor", scores: [15, 13, 14, 10, 12, 9],
  bonus: { str: 2, wis: 1 }, prefer: { "class-skills": ["athletics", "intimidation"], [R.SPECIES_SKILL_KEY]: ["survival"], [R.ORIGIN_FEAT_KEY]: ["tough"] },
  created: "2026-09-04", levels: [{ date: SA[2] }, { date: SA[4], prefer: { subclass: ["battle-master"] } }],
  identity: { alignment: "Neutre bonne", appearance: "Grande, épaules de docker, une natte rousse attachée par un vieux bout de filin. Tatouage d'ancre sur l'avant-bras.", personality: "Parle fort, rit plus fort encore. Ne laisse personne derrière.", backstory: "Ancienne maîtresse d'équipage d'un baleinier coulé par une tempête. Seule survivante, elle cherche un navire qui ne coulera pas.", ideals: "L'équipage avant tout.", bonds: "Le collier de dents de son ancien capitaine.", flaws: "Ne recule jamais, même quand il le faudrait." },
  coins: { po: 37, pa: 6 }, hpLost: 9, inspiration: true, extraEquipment: "Corde de chanvre (15 m), 5 rations de voyage",
});
const fenwick = makeCharacter({
  name: "Fenwick Tallow", classId: "rogue", speciesId: "halfling", backgroundId: "criminal", scores: [8, 16, 13, 12, 11, 14],
  bonus: { dex: 2, int: 1 }, prefer: { "class-skills": ["deception", "perception", "investigation", "acrobatics"] },
  created: "2026-09-04", levels: [{ date: SA[2] }, { date: SA[4], prefer: { subclass: ["thief"] } }],
  identity: { alignment: "Chaotique neutre", appearance: "Petit, moustache cirée, manteau trop grand aux poches innombrables.", personality: "Charmeur, menteur par réflexe, loyal par accident.", backstory: "Pickpocket des quais de Port-Salant. Il s'est engagé sur le Goéland pour échapper à une dette envers les Pavillons Gris.", ideals: "Tout se négocie.", bonds: "Sa sœur Pim, restée à Port-Salant.", flaws: "Ne résiste pas à une serrure." },
  coins: { po: 112, pa: 14, pc: 30 }, hpLost: 3, extraEquipment: "Potion de soins ×2, Outils de voleur de qualité",
});
const nyssa = makeCharacter({
  name: "Nyssa Ombrevague", classId: "wizard", speciesId: "elf", backgroundId: "sage", speciesOptions: { lineage: "high" }, scores: [8, 14, 13, 16, 12, 10],
  bonus: { int: 2, con: 1 }, created: "2026-09-04", levels: [{ date: SA[2] }, { date: SA[4] }],
  identity: { alignment: "Loyale neutre", appearance: "Elfe pâle aux cheveux d'argent coupés court. Lunettes cerclées de cuivre, toujours de l'encre sur les doigts.", personality: "Curieuse, précise, un peu hautaine avec ceux qui ne lisent pas.", backstory: "Archiviste de la Guilde des Cartographes, envoyée pour vérifier les relevés des Brisants.", ideals: "Le savoir doit être noté, sinon il meurt.", bonds: "Son grimoire, recopié de la main de sa mère.", flaws: "Préfère avoir raison qu'être aimée." },
  coins: { po: 64, pa: 3 }, slotsUsed: [2, 0], cantrips: "Trait de feu, Main de mage, Lumière", spells: "Bouclier, Projectile magique, Détection de la magie, Déguisement, Toile d'araignée, Foulée brumeuse",
});
const borin = makeCharacter({
  name: "Borin Cœur-de-Houle", classId: "cleric", speciesId: "dwarf", backgroundId: "acolyte", scores: [14, 10, 15, 9, 16, 11],
  bonus: { wis: 2, cha: 1 }, created: "2026-09-04", levels: [{ date: SA[2] }],
  identity: { alignment: "Loyal bon", appearance: "Nain trapu, barbe tressée de coquillages.", personality: "Bourru, généreux, chante faux.", backstory: "Prêtre du dieu des marées, il bénissait les filets à Port-Salant." },
  coins: { po: 18 }, hpLost: 17,
});
const kaelith = makeCharacter({
  name: "Kaelith Sangdecuivre", classId: "paladin", speciesId: "dragonborn", backgroundId: "soldier", speciesOptions: { ancestry: "copper" }, scores: [16, 10, 14, 8, 11, 14],
  bonus: { str: 2, con: 1 }, created: "2026-11-06", levels: [{ date: SA[5] }],
  identity: { alignment: "Loyale bonne", appearance: "Drakéide aux écailles cuivrées, une cicatrice qui lui ferme l'œil gauche.", personality: "Calme, solennelle, tient parole.", backstory: "Garde du temple de Vergemousse. Elle a vu Borin tomber en protégeant des enfants malades et a juré de finir ce qu'il avait commencé.", ideals: "Une promesse vaut une vie.", bonds: "Le marteau de Borin, qu'elle porte à la ceinture.", flaws: "Ne sait pas mentir, même quand il le faut." },
  coins: { po: 22 }, hpLost: 4,
});
const saoirse = makeCharacter({
  name: "Saoirse Fumebleue", classId: "warlock", speciesId: "tiefling", backgroundId: "charlatan", scores: [9, 13, 14, 12, 10, 16],
  bonus: { cha: 2, con: 1 }, prefer: { "bg-skilled": ["arcana", "insight", "persuasion"] }, created: "2026-11-05", levels: [{ date: SB[1] }],
  identity: { alignment: "Chaotique neutre", appearance: "Tieffeline aux cornes limées, peau mauve, sourire de marchande.", personality: "Volubile, joueuse, jamais vraiment sérieuse.", backstory: "Diseuse de bonne aventure sur les foires, jusqu'au jour où une voix sous l'eau lui a répondu." },
  coins: { po: 9, pa: 12 }, slotsUsed: [1], cantrips: "Décharge occulte, Illusion mineure", spells: "Charme-personne, Maléfice, Armure d'Agathys",
});
const pell = makeCharacter({
  name: "Pell", classId: "barbarian", speciesId: "goliath", backgroundId: "farmer", scores: [16, 12, 15, 8, 12, 9],
  bonus: { str: 2, con: 1 }, created: "2026-11-05", levels: [{ date: SB[1] }],
  identity: { alignment: "Neutre bon", appearance: "Goliath immense, couvert de taches de rousseur, rame en guise de bâton de marche.", personality: "Lent à parler, rapide à aider.", backstory: "Fermier de la côte, embarqué de force par une bande de recruteurs. Le navire a coulé ; lui non." },
  coins: { po: 4, pa: 8 },
});

const char = (owner: string, groupId: string, c: { state: any; snapshots: any[] }, created: string, extra: any = {}) => ({
  id: uid(), ownerId: owner, groupId, state: c.state, grantedLevel: c.state.level, snapshots: c.snapshots,
  createdAt: at(created, "18:00"), updatedAt: at("2026-11-27", "21:12"), ...extra,
});
const cIsolde = char(P.camille.id, GA, isolde, "2026-09-04");
const cFenwick = char(P.hugo.id, GA, fenwick, "2026-09-04", { grantedLevel: 4 }); // niveau 4 accordé, pas encore pris
const cNyssa = char(P.lea.id, GA, nyssa, "2026-09-04");
const cBorin = char(P.maxime.id, GA, borin, "2026-09-04", { deadAt: at(SA[4], "23:10"), updatedAt: at(SA[4], "23:10") });
const cKaelith = char(P.maxime.id, GA, kaelith, "2026-11-06", { grantedLevel: 3 });
const cSaoirse = char(P.ines.id, GB, saoirse, "2026-11-05");
const cPell = char(P.hugo.id, GB, pell, "2026-11-05");
const characters = [cIsolde, cFenwick, cNyssa, cBorin, cKaelith, cSaoirse, cPell];
const who = (...cs: any[]) => cs.map((c) => ({ id: c.id, name: c.state.name }));

// Coffre : un essai de Léa.
const pervenche = makeCharacter({
  name: "Pervenche", classId: "bard", speciesId: "gnome", backgroundId: "entertainer", speciesOptions: { lineage: "forest" }, scores: [8, 14, 12, 13, 10, 15],
  bonus: { cha: 2, dex: 1 }, created: "2026-11-24", levels: [],
  identity: { appearance: "Gnome en gilet brodé, luth trop grand pour elle.", backstory: "Idée de personnage de secours, au cas où Nyssa tomberait." },
  coins: { po: 11 },
});
const vault = [{ id: uid(), ownerId: P.lea.id, state: pervenche.state, grantedLevel: 1, snapshots: [], createdAt: at("2026-11-24", "22:00"), updatedAt: at("2026-11-24", "22:40") }];

/* ------------------------------------------------------------------ carte */
const isle = (groupId: string, name: string, color: string, x: number, y: number, status: string, description: string, created: string) =>
  ({ id: uid(), groupId, name, color, x, y, status, description, regionId: null, createdAt: at(created, "12:00"), updatedAt: at(created, "12:00") });
const iPort = isle(GA, "Port-Salant", "#ff8a4c", 22, 68, "visited", "Grand port marchand aux toits rouges. Siège de la Guilde des Cartographes, repaire officieux des Pavillons Gris.", "2026-09-01");
const iCloches = isle(GA, "L'Île aux Cloches", "#7fd6cf", 41, 42, "visited", "Île noyée de brume où des dizaines de cloches pendent aux arbres morts. Elles sonnent sans vent.", "2026-09-01");
const iVerge = isle(GA, "Vergemousse", "#7ee08a", 63, 58, "visited", "Île-jungle aux villages perchés dans les arbres. Une fièvre verte y ronge les habitants.", "2026-09-01");
const iRecif = isle(GA, "Récif du Pendu", "#ff9fbf", 52, 80, "seen", "Barrière de corail en forme de potence. Les marins la contournent de loin.", "2026-09-01");
const iGivre = isle(GA, "Cap Givrelune", "#9fd6ff", 78, 26, "seen", "Falaises blanches au nord. On dit qu'il y neige même en été.", "2026-09-01");
const iDent = isle(GA, "La Dent Noire", "#c3a6ff", 88, 72, "hidden", "Piton d'obsidienne. Le repaire du Cercle. Les joueurs n'en ont entendu que le nom.", "2026-09-01");
const iBrise = isle(GB, "Brisebaie", "#f2d25a", 35, 55, "visited", "Village de pêcheurs au fond d'une baie, où les épaves s'échouent toutes au même endroit.", "2026-11-01");
const iSoeurs = isle(GB, "Les Sept Sœurs", "#7fd6cf", 66, 38, "seen", "Sept îlots rocheux visibles par temps clair depuis Brisebaie.", "2026-11-01");
const islands = [iPort, iCloches, iVerge, iRecif, iGivre, iDent, iBrise, iSoeurs];

const groups = [
  { id: GA, name: "La Compagnie du Goéland", createdAt: at("2026-09-01", "10:00"), harborIslandId: iVerge.id, nextIslandId: iGivre.id, nextTravel: "sea", mapImage: null, shipName: "Le Goéland",
    itinerary: [{ islandId: iPort.id, travel: "sea", at: at(SA[0]) }, { islandId: iCloches.id, travel: "sea", at: at(SA[1]) }, { islandId: iVerge.id, travel: "sea", at: at(SA[3]) }] },
  { id: GB, name: "Les Naufragés du jeudi", createdAt: at("2026-11-01", "10:00"), harborIslandId: iBrise.id, nextIslandId: iSoeurs.id, nextTravel: "sea", mapImage: null, shipName: "La Bancale",
    itinerary: [{ islandId: iBrise.id, travel: "foot", at: at(SB[0]) }] },
];

/* ------------------------------------------------------------------ arcs & séances */
const arc = (groupId: string, title: string, pitch: string, summary: string, status: string, d: string) => ({ id: uid(), groupId, title, pitch, summary, status, createdAt: at(d, "10:00"), updatedAt: at(d, "10:00") });
const A1 = arc(GA, "Les Cloches sous la brume", "Une île qui sonne le glas sans vent, et un contrat trop bien payé.", "La Compagnie a cartographié l'Île aux Cloches pour la Guilde et découvert que le Sonneur noyé y retenait les âmes des naufragés. Il a été vaincu dans le clocher englouti ; les cloches se sont tues. La cargaison de la Veuve Salée, elle, est perdue.", "closed", "2026-09-01");
const A2 = arc(GA, "La fièvre verte", "À Vergemousse, les malades se couvrent de mousse et cessent de parler.", "", "open", "2026-10-20");
const A3 = arc(GA, "Ce que cache la Dent Noire", "Tous les fils mènent au même piton noir, à l'est des Brisants.", "", "planned", "2026-11-22");
const B1 = arc(GB, "Naufrage", "Échoués à Brisebaie avec une épave et aucune idée de qui les a coulés.", "", "open", "2026-11-01");
const arcs = [A1, A2, A3, B1];

const m = (kind: string, text: string, chars: any[] = [], source?: string) => ({ id: uid(), kind, text, characters: chars, ...(source ? { source } : {}) });
// Montées de niveau racontées : une ligne par personnage, reliée à sa fiche (sinon le MJ les voit « à raconter »).
const lv = (level: number, ...cs: any[]) => cs.map((c) => m("levelup", `${c.state.name} atteint le niveau ${level}.`, who(c), `levelup:${c.id}:${level}`));
const sess = (groupId: string, date: string, title: string, summary: string, arcId: string | null, islandId: string | null, moments: any[], draft = false) =>
  ({ id: uid(), groupId, date, title, summary, moments, draft, islandId, arcId, createdAt: at(date, "23:45"), updatedAt: at(date, draft ? "23:45" : "23:59") });
const s1 = sess(GA, SA[0], "Le contrat de la Guilde",
  "Dans une taverne enfumée de Port-Salant, Maîtresse Ondine Calvert propose à la Compagnie de cartographier les Brisants pour la Guilde. Le Goéland est vieux mais solide ; l'équipage, lui, se méfie. Fenwick reconnaît sur le quai deux hommes des Pavillons Gris qui le cherchent. Départ précipité à la marée du soir.",
  A1.id, iPort.id, [m("npc", "Rencontre avec Maîtresse Ondine Calvert, de la Guilde des Cartographes.", who(cIsolde, cNyssa)), m("twist", "Deux hommes des Pavillons Gris attendaient Fenwick sur le quai.", who(cFenwick)), m("quote", "« Un navire, c'est une maison qui a peur de rien. » — Isolde", who(cIsolde))]);
const s2 = sess(GA, SA[1], "Le chant des cloches",
  "Trois jours de mer, puis la brume. Le Goéland approche l'Île aux Cloches guidé par leur son. Les Sonneurs accueillent la Compagnie avec méfiance : chaque nuit, une cloche de plus sonne et un villageois disparaît. Nyssa relève les premières cartes ; Borin bénit le village.",
  A1.id, iCloches.id, [m("place", "Arrivée sur l'Île aux Cloches."), m("npc", "Les Sonneurs, gardiens des cloches.", who(cBorin)), m("other", "La cargaison de la Veuve Salée est introuvable dans l'épave.", [])]);
const s3 = sess(GA, SA[2], "Le Sonneur noyé",
  "Plongée dans le clocher englouti sous le lac de l'île. Le Sonneur noyé y retient les âmes des disparus dans ses cloches. Combat difficile dans l'eau jusqu'à la taille : Isolde tient la ligne, Nyssa brise la grande cloche. Les âmes s'envolent, l'île se tait. Retour triomphal, mais la Guilde n'a payé que la moitié.",
  A1.id, iCloches.id, [m("boss", "Le Sonneur noyé, dans le clocher englouti.", who(cIsolde, cFenwick, cNyssa, cBorin)), m("loot", "Le Battant d'argent : un battant de cloche qui sonne quand un mort-vivant approche.", who(cBorin)), ...lv(2, cIsolde, cFenwick, cNyssa, cBorin), m("exploit", "Nyssa brise la grande cloche d'un Projectile magique parfaitement placé.", who(cNyssa))]);
const s4 = sess(GA, SA[3], "Escale à Vergemousse",
  "Le Goéland mouille à Vergemousse pour réparer. Le village est en quarantaine : la fièvre verte couvre les malades de mousse et leur vole la voix. Frère Anselme, un guérisseur masqué, soigne qui il peut. La Compagnie accepte de chercher l'origine du mal dans la jungle.",
  A2.id, iVerge.id, [m("place", "Vergemousse, l'île-jungle en quarantaine."), m("npc", "Frère Anselme, le guérisseur masqué.", who(cNyssa)), m("twist", "Les malades murmurent tous le même mot : « Dent ».")]);
const s5 = sess(GA, SA[4], "Les racines du mal",
  "Au cœur de la jungle, la Compagnie trouve la Mère-Liane, un arbre géant d'où suinte la sève verte. Combat brutal. Borin s'interpose pour protéger les enfants capturés et tombe sous les lianes. Kaelith, garde du temple, arrive à temps pour sauver les autres et rejoint la Compagnie.",
  A2.id, iVerge.id, [m("boss", "La Mère-Liane, au cœur de la jungle.", who(cIsolde, cFenwick, cNyssa, cBorin)), m("death", "Borin Cœur-de-Houle tombe en protégeant les enfants.", who(cBorin), `death:${cBorin.id}`), m("npc", "Kaelith Sangdecuivre rejoint la Compagnie.", who(cKaelith)), ...lv(3, cIsolde, cFenwick, cNyssa)]);
const s6 = sess(GA, SA[5], "Le guérisseur masqué",
  "Funérailles de Borin sur la plage. Puis Fenwick fouille la cabane de Frère Anselme et y trouve des fioles de sève verte : c'est lui qui répand la fièvre. Anselme s'enfuit en barque vers l'est. Sur son bureau, une carte marquée d'un piton noir.",
  A2.id, iVerge.id, [m("twist", "Frère Anselme répand lui-même la fièvre.", who(cFenwick)), m("loot", "Une carte marquée d'un piton noir : la Dent Noire.", who(cNyssa)), m("quote", "« Je garde son marteau. Il ne le lâchera pas une deuxième fois. » — Kaelith", who(cKaelith)), ...lv(2, cKaelith)]);
const s7 = sess(GA, "2026-12-04", "L'antidote (préparation)",
  "Brouillon MJ : la Compagnie doit choisir entre poursuivre Anselme vers la Dent Noire ou rester à Vergemousse pour fabriquer l'antidote avec Tante Ida. Prévoir la tempête au large du Récif du Pendu.",
  A2.id, iVerge.id, [], true);
const b1 = sess(GB, SB[0], "Échoués à Brisebaie",
  "Saoirse et Pell se réveillent sur la plage de Brisebaie, au milieu des débris du navire recruteur. Le vieux Gaspard, charpentier, leur offre un toit en échange d'aide pour remettre à flot une épave : la Bancale.",
  B1.id, iBrise.id, [m("place", "Brisebaie, la baie aux épaves."), m("npc", "Le vieux Gaspard, charpentier de marine.", who(cSaoirse, cPell)), m("quote", "« Elle penche, mais elle flotte. » — Gaspard")]);
const b2 = sess(GB, SB[1], "La Bancale reprend la mer",
  "Trois jours de travaux, une nuit de contrebandiers chassés du chantier, et la Bancale est à l'eau. Saoirse entend de nouveau la voix sous l'eau : elle indique les Sept Sœurs.",
  B1.id, iBrise.id, [m("exploit", "Pell soulève seul la quille de la Bancale pour la remettre droite.", who(cPell)), m("twist", "La voix sous l'eau désigne les Sept Sœurs.", who(cSaoirse)), ...lv(2, cSaoirse, cPell)]);
const chronicle = [s1, s2, s3, s4, s5, s6, s7, b1, b2];

/* ------------------------------------------------------------------ quêtes */
const quest = (groupId: string, title: string, description: string, giver: string, reward: string, status: string, visible: boolean, start: any, end: any, chars: any[], d: string) =>
  ({ id: uid(), groupId, title, description, giver, reward, visible, status, startSessionId: start?.id ?? null, endSessionId: end?.id ?? null, characters: chars, createdAt: at(d, "11:00"), updatedAt: at(d, "11:00") });
const qCarto = quest(GA, "Cartographier les Brisants", "Relever les côtes, les récifs et les mouillages des Brisants pour la Guilde. Chaque île cartographiée est payée à part.", "Maîtresse Ondine Calvert", "200 po par île relevée", "open", true, s1, null, who(cNyssa), SA[0]);
const qCloches = quest(GA, "Faire taire les cloches", "Découvrir pourquoi les cloches de l'île sonnent la nuit et ce qui arrive aux disparus.", "L'ancien des Sonneurs", "Le Battant d'argent", "done", true, s2, s3, who(cIsolde, cFenwick, cNyssa, cBorin), SA[1]);
const qVeuve = quest(GA, "La cargaison de la Veuve Salée", "Retrouver la cargaison d'épices de la Veuve Salée, échouée près de l'Île aux Cloches.", "Maître Corbin, négociant", "15 % de la cargaison", "failed", true, s1, s3, who(cFenwick), SA[0]);
const qRemede = quest(GA, "Un remède pour Vergemousse", "Trouver l'origine de la fièvre verte et un moyen de la soigner avant que le village ne se taise pour toujours.", "Le conseil des Anciens de Vergemousse", "La gratitude du village, et le bois pour réparer le Goéland", "open", true, s4, null, who(cIsolde, cFenwick, cNyssa, cKaelith), SA[3]);
const qBorin = quest(GA, "Ce que Borin a commencé", "Mettre les enfants rescapés à l'abri au temple et brûler ce qui reste de la Mère-Liane.", "Kaelith Sangdecuivre", "", "open", true, s5, null, who(cKaelith), SA[4]);
const qClando = quest(GA, "Le passager clandestin", "Sil se cache dans la cale depuis Port-Salant. Il travaille pour Rask Corvelin.", "", "", "todo", false, null, null, [], SA[0]);
const qBancale = quest(GB, "Remettre la Bancale à flot", "Aider Gaspard à réparer l'épave avant les tempêtes d'hiver.", "Le vieux Gaspard", "La Bancale elle-même", "done", true, b1, b2, who(cSaoirse, cPell), SB[0]);
const qVoix = quest(GB, "La voix sous l'eau", "Découvrir qui parle à Saoirse depuis les profondeurs, et ce qu'elle veut aux Sept Sœurs.", "Une voix sous l'eau", "?", "open", true, b2, null, who(cSaoirse), SB[1]);
const quests = [qCarto, qCloches, qVeuve, qRemede, qBorin, qClando, qBancale, qVoix];

/* ------------------------------------------------------------------ codex */
const entries: any[] = [];
const cx = (groupId: string, family: string, kind: string, name: string, rumor: string, body: string, secret: string, state: string, sessionId: string | null, learned: [any, string][], islandId: string | null, questIds: string[]) => {
  const e = { id: uid(), groupId, family, kind, name, rumor, body, secret, state, sessionId, learned: learned.map(([s, text]) => ({ id: uid(), sessionId: s.id, text })), islandId, related: [] as string[], questIds, createdAt: at("2026-09-01", "10:00"), updatedAt: at("2026-11-21", "10:00") };
  entries.push(e);
  return e;
};
const eSonneurs = cx(GA, "peuples", "Peuple", "Les Sonneurs", "les Sonneurs ne dorment jamais, pour garder les cloches.", "Insulaires taciturnes de l'Île aux Cloches. Ils entretiennent les cloches depuis des générations et enterrent leurs morts en mer, une cloche au cou.", "Ils ont eux-mêmes invoqué le Sonneur, il y a un siècle, pour éloigner les pirates.", "known", s2.id, [[s2, "Ils ont accueilli la Compagnie avec méfiance mais sans hostilité."], [s3, "Depuis que les cloches se sont tues, ils ne savent plus quoi faire de leurs nuits."]], iCloches.id, [qCloches.id]);
const eLianes = cx(GA, "peuples", "Peuple", "Les Gens-Lianes", "les Gens-Lianes naissent dans les arbres et y retournent en mourant.", "Habitants de Vergemousse. Ils vivent dans des villages suspendus et parlent aux plantes. La fièvre verte les touche plus que quiconque.", "", "known", s4.id, [[s4, "Ils ont accepté le Goéland au mouillage malgré la quarantaine."]], iVerge.id, [qRemede.id]);
const eCrabes = cx(GA, "peuples", "Peuple", "Les Hommes-Crabes du Récif", "des hommes à carapace pillent les épaves du Récif du Pendu.", "", "Ce sont des naufragés transformés par la Dent Noire. Ils obéissent au Cercle.", "heard", s6.id, [], iRecif.id, []);
const eOndine = cx(GA, "personnages", "Personnage", "Maîtresse Ondine Calvert", "Maîtresse Calvert n'a jamais mis les pieds sur un navire.", "Émissaire de la Guilde des Cartographes à Port-Salant. Précise, polie, pingre. Elle a confié à la Compagnie le relevé des Brisants.", "Elle vend en secret les cartes de la Compagnie aux Pavillons Gris.", "known", s1.id, [[s1, "Elle a payé d'avance la moitié du premier relevé."], [s3, "Elle n'a payé que la moitié promise pour l'Île aux Cloches, « faute de relevés complets »."]], iPort.id, [qCarto.id]);
const eSonneur = cx(GA, "personnages", "Mort-vivant", "Le Sonneur noyé", "le Sonneur sonne une cloche pour chaque âme qu'il prend.", "Ancien gardien des cloches, noyé dans le clocher englouti. Il retenait les âmes des disparus dans ses cloches. Vaincu par la Compagnie.", "", "known", s3.id, [[s3, "Vaincu dans le clocher englouti ; les âmes ont été libérées."]], iCloches.id, [qCloches.id]);
const eAnselme = cx(GA, "personnages", "Personnage", "Frère Anselme", "le frère porte un masque pour ne pas attraper la fièvre.", "Guérisseur masqué de Vergemousse. C'est lui qui répandait la fièvre verte, avec la sève de la Mère-Liane. Il a fui en barque vers l'est.", "Sous le masque, il est lui-même couvert de mousse : il est le premier malade, et le Cercle lui a promis la guérison.", "known", s6.id, [[s4, "Il soigne les malades dans une cabane près du temple."], [s6, "Des fioles de sève verte ont été trouvées chez lui. Il s'est enfui vers l'est."]], iVerge.id, [qRemede.id]);
const eMere = cx(GA, "personnages", "Créature", "La Mère-Liane", "un arbre, au cœur de la jungle, mange ceux qui s'y endorment.", "Arbre géant au cœur de Vergemousse, d'où suinte la sève verte. Gravement blessé par la Compagnie, il n'est pas mort.", "", "known", s5.id, [[s5, "Borin est tombé en l'affrontant. Ses racines sont toujours vivantes."]], iVerge.id, [qBorin.id]);
const eRask = cx(GA, "personnages", "Pirate", "Capitaine Rask Corvelin", "le capitaine Corvelin a une dent en or pour chaque navire coulé.", "", "Chef des Pavillons Gris. Il a placé Sil à bord du Goéland pour suivre la Compagnie.", "heard", s1.id, [], null, []);
const eGuilde = cx(GA, "factions", "Guilde", "La Guilde des Cartographes", "la Guilde possède une carte de toutes les mers, même de celles qui n'existent pas.", "Puissante guilde de Port-Salant. Elle paie bien les relevés des îles inconnues, et cher les retards.", "", "known", s1.id, [[s1, "Elle a engagé la Compagnie pour cartographier les Brisants."]], iPort.id, [qCarto.id]);
const ePavillons = cx(GA, "factions", "Pirates", "Les Pavillons Gris", "les Pavillons Gris n'abordent jamais : ils attendent qu'on se rende.", "", "Ils achètent les cartes de la Guilde pour piller les îles avant tout le monde.", "heard", s2.id, [], iPort.id, []);
const eCercle = cx(GA, "factions", "Secte", "Le Cercle de la Dent Noire", "", "", "Secte qui veut éveiller ce qui dort sous la Dent Noire. Anselme les rejoint.", "hidden", null, [], null, []);
const ePort = cx(GA, "lieux", "Port", "Port-Salant", "l'on trouve tout à Port-Salant, sauf un honnête homme.", "Grand port marchand aux toits rouges. Le Goéland y a été armé.", "", "known", s1.id, [[s1, "Point de départ de la Compagnie."]], iPort.id, []);
const eCloches = cx(GA, "lieux", "Île", "L'Île aux Cloches", "ses cloches sonnent pour annoncer les naufrages.", "Île noyée de brume, aux arbres morts couverts de cloches. Silencieuse depuis la défaite du Sonneur.", "", "known", s2.id, [[s2, "Cartographiée aux deux tiers par Nyssa."], [s3, "Le clocher englouti se trouve sous le lac central."]], iCloches.id, [qCloches.id]);
const eFievre = cx(GA, "lieux", "Mystère", "La fièvre verte", "ceux qui l'attrapent finissent par devenir des arbres.", "Maladie qui couvre la peau de mousse et vole la voix. Elle vient de la sève de la Mère-Liane, répandue volontairement par Frère Anselme.", "Le seul antidote connu pousse sur Cap Givrelune.", "known", s6.id, [[s4, "Les malades murmurent tous « Dent »."], [s5, "La sève de la Mère-Liane en est la source."], [s6, "Frère Anselme la répandait volontairement."]], iVerge.id, [qRemede.id]);
const eDent = cx(GA, "lieux", "Mystère", "La Dent Noire", "nul navire n'en revient, et que la mer y est chaude comme un bain.", "", "Piton d'obsidienne à l'est des Brisants, repaire du Cercle.", "heard", s6.id, [], null, []);
// Groupe B
const eBrise = cx(GB, "lieux", "Village", "Brisebaie", "toutes les épaves des environs finissent dans sa baie.", "Village de pêcheurs au fond d'une baie, où le courant ramène les épaves.", "", "known", b1.id, [[b1, "Saoirse et Pell s'y sont échoués."]], iBrise.id, [qBancale.id]);
const eGaspard = cx(GB, "personnages", "Personnage", "Le vieux Gaspard", "Gaspard a construit la moitié des navires du port, et coulé l'autre.", "Charpentier de marine à la retraite. Il a remis la Bancale à flot avec Saoirse et Pell.", "Il était à bord du navire recruteur qui a coulé. Il ne l'a pas dit.", "known", b1.id, [[b2, "Il a offert la Bancale au groupe."]], iBrise.id, [qBancale.id]);
const eVoix = cx(GB, "lieux", "Mystère", "La voix sous l'eau", "", "Une voix que Saoirse entend sous l'eau. Elle indique les Sept Sœurs.", "C'est la patronne de Saoirse, qui s'impatiente.", "known", b2.id, [[b2, "Elle a désigné les Sept Sœurs."]], iSoeurs.id, [qVoix.id]);
const link = (a: any, ...bs: any[]) => { for (const b of bs) { if (!a.related.includes(b.id)) a.related.push(b.id); if (!b.related.includes(a.id)) b.related.push(a.id); } };
link(eSonneurs, eSonneur, eCloches); link(eOndine, eGuilde, ePort); link(eAnselme, eFievre, eMere, eDent); link(eLianes, eFievre); link(eRask, ePavillons); link(eCercle, eDent, eAnselme); link(eCrabes, eDent); link(eGaspard, eBrise);
const note = (e: any, owner: string, author: string, text: string, d: string) => ({ id: uid(), entryId: e.id, groupId: e.groupId, userId: owner, author, text, createdAt: at(d, "21:30") });
const codexNotes = [
  note(eOndine, P.hugo.id, "Fenwick Tallow", "Elle compte ses pièces deux fois. Je compterai les miennes trois fois.", "2026-10-12"),
  note(eAnselme, P.camille.id, "Isolde Brisecôte", "La prochaine fois qu'on le voit, il ne repart pas en barque.", "2026-11-22"),
  note(eAnselme, P.lea.id, "Nyssa Ombrevague", "Ses fioles portent un sceau : un cercle autour d'une dent. Même symbole que sur sa carte.", "2026-11-23"),
  note(eFievre, P.lea.id, "Nyssa Ombrevague", "Ne pas toucher la mousse à mains nues. Gants obligatoires.", "2026-10-26"),
  note(eMere, P.maxime.id, "Kaelith Sangdecuivre", "Pour Borin.", "2026-11-21"),
  note(eGaspard, P.ines.id, "Saoirse Fumebleue", "Il ment sur quelque chose. Il a sursauté quand j'ai parlé du navire recruteur.", "2026-11-27"),
];

/* ------------------------------------------------------------------ marché */
const item = (name: string, desc: string, po: number, stock: number | null = null) => ({ id: uid(), name, desc, priceCp: Math.round(po * 100), stock });
const shop = (groupId: string, islandId: string, name: string, kind: string, blurb: string, items: any[]) => ({ id: uid(), groupId, islandId, name, kind, blurb, items, createdAt: at("2026-09-01", "10:00"), updatedAt: at("2026-11-20", "10:00") });
const shIda = shop(GA, iVerge.id, "L'Herboristerie de Tante Ida", "Herboriste", "Une hutte qui sent la menthe et la terre mouillée. Tante Ida soigne même ceux qui ne peuvent pas payer.", [
  item("Potion de soins", "Rend 2d4 + 2 points de vie.", 50, 4), item("Baume de mousse", "Avantage aux jets de sauvegarde contre la fièvre verte pendant 24 heures.", 15, 6), item("Antitoxine", "Avantage contre le poison pendant 1 heure.", 50, 2), item("Trousse de soins", "10 utilisations pour stabiliser une créature.", 5)]);
const shComptoir = shop(GA, iVerge.id, "Le Comptoir des Lianes", "Bazar", "Tout ce qu'il faut pour la jungle, vendu par une famille qui ne descend jamais des arbres.", [
  item("Corde de chanvre (15 m)", "", 1), item("Rations de voyage (1 jour)", "", 0.5), item("Machette", "1d6 tranchant, légère.", 2, 5), item("Moustiquaire", "", 1), item("Bois de réparation", "Pour réparer la coque du navire.", 10, 3)]);
const shCordage = shop(GA, iPort.id, "Au Cordage Fou", "Accastillage", "Le plus grand shipchandler de Port-Salant. Tout pour le navire, rien pour l'équipage.", [
  item("Longue-vue", "", 1000, 1), item("Instruments de navigateur", "", 25), item("Voile de rechange", "", 20, 2), item("Lanterne sourde", "", 5)]);
const shForge = shop(GA, iPort.id, "Forge Malbec", "Forgeron", "Malbec forge des ancres le jour et des épées la nuit.", [
  item("Épée longue", "1d8 tranchant, polyvalente (1d10).", 15), item("Bouclier", "+2 CA.", 10), item("Cotte de mailles", "CA 16, désavantage en Discrétion.", 75, 1), item("Carreaux d'arbalète (20)", "", 1)]);
const shGaspard = shop(GB, iBrise.id, "L'atelier de Gaspard", "Charpentier", "Des planches, des clous et des conseils que personne n'a demandés.", [
  item("Bois de réparation", "Pour réparer la coque du navire.", 8, 4), item("Rames (paire)", "", 2), item("Filet de pêche", "", 1)]);
const shops = [shIda, shComptoir, shCordage, shForge, shGaspard];
const buy = (groupId: string, islandId: string, sh: any, owner: string, c: any, lines: [any, number][], d: string, t: string) => {
  const ls = lines.map(([it, qty]) => ({ itemId: it.id, name: it.name, qty, priceCp: it.priceCp }));
  const totalCp = ls.reduce((n, l) => n + l.qty * l.priceCp, 0);
  return { id: uid(), groupId, islandId, shopId: sh.id, userId: owner, characterId: c.id, lines: ls, totalCp, equipmentLine: ls.map((l) => `${l.name}${l.qty > 1 ? ` ×${l.qty}` : ""}`).join(", "), createdAt: at(d, t) };
};
const purchases = [
  buy(GA, iPort.id, shCordage, P.lea.id, cNyssa, [[shCordage.items[3], 1]], "2026-09-10", "19:12"),
  buy(GA, iVerge.id, shComptoir, P.camille.id, cIsolde, [[shComptoir.items[0], 1], [shComptoir.items[1], 5]], "2026-11-24", "18:40"),
  buy(GA, iVerge.id, shIda, P.hugo.id, cFenwick, [[shIda.items[0], 2]], "2026-11-25", "12:03"),
  buy(GA, iVerge.id, shIda, P.lea.id, cNyssa, [[shIda.items[1], 2]], "2026-11-26", "21:17"),
  buy(GB, iBrise.id, shGaspard, P.ines.id, cSaoirse, [[shGaspard.items[2], 1]], "2026-11-27", "20:05"),
];

/* ------------------------------------------------------------------ équipage */
const crewM = (groupId: string, name: string, nickname: string, role: string, trait: string, notes: string, hidden = false) => ({ id: uid(), groupId, name, nickname, role, trait, notes, hidden, createdAt: at("2026-09-05", "10:00"), updatedAt: at("2026-11-20", "10:00") });
const crew = [
  crewM(GA, "Tobias Varn", "Trois-Doigts", "Maître d'équipage", "Siffle pour donner les ordres ; personne ne l'a jamais entendu parler.", "Ancien des Pavillons Gris, repenti. Reconnaîtra Sil s'il le voit."),
  crewM(GA, "Odile Ferrant", "", "Navigatrice", "Lit les étoiles mieux que les gens. Note tout dans un carnet ciré.", ""),
  crewM(GA, "Mère Albane", "", "Cuisinière", "Sa soupe de poisson ressuscite les mourants, à l'en croire.", "Connaît Tante Ida depuis l'enfance."),
  crewM(GA, "Jeannot", "Le Mousse", "Mousse", "Douze ans, grimpe aux haubans plus vite que les singes de Vergemousse.", ""),
  crewM(GA, "Sil", "", "Passager clandestin", "Caché dans la cale depuis Port-Salant.", "Espion de Rask Corvelin. Se révélera pendant la tempête du Récif du Pendu.", true),
  crewM(GB, "Gaspard", "Le Vieux", "Charpentier", "Tape sur la coque pour savoir si elle est d'humeur.", "Survivant du navire recruteur, il se sent coupable."),
  crewM(GB, "Mira", "", "Pêcheuse", "A suivi le groupe pour voir le monde au-delà de la baie.", ""),
];

/* ------------------------------------------------------------------ cimetière */
const graves = [{ id: uid(), groupId: GA, characterId: cBorin.id, ownerId: P.maxime.id, name: borin.state.name, label: R.shortLabel(borin.state), epitaph: "Il chantait faux, mais il chantait pour nous. Que la marée le porte.", diedAt: cBorin.deadAt }];

/* ------------------------------------------------------------------ planning */
const slot = (date: string, start: string, end: string | null) => ({ id: uid(), date, start, end });
const pA1 = [slot("2026-12-04", "20:30", "00:30"), slot("2026-12-05", "20:30", "00:30")];
const pA2 = [slot("2026-12-18", "20:30", "00:30"), slot("2026-12-19", "14:00", "19:00"), slot("2027-01-08", "20:30", "00:30")];
const pB = [slot("2026-12-10", "20:00", "23:30"), slot("2026-12-11", "20:00", "23:30")];
const resp = (pairs: [string, string[]][], slots: any[]) => Object.fromEntries(pairs.map(([u, a]) => [u, Object.fromEntries(slots.map((s, i) => [s.id, a[i]]).filter(([, v]) => v))]));
const polls = [
  { id: uid(), groupId: GA, title: "Séance 7 — L'antidote", note: "On reprend à Vergemousse, juste après la fuite d'Anselme.", slots: pA1,
    responses: resp([[P.camille.id, ["yes", "maybe"]], [P.hugo.id, ["yes", "yes"]], [P.lea.id, ["yes", "no"]], [P.maxime.id, ["yes", "yes"]]], pA1),
    status: "confirmed", confirmedSlotId: pA1[0].id, createdAt: at("2026-11-21", "10:00"), updatedAt: at("2026-11-24", "09:00") },
  { id: uid(), groupId: GA, title: "Séance 8", note: "Avant ou après les fêtes ? Dites-moi.", slots: pA2,
    responses: resp([[P.camille.id, ["yes", "no", "yes"]], [P.hugo.id, ["maybe", "yes", "yes"]], [P.maxime.id, ["no", "yes", "maybe"]]], pA2),
    status: "open", confirmedSlotId: null, createdAt: at("2026-11-26", "10:00"), updatedAt: at("2026-11-28", "18:00") },
  { id: uid(), groupId: GB, title: "Séance 3 — Vers les Sept Sœurs", note: "", slots: pB,
    responses: resp([[P.ines.id, ["yes", "yes"]], [P.hugo.id, ["no", "yes"]]], pB),
    status: "open", confirmedSlotId: null, createdAt: at("2026-11-27", "10:00"), updatedAt: at("2026-11-28", "11:00") },
];

/* ------------------------------------------------------------------ concepts */
const concepts = [{ id: uid(), ownerId: P.nathan.id, groupId: GB, speciesId: "orc", classId: "druid", text: "Un orc gardien de phare, qui parle aux mouettes et a recueilli les naufragés de Brisebaie pendant des années. Calme, un peu bougon. J'aimerais qu'il connaisse déjà Gaspard.", status: "pending", createdAt: at("2026-11-28", "22:10"), updatedAt: at("2026-11-28", "22:10") }];

/* ------------------------------------------------------------------ activité */
const act = (groupId: string, kind: string, text: string, href: string, d: string, t: string, actorId?: string, key?: string) => ({ id: uid(), groupId, ...(actorId ? { actorId } : {}), kind, text, href, ...(key ? { key } : {}), at: at(d, t) });
const activity = [
  act(GA, "death", "Borin Cœur-de-Houle est tombé. Son nom rejoint le cimetière marin.", "/outils/cimetiere", SA[4], "23:10", undefined, `death:${cBorin.id}`),
  act(GA, "character", `Kaelith Sangdecuivre rejoint l'équipage (${R.shortLabel(kaelith.snapshots[0].state)}).`, "/outils/personnage", SA[4], "23:20", P.maxime.id, `character:${cKaelith.id}`),
  act(GA, "levelup", "Nyssa Ombrevague passe au niveau 3 !", "/outils/personnage", "2026-11-08", "15:42", P.lea.id),
  act(GA, "levelup", "Isolde Brisecôte passe au niveau 3 !", "/outils/personnage", "2026-11-09", "11:05", P.camille.id),
  act(GA, "levelup", "Fenwick Tallow passe au niveau 3 !", "/outils/personnage", "2026-11-11", "22:47", P.hugo.id),
  act(GA, "chronicle", "Le journal de bord est publié : « Le guérisseur masqué », à Vergemousse.", "/outils/chronique", "2026-11-21", "10:12", undefined, `chronicle:${s6.id}`),
  act(GA, "codex", "Nouveau dans le Codex : Frère Anselme, La fièvre verte, La Dent Noire, Les Hommes-Crabes du Récif.", "/outils/codex", "2026-11-21", "10:20", undefined, `codex:${s6.id}`),
  act(GA, "levelup", "Kaelith Sangdecuivre passe au niveau 2 !", "/outils/personnage", "2026-11-21", "19:30", P.maxime.id),
  act(GA, "presence", "Fenwick Tallow sera à bord vendredi 4 décembre.", "/outils/planning", "2026-11-22", "09:14", P.hugo.id, `presence:${polls[0].id}:${P.hugo.id}`),
  act(GA, "presence", "Isolde Brisecôte sera à bord vendredi 4 décembre.", "/outils/planning", "2026-11-22", "12:51", P.camille.id, `presence:${polls[0].id}:${P.camille.id}`),
  act(GA, "presence", "Nyssa Ombrevague sera à bord vendredi 4 décembre.", "/outils/planning", "2026-11-23", "18:03", P.lea.id, `presence:${polls[0].id}:${P.lea.id}`),
  act(GA, "presence", "Kaelith Sangdecuivre sera à bord vendredi 4 décembre.", "/outils/planning", "2026-11-23", "21:40", P.maxime.id, `presence:${polls[0].id}:${P.maxime.id}`),
  act(GA, "purchase", "Isolde Brisecôte a acheté Corde de chanvre (15 m), Rations de voyage (1 jour) ×5 au Comptoir des Lianes.", "/outils/marche", "2026-11-24", "18:40", P.camille.id, `purchase:${purchases[1].id}`),
  act(GA, "purchase", "Fenwick Tallow a acheté Potion de soins ×2 à L'Herboristerie de Tante Ida.", "/outils/marche", "2026-11-25", "12:03", P.hugo.id, `purchase:${purchases[2].id}`),
  act(GA, "purchase", "Nyssa Ombrevague a acheté Baume de mousse ×2 à L'Herboristerie de Tante Ida.", "/outils/marche", "2026-11-26", "21:17", P.lea.id, `purchase:${purchases[3].id}`),
  act(GA, "harbor", "Prochaine étape annoncée : Cap Givrelune, en mer.", "/outils/carte", "2026-11-26", "10:00", undefined, "next"),
  act(GA, "presence", "Isolde Brisecôte a donné ses disponibilités pour « Séance 8 ».", "/outils/planning", "2026-11-27", "08:30", P.camille.id, `presence:${polls[1].id}:${P.camille.id}`),
  act(GA, "presence", "Fenwick Tallow a donné ses disponibilités pour « Séance 8 ».", "/outils/planning", "2026-11-27", "23:02", P.hugo.id, `presence:${polls[1].id}:${P.hugo.id}`),
  act(GA, "presence", "Kaelith Sangdecuivre a donné ses disponibilités pour « Séance 8 ».", "/outils/planning", "2026-11-28", "18:00", P.maxime.id, `presence:${polls[1].id}:${P.maxime.id}`),
  act(GB, "harbor", "Le groupe a gagné Brisebaie à pied.", "/outils/carte", SB[0], "23:00", undefined, "step"),
  act(GB, "chronicle", "Le journal de bord est publié : « La Bancale reprend la mer », à Brisebaie.", "/outils/chronique", "2026-11-27", "11:00", undefined, `chronicle:${b2.id}`),
  act(GB, "purchase", "Saoirse Fumebleue a acheté Filet de pêche à L'atelier de Gaspard.", "/outils/marche", "2026-11-27", "20:05", P.ines.id, `purchase:${purchases[4].id}`),
  act(GB, "presence", "Saoirse Fumebleue a donné ses disponibilités pour « Séance 3 — Vers les Sept Sœurs ».", "/outils/planning", "2026-11-28", "11:00", P.ines.id),
];

/* ------------------------------------------------------------------ écriture */
const db = {
  users, groups, characters, graves, proposals: [], vault, concepts, chronicle, arcs, quests, polls, diceLog: [], homunculi: [],
  islands, regions: [], activity, shops, purchases, crew, codex: entries, codexNotes,
};
fs.writeFileSync(file, JSON.stringify(db, null, 2));
console.log(Object.fromEntries(Object.entries(db).map(([k, v]: any) => [k, v.length])));
for (const c of characters) console.log(" ", c.state.name, "—", R.shortLabel(c.state), "PV", c.state.play.hp, "/", R.derive(c.state).hpMax, c.deadAt ? "(mort)" : "");
