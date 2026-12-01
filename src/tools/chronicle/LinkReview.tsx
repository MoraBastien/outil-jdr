"use client";
// Récapitulatif des liens [[…]] d'un résumé de séance, avant publication : pour chaque nom entre crochets,
// l'entrée du Codex à créer ou à compléter ; pour chaque [[quête: …]], la quête à créer, lancer ou clore.
// Tout est pré-rempli : le MJ n'a qu'à confirmer, ou ajuster une ligne. « ＋ Détails » ouvre la description,
// la rumeur et le secret (Codex), ou la description, la récompense et le donneur (quêtes).

import { useState } from "react";
import type { CodexFamily, CodexState } from "@/lib/db";
import { CODEX_FAMILIES, CODEX_STATE } from "@/tools/codex/meta";
import type { LinkDecision, LinkProposal } from "./actions";
import { momentKind } from "./meta";

type Choice = {
  mode: "skip" | "link" | "create";
  entryId: string;
  questId: string;
  name: string;
  family: CodexFamily;
  state: CodexState;
  learned: string;
  /** Détails ouverts : leurs textes sont envoyés (sinon l'entrée ou la quête garde les siens). */
  open: boolean;
  rumor: string;
  body: string;
  secret: string;
  description: string;
  reward: string;
  giver: string;
};

const RANK: Record<CodexState, number> = { hidden: 0, heard: 1, known: 2 };
const EVENT_LABEL = { start: "lancée à cette séance", done: "accomplie à cette séance", failed: "échouée à cette séance" } as const;
const QUEST_STATUS = { todo: "à préparer", open: "en cours", done: "accomplie", failed: "échouée" } as const;

function initialChoice(p: LinkProposal, all: LinkProposal[]): Choice {
  const base: Choice = {
    mode: "create",
    entryId: "",
    questId: "",
    name: p.target,
    family: p.guess.family,
    state: "known",
    learned: p.sentence,
    open: false,
    rumor: "",
    body: p.guess.body,
    secret: "",
    description: p.sentence,
    reward: "",
    giver: "",
  };
  if (p.kind === "codex") {
    if (p.entry)
      return {
        ...base,
        mode: p.entry.linkedHere ? "skip" : "link",
        entryId: p.entry.id,
        state: RANK[p.entry.state] > RANK.known ? p.entry.state : "known",
        rumor: p.entry.rumor,
        body: p.entry.body,
        secret: p.entry.secret,
      };
    // Proposée par un moment sans crochets (boss, rebondissement) : à cocher.
    return p.suggested ? base : { ...base, mode: "skip" };
  }
  if (p.quest) {
    const nothingNew = p.quest.linkedHere || (p.event === "start" && p.quest.status !== "todo");
    return { ...base, mode: nothingNew ? "skip" : "link", questId: p.quest.id, description: p.quest.description, reward: p.quest.reward, giver: p.quest.giver };
  }
  // Nouvelle quête : le donneur est le premier personnage cité dans la même phrase.
  const giver = all.find((o) => o.kind === "codex" && o.sentence === p.sentence && (o.entry?.family ?? o.guess.family) === "personnages");
  return { ...base, giver: giver ? (giver.entry?.name ?? giver.target) : "" };
}

function toDecision(p: LinkProposal, c: Choice): LinkDecision {
  const common = { raw: p.raw, label: p.label };
  if (p.kind === "codex") {
    // Entrée existante : ses textes ne changent que si le MJ a ouvert les détails.
    const details = c.mode === "create" || c.open ? { rumor: c.rumor, body: c.body, secret: c.secret } : {};
    // Moment sans crochets : son nom y deviendra un lien.
    const moment = !p.raw && p.moment ? { moment: p.moment.index } : {};
    if (c.mode === "link") return { ...common, ...moment, kind: "codex", action: "link", entryId: c.entryId, state: c.state, learned: c.learned, ...details };
    if (c.mode === "create")
      return {
        ...common,
        ...moment,
        kind: "codex",
        action: "create",
        name: c.name,
        family: c.family,
        state: c.state,
        learned: c.learned,
        islandId: p.guess.family === c.family ? p.guess.islandId : null,
        kindLabel: p.guess.family === c.family ? p.guess.kindLabel : "",
        ...details,
      };
    return { ...common, kind: "codex", action: "skip" };
  }
  const event = p.event ?? "start";
  if (c.mode === "link") return { ...common, kind: "quest", action: "link", questId: c.questId, event, ...(c.open ? { description: c.description, reward: c.reward, giver: c.giver } : {}) };
  if (c.mode === "create") return { ...common, kind: "quest", action: "create", title: c.name, event, giver: c.giver, description: c.description, reward: c.reward };
  return { ...common, kind: "quest", action: "skip" };
}

/** Bouton qui ouvre les détails ; fermé, il rappelle ce qui est déjà rempli. */
function DetailsToggle({ open, filled, onToggle, what }: { open: boolean; filled: string[]; onToggle: () => void; what: string }) {
  return (
    <button type="button" className="chr-review-more" aria-expanded={open} onClick={onToggle}>
      <span aria-hidden="true">{open ? "−" : "＋"}</span> {open ? "Masquer les détails" : "Détails"}
      {!open &&
        (filled.length ? (
          <span className="chr-review-filled">
            · {filled.join(", ")} <span aria-label="rempli">✓</span>
          </span>
        ) : (
          <span className="muted"> · {what} (facultatif)</span>
        ))}
    </button>
  );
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
          {proposals.length} lien{proposals.length > 1 ? "s" : ""} repéré{proposals.length > 1 ? "s" : ""} dans la séance. Tout est pré-rempli : vérifie, ajuste si besoin, puis publie.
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
              // Entrée proposée « C'est peut-être… » : ses textes actuels ne sont pas connus ici, on ne les écrase pas.
              const canDetail = c.mode === "create" || (c.mode === "link" && p.entry?.id === c.entryId);
              const filled = [c.body && "description", c.rumor && "rumeur", c.secret && "secret"].filter(Boolean) as string[];
              return (
                <li key={p.key} className={`chr-review-row${skip ? " off" : ""}`}>
                  <div className="chr-review-top">
                    <span className="chr-review-name">
                      <strong>{c.mode === "create" ? c.name : (linked?.name ?? p.target)}</strong>
                      {p.moment && (
                        <span className="chr-review-origin small">
                          {momentKind(p.moment.kind).icon} {p.raw ? "Dans le moment" : "Proposé par le moment"} « {momentKind(p.moment.kind).label} »
                        </span>
                      )}
                      <span className="muted small">
                        {skip
                          ? p.entry?.linkedHere
                            ? "Déjà lié à cette séance : rien à faire."
                            : !p.suggested && !p.entry
                              ? "Suggestion : coche « Ajouter » si ça mérite une entrée."
                              : "Ignoré : le nom reste en texte simple."
                          : c.mode === "create"
                            ? "Nouvelle entrée"
                            : `Déjà dans le Codex · ${CODEX_STATE[linked?.state ?? "known"].label.toLowerCase()}`}
                      </span>
                    </span>
                    <button type="button" className="link-btn" onClick={() => set(p.key, { mode: skip ? (p.entry || c.entryId ? "link" : "create") : "skip" })}>
                      {skip ? (!p.suggested && !p.entry ? "Ajouter" : "Ajouter quand même") : "Ignorer"}
                    </button>
                  </div>
                  {!skip && (
                    <div className="chr-review-fields">
                      {c.mode === "create" && !p.raw && (
                        <label className="field chr-grow">
                          <span className="label">Nom</span>
                          <input className="input" value={c.name} maxLength={120} onChange={(e) => set(p.key, { name: e.target.value })} />
                        </label>
                      )}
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
                  {!skip && canDetail && (
                    <>
                      <DetailsToggle open={c.open} filled={filled} what="description, rumeur, secret" onToggle={() => set(p.key, { open: !c.open })} />
                      {c.open && (
                        <div className="chr-review-details">
                          <label className="field">
                            <span className="label">Description {c.mode === "link" && <span className="muted">(le texte de l&apos;entrée, modifiable)</span>}</span>
                            <textarea className="input textarea" rows={3} value={c.body} maxLength={8000} placeholder="Qui c'est, à quoi ça ressemble, ce que tout le monde en sait…" onChange={(e) => set(p.key, { body: e.target.value })} />
                          </label>
                          <label className="field">
                            <span className="label">
                              Rumeur <span className="muted">(précédée de « On raconte que »)</span>
                            </span>
                            <input className="input" value={c.rumor} maxLength={1000} placeholder="ce qu'on murmure à son sujet" onChange={(e) => set(p.key, { rumor: e.target.value })} />
                          </label>
                          <label className="field">
                            <span className="label">
                              Secret <span className="muted">(MJ seulement)</span>
                            </span>
                            <textarea className="input textarea" rows={2} value={c.secret} maxLength={4000} placeholder="Ce que les joueurs ne savent pas encore" onChange={(e) => set(p.key, { secret: e.target.value })} />
                          </label>
                        </div>
                      )}
                    </>
                  )}
                  {!skip && (p.similar.length > 0 || (c.mode === "link" && !p.entry)) && (
                    <p className="chr-review-similar small">
                      {c.mode === "create" ? (
                        <>
                          C&apos;est peut-être{" "}
                          {p.similar.map((s, i) => (
                            <span key={s.id}>
                              {i > 0 && " ou "}
                              <button type="button" className="link-btn" onClick={() => set(p.key, { mode: "link", entryId: s.id, open: false, state: RANK[s.state] > RANK.known ? s.state : "known" })}>
                                {s.name}
                              </button>
                            </span>
                          ))}{" "}
                          ?
                        </>
                      ) : (
                        <>
                          Relié à une entrée existante : ses textes ne changent pas.{" "}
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
              const similar = p.similarQuests.find((q) => q.id === c.questId);
              const linkedTitle = c.mode === "link" ? (p.quest && p.quest.id === c.questId ? p.quest.title : similar?.title) : undefined;
              const canDetail = c.mode === "create" || (c.mode === "link" && p.quest?.id === c.questId);
              const filled = [c.description && "description", c.reward && "récompense", c.mode === "link" && c.giver && "donneur"].filter(Boolean) as string[];
              return (
                <li key={p.key} className={`chr-review-row${skip ? " off" : ""}`}>
                  <div className="chr-review-top">
                    <span className="chr-review-name">
                      <strong>{c.mode === "create" ? c.name : (linkedTitle ?? p.target)}</strong>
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
                        <input className="input" value={c.giver} maxLength={140} placeholder="Ex. Maître Halvar" onChange={(e) => set(p.key, { giver: e.target.value })} />
                      </label>
                    </div>
                  )}
                  {!skip && canDetail && (
                    <>
                      <DetailsToggle open={c.open} filled={filled} what={c.mode === "create" ? "description, récompense" : "description, récompense, donneur"} onToggle={() => set(p.key, { open: !c.open })} />
                      {c.open && (
                        <div className="chr-review-details">
                          <label className="field">
                            <span className="label">Description</span>
                            <textarea className="input textarea" rows={3} value={c.description} maxLength={6000} placeholder="Ce qu'il faut faire, et pourquoi" onChange={(e) => set(p.key, { description: e.target.value })} />
                          </label>
                          <div className="chr-review-fields">
                            <label className="field chr-grow">
                              <span className="label">Récompense</span>
                              <input className="input" value={c.reward} maxLength={300} placeholder="Ex. 200 po et une carte des récifs" onChange={(e) => set(p.key, { reward: e.target.value })} />
                            </label>
                            {c.mode === "link" && (
                              <label className="field chr-grow">
                                <span className="label">Confiée par</span>
                                <input className="input" value={c.giver} maxLength={140} onChange={(e) => set(p.key, { giver: e.target.value })} />
                              </label>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {!skip && c.mode === "create" && p.similarQuests.length > 0 && (
                    <p className="chr-review-similar small">
                      C&apos;est peut-être{" "}
                      {p.similarQuests.map((q, i) => (
                        <span key={q.id}>
                          {i > 0 && " ou "}
                          <button type="button" className="link-btn" onClick={() => set(p.key, { mode: "link", questId: q.id, open: false })}>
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
