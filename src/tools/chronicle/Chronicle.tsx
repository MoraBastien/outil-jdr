"use client";
// Chronique : la frise des séances de chaque groupe, avec résumé et moments marquants.

import Link from "next/link";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import type { ToolPlayer } from "../registry";
import {
  deleteArcAction,
  deleteSessionAction,
  getChronicleAction,
  previewLinksAction,
  saveArcAction,
  saveSessionAction,
  type ArcInput,
  type ArcView,
  type ChronicleGroup,
  type ChronicleResult,
  type ChronicleView,
  type LinkProposal,
  type SessionInput,
  type SessionView,
} from "./actions";
import type { DetectedEvent } from "./events";
import QuestSummary from "../quests/QuestSummary";
import { MAX_MOMENTS, MOMENT_KINDS, momentKind } from "./meta";

/** Types de moments qui proposent une entrée du Codex (voir MOMENT_CODEX dans actions.ts). */
const CODEX_MOMENTS = ["npc", "place", "loot", "boss", "twist"];
import { normName, parseLinks, summaryParts } from "./links";
import LinkReview from "./LinkReview";
import { wrapSelection } from "text-field-edit";

/**
 * Résumé et moments : sélectionner un nom puis taper « [ » l’entoure de [[ ]] (au lieu de remplacer la sélection).
 * Les espaces autour de la sélection restent dehors ; Ctrl/Cmd+Z annule comme une frappe normale (text-field-edit).
 * Pas de touche modificatrice testée : sur un clavier AZERTY, « [ » se tape avec Alt ou AltGr.
 */
function wrapOnBracket(e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) {
  if (e.key !== "[" || e.metaKey) return;
  const el = e.currentTarget;
  const v = el.value;
  let a = el.selectionStart;
  let b = el.selectionEnd;
  // Rien de sélectionné, ou plusieurs lignes (un lien tient sur une ligne) : la touche garde son effet normal.
  if (a === null || b === null) return;
  while (a < b && /\s/.test(v[a])) a++;
  while (b > a && /\s/.test(v[b - 1])) b--;
  if (a === b || v.slice(a, b).includes("\n")) return;
  e.preventDefault();
  el.setSelectionRange(a, b);
  wrapSelection(el, "[[", "]]");
}

const dateFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fmtDate = (d: string) => {
  const s = dateFmt.format(new Date(`${d}T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const shortFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtShort = (d: string) => shortFmt.format(new Date(`${d}T00:00:00Z`));
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

type Run = (p: Promise<ChronicleResult>) => Promise<boolean>;

export default function Chronicle({ player, initial }: { player: ToolPlayer; initial?: ChronicleView }) {
  // Préchargée par la page serveur : la chronique s'affiche dès le HTML.
  const [view, setView] = useState<ChronicleView | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const [tab, setTab] = useState<string | null>(null);

  useEffect(() => {
    if (initial) return;
    getChronicleAction()
      .then(setView)
      .catch(() => setError("Impossible d'ouvrir la chronique."));
  }, [initial]);

  const run: Run = (p) =>
    new Promise((resolve) => {
      startTransition(async () => {
        try {
          const r = await p;
          if (r.ok) {
            setView(r.view);
            setError(null);
          } else setError(r.error);
          resolve(r.ok);
        } catch {
          setError("L'action a échoué. Réessaie.");
          resolve(false);
        }
      });
    });

  if (!view) return error ? <p className="flash flash-error">{error}</p> : <p className="muted">On dépoussière les vieux parchemins…</p>;
  if (view.groups.length === 0) return <p className="muted">{view.isAdmin ? "Crée d'abord un groupe de jeu dans l'administration." : "Tu ne fais partie d'aucun groupe."}</p>;

  const current = view.groups.find((g) => g.id === tab) ?? view.groups[0];

  return (
    <div className="stack-lg chr-root">
      <p className="muted">
        {view.isAdmin
          ? "Raconte chaque séance : un résumé et ses moments marquants. Les montées de niveau et les morts sont repérées pour toi."
          : `L'histoire de ${view.groups.length > 1 ? "tes campagnes" : "ta campagne"}, ${player.name}, séance après séance.`}
      </p>
      {view.groups.length > 1 && (
        <nav className="cs-group-tabs" role="tablist" aria-label="Groupes">
          {view.groups.map((g) => (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={g.id === current.id}
              className={`cs-group-tab${g.id === current.id ? " on" : ""}`}
              onClick={() => setTab(g.id)}
            >
              <span className="cs-group-tab-name">👥 {g.name}</span>
              <span className="muted small">
                {g.sessions.length} séance{g.sessions.length > 1 ? "s" : ""}
              </span>
            </button>
          ))}
        </nav>
      )}
      {error && (
        <p className="flash flash-error" role="alert">
          {error}
        </p>
      )}
      <GroupChronicle key={current.id} group={current} isAdmin={view.isAdmin} busy={busy} run={run} />
    </div>
  );
}

/* ---------- La frise d'un groupe ---------- */

function GroupChronicle({ group, isAdmin, busy, run }: { group: ChronicleGroup; isAdmin: boolean; busy: boolean; run: Run }) {
  // null : rien en cours ; "new" : nouvelle séance ; sinon l'id de la séance modifiée.
  const [editing, setEditing] = useState<string | null>(null);
  const editedSession = group.sessions.find((s) => s.id === editing);
  const [questId, setQuestId] = useState<string | null>(null);
  const openQuest = group.questSummaries.find((q) => q.id === questId);
  // Arc : null : rien ; "new" : nouvel arc ; sinon { id, close } : modification ou clôture.
  const [arcEdit, setArcEdit] = useState<null | "new" | { id: string; close: boolean }>(null);
  const editedArc = arcEdit && arcEdit !== "new" ? group.arcs.find((a) => a.id === arcEdit.id) : undefined;
  const latestId = group.sessions[0]?.id;

  const timeline = (sessions: SessionView[]) => (
    <ol className="chr-timeline">
      {sessions.map((s, i) =>
        s.id === editing ? null : (
          <SessionCard
            key={s.id}
            session={s}
            group={group}
            latest={s.id === latestId}
            delay={i}
            isAdmin={isAdmin}
            busy={busy}
            onEdit={() => setEditing(s.id)}
            onQuest={setQuestId}
            onDelete={() => {
              if (confirm(`Supprimer la séance « ${s.title} » de la chronique ?`)) void run(deleteSessionAction(s.id));
            }}
          />
        ),
      )}
    </ol>
  );

  return (
    <div className="stack-lg">
      {isAdmin && editing === null && (
        <div className="chr-admin-bar">
          <button type="button" className="btn" onClick={() => setEditing("new")}>
            ＋ Raconter une séance
          </button>
          {arcEdit === null && (
            <button type="button" className="btn btn-ghost" onClick={() => setArcEdit("new")}>
              ＋ Nouvel arc
            </button>
          )}
          {group.pending.length > 0 && (
            <span className="chip chip-accent">
              {group.pending.length} événement{group.pending.length > 1 ? "s" : ""} à raconter
            </span>
          )}
        </div>
      )}

      {isAdmin && editing !== null && (
        <SessionEditor
          group={group}
          session={editedSession}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async (input) => {
            if (await run(saveSessionAction(input))) setEditing(null);
          }}
        />
      )}

      {isAdmin && arcEdit !== null && (arcEdit === "new" || editedArc) && (
        <ArcEditor
          key={arcEdit === "new" ? "new" : `${arcEdit.id}-${arcEdit.close}`}
          group={group}
          arc={editedArc}
          close={arcEdit !== "new" && arcEdit.close}
          busy={busy}
          onCancel={() => setArcEdit(null)}
          onSave={async (input) => {
            if (await run(saveArcAction(input))) setArcEdit(null);
          }}
        />
      )}

      {openQuest && <QuestSummary key={openQuest.id} quest={openQuest} onClose={() => setQuestId(null)} showLink />}

      {group.sessions.length === 0 && group.arcs.length === 0 ? (
        <div className="cem-empty">
          <span aria-hidden="true">📖</span>
          <p className="muted">{isAdmin ? "Aucune séance racontée pour l'instant." : "La première page reste à écrire. Ton MJ la remplira après la séance."}</p>
        </div>
      ) : group.arcs.length === 0 ? (
        timeline(group.sessions)
      ) : (
        <ArcList
          group={group}
          isAdmin={isAdmin}
          busy={busy}
          latestId={latestId}
          timeline={timeline}
          onEdit={(id, close) => setArcEdit({ id, close })}
          onLaunch={(a) => void run(saveArcAction({ id: a.id, groupId: group.id, title: a.title, pitch: a.pitch, summary: a.summary, status: "open" }))}
          onDelete={(a) => {
            if (confirm(`Supprimer l'arc « ${a.title} » ? Ses séances restent dans la chronique, hors arc.`)) void run(deleteArcAction(a.id));
          }}
        />
      )}
    </div>
  );
}

function SessionCard({
  session: s,
  group,
  latest,
  delay,
  isAdmin,
  busy,
  onEdit,
  onDelete,
  onQuest,
}: {
  session: SessionView;
  group: ChronicleGroup;
  latest: boolean;
  delay: number;
  isAdmin: boolean;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onQuest: (id: string) => void;
}) {
  return (
    <li className={`chr-item${latest ? " latest" : ""}${s.draft ? " draft" : ""}`} style={{ animationDelay: `${Math.min(delay, 6) * 70}ms` }}>
      <span className="chr-node" aria-hidden="true">
        {s.number}
      </span>
      <article className="chr-card">
        <header className="chr-head">
          <div className="stack-xs">
            <span className="chr-date">
              Séance {s.number} · {fmtDate(s.date)}
              {s.island && (
                <>
                  {" · "}
                  <span className="chr-isle" style={{ ["--isle-c" as string]: s.island.color }}>
                    {s.island.name}
                  </span>
                </>
              )}
            </span>
            <h3 className="chr-title">{s.title}</h3>
          </div>
          <span className="chips">
            {latest && !s.draft && <span className="chip chip-accent">Dernière séance</span>}
            {s.draft && <span className="chip chip-warn">Brouillon · invisible des joueurs</span>}
          </span>
        </header>
        {s.summary && (
          <p className="chr-summary">
            <SummaryText text={s.summary} group={group} isAdmin={isAdmin} onQuest={onQuest} />
          </p>
        )}
        {s.quests.length > 0 && (
          <ul className="chr-quests-line">
            {s.quests.map((q) => (
              <li key={`${q.id}-${q.event}`}>
                <button type="button" className={`chr-quest-ev e-${q.event}`} onClick={() => onQuest(q.id)} title="Voir le résumé de la quête">
                  <span aria-hidden="true">{q.event === "start" ? "📜" : q.event === "done" ? "✓" : "✗"}</span>
                  <span className="chr-grow">
                    {q.event === "start" ? "Nouvelle quête : " : q.event === "done" ? "Quête accomplie : " : "Quête échouée : "}
                    <b>{q.title}</b>
                  </span>
                  {q.hidden && <span className="chip chip-warn">🙈 Cachée</span>}
                  <span className="chr-quest-more" aria-hidden="true">
                    Résumé ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {s.moments.length > 0 && (
          <ul className="chr-moments">
            {s.moments.map((m) => {
              const k = momentKind(m.kind);
              return (
                <li key={m.id} className={`chr-moment k-${k.id}${m.mine ? " mine" : ""}`}>
                  <span className="chr-moment-icon" title={k.label} aria-label={k.label}>
                    {k.icon}
                  </span>
                  <span className="stack-xs">
                    <span>
                      <SummaryText text={m.text} group={group} isAdmin={isAdmin} onQuest={onQuest} />
                    </span>
                    {m.characters.length > 0 && <span className="muted small">{m.characters.map((c) => c.name).join(", ")}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {isAdmin && (
          <footer className="pl-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={onEdit} disabled={busy}>
              Modifier
            </button>
            <Link href={`/outils/codex?seance=${s.id}`} className="btn btn-ghost btn-small">
              📚 Dévoiler dans le Codex
            </Link>
            <button type="button" className="btn btn-ghost btn-small pl-delete" onClick={onDelete} disabled={busy}>
              Supprimer
            </button>
          </footer>
        )}
      </article>
    </li>
  );
}

/** Résumé avec ses liens [[…]] : entrée du Codex (page du Codex) ou quête (son résumé). Sans cible visible : texte simple. */
function SummaryText({ text, group, isAdmin, onQuest }: { text: string; group: ChronicleGroup; isAdmin: boolean; onQuest: (id: string) => void }) {
  return (
    <>
      {summaryParts(text).map((part, i) => {
        if ("text" in part) return <span key={i}>{part.text}</span>;
        const l = part.link;
        if (l.kind === "codex") {
          const e = group.codexLinks.find((x) => normName(x.name) === normName(l.target));
          if (e)
            return (
              <Link key={i} href={`/outils/codex?entree=${e.id}`} className="chr-link" title={`Codex : ${e.name}`}>
                {l.label}
              </Link>
            );
        } else {
          const q = group.questSummaries.find((x) => normName(x.title) === normName(l.target));
          if (q)
            return (
              <button key={i} type="button" className="chr-link quest" onClick={() => onQuest(q.id)} title={`Quête : ${q.title}`}>
                {l.label}
              </button>
            );
        }
        // MJ : un lien qui ne mène nulle part (pas encore créé, ou ignoré) reste repérable.
        return isAdmin ? (
          <span key={i} className="chr-link-missing" title="Lien sans entrée : modifie la séance pour la créer">
            {l.label}
          </span>
        ) : (
          <span key={i}>{l.label}</span>
        );
      })}
    </>
  );
}

/* ---------- Arcs narratifs ---------- */

function ArcList({
  group,
  isAdmin,
  busy,
  latestId,
  timeline,
  onEdit,
  onLaunch,
  onDelete,
}: {
  group: ChronicleGroup;
  isAdmin: boolean;
  busy: boolean;
  latestId: string | undefined;
  timeline: (sessions: SessionView[]) => ReactNode;
  onEdit: (id: string, close: boolean) => void;
  onLaunch: (arc: ArcView) => void;
  onDelete: (arc: ArcView) => void;
}) {
  // Préparés (MJ) en haut, puis l'arc en cours, puis les arcs terminés du plus récent au plus ancien.
  const rank = { planned: 0, open: 1, closed: 2 } as const;
  const arcs = [...group.arcs].sort((a, b) => rank[a.status] - rank[b.status] || b.number - a.number);
  const sessionsOf = (id: string | null) => group.sessions.filter((s) => s.arcId === id);
  // Quêtes terminées n'importe où dans la frise : les autres, lancées dans un arc, sont « en cours ».
  const ended = new Set(group.sessions.flatMap((s) => s.quests.filter((q) => q.event !== "start").map((q) => q.id)));
  const loose = sessionsOf(null);

  return (
    <div className="chr-arcs">
      {arcs.map((a) => {
        const sessions = sessionsOf(a.id);
        const started = new Set(sessions.flatMap((s) => s.quests.filter((q) => q.event === "start").map((q) => q.id)));
        const openQuests = [...started].filter((id) => !ended.has(id)).length;
        const doneQuests = sessions.flatMap((s) => s.quests).filter((q) => q.event === "done").length;
        const island = sessions.find((s) => s.island)?.island;
        const admin = isAdmin && (
          <div className="chr-arc-admin">
            {a.status === "open" && (
              <button type="button" className="btn btn-ghost btn-small" onClick={() => onEdit(a.id, true)} disabled={busy}>
                ✓ Clore l&apos;arc
              </button>
            )}
            {a.status === "planned" && (
              <button type="button" className="btn btn-small" onClick={() => onLaunch(a)} disabled={busy}>
                Lancer l&apos;arc
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-small" onClick={() => onEdit(a.id, false)} disabled={busy}>
              Modifier
            </button>
            <button type="button" className="btn btn-ghost btn-small pl-delete" onClick={() => onDelete(a)} disabled={busy}>
              Supprimer
            </button>
          </div>
        );

        if (a.status === "closed") {
          const dates = sessions.map((s) => s.date).sort();
          return (
            <details key={a.id} className="chr-arc closed">
              <summary className="chr-arc-head">
                <span className="chr-arc-num">{a.number}</span>
                <div className="chr-arc-heading">
                  <span className="chr-arc-kicker">Arc {a.number} · Terminé</span>
                  <h2 className="chr-arc-title">{a.title}</h2>
                  {(a.pitch || a.summary) && <p className="chr-arc-teaser">{a.pitch || a.summary}</p>}
                  <span className="chips">
                    <span className="chip">{plural(sessions.length, "séance")}</span>
                    {dates.length > 0 && <span className="chip">{dates.length > 1 ? `${fmtShort(dates[0])} → ${fmtShort(dates.at(-1)!)}` : fmtShort(dates[0])}</span>}
                    {doneQuests > 0 && <span className="chip chip-ok">{doneQuests > 1 ? `${doneQuests} quêtes accomplies` : "1 quête accomplie"}</span>}
                  </span>
                </div>
                <span className="chr-arc-chev" aria-hidden="true">
                  ⌄
                </span>
              </summary>
              <div className="chr-arc-body">
                {a.summary && (
                  <p className="chr-arc-recap">
                    <span className="label">En résumé</span>
                    {a.summary}
                  </p>
                )}
                {admin}
                {sessions.length > 0 ? timeline(sessions) : <p className="muted small">Aucune séance dans cet arc.</p>}
              </div>
            </details>
          );
        }

        return (
          <article key={a.id} className={`chr-arc ${a.status === "open" ? "current" : "planned"}`}>
            <header className="chr-arc-head">
              <span className="chr-arc-num">{a.number}</span>
              <div className="chr-arc-heading">
                <span className="chr-arc-kicker">
                  Arc {a.number} · {a.status === "open" ? "En cours" : "Préparé"}
                </span>
                <h2 className="chr-arc-title">{a.title}</h2>
                <span className="chips">
                  {a.status === "planned" && <span className="chip chip-warn">🙈 Caché · invisible des joueurs</span>}
                  {a.status === "open" && <span className="chip chip-accent">{sessions.length === 0 ? "Première séance à venir" : `Séance ${sessions.length} de l'arc`}</span>}
                  {island && (
                    <span className="chip">
                      🏝️{" "}
                      <span className="chr-isle" style={{ ["--isle-c" as string]: island.color }}>
                        {island.name}
                      </span>
                    </span>
                  )}
                  {openQuests > 0 && <span className="chip">{plural(openQuests, "quête")} en cours</span>}
                </span>
              </div>
            </header>
            <div className="chr-arc-body">
              {a.pitch && <p className="chr-arc-pitch">{a.pitch}</p>}
              {admin}
              {a.status === "open" && sessions.length > 0 && timeline(sessions)}
            </div>
          </article>
        );
      })}

      {loose.length > 0 && (
        <details className="chr-arc closed loose" open={loose.some((s) => s.id === latestId)}>
          <summary className="chr-arc-head">
            <span className="chr-arc-num">·</span>
            <div className="chr-arc-heading">
              <span className="chr-arc-kicker">Hors arc</span>
              <h2 className="chr-arc-title">Séances hors arc</h2>
              <span className="chips">
                <span className="chip">{plural(loose.length, "séance")}</span>
              </span>
            </div>
            <span className="chr-arc-chev" aria-hidden="true">
              ⌄
            </span>
          </summary>
          <div className="chr-arc-body">{timeline(loose)}</div>
        </details>
      )}
    </div>
  );
}

function ArcEditor({
  group,
  arc,
  close,
  busy,
  onCancel,
  onSave,
}: {
  group: ChronicleGroup;
  arc?: ArcView;
  /** Clôture : le résumé de l'arc est demandé. */
  close: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: ArcInput) => void;
}) {
  const [title, setTitle] = useState(arc?.title ?? "");
  const [pitch, setPitch] = useState(arc?.pitch ?? "");
  const [summary, setSummary] = useState(arc?.summary ?? "");
  const hasOpen = group.arcs.some((a) => a.status === "open");
  const [launch, setLaunch] = useState(!hasOpen);
  const status = close ? "closed" : arc ? arc.status : launch ? "open" : "planned";

  return (
    <form
      className="chr-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ id: arc?.id ?? null, groupId: group.id, title, pitch, summary, status });
      }}
    >
      <h2 className="subtitle">{close ? `Clore l'arc « ${arc?.title} »` : arc ? `Modifier l'arc ${arc.number}` : `Nouvel arc · ${group.name}`}</h2>
      {!close && (
        <>
          <label className="field">
            <span className="label">Titre</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required placeholder="Ex. Ce qui dort sous la falaise" autoFocus />
          </label>
          <label className="field">
            <span className="label">Accroche</span>
            <textarea className="input textarea" rows={2} value={pitch} onChange={(e) => setPitch(e.target.value)} maxLength={600} placeholder="Une ou deux phrases pour donner envie, sans rien dévoiler." />
          </label>
        </>
      )}
      {(close || arc?.status === "closed") && (
        <label className="field">
          <span className="label">Résumé de l&apos;arc</span>
          <textarea
            className="input textarea"
            rows={5}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            maxLength={8000}
            placeholder="Ce que le groupe a vécu dans cet arc, en quelques lignes…"
            autoFocus={close}
          />
        </label>
      )}
      {!arc && (
        <label className="check">
          <input type="checkbox" checked={launch} onChange={(e) => setLaunch(e.target.checked)} disabled={hasOpen} />
          <span>{hasOpen ? "Un arc est déjà en cours : celui-ci sera préparé, caché des joueurs, jusqu'à ce que tu le lances." : "Lancer l'arc maintenant (sinon il reste préparé, caché des joueurs)"}</span>
        </label>
      )}
      <div className="pl-actions">
        <button className="btn" disabled={busy}>
          {close ? "Clore l'arc" : arc ? "Enregistrer" : launch && !hasOpen ? "Lancer l'arc" : "Préparer l'arc"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

/* ---------- Écrire une séance (MJ) ---------- */

type Row = { key: number; kind: string; text: string; characterIds: string[]; source?: string };

function SessionEditor({
  group,
  session,
  busy,
  onCancel,
  onSave,
}: {
  group: ChronicleGroup;
  session?: SessionView;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: SessionInput) => void;
}) {
  const [date, setDate] = useState(session?.date ?? group.suggestedDate);
  const [title, setTitle] = useState(session?.title ?? "");
  const [summary, setSummary] = useState(session?.summary ?? "");
  const [draft, setDraft] = useState(session?.draft ?? false);
  const [islandId, setIslandId] = useState<string>(session ? (session.island?.id ?? "") : (group.harborId ?? ""));
  const launchedArcs = group.arcs.filter((a) => a.status !== "planned");
  const [arcId, setArcId] = useState<string>(session ? (session.arcId ?? "") : (launchedArcs.find((a) => a.status === "open")?.id ?? ""));
  const [rows, setRows] = useState<Row[]>(
    () => session?.moments.map((m, i) => ({ key: i, kind: m.kind, text: m.text, characterIds: m.characters.map((c) => c.id), source: m.source })) ?? [],
  );
  const [nextKey, setNextKey] = useState(rows.length + 1);
  // Récapitulatif des liens [[…]] avant publication (null : on écrit encore).
  const [review, setReview] = useState<LinkProposal[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const links = parseLinks(summary);
  // Moments non vides (dans l'ordre enregistré) : leurs liens, ou l'entrée qu'ils proposent (rencontre, lieu, objet…).
  const filledMoments = rows.filter((r) => r.text.trim()).map((r) => ({ kind: r.kind, text: r.text }));
  const momentLinks = filledMoments.reduce((n, m) => n + parseLinks(m.text).length, 0);
  const momentSuggests = filledMoments.some((m) => CODEX_MOMENTS.includes(m.kind) || parseLinks(m.text).length > 0);
  const needsReview = links.length > 0 || momentSuggests;
  const used = new Set(rows.map((r) => r.source).filter(Boolean));
  const pending = group.pending.filter((e) => !used.has(e.source));

  const add = (row: Omit<Row, "key">) => {
    setRows((r) => [...r, { ...row, key: nextKey }]);
    setNextKey((k) => k + 1);
  };
  const update = (key: number, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const addEvent = (e: DetectedEvent) => add({ kind: e.kind, text: e.text, characterIds: [e.character.id], source: e.source });
  const input = (): SessionInput => ({ id: session?.id ?? null, groupId: group.id, date, title, summary, draft, islandId: islandId || null, arcId: arcId || null, moments: rows.map(({ kind, text, characterIds, source }) => ({ kind, text, characterIds, source })) });
  const publishLabel = session ? "Enregistrer" : "Publier la séance";

  return (
    <form
      className="chr-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        // Publication avec des liens : d'abord le récapitulatif. Un brouillon ne crée rien.
        if (!draft && needsReview && !review) {
          setChecking(true);
          setReviewError(null);
          try {
            const proposals = await previewLinksAction(group.id, session?.id ?? null, summary, filledMoments);
            // Rien à proposer (ex. un moment « Rencontre » déjà lié) : on publie directement.
            if (proposals.length === 0) {
              onSave(input());
              return;
            }
            setReview(proposals);
          } catch {
            setReviewError("Impossible de préparer le récapitulatif. Réessaie.");
          } finally {
            setChecking(false);
          }
          return;
        }
        onSave(input());
      }}
    >
      <h2 className="subtitle">{session ? `Modifier la séance ${session.number}` : `Nouvelle séance · ${group.name}`}</h2>
      <div className="chr-editor-row">
        <label className="field">
          <span className="label">Date</span>
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="field chr-grow">
          <span className="label">Titre</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required placeholder="Ex. La crypte du roi-liche" autoFocus />
        </label>
        {group.islands.length > 0 && (
          <label className="field">
            <span className="label">Escale (île)</span>
            <select className="input" value={islandId} onChange={(e) => setIslandId(e.target.value)}>
              <option value="">Aucune</option>
              {group.islands.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {launchedArcs.length > 0 && (
        <label className="field">
          <span className="label">Arc</span>
          <select className="input" value={arcId} onChange={(e) => setArcId(e.target.value)}>
            <option value="">Hors arc</option>
            {launchedArcs.map((a) => (
              <option key={a.id} value={a.id}>
                Arc {a.number} · {a.title}
                {a.status === "open" ? " (en cours)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span className="label">Résumé</span>
        <textarea
          className="input textarea"
          rows={5}
          value={summary}
          onChange={(e) => {
            setSummary(e.target.value);
            setReview(null);
          }}
          maxLength={8000}
          placeholder="Ce qui s'est passé, en quelques lignes…"
          onKeyDown={wrapOnBracket}
          aria-describedby="chr-links-help"
        />
        <span id="chr-links-help" className="chr-links-help muted small">
          {links.length > 0 ? (
            <>
              <strong>
                {links.length} lien{links.length > 1 ? "s" : ""} :
              </strong>{" "}
              {links.map((l) => (l.kind === "quest" ? `📜 ${l.target}` : l.target)).join(" · ")}
              {draft ? " (appliqués à la publication)" : ""}
            </>
          ) : (
            <>
              Sélectionne un nom et tape <kbd>[</kbd> pour le mettre entre <code>[[crochets]]</code> : il ira dans le Codex. Pour une quête :{" "}
              <code>[[quête: Titre]]</code>, <code>[[quête finie: Titre]]</code>, <code>[[quête échouée: Titre]]</code>.
            </>
          )}
        </span>
      </label>

      {pending.length > 0 && (
        <div className="chr-pending">
          <span className="label">Événements repérés, pas encore racontés</span>
          <ul>
            {pending.map((e) => (
              <li key={e.source}>
                <span aria-hidden="true">{momentKind(e.kind).icon}</span>
                <span className="chr-grow">{e.text}</span>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => addEvent(e)}>
                  ＋ Ajouter
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="stack">
        <span className="label">Moments marquants</span>
        <span className="muted small">
          Une rencontre, un lieu découvert ou un objet rare proposera son entrée dans le Codex à la publication (un boss ou un rebondissement aussi, à cocher).
          {momentLinks > 0 && ` ${momentLinks} lien${momentLinks > 1 ? "s" : ""} entre crochets dans les moments.`}
        </span>
        {rows.length === 0 && <p className="muted small">Aucun pour l&apos;instant. Choisis un type ci-dessous pour en ajouter un.</p>}
        {rows.map((r) => (
          <div key={r.key} className="chr-row">
            <select className="input chr-kind" value={r.kind} onChange={(e) => update(r.key, { kind: e.target.value })} aria-label="Type de moment">
              {MOMENT_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.icon} {k.label}
                </option>
              ))}
            </select>
            <input
              className="input chr-grow"
              value={r.text}
              onChange={(e) => {
                update(r.key, { text: e.target.value });
                setReview(null);
              }}
              onKeyDown={wrapOnBracket}
              maxLength={300}
              placeholder={PLACEHOLDERS[r.kind] ?? "Ce qui s'est passé"}
              aria-label="Description du moment"
            />
            <button type="button" className="icon-btn danger-text" onClick={() => setRows(rows.filter((x) => x.key !== r.key))} aria-label="Retirer ce moment">
              ×
            </button>
            {group.characters.length > 0 && (
              <div className="chr-who" role="group" aria-label="Personnages concernés">
                {group.characters.map((c) => {
                  const on = r.characterIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`chr-who-chip${on ? " on" : ""}`}
                      aria-pressed={on}
                      title={`${c.owner}${c.dead ? " · mort" : ""}`}
                      onClick={() => update(r.key, { characterIds: on ? r.characterIds.filter((x) => x !== c.id) : [...r.characterIds, c.id] })}
                    >
                      {c.dead && "🪦 "}
                      {c.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        {rows.length < MAX_MOMENTS && (
          <div className="chr-add" role="group" aria-label="Ajouter un moment">
            {MOMENT_KINDS.map((k) => (
              <button key={k.id} type="button" className="chr-add-btn" onClick={() => add({ kind: k.id, text: "", characterIds: [] })} title={`Ajouter : ${k.label}`}>
                <span aria-hidden="true">{k.icon}</span> {k.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={draft}
          onChange={(e) => {
            setDraft(e.target.checked);
            setReview(null);
          }}
        />
        <span>Brouillon (invisible des joueurs tant que tu ne le publies pas)</span>
      </label>
      {reviewError && (
        <p className="flash flash-error" role="alert">
          {reviewError}
        </p>
      )}
      {review ? (
        <LinkReview proposals={review} busy={busy} publishLabel={publishLabel} onBack={() => setReview(null)} onConfirm={(decisions) => onSave({ ...input(), links: decisions })} />
      ) : (
        <div className="pl-actions">
          <button className="btn" disabled={busy || checking}>
            {checking ? "Préparation…" : draft ? "Enregistrer le brouillon" : needsReview ? `${publishLabel}…` : publishLabel}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Annuler
          </button>
        </div>
      )}
    </form>
  );
}

const PLACEHOLDERS: Record<string, string> = {
  boss: "Ex. Victoire contre Vexoth le dragon noir",
  loot: "Ex. L'Épée des Murmures, trouvée dans la crypte",
  levelup: "Ex. Lyra devient Voleuse arcanique",
  death: "Ex. Brunhilde se sacrifie pour sauver le groupe",
  exploit: "Ex. Un 20 naturel pour désamorcer le piège",
  npc: "Ex. Maître Ossian, l'alchimiste aveugle",
  place: "Ex. La cité engloutie d'Ys",
  twist: "Ex. Le commanditaire était le méchant depuis le début",
  quote: "Ex. « J'ouvre la porte. » — célèbres derniers mots",
};

