"use client";
// Récapitulatif des liens [[…]] d'un résumé de séance, avant publication : pour chaque nom entre crochets,
// l'entrée du Codex à créer ou à compléter ; pour chaque [[quête: …]], la quête à créer, lancer ou clore.
// Tout est pré-rempli : le MJ n'a qu'à confirmer, ou ajuster une ligne.

import { useState } from "react";
import type { CodexFamily, CodexState } from "@/lib/db";
import { CODEX_FAMILIES, CODEX_STATE } from "@/tools/codex/meta";
import type { LinkDecision, LinkProposal } from "./actions";

type Choice = {
  mode: "skip" | "link" | "create";
  entryId: string;
  questId: string;
  name: string;
  family: CodexFamily;
  state: CodexState;
  learned: string;
  giver: string;
};

const RANK: Record<CodexState, number> = { hidden: 0, heard: 1, known: 2 };
const EVENT_LABEL = { start: "lancée à cette séance", done: "accomplie à cette séance", failed: "échouée à cette séance" } as const;
const QUEST_STATUS = { todo: "à préparer", open: "en cours", done: "accomplie", failed: "échouée" } as const;

function initialChoice(p: LinkProposal, all: LinkProposal[]): Choice {
  const base: Choice = { mode: "create", entryId: "", questId: "", name: p.target, family: p.guess.family, state: "known", learned: p.sentence, giver: "" };
  if (p.kind === "codex") {
    if (p.entry) return { ...base, mode: p.entry.linkedHere ? "skip" : "link", entryId: p.entry.id, state: RANK[p.entry.state] > RANK.known ? p.entry.state : "known" };
    return base;
  }
  if (p.quest) {
    const nothingNew = p.quest.linkedHere || (p.event === "start" && p.quest.status !== "todo");
    return { ...base, mode: nothingNew ? "skip" : "link", questId: p.quest.id };
  }
  // Nouvelle quête : le donneur est le premier personnage cité dans la même phrase.
  const giver = all.find((o) => o.kind === "codex" && o.sentence === p.sentence && (o.entry?.family ?? o.guess.family) === "personnages");
  return { ...base, giver: giver ? (giver.entry?.name ?? giver.target) : "" };
}

export function toDecision(p: LinkProposal, c: Choice): LinkDecision {
  const common = { raw: p.raw, label: p.label };
  if (p.kind === "codex") {
    if (c.mode === "link") return { ...common, kind: "codex", action: "link", entryId: c.entryId, state: c.state, learned: c.learned };
    if (c.mode === "create") return { ...common, kind: "codex", action: "create", name: c.name, family: c.family, state: c.state, learned: c.learned, islandId: p.guess.family === c.family ? p.guess.islandId : null };
    return { ...common, kind: "codex", action: "skip" };
  }
  const event = p.event ?? "start";
  if (c.mode === "link") return { ...common, kind: "quest", action: "link", questId: c.questId, event };
  if (c.mode === "create") return { ...common, kind: "quest", action: "create", title: c.name, event, giver: c.giver, description: p.sentence };
  return { ...common, kind: "quest", action: "skip" };
}

export default function LinkReview({
  proposals,
  busy,
  publishLabel,
  onBack,
  onConfirm,
}: {
  proposals: LinkProposal[];
  busy: boolean;
  publishLabel: string;
  onBack: () => void;
  onConfirm: (links: LinkDecision[]) => void;
}) {
  const [choices, setChoices] = useState<Record<string, Choice>>(() => Object.fromEntries(proposals.map((p) => [p.key, initialChoice(p, proposals)])));
  const set = (key: string, patch: Partial<Choice>) => setChoices((c) => ({ ...c, [key]: { ...c[key], ...patch } }));
  const codex = proposals.filter((p) => p.kind === "codex");
  const quests = proposals.filter((p) => p.kind === "quest");
  const active = proposals.filter((p) => choices[p.key].mode !== "skip").length;

  return (
    <section className="chr-review" aria-labelledby="chr-review-title">
      <header className="chr-review-head">
        <h3 id="chr-review-title" className="subtitle">
          Avant de publier
        </h3>
        <p className="muted small">
          {proposals.length} lien{proposals.length > 1 ? "s" : ""} repéré{proposals.length > 1 ? "s" : ""} dans le résumé. Tout est pré-rempli : vérifie, ajuste si besoin, puis publie.
        </p>
      </header>

      {codex.length > 0 && (
        <div className="chr-review-block">
          <h4 className="chr-review-h">Codex</h4>
          <ul className="chr-review-list">
            {codex.map((p) => {
              const c = choices[p.key];
              const skip = c.mode === "skip";
              const linked = c.mode === "link" ? (p.entry && p.entry.id === c.entryId ? p.entry : p.similar.find((s) => s.id === c.entryId)) : null;
              return (
                <li key={p.key} className={`chr-review-row${skip ? " off" : ""}`}>
                  <div className="chr-review-top">
                    <span className="chr-review-name">
                      <strong>{c.mode === "create" ? c.name : (linked?.name ?? p.target)}</strong>
                      <span className="muted small">
                        {skip
                          ? p.entry?.linkedHere
                            ? "Déjà lié à cette séance : rien à faire."
                            : "Ignoré : le nom reste en texte simple."
                          : c.mode === "create"
                            ? "Nouvelle entrée"
                            : `Déjà dans le Codex · ${CODEX_STATE[linked?.state ?? "known"].label.toLowerCase()}`}
                      </span>
                    </span>
                    <button type="button" className="link-btn" onClick={() => set(p.key, { mode: skip ? (p.entry || c.entryId ? "link" : "create") : "skip" })}>
                      {skip ? "Ajouter quand même" : "Ignorer"}
                    </button>
                  </div>
                  {!skip && (
                    <div className="chr-review-fields">
                      {c.mode === "create" && (
                        <label className="field">
                          <span className="label">Type</span>
                          <select className="input" value={c.family} onChange={(e) => set(p.key, { family: e.target.value as CodexFamily })}>
                            {CODEX_FAMILIES.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label className="field">
                        <span className="label">Pour les joueurs</span>
                        <select className="input" value={c.state} onChange={(e) => set(p.key, { state: e.target.value as CodexState })}>
                          {(["known", "heard", "hidden"] as CodexState[])
                            .filter((s) => c.mode === "create" || RANK[s] >= RANK[linked?.state ?? "hidden"])
                            .map((s) => (
                              <option key={s} value={s}>
                                {s === "known" ? "Connue (dévoilée)" : s === "heard" ? "Entendue (nom et rumeur)" : "Cachée (MJ seul)"}
                              </option>
                            ))}
                        </select>
                      </label>
                      {c.state === "known" && (
                        <label className="field chr-grow">
                          <span className="label">Ce que le groupe a appris</span>
                          <input className="input" value={c.learned} maxLength={1000} onChange={(e) => set(p.key, { learned: e.target.value })} />
                        </label>
                      )}
                    </div>
                  )}
                  {!skip && (p.similar.length > 0 || (c.mode === "link" && !p.entry)) && (
                    <p className="chr-review-similar small">
                      {c.mode === "create" ? (
                        <>
                          C&apos;est peut-être{" "}
                          {p.similar.map((s, i) => (
                            <span key={s.id}>
                              {i > 0 && " ou "}
                              <button type="button" className="link-btn" onClick={() => set(p.key, { mode: "link", entryId: s.id, state: RANK[s.state] > RANK.known ? s.state : "known" })}>
                                {s.name}
                              </button>
                            </span>
                          ))}{" "}
                          ?
                        </>
                      ) : (
                        <>
                          Relié à une entrée existante.{" "}
                          <button type="button" className="link-btn" onClick={() => set(p.key, { mode: "create", entryId: "", state: "known" })}>
                            Créer « {p.target} » à la place
                          </button>
                        </>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {quests.length > 0 && (
        <div className="chr-review-block">
          <h4 className="chr-review-h">Quêtes</h4>
          <ul className="chr-review-list">
            {quests.map((p) => {
              const c = choices[p.key];
              const skip = c.mode === "skip";
              const ev = p.event ?? "start";
              const linked = c.mode === "link" ? (p.quest && p.quest.id === c.questId ? p.quest : null) ?? (p.similarQuests.find((q) => q.id === c.questId) ? { title: p.similarQuests.find((q) => q.id === c.questId)!.title } : null) : null;
              return (
                <li key={p.key} className={`chr-review-row${skip ? " off" : ""}`}>
                  <div className="chr-review-top">
                    <span className="chr-review-name">
                      <strong>{c.mode === "create" ? c.name : (linked?.title ?? p.target)}</strong>
                      <span className="muted small">
                        {skip
                          ? p.quest?.linkedHere
                            ? "Déjà liée à cette séance : rien à faire."
                            : p.quest && ev === "start" && p.quest.status !== "todo"
                              ? `Déjà ${QUEST_STATUS[p.quest.status]} : le lien mène simplement à la quête.`
                              : "Ignorée : le titre reste en texte simple."
                          : c.mode === "create"
                            ? `Nouvelle quête, ${EVENT_LABEL[ev]}`
                            : `Quête existante, ${EVENT_LABEL[ev]}`}
                      </span>
                    </span>
                    <button type="button" className="link-btn" onClick={() => set(p.key, { mode: skip ? (p.quest || c.questId ? "link" : "create") : "skip" })}>
                      {skip ? (p.quest ? "Appliquer quand même" : "Créer quand même") : "Ignorer"}
                    </button>
                  </div>
                  {!skip && c.mode === "create" && (
                    <div className="chr-review-fields">
                      <label className="field chr-grow">
                        <span className="label">Confiée par (facultatif)</span>
                        <input className="input" value={c.giver} maxLength={120} placeholder="Ex. Maître Halvar" onChange={(e) => set(p.key, { giver: e.target.value })} />
                      </label>
                    </div>
                  )}
                  {!skip && c.mode === "create" && p.similarQuests.length > 0 && (
                    <p className="chr-review-similar small">
                      C&apos;est peut-être{" "}
                      {p.similarQuests.map((q, i) => (
                        <span key={q.id}>
                          {i > 0 && " ou "}
                          <button type="button" className="link-btn" onClick={() => set(p.key, { mode: "link", questId: q.id })}>
                            {q.title}
                          </button>
                        </span>
                      ))}{" "}
                      ?
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="pl-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => onConfirm(proposals.map((p) => toDecision(p, choices[p.key])))}>
          {active > 0 ? `${publishLabel} et appliquer (${active})` : publishLabel}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onBack} disabled={busy}>
          Revenir au texte
        </button>
      </div>
    </section>
  );
}
