// Tableau de bord du MJ (composant serveur) : le même décor que celui des joueurs (l'arc en cours comme une saison
// de série), avec les informations du MJ. L'épisode suivant en grand, avec ce qu'il reste à préparer ; les épisodes de
// l'arc ; la table (personnages, PV, CA, présence ou suivi) ; à droite les quêtes, le port, l'activité et le cimetière.
import Link from "next/link";
import type { AdminDashboard as Data, AdminSeat, AdminTodo } from "@/lib/adminDashboard";
import { formatCp } from "@/tools/marche/meta";
import IsleScene, { type Mood } from "./IsleScene";
import RailFocus from "./RailFocus";
import { NAV_ICONS } from "../navIcons";
import { ANCHOR, ARROW, CHECK, Glyph, clip, countdown, daysUntil, fmtDay, groupByAgo, hour, isle } from "./shared";

const fmtDate = (date: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date.slice(0, 10)}T12:00:00Z`));
const SEA = { id: "mer", name: "Pleine mer", color: "#3fb0e6", image: null };
/** Moment de la journée de chaque épisode : deux épisodes qui se suivent ne partagent jamais la même lumière. */
const MOODS: Mood[] = ["day", "dawn", "fog"];
/** Outil où se fait chaque tâche : son icône et le nom du bouton. */
const TOOL_OF: Record<string, { icon: string; go: string }> = {
  personnage: { icon: NAV_ICONS.personnage, go: "Personnages" },
  chronique: { icon: NAV_ICONS.chronique, go: "Chronique" },
  planning: { icon: NAV_ICONS.planning, go: "Planning" },
  marche: { icon: NAV_ICONS.marche, go: "Marché" },
  carte: { icon: NAV_ICONS.carte, go: "Carte" },
};
const toolOf = (href: string) => TOOL_OF[href.split("?")[0].split("/").pop() ?? ""] ?? { icon: NAV_ICONS.home, go: "Ouvrir" };
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Pastille d'un siège : la présence quand la séance est fixée, sinon ce que le MJ doit suivre. */
function seatState(s: AdminSeat, confirmed: boolean): { cls: string; text: string } {
  if (confirmed && s.character) return { cls: `p-${s.presence ?? "none"}`, text: s.presence === "yes" ? "À bord" : s.presence === "no" ? "Absent" : s.presence === "maybe" ? "Peut-être" : "Sans réponse" };
  if (s.waiting === "proposal") return { cls: "todo", text: "Fiche à valider" };
  if (s.waiting === "concept") return { cls: "p-maybe", text: "Concept" };
  if (!s.character) return { cls: "p-none", text: "Sans fiche" };
  if (s.character.levelReady) return { cls: "todo", text: `Niv. ${s.character.levelReady} préparé` };
  if (s.character.levelGranted) return { cls: "p-none", text: "Niv. accordé, pas monté" };
  return { cls: "p-yes", text: "À jour" };
}

function Task({ t }: { t: AdminTodo }) {
  const tool = toolOf(t.href);
  return (
    <Link href={t.href} className="sv-task">
      <span className="sv-task-ico" aria-hidden="true">
        <Glyph d={tool.icon} size={14} />
      </span>
      <span>
        <strong>{t.weight === "now" ? "À faire :" : "Avant la séance :"}</strong> {lower(t.label)}
        {t.detail && <span className="sv-task-sub"> · {t.detail}</span>}
      </span>
      <span className="sv-task-go">
        {tool.go} <Glyph d={ARROW} size={13} />
      </span>
    </Link>
  );
}

export default function AdminDashboard({ data, greeting }: { data: Data; greeting: string }) {
  if (!data.group)
    return (
      <div className="sv">
        <section className="sv-hero sv-hero-empty">
          <div className="sv-hero-copy">
            <h1 className="sv-title">{greeting}, maître du jeu</h1>
            <p className="sv-meta">Aucun groupe pour l&apos;instant. Crée ta première table dans l&apos;administration.</p>
            <Link href="/admin" className="sv-btn">
              Créer un groupe
            </Link>
          </div>
        </section>
      </div>
    );

  const next = data.next;
  const days = next ? daysUntil(next.date) : null;
  // Proposer ou fixer la date : le bouton du bandeau s'en charge, ce n'est pas une tâche de la liste.
  const todos = data.todos.filter((t) => t.id !== "dates" && t.id !== "fixer");
  const pressing = todos.filter((t) => t.weight !== "note");
  const notes = todos.filter((t) => t.weight === "note");
  const nextNumber = (data.story?.number ?? 0) + 1;
  // Le décor du bandeau : l'île de destination, sinon celle où mouille le Navire, sinon la pleine mer.
  const stage = next ? (data.nextIsland ?? data.harbor ?? SEA) : (data.harbor ?? data.nextIsland ?? SEA);
  const last = data.story;
  const confirmed = Boolean(next?.confirmed);

  return (
    <div className="sv sv-gm">
      <div className="sv-topline">
        <p>
          {greeting}, maître du jeu.{" "}
          {data.harbor ? (
            <>
              Le Navire de <strong>{data.group.name}</strong> est à quai à <span className="sv-isle" style={isle(data.harbor.color)}>{data.harbor.name}</span>
            </>
          ) : (
            <>
              Le Navire de <strong>{data.group.name}</strong> vogue en pleine mer
            </>
          )}
          {data.nextIsland && (
            <>
              , cap sur <span className="sv-isle" style={isle(data.nextIsland.color)}>{data.nextIsland.name}</span>
            </>
          )}
          .
        </p>
        <div className="sv-topline-tools">
          {data.groups.length > 1 && (
            <nav className="sv-groups" aria-label="Groupe affiché">
              {data.groups.map((g) => (
                <Link key={g.id} href={`/accueil?groupe=${g.id}`} className={`sv-chip${g.id === data.group!.id ? " on" : ""}`} aria-current={g.id === data.group!.id ? "true" : undefined}>
                  {g.name}
                  {g.todo > 0 && (
                    <span className="sv-chip-count num" aria-label={`${g.todo} à préparer`}>
                      {g.todo}
                    </span>
                  )}
                </Link>
              ))}
            </nav>
          )}
          <Link href="/outils/carte" className="sv-link">
            Carte de l&apos;archipel <Glyph d={ARROW} size={14} />
          </Link>
        </div>
      </div>

      {/* ---------- L'épisode suivant, et ce qu'il reste à préparer ---------- */}
      <section className="sv-hero" style={isle(stage.color)} aria-labelledby="db-today">
        <div className="sv-hero-art" aria-hidden="true">
          <IsleScene id={stage.id} name={stage.name} color={stage.color} image={stage.image} mood={next ? "dusk" : "day"} />
        </div>
        <div className="sv-hero-copy">
          {next ? (
            <>
              <h1 id="db-today" className="sv-title">
                {next.title}
                {data.nextIsland && (<><span className="visually-hidden"> : </span><span className="sv-title-sub">{data.nextIsland.name}</span></>)}
              </h1>
              <p className="sv-meta">
                {next.confirmed ? (
                  <>
                    <span className="sv-badge">Épisode suivant</span>
                    <span className="sv-cap">{fmtDay(next.date)}</span>
                    <span>{hour(next.start)}</span>
                    <strong className="sv-soon">{countdown(days, next.date, next.start).toLowerCase()}</strong>
                  </>
                ) : (
                  <>
                    <span className="sv-badge">Date à fixer</span>
                    <span>la plus demandée : {fmtDay(next.date)}</span>
                  </>
                )}
              </p>
              <div className="sv-presence">
                <Link href="/outils/planning" className={`sv-btn${next.confirmed ? " ghost" : ""}`}>
                  {next.confirmed ? "Ouvrir le planning" : "Fixer la date"}
                </Link>
                <p className="sv-aboard">
                  <strong className="num">{next.confirmed ? next.aboard : next.answered}</strong> sur {next.crew} {next.confirmed ? "à bord" : "ont répondu"}
                </p>
              </div>
              {next.missing.length > 0 && !next.confirmed && <p className="sv-missing">Sans réponse : {next.missing.join(", ")}.</p>}
            </>
          ) : (
            <>
              <h1 id="db-today" className="sv-title">
                {data.harbor ? `Escale à ${data.harbor.name}` : "En pleine mer"}
              </h1>
              <p className="sv-meta">
                <span className="sv-badge quiet">Entre deux épisodes</span>
                <span>Aucun sondage ouvert : les joueurs attendent tes propositions.</span>
              </p>
              <Link href="/outils/planning" className="sv-btn">
                Proposer des dates
              </Link>
              {last?.summary && (
                <p className="sv-recap">
                  <strong>
                    Précédemment, séance {last.number}
                    {last.island ? ` à ${last.island.name}` : ""} :
                  </strong>{" "}
                  {clip(last.summary, 190)}
                </p>
              )}
            </>
          )}

          {pressing.length > 0 ? (
            <ul className="sv-todo" aria-label="À préparer avant la séance">
              {pressing.map((t) => (
                <li key={t.id}>
                  <Task t={t} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="sv-ready">
              <span className="sv-ready-mark" aria-hidden="true">
                <Glyph d={CHECK} size={14} />
              </span>
              {next ? "Tout est prêt pour la prochaine séance : fiches, journal et port sont à jour." : "Rien d'autre ne t'attend pour l'instant."}
            </p>
          )}
        </div>
      </section>

      <div className="sv-deck">
        <div className="sv-main">
          {/* ---------- Les épisodes de l'arc en cours (sans arc : les dernières séances) ---------- */}
          <section className="sv-row" aria-labelledby="sv-season">
            <header className="sv-row-head">
              <h2 id="sv-season" className="sv-h">
                {data.arc ? (
                  <>
                    <span className="sv-quiet">Arc {data.arc.number} · </span>
                    {data.arc.title}
                  </>
                ) : (
                  "Dernières séances"
                )}
              </h2>
              <Link href="/outils/chronique" className="sv-link">
                Chronique {data.drafts > 0 && <span className="sv-chip-count num" aria-label={`${data.drafts} brouillon${data.drafts > 1 ? "s" : ""}`}>{data.drafts}</span>} <Glyph d={ARROW} size={14} />
              </Link>
            </header>
            {data.arc?.pitch && <p className="sv-sub">{clip(data.arc.pitch, 200)}</p>}
            {data.episodes.length === 0 && !next ? (
              <p className="sv-quiet">
                {data.arc ? "L'arc vient de commencer : publie le journal de sa première séance dans la chronique." : "Aucune séance publiée : le journal de la première séance apparaîtra ici."}
              </p>
            ) : (
              <ol className="sv-rail" id="sv-rail">
                {data.episodes.map((e) => (
                  <li key={e.number}>
                    <Link href="/outils/chronique" className="sv-tile">
                      <span className="sv-tile-art">
                        <IsleScene id={e.island?.id ?? `s${e.number}`} name={e.island?.name ?? "Pleine mer"} color={e.island?.color ?? SEA.color} image={e.island?.image} mood={e.island ? MOODS[e.number % MOODS.length] : "fog"} />
                        <span className="sv-tile-num">Séance {e.number}</span>
                        {e.summary && (
                          <span className="sv-tile-peek" aria-hidden="true">
                            <span>{clip(e.summary, 170)}</span>
                          </span>
                        )}
                      </span>
                      <span className="sv-tile-body">
                        <strong>{e.island?.name ?? (e.title || `Séance ${e.number}`)}</strong>
                        <span className="sv-tile-date">
                          {fmtDate(e.date)}
                          {e.title && e.island ? ` · ${e.title}` : ""}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
                {next && (
                  <li>
                    <a href="#db-today" className="sv-tile next">
                      <span className="sv-tile-art">
                        <IsleScene id={stage.id} name={stage.name} color={stage.color} image={stage.image} mood="dusk" />
                        <span className="sv-tile-num">Séance {nextNumber}</span>
                      </span>
                      <span className="sv-tile-body">
                        <strong>{data.nextIsland?.name ?? "Destination à annoncer"}</strong>
                        <span className="sv-tile-date">{next.confirmed ? `Prochain épisode · ${fmtDate(next.date)} · ${hour(next.start)}` : "Prochain épisode · date à fixer"}</span>
                      </span>
                    </a>
                  </li>
                )}
                {data.later.map((s, i) => (
                  <li key={`${s.date}-${i}`}>
                    <Link href="/outils/planning" className="sv-tile later">
                      <span className="sv-tile-art blank" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                        <span className="sv-tile-num">Séance {nextNumber + i + 1}</span>
                      </span>
                      <span className="sv-tile-body">
                        <strong>À venir</strong>
                        <span className="sv-tile-date">{s.confirmed ? `${fmtDate(s.date)} · ${hour(s.start)}` : `Sondage · ${fmtDate(s.date)}`}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
            <RailFocus railId="sv-rail" />
          </section>

          {/* ---------- La table ---------- */}
          <section className="sv-row" aria-labelledby="sv-crew">
            <header className="sv-row-head">
              <h2 id="sv-crew" className="sv-h">
                La table
              </h2>
              <Link href="/outils/personnage" className="sv-link">
                Personnages <Glyph d={ARROW} size={14} />
              </Link>
            </header>
            {data.seats.length === 0 ? (
              <p className="sv-quiet">Aucun joueur dans ce groupe. Ajoute-les depuis l&apos;administration.</p>
            ) : (
              <ul className="sv-crew">
                {data.seats.map((s) => {
                  const state = seatState(s, confirmed);
                  return (
                    <li key={s.player}>
                      <Link href="/outils/personnage" className="sv-mate">
                        <span className="sv-avatar" aria-hidden="true">
                          {(s.character?.name ?? s.player).charAt(0).toUpperCase()}
                        </span>
                        <span className="sv-mate-id">
                          <strong>{s.character?.name ?? s.player}</strong>
                          {s.character ? (
                            <>
                              <span>{s.player}</span>
                              <span className="sv-mate-meta">
                                {s.character.label.split(" · ").map((part) => (
                                  <span key={part}>{part}</span>
                                ))}
                              </span>
                            </>
                          ) : (
                            <span>Pas encore de personnage</span>
                          )}
                          {s.character && (
                            <span className="sv-mate-stats">
                              <span>
                                PV <strong className="num">{s.character.hpMax}</strong>
                              </span>
                              <span>
                                CA <strong className="num">{s.character.ac}</strong>
                              </span>
                            </span>
                          )}
                          <span className={`sv-state ${state.cls}`}>{state.text}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <aside className="sv-side" aria-label="Quêtes, port et vie à bord">
          {/* ---------- Pour mémoire ---------- */}
          {notes.length > 0 && (
            <section className="sv-panel" aria-labelledby="sv-notes">
              <header className="sv-row-head">
                <h2 id="sv-notes" className="sv-h small">
                  Pour mémoire
                </h2>
              </header>
              <ul className="sv-list">
                {notes.map((t) => (
                  <li key={t.id}>
                    <Link href={t.href}>
                      <span className="sv-list-main">
                        <span>{t.label}</span>
                        {t.detail && <span className="sv-quiet">{t.detail}</span>}
                      </span>
                      <Glyph d={ARROW} size={14} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* ---------- Les quêtes ---------- */}
          <section className="sv-panel" aria-labelledby="sv-quests">
            <header className="sv-row-head">
              <h2 id="sv-quests" className="sv-h small">
                Quêtes en cours
              </h2>
              <Link href="/outils/quetes" className="sv-link">
                Toutes <Glyph d={ARROW} size={14} />
              </Link>
            </header>
            {data.questsReady > 0 && (
              <p className="sv-sub">
                {data.questsReady} prête{data.questsReady > 1 ? "s" : ""} à lancer
              </p>
            )}
            {data.quests.length === 0 ? (
              <p className="sv-quiet">Aucune quête en cours.</p>
            ) : (
              <ul className="sv-list">
                {data.quests.slice(0, 5).map((q) => (
                  <li key={q.id}>
                    <Link href={`/outils/quetes?quete=${q.id}`}>
                      <span className="sv-list-main">
                        <span>
                          {q.title}
                          {q.hidden && <span className="sv-tag">Cachée</span>}
                        </span>
                        {q.giver && <span className="sv-quiet">{q.giver}</span>}
                      </span>
                      <Glyph d={ARROW} size={14} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ---------- Le port ---------- */}
          <section className="sv-panel" aria-labelledby="sv-port">
            <header className="sv-row-head">
              <h2 id="sv-port" className="sv-h small">
                {data.harbor ? (
                  <>
                    Le port de <span className="sv-isle" style={isle(data.harbor.color)}>{data.harbor.name}</span>
                  </>
                ) : (
                  "Le port"
                )}
              </h2>
              {data.port && data.port.spentCp > 0 && (
                <strong className="num sv-gold" title="Dépensé depuis l'arrivée au port">
                  {formatCp(data.port.spentCp)}
                </strong>
              )}
            </header>
            {!data.port ? (
              <p className="sv-quiet">Le Navire est en mer. Fais-le jeter l&apos;ancre depuis la carte pour ouvrir un port.</p>
            ) : (
              <>
                <p className="sv-sub">
                  {data.port.shops === 0 ? "Aucune échoppe ouverte" : `${data.port.shops} échoppe${data.port.shops > 1 ? "s" : ""} ouverte${data.port.shops > 1 ? "s" : ""}`} ·{" "}
                  {data.port.purchases.length === 0 ? "aucun achat depuis l'arrivée" : "achats depuis l'arrivée"}
                </p>
                {data.port.purchases.length > 0 && (
                  <ul className="sv-list">
                    {data.port.purchases.map((p, i) => (
                      <li key={i}>
                        <Link href="/outils/marche">
                          <span className="sv-list-main">
                            <span>{p.who}</span>
                            <span className="sv-quiet">{p.what}</span>
                          </span>
                          <span className="num sv-gold">{formatCp(p.totalCp)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <Link href="/outils/marche" className="sv-btn ghost sv-btn-small">
                  {data.port.shops === 0 ? "Ouvrir une échoppe" : "Gérer le marché"}
                </Link>
              </>
            )}
          </section>

          {/* ---------- Activité à bord ---------- */}
          <section className="sv-panel" aria-labelledby="sv-feed">
            <header className="sv-row-head">
              <h2 id="sv-feed" className="sv-h small">
                Activité à bord
              </h2>
            </header>
            {data.activity.length === 0 ? (
              <p className="sv-quiet">Calme plat : rien ne s&apos;est passé entre les séances pour l&apos;instant.</p>
            ) : (
              <ol className="sv-feed">
                {groupByAgo(data.activity.slice(0, 5)).map((g) => (
                  <li key={g.label}>
                    <p className="sv-feed-when">{g.label}</p>
                    <ul>
                      {g.items.map((a) => {
                        const line = (
                          <>
                            <span className="sv-feed-icon" aria-hidden="true">
                              {a.initial === "⚓" ? <Glyph d={ANCHOR} size={13} /> : a.initial}
                            </span>
                            <span>{a.text}</span>
                          </>
                        );
                        return <li key={a.id}>{a.href ? <Link href={a.href}>{line}</Link> : <span>{line}</span>}</li>;
                      })}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* ---------- Le cimetière ---------- */}
          {data.graves.length > 0 && (
            <section className="sv-panel" aria-labelledby="sv-graves">
              <header className="sv-row-head">
                <h2 id="sv-graves" className="sv-h small">
                  Cimetière
                </h2>
                <Link href="/outils/cimetiere" className="sv-link">
                  Tout voir <Glyph d={ARROW} size={14} />
                </Link>
              </header>
              <ul className="sv-list">
                {data.graves.map((g, i) => (
                  <li key={i}>
                    <Link href="/outils/cimetiere">
                      <span className="sv-list-main">
                        <span>{g.name}</span>
                        <span className="sv-quiet">{g.label}</span>
                      </span>
                      <span className="sv-quiet">{fmtDate(g.diedAt)}</span>
                    </Link>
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
