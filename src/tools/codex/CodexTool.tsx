"use client";
// Codex : ce que le groupe sait du monde. Le MJ écrit les entrées (cachées), puis les dévoile au fil des séances :
// « entendue » (le nom et la rumeur) ou « connue » (le texte, et ce que le groupe a appris).
// Les joueurs lisent et laissent leurs notes, signées par leur personnage ; elles ne changent jamais le texte du MJ.

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import type { CodexFamily, CodexState } from "@/lib/db";
import type { ToolPlayer } from "../registry";
import {
  addCodexNoteAction,
  deleteCodexEntryAction,
  deleteCodexLearnedAction,
  deleteCodexNoteAction,
  getCodexAction,
  revealCodexAction,
  saveCodexEntryAction,
  type CodexEntryInput,
  type CodexEntryView,
  type CodexGroup,
  type CodexResult,
  type CodexReveal,
  type CodexView,
} from "./actions";
import { CODEX_FAMILIES, CODEX_STATE } from "./meta";

type Run = (p: Promise<CodexResult>) => Promise<boolean>;
const STATES: CodexState[] = ["hidden", "heard", "known"];

export default function CodexTool({ player, initial }: { player: ToolPlayer; initial?: CodexView }) {
  const [view, setView] = useState<CodexView | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const [tab, setTab] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Lien de la chronique (MJ) : /outils/codex?seance=<id> ouvre le panneau « Dévoiler » sur cette séance.
  const [revealAt, setRevealAt] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const entry = params.get("entree");
    const seance = params.get("seance");
    if (entry) setOpen(entry);
    if (seance) setRevealAt(seance);
    if (entry || seance) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!initial)
      getCodexAction()
        .then(setView)
        .catch(() => setError("Impossible d'ouvrir le Codex."));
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

  const go = (id: string | null) => {
    setOpen(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (!view) return error ? <p className="flash flash-error">{error}</p> : <p className="muted">On ouvre le Codex…</p>;
  if (view.groups.length === 0) return <p className="muted">{view.isAdmin ? "Crée d'abord un groupe de jeu dans l'administration." : "Tu ne fais partie d'aucun groupe."}</p>;
  const openGroup = open ? view.groups.find((g) => g.entries.some((e) => e.id === open)) : undefined;
  const revealGroup = revealAt ? view.groups.find((g) => g.sessions.some((s) => s.id === revealAt)) : undefined;
  const current = view.groups.find((g) => g.id === tab) ?? openGroup ?? revealGroup ?? view.groups[0];
  const entry = current.entries.find((e) => e.id === open);

  return (
    <div className="stack-lg">
      {view.groups.length > 1 && !entry && (
        <nav className="cs-group-tabs" role="tablist" aria-label="Groupes">
          {view.groups.map((g) => (
            <button key={g.id} type="button" role="tab" aria-selected={g.id === current.id} className={`cs-group-tab${g.id === current.id ? " on" : ""}`} onClick={() => setTab(g.id)}>
              <span className="cs-group-tab-name">👥 {g.name}</span>
              <span className="muted small">{g.entries.filter((e) => e.state !== "hidden").length} entrées dévoilées</span>
            </button>
          ))}
        </nav>
      )}
      {error && (
        <p className="flash flash-error" role="alert">
          {error}
        </p>
      )}
      {entry ? (
        <EntryPage key={entry.id} entry={entry} group={current} isAdmin={view.isAdmin} busy={busy} run={run} onOpen={go} />
      ) : (
        <Index key={current.id} group={current} isAdmin={view.isAdmin} playerName={player.name} busy={busy} run={run} onOpen={go} revealAt={revealGroup?.id === current.id ? revealAt : null} />
      )}
    </div>
  );
}

/* ---------- L'index ---------- */

function Index({
  group,
  isAdmin,
  playerName,
  busy,
  run,
  onOpen,
  revealAt,
}: {
  group: CodexGroup;
  isAdmin: boolean;
  playerName: string;
  busy: boolean;
  run: Run;
  onOpen: (id: string) => void;
  revealAt: string | null;
}) {
  const [family, setFamily] = useState<CodexFamily | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const q = query.trim().toLocaleLowerCase("fr");
  const fresh = group.entries.filter((e) => e.fresh);
  const latest = group.sessions[0];
  const sections = CODEX_FAMILIES.filter((f) => !family || f.id === family)
    .map((f) => ({ ...f, items: group.entries.filter((e) => e.family === f.id && (!q || e.name.toLocaleLowerCase("fr").includes(q))) }))
    .filter((f) => f.items.length > 0);

  return (
    <div className="stack-lg">
      <p className="muted">
        {isAdmin
          ? "Écris tes entrées à l'avance : elles naissent cachées. Après une séance, dévoile ce que le groupe a entendu ou appris. Tes notes de MJ ne sont jamais montrées aux joueurs."
          : `Ce que ton groupe a découvert de l'archipel, ${playerName}.`}
      </p>

      {isAdmin ? (
        <>
          <RevealPanel key={revealAt ?? "panel"} group={group} busy={busy} run={run} initialSession={revealAt} />
          {creating ? (
            <EntryEditor
              group={group}
              busy={busy}
              onCancel={() => setCreating(false)}
              onSave={async (input) => {
                if (await run(saveCodexEntryAction(input))) setCreating(false);
              }}
            />
          ) : (
            <div>
              <button type="button" className="btn" onClick={() => setCreating(true)}>
                ＋ Écrire une entrée
              </button>
            </div>
          )}
        </>
      ) : (
        fresh.length > 0 && (
          <div className="cx-new">
            <b>Nouveau{latest ? ` depuis la séance ${latest.number}` : ""} :</b>
            {fresh.map((e) => (
              <button key={e.id} type="button" className="cx-link" onClick={() => onOpen(e.id)}>
                {e.name}
              </button>
            ))}
          </div>
        )
      )}

      {group.entries.length > 0 && (
        <div className="cx-tools">
          <input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher une entrée…" aria-label="Chercher une entrée" />
          <div className="cx-filters" role="group" aria-label="Familles">
            {[null, ...CODEX_FAMILIES.map((f) => f.id)].map((id) => (
              <button key={id ?? "all"} type="button" className="cx-filter" aria-pressed={family === id} onClick={() => setFamily(id)}>
                {id ? CODEX_FAMILIES.find((f) => f.id === id)!.label : "Tout"}
              </button>
            ))}
          </div>
        </div>
      )}

      {group.entries.length === 0 ? (
        <div className="cem-empty">
          <span aria-hidden="true">📚</span>
          <p className="muted">{isAdmin ? "Aucune entrée pour ce groupe. Commence par un peuple, un lieu ou un personnage qu'ils vont croiser." : "Le Codex est encore vide. Il se remplira au fil de vos découvertes."}</p>
        </div>
      ) : sections.length === 0 ? (
        <div className="cem-empty">
          <span aria-hidden="true">🔎</span>
          <p className="muted">Aucune entrée ne correspond. Peut-être une découverte à venir…</p>
        </div>
      ) : (
        sections.map((s) => (
          <section key={s.id} className="stack">
            <h2 className="pl-section-title">
              {s.label} ({s.items.length})
            </h2>
            <div className="qt-grid">
              {s.items.map((e) => (
                <EntryCard key={e.id} entry={e} isAdmin={isAdmin} onOpen={() => onOpen(e.id)} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function StateChip({ entry: e }: { entry: Pick<CodexEntryView, "state" | "session"> }) {
  const st = CODEX_STATE[e.state];
  return (
    <span className={`chip ${st.chip}`}>
      {st.icon} {st.label}
      {e.session && e.state !== "hidden" && ` · séance ${e.session.number}`}
    </span>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

function EntryCard({ entry: e, isAdmin, onOpen }: { entry: CodexEntryView; isAdmin: boolean; onOpen: () => void }) {
  const teaser = e.state === "heard" ? (e.rumor ? `On raconte que ${e.rumor}` : "Un nom entendu, rien de plus.") : firstLine(e.body);
  const sessions = [...new Set(e.learned.map((l) => l.session?.number).filter(Boolean))];
  return (
    <article className={`qt-card cx-card s-${e.state}${e.state === "hidden" ? " hidden" : ""}`}>
      <header className="qt-head">
        <div className="stack-xs">
          <span className="cx-kind">{e.kind || CODEX_FAMILIES.find((f) => f.id === e.family)?.kind}</span>
          <h3 className="qt-title">
            <button type="button" className="qt-title-btn cx-stretch" onClick={onOpen}>
              {e.name}
            </button>
          </h3>
        </div>
        <span className="chips">
          {e.fresh && !isAdmin && <span className="chip chip-accent">Nouveau</span>}
          <StateChip entry={e} />
        </span>
      </header>
      {teaser && <p className="qt-desc cx-teaser">{teaser}</p>}
      {isAdmin && e.state === "hidden" && e.secret && <p className="muted small">MJ · {firstLine(e.secret)}</p>}
      <p className="muted small">
        {e.notes.length ? plural(e.notes.length, "note") + " du groupe" : "Pas encore de note"}
        {sessions.length > 0 && ` · séance${sessions.length > 1 ? "s" : ""} ${sessions.join(", ")}`}
      </p>
    </article>
  );
}

const firstLine = (s: string) => {
  const p = s.split(/\n\s*\n/)[0]?.trim() ?? "";
  return p.length > 180 ? p.slice(0, 177).trimEnd() + "…" : p;
};

/* ---------- Dévoiler après une séance (MJ) ---------- */

function RevealPanel({ group, busy, run, initialSession }: { group: CodexGroup; busy: boolean; run: Run; initialSession: string | null }) {
  const [sessionId, setSessionId] = useState(initialSession ?? group.sessions[0]?.id ?? "");
  const [states, setStates] = useState<Record<string, CodexState>>({});
  const [learned, setLearned] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);
  const entries = group.entries;
  const changes: CodexReveal[] = entries
    .map((e) => ({ entryId: e.id, state: states[e.id] ?? e.state, learned: (learned[e.id] ?? "").trim() }))
    .filter((r) => r.state !== entries.find((e) => e.id === r.entryId)!.state || (r.state === "known" && r.learned));
  const session = group.sessions.find((s) => s.id === sessionId);
  if (entries.length === 0) return null;

  return (
    <details className="cx-mj" open={Boolean(initialSession)}>
      <summary className="pl-section-title">Dévoiler après une séance</summary>
      <form
        className="stack"
        onSubmit={async (ev) => {
          ev.preventDefault();
          if (changes.length === 0) return;
          if (await run(revealCodexAction(group.id, sessionId || null, changes))) {
            setStates({});
            setLearned({});
            setDone(`${plural(changes.length, "entrée")} mise${changes.length > 1 ? "s" : ""} à jour${session ? ` à la séance ${session.number}` : ""}.`);
          }
        }}
      >
        <label className="field">
          <span className="label">Séance</span>
          <select className="input" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            {group.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                Séance {s.number} · {s.title}
              </option>
            ))}
            <option value="">Hors séance</option>
          </select>
        </label>
        <ul className="cx-reveal">
          {entries.map((e) => {
            const st = states[e.id] ?? e.state;
            return (
              <li key={e.id}>
                <div className="cx-reveal-row">
                  <span className="cx-reveal-name">{e.name}</span>
                  <select
                    className="input cx-reveal-state"
                    value={st}
                    aria-label={`État de ${e.name}`}
                    onChange={(ev) => {
                      setDone(null);
                      setStates({ ...states, [e.id]: ev.target.value as CodexState });
                    }}
                  >
                    {STATES.map((s) => (
                      <option key={s} value={s}>
                        {CODEX_STATE[s].label}
                      </option>
                    ))}
                  </select>
                </div>
                {st === "known" && st === e.state && learned[e.id] === undefined && (
                  <button type="button" className="cx-back cx-add-learned" onClick={() => setLearned({ ...learned, [e.id]: "" })}>
                    ＋ Ce qu&apos;ils ont appris à cette séance
                  </button>
                )}
                {st === "known" && (st !== e.state || learned[e.id] !== undefined) && (
                  <input
                    className="input"
                    value={learned[e.id] ?? ""}
                    onChange={(ev) => {
                      setDone(null);
                      setLearned({ ...learned, [e.id]: ev.target.value });
                    }}
                    maxLength={1000}
                    placeholder="Ce qu'ils ont appris à cette séance (facultatif)"
                    aria-label={`Ce que le groupe a appris sur ${e.name}`}
                  />
                )}
              </li>
            );
          })}
        </ul>
        <div className="pl-actions">
          <button className="btn btn-small" disabled={busy || changes.length === 0}>
            {changes.length ? `Dévoiler (${changes.length})` : "Rien à changer"}
          </button>
          {done && (
            <span className="muted small" role="status">
              {done}
            </span>
          )}
        </div>
      </form>
    </details>
  );
}

/* ---------- Une entrée ---------- */

function EntryPage({ entry: e, group, isAdmin, busy, run, onOpen }: { entry: CodexEntryView; group: CodexGroup; isAdmin: boolean; busy: boolean; run: Run; onOpen: (id: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const byId = useMemo(() => new Map(group.entries.map((x) => [x.id, x])), [group.entries]);
  const related = e.related.map((id) => byId.get(id)).filter((x): x is CodexEntryView => Boolean(x));
  const sessions = [...new Map([e.session, ...e.learned.map((l) => l.session)].filter((s) => s !== null).map((s) => [s!.id, s!])).values()].sort((a, b) => a.number - b.number);
  const showBody = e.state === "known" || isAdmin;

  return (
    <div className="stack-lg">
      <div className="stack-xs">
        <button type="button" className="cx-back" onClick={() => onOpen(null)}>
          ‹ Tout le Codex
        </button>
        <h2 className="cx-name">{e.name}</h2>
        <span className="chips">
          <span className="chip">{e.kind || CODEX_FAMILIES.find((f) => f.id === e.family)?.kind}</span>
          {e.place && <span className="chip">🏝️ {e.place.name}</span>}
          <StateChip entry={e} />
        </span>
      </div>

      <div className="cx-entry">
        <div className="stack-lg cx-main">
          {isAdmin &&
            (editing ? (
              <EntryEditor
                group={group}
                entry={e}
                busy={busy}
                onCancel={() => setEditing(false)}
                onSave={async (input) => {
                  if (await run(saveCodexEntryAction(input))) setEditing(false);
                }}
              />
            ) : (
              <MjBlock entry={e} group={group} busy={busy} run={run} onEdit={() => setEditing(true)} onDeleted={() => onOpen(null)} />
            ))}

          {(e.state === "heard" || (isAdmin && e.rumor)) && e.rumor && (
            <p className="cx-rumor">
              <b>On raconte que </b>
              {e.rumor}
            </p>
          )}
          {e.state === "heard" && !e.rumor && !isAdmin && <p className="muted">Un nom entendu, rien de plus pour l&apos;instant.</p>}

          {showBody && e.body && (
            <div className="cx-body">
              {e.body.split(/\n\s*\n/).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          )}

          {showBody && e.learned.length > 0 && (
            <section className="stack cx-learned">
              <h3 className="pl-section-title">Ce que le groupe a appris</h3>
              <ol className="chr-timeline">
                {e.learned.map((l, i) => (
                  <li key={l.id} className={`chr-item${i === e.learned.length - 1 ? " latest" : ""}`}>
                    <span className="chr-node" aria-hidden="true">
                      {l.session?.number ?? "·"}
                    </span>
                    <article className="chr-card">
                      <span className="chr-date">{l.session ? `Séance ${l.session.number} · ${fmtDate(l.session.date)}` : "Hors séance"}</span>
                      <p className="chr-summary">{l.text}</p>
                      {isAdmin && (
                        <button type="button" className="btn btn-ghost btn-small pl-delete cx-learned-del" disabled={busy} onClick={() => void run(deleteCodexLearnedAction(e.id, l.id))}>
                          Retirer
                        </button>
                      )}
                    </article>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="stack">
            <h3 className="pl-section-title">Notes du groupe</h3>
            <p className="muted small">{isAdmin ? "Les hypothèses des joueurs. Elles ne changent jamais ton texte." : "Hypothèses, souvenirs, soupçons. Signées par ton personnage, visibles par tout le groupe."}</p>
            <ul className="cx-notes">
              {e.notes.length === 0 && <li className="muted small">Personne n&apos;a encore rien noté ici.</li>}
              {e.notes.map((n) => (
                <li key={n.id} className={`chr-moment${n.mine ? " mine" : ""}`}>
                  <span className="avatar" aria-hidden="true">
                    {n.author.charAt(0).toUpperCase()}
                  </span>
                  <span className="stack-xs cx-note-text">
                    <strong className="small">{n.author}</strong>
                    <span>{n.text}</span>
                  </span>
                  {(n.mine || isAdmin) && (
                    <button type="button" className="icon-btn cx-note-del" aria-label="Retirer cette note" title="Retirer" disabled={busy} onClick={() => void run(deleteCodexNoteAction(n.id))}>
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!isAdmin && (
              <form
                className="cx-compose"
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  if (note.trim() && (await run(addCodexNoteAction(e.id, note)))) setNote("");
                }}
              >
                <textarea className="input textarea" rows={3} value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={1500} placeholder={`Ta note, signée ${group.signAs}…`} aria-label="Ta note" />
                <button className="btn" disabled={busy || !note.trim()}>
                  Ajouter ma note
                </button>
              </form>
            )}
          </section>
        </div>

        <aside className="cx-side">
          {e.place && (
            <section className="stack">
              <h3 className="cx-h">Sur la carte</h3>
              {e.place.mapImage && (
                <figure className="cx-map">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={e.place.mapImage} alt={`Carte : ${e.place.region ?? e.place.name}`} loading="lazy" />
                  <figcaption className="chip">🏝️ {e.place.region ? `${e.place.name} · ${e.place.region}` : e.place.name}</figcaption>
                </figure>
              )}
              <Link href="/outils/carte" className="btn btn-ghost btn-small cx-self-start">
                Ouvrir la carte
              </Link>
            </section>
          )}
          {sessions.length > 0 && (
            <section className="stack">
              <h3 className="cx-h">Dans la chronique</h3>
              <ul className="cx-list">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <span>
                      Séance {s.number} · {s.title}
                    </span>
                    <Link href="/outils/chronique" className="muted small">
                      Lire ›
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {e.quests.length > 0 && (
            <section className="stack">
              <h3 className="cx-h">Quêtes</h3>
              <ul className="cx-list">
                {e.quests.map((q) => (
                  <li key={q.id}>
                    <Link href={`/outils/quetes?quete=${q.id}`}>{q.title}</Link>
                    {q.status === "open" && <span className="chip chip-accent">⏳ En cours</span>}
                    {q.status === "done" && <span className="chip chip-ok">✓ Accomplie</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {related.length > 0 && (
            <section className="stack">
              <h3 className="cx-h">Voir aussi</h3>
              <ul className="cx-list">
                {related.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="cx-link" onClick={() => onOpen(r.id)}>
                      {r.name}
                    </button>
                    <StateChip entry={r} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

const fmtDate = (d: string) => {
  const t = new Date(`${d}T12:00:00`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
};

function MjBlock({ entry: e, group, busy, run, onEdit, onDeleted }: { entry: CodexEntryView; group: CodexGroup; busy: boolean; run: Run; onEdit: () => void; onDeleted: () => void }) {
  const [sessionId, setSessionId] = useState(group.sessions[0]?.id ?? "");
  const [learned, setLearned] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = async (state: CodexState, text = "") => {
    if (await run(revealCodexAction(group.id, sessionId || null, [{ entryId: e.id, state, learned: text }]))) setLearned("");
  };

  return (
    <section className="cx-mj">
      <h3 className="pl-section-title">Pour le MJ</h3>
      <div className="cx-mj-row">
        <div className="cx-view" role="group" aria-label="État de l'entrée">
          {STATES.map((s) => (
            <button key={s} type="button" aria-pressed={e.state === s} disabled={busy} onClick={() => e.state !== s && void set(s)}>
              {CODEX_STATE[s].label}
            </button>
          ))}
        </div>
        {group.sessions.length > 0 && (
          <select className="input cx-mj-session" value={sessionId} onChange={(ev) => setSessionId(ev.target.value)} aria-label="Séance du dévoilement">
            {group.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                à la séance {s.number}
              </option>
            ))}
            <option value="">hors séance</option>
          </select>
        )}
      </div>
      {e.state === "known" && (
        <form
          className="cx-mj-row"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (learned.trim()) void set("known", learned);
          }}
        >
          <input className="input cx-grow" value={learned} onChange={(ev) => setLearned(ev.target.value)} maxLength={1000} placeholder="Ajouter ce qu'ils ont appris…" aria-label="Ce que le groupe a appris" />
          <button className="btn btn-small" disabled={busy || !learned.trim()}>
            Ajouter
          </button>
        </form>
      )}
      {e.secret && (
        <p className="small cx-secret">
          <b>Tes notes :</b> {e.secret}
        </p>
      )}
      <div className="pl-actions">
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={onEdit}>
          Modifier l&apos;entrée
        </button>
        {confirmDelete ? (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-small pl-delete"
              disabled={busy}
              onClick={async () => {
                if (await run(deleteCodexEntryAction(e.id))) onDeleted();
              }}
            >
              Supprimer pour de bon
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmDelete(false)}>
              Garder
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost btn-small pl-delete" disabled={busy} onClick={() => setConfirmDelete(true)}>
            Supprimer
          </button>
        )}
      </div>
    </section>
  );
}

/* ---------- Écrire une entrée (MJ) ---------- */

function EntryEditor({ group, entry, busy, onCancel, onSave }: { group: CodexGroup; entry?: CodexEntryView; busy: boolean; onCancel: () => void; onSave: (input: CodexEntryInput) => void }) {
  const [family, setFamily] = useState<CodexFamily>(entry?.family ?? "peuples");
  const [kind, setKind] = useState(entry?.kind ?? "");
  const [name, setName] = useState(entry?.name ?? "");
  const [rumor, setRumor] = useState(entry?.rumor ?? "");
  const [body, setBody] = useState(entry?.body ?? "");
  const [secret, setSecret] = useState(entry?.secret ?? "");
  const [islandId, setIslandId] = useState(entry?.islandId ?? "");
  const [related, setRelated] = useState<string[]>(entry?.related ?? []);
  const [questIds, setQuestIds] = useState<string[]>(entry?.questIds ?? []);
  const others = group.entries.filter((x) => x.id !== entry?.id);
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <form
      className="chr-editor"
      onSubmit={(ev) => {
        ev.preventDefault();
        onSave({ id: entry?.id ?? null, groupId: group.id, family, kind, name, rumor, body, secret, islandId: islandId || null, related, questIds });
      }}
    >
      <h2 className="subtitle">{entry ? "Modifier l'entrée" : `Nouvelle entrée · ${group.name}`}</h2>
      {!entry && <p className="muted small">Elle naît cachée : personne d&apos;autre que toi ne la voit avant que tu la dévoiles.</p>}
      <div className="chr-editor-row">
        <label className="field chr-grow">
          <span className="label">Nom</span>
          <input className="input" value={name} onChange={(ev) => setName(ev.target.value)} maxLength={120} required autoFocus placeholder="Ex. Les Héritiers" />
        </label>
        <label className="field">
          <span className="label">Famille</span>
          <select className="input" value={family} onChange={(ev) => setFamily(ev.target.value as CodexFamily)}>
            {CODEX_FAMILIES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Précision (facultatif)</span>
          <input className="input" value={kind} onChange={(ev) => setKind(ev.target.value)} maxLength={60} placeholder={CODEX_FAMILIES.find((f) => f.id === family)?.kind} />
        </label>
      </div>
      <label className="field">
        <span className="label">La rumeur (ce qu&apos;ils entendent avant d&apos;en savoir plus)</span>
        <input className="input" value={rumor} onChange={(ev) => setRumor(ev.target.value)} maxLength={1000} placeholder="On raconte que… le Voïvode ne se montre jamais avant la nuit tombée." />
      </label>
      <label className="field">
        <span className="label">Le texte (ce que le groupe sait, une fois l&apos;entrée connue)</span>
        <textarea className="input textarea" rows={5} value={body} onChange={(ev) => setBody(ev.target.value)} maxLength={8000} placeholder="Une ligne vide sépare les paragraphes." />
      </label>
      <label className="field">
        <span className="label">Tes notes de MJ (jamais montrées)</span>
        <textarea className="input textarea" rows={2} value={secret} onChange={(ev) => setSecret(ev.target.value)} maxLength={4000} placeholder="Un rappel, ou « voir Notion »." />
      </label>
      {group.islands.length > 0 && (
        <label className="field">
          <span className="label">Sur la carte (facultatif)</span>
          <select className="input" value={islandId} onChange={(ev) => setIslandId(ev.target.value)}>
            <option value="">Aucun lieu</option>
            {group.islands.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {others.length > 0 && (
        <div className="stack-xs">
          <span className="label">Voir aussi (facultatif)</span>
          <div className="chr-who">
            {others.map((x) => (
              <button key={x.id} type="button" className={`chr-who-chip${related.includes(x.id) ? " on" : ""}`} aria-pressed={related.includes(x.id)} onClick={() => toggle(related, setRelated, x.id)}>
                {x.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {group.quests.length > 0 && (
        <div className="stack-xs">
          <span className="label">Quêtes liées (facultatif)</span>
          <div className="chr-who">
            {group.quests.map((q) => (
              <button key={q.id} type="button" className={`chr-who-chip${questIds.includes(q.id) ? " on" : ""}`} aria-pressed={questIds.includes(q.id)} onClick={() => toggle(questIds, setQuestIds, q.id)}>
                {q.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="pl-actions">
        <button className="btn" disabled={busy}>
          {entry ? "Enregistrer" : "Créer l'entrée"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}
