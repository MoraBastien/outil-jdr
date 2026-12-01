// Codex : constantes partagées (client + serveur).
import type { CodexFamily, CodexState } from "@/lib/db";

export const CODEX_TOOL_ID = "codex";

export const CODEX_FAMILIES: { id: CodexFamily; label: string; kind: string }[] = [
  { id: "peuples", label: "Peuples et régions", kind: "Peuple" },
  { id: "personnages", label: "Personnages", kind: "Personnage" },
  { id: "factions", label: "Factions", kind: "Faction" },
  { id: "lieux", label: "Lieux et mystères", kind: "Lieu" },
  { id: "objets", label: "Objets et reliques", kind: "Objet" },
];
export const isCodexFamily = (v: unknown): v is CodexFamily => CODEX_FAMILIES.some((f) => f.id === v);

export const CODEX_STATE: Record<CodexState, { label: string; icon: string; chip: string }> = {
  hidden: { label: "Cachée", icon: "🔒", chip: "" },
  heard: { label: "Entendue", icon: "👂", chip: "" },
  known: { label: "Connue", icon: "✓", chip: "chip-ok" },
};
export const isCodexState = (v: unknown): v is CodexState => typeof v === "string" && v in CODEX_STATE;
