// Groupes de jeu : un joueur peut appartenir à plusieurs groupes.
// Le planning et les fiches de personnage fonctionnent par groupe : ils sont ouverts
// à tout joueur membre d'au moins un groupe (et au MJ), sans case à cocher.
import type { Db, Group, User } from "./db";

export const GROUP_TOOL_IDS = ["planning", "personnage", "chronique", "quetes", "codex", "cimetiere", "carte", "marche", "equipage"];
export const isGroupTool = (toolId: string) => GROUP_TOOL_IDS.includes(toolId);

/** Outils ouverts à tous les joueurs, sans case à cocher (le coffre, le grimoire, l'aide-mémoire). */
export const ALWAYS_TOOL_IDS = ["coffre", "grimoire", "aide-memoire"];
export const isAlwaysTool = (toolId: string) => ALWAYS_TOOL_IDS.includes(toolId);
/** Outils liés au type de joueur « Entité » (l'Atelier de Rigel), sans case à cocher. */
export const ENTITY_TOOL_IDS = ["homunculus-creator"];
export const isEntityTool = (toolId: string) => ENTITY_TOOL_IDS.includes(toolId);
/** Outils dont l'accès est automatique (pas de case à cocher dans l'admin). */
export const isAutoTool = (toolId: string) => isGroupTool(toolId) || isAlwaysTool(toolId) || isEntityTool(toolId);

/**
 * Outils que le MJ peut activer ou couper groupe par groupe (page admin). La fiche, le planning et la chronique
 * restent toujours ouverts : c’est le cœur du site.
 */
export const OPTIONAL_TOOL_IDS = ["quetes", "codex", "carte", "marche", "equipage", "cimetiere", "grimoire", "aide-memoire", "coffre"];
export const isOptionalTool = (toolId: string) => OPTIONAL_TOOL_IDS.includes(toolId);
export const groupHasTool = (group: Pick<Group, "disabledTools">, toolId: string) => !(group.disabledTools ?? []).includes(toolId);
/** Outils optionnels coupés dans TOUS les groupes du joueur (un outil actif dans un seul de ses groupes reste visible). */
export const offToolsFor = (user: Pick<User, "groupIds">, groups: Group[]) => {
  const mine = groups.filter((g) => userGroupIds(user).includes(g.id));
  return mine.length ? OPTIONAL_TOOL_IDS.filter((t) => mine.every((g) => !groupHasTool(g, t))) : [];
};

export const userGroupIds = (user: Pick<User, "groupIds">) => user.groupIds ?? [];

/** Joueurs membres d'un groupe. */
export const membersOf = (users: User[], groupId: string) =>
  users.filter((u) => u.role === "player" && userGroupIds(u).includes(groupId)).sort((a, b) => a.name.localeCompare(b.name, "fr"));

/** Groupe suivi par le MJ, s'il existe encore (sinon null : tous les groupes). */
export const focusGroupOf = (user: User, groups: Group[]) =>
  user.role === "admin" && user.focusGroupId ? (groups.find((g) => g.id === user.focusGroupId) ?? null) : null;

/** Groupes visibles : pour le MJ, le groupe choisi en haut du site (ou tous) ; les siens pour un joueur. */
export const visibleGroups = (user: User, groups: Group[]) => {
  if (user.role !== "admin") return groups.filter((g) => userGroupIds(user).includes(g.id));
  const focus = focusGroupOf(user, groups);
  return focus ? [focus] : groups;
};

/**
 * Ajoute un joueur à un groupe (dans une transaction updateDb).
 * Les anciennes fiches de personnage sans groupe sont rattachées au premier groupe rejoint.
 */
export function addMember(db: Db, user: User, groupId: string) {
  if (!userGroupIds(user).includes(groupId)) user.groupIds = [...userGroupIds(user), groupId];
  for (const c of db.characters ?? []) if (c.ownerId === user.id && !c.groupId) c.groupId = groupId;
}

export function removeMember(user: User, groupId: string) {
  user.groupIds = userGroupIds(user).filter((g) => g !== groupId);
}
