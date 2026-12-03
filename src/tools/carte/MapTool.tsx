"use client";
// Carte : un onglet pour la carte globale de l'archipel (les régions y sont dessinées), puis un onglet par région.
// Sur chaque carte, trois types de points : îles, villes (sur une île) et lieux (forêt, montagne, ruine…).
// Le voyage du groupe se trace étape par étape : en bateau (tirets), à pied (pointillés) ou par téléportation (sans trait).
// Le Navire a sa propre position : il bouge sans l'équipage.

import { useEffect, useRef, useState, useTransition, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import type { ToolPlayer } from "../registry";
import type { Travel } from "@/lib/db";
import {
  deleteIslandAction,
  deleteRegionAction,
  getMapAction,
  goToAction,
  moveIslandAction,
  moveStepAction,
  removeLastStepAction,
  saveIslandAction,
  saveRegionAction,
  setHarborAction,
  setMapImageAction,
  setNextAction,
  setStepTravelAction,
  type IslandView,
  type MapGroup,
  type MapResult,
  type MapView,
  type RegionView,
} from "./actions";
import {
  ISLAND_STATUS,
  ISLE_COLORS,
  PLACEHOLDER_MAP,
  PLACE_KINDS,
  POINT_KINDS,
  REGION_COLORS,
  SEA_COLOR,
  TRAVELS,
  islandShape,
  pairs,
  type IslandStatusId,
  type PlaceKindId,
  type PointKindId,
} from "./meta";

type Run = (p: Promise<MapResult>) => Promise<boolean>;
const W = 1000;
const H = 600;
const TRAVEL_IDS: Travel[] = ["sea", "foot", "tp"];
const KIND_IDS: PointKindId[] = ["isle", "town", "place"];
const ZOOMS = [1, 1.5, 2, 3];

export default function MapTool({ player, initial }: { player: ToolPlayer; initial?: MapView }) {
  // Données préchargées par la page serveur : l'outil s'affiche dès le HTML, sans aller-retour.
  const [view, setView] = useState<MapView | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const [tab, setTab] = useState<string | null>(null);

  useEffect(() => {
    if (!initial)
      getMapAction()
        .then(setView)
        .catch(() => setError("Impossible de déplier la carte."));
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

  if (!view) return error ? <p className="flash flash-error">{error}</p> : <p className="muted">On déplie la carte…</p>;
  if (view.groups.length === 0) return <p className="muted">{view.isAdmin ? "Crée d'abord un groupe de jeu dans l'administration." : "Tu ne fais partie d'aucun groupe."}</p>;
  const current = view.groups.find((g) => g.id === tab) ?? view.groups[0];

  return (
    <div className="stack-lg">
      <p className="muted">
        {view.isAdmin
          ? "Un onglet pour l'archipel, un par région. Ajoute les îles, les villes et les lieux, puis trace le voyage du groupe : en bateau, à pied ou par téléportation."
          : `Les cartes que ton équipage connaît, ${player.name}. Choisis un point pour lire ce qu'on en sait.`}
      </p>
      {view.groups.length > 1 && (
        <nav className="cs-group-tabs" role="tablist" aria-label="Groupes">
          {view.groups.map((g) => (
            <button key={g.id} type="button" role="tab" aria-selected={g.id === current.id} className={`cs-group-tab${g.id === current.id ? " on" : ""}`} onClick={() => setTab(g.id)}>
              <span className="cs-group-tab-name">👥 {g.name}</span>
              <span className="muted small">{g.islands.length} points</span>
            </button>
          ))}
        </nav>
      )}
      {error && (
        <p className="flash flash-error" role="alert">
          {error}
        </p>
      )}
      <GroupMap key={current.id} group={current} isAdmin={view.isAdmin} busy={busy} run={run} />
    </div>
  );
}

type Pt = { x: number; y: number };
type Mode =
  | { kind: "idle" }
  | { kind: "add"; point: PointKindId }
  | { kind: "travel"; travel: Travel; via: Pt[] }
  | { kind: "ship" }
  | { kind: "move"; id: string }
  | { kind: "draw"; id: string | null; pts: Pt[] };
type Sel = { type: "point"; id: string } | { type: "region"; id: string } | null;
type Step = { p: IslandView; travel: Travel; index: number; via: number[] };
type Line = { key: string; d: string; travel: Travel; next?: boolean };
type Edge = { key: string; at: Pt; text: string; to: string | null; next?: boolean };

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

function GroupMap({ group, isAdmin, busy, run }: { group: MapGroup; isAdmin: boolean; busy: boolean; run: Run }) {
  const byId = new Map(group.islands.map((i) => [i.id, i]));
  const regionById = new Map(group.regions.map((r) => [r.id, r]));
  const groupIsle = group.groupAt ? byId.get(group.groupAt) : undefined;
  const harbor = group.harborId ? byId.get(group.harborId) : undefined;
  const next = group.nextId ? byId.get(group.nextId) : undefined;
  const shipName = group.shipName || "Le Navire";

  // Onglet affiché : la carte globale (null) ou une région. On ouvre sur la carte où se trouve le groupe.
  const [tab, setTab] = useState<string | null>(groupIsle?.regionId ?? null);
  const region = tab ? regionById.get(tab) : undefined;
  const level = region?.id ?? null;
  const [sel, setSel] = useState<Sel>(groupIsle ? { type: "point", id: groupIsle.id } : null);
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [draft, setDraft] = useState<Pt | null>(null);
  const [newRegion, setNewRegion] = useState<number[] | null>(null);
  const [editRegion, setEditRegion] = useState<string | null>(null);
  const [bgOpen, setBgOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<Pt | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const idle = mode.kind === "idle";
  const reset = () => {
    setMode({ kind: "idle" });
    setDraft(null);
    setHover(null);
  };
  // Échap annule l'action en cours (ajout, tracé, déplacement).
  useEffect(() => {
    if (idle) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setMode({ kind: "idle" });
        setDraft(null);
        setHover(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [idle]);

  const img = region ? region.mapImage : group.mapImage;
  const ratio = useImageRatio(img);
  // Hauteur du dessin : celle de l'image s'il y en a une (les positions restent en % de la carte).
  const h = img ? Math.round(W * (ratio ?? H / W)) : H;
  const px = (p: Pt): Pt => ({ x: (p.x / 100) * W, y: (p.y / 100) * h });
  const mapName = (id: string | null) => (id ? (regionById.get(id)?.name ?? "une région") : "l'archipel");
  const here = (i: IslandView) => i.regionId === level;
  /** Position d'un point sur la carte globale : la sienne, ou le centre de sa région (si elle y est dessinée). */
  const globalPos = (i: IslandView): Pt | null => (i.regionId ? (regionById.get(i.regionId)?.center ?? null) : i);
  const places = group.islands.filter(here);
  const selPoint = sel?.type === "point" ? byId.get(sel.id) : undefined;
  const selRegion = sel?.type === "region" && !level ? regionById.get(sel.id) : undefined;

  const steps: Step[] = group.route.flatMap((s) => {
    const p = byId.get(s.id);
    return p ? [{ p, travel: s.travel, index: s.index, via: s.via }] : [];
  });

  // ---- Le voyage dessiné sur la carte affichée : traits, étoiles de téléportation, étiquettes de bord de carte.
  const lines: Line[] = [];
  const stars: Pt[] = [];
  const edges: Edge[] = [];
  const badges = new Map<string, { at: Pt; n: number }>();
  /** Point du bord de la carte atteint depuis `from` dans la direction `dir`. */
  const edgeFrom = (from: Pt, dir: Pt): Pt => {
    const len = Math.hypot(dir.x, dir.y) || 1;
    const d = { x: dir.x / len, y: dir.y / len };
    const tx = d.x > 0 ? (W - from.x) / d.x : d.x < 0 ? -from.x / d.x : Infinity;
    const ty = d.y > 0 ? (h - from.y) / d.y : d.y < 0 ? -from.y / d.y : Infinity;
    const t = Math.min(tx, ty);
    return { x: from.x + d.x * t, y: from.y + d.y * t };
  };
  /** Direction d'un point vers un autre, lue sur la carte globale. Inconnue : on arrive par la gauche, on repart par la droite. */
  const towards = (a: IslandView, b: IslandView, leaving: boolean): Pt => {
    const ga = globalPos(a);
    const gb = globalPos(b);
    if (!ga || !gb || (ga.x === gb.x && ga.y === gb.y)) return { x: leaving ? 1 : -1, y: 0 };
    return { x: gb.x - ga.x, y: gb.y - ga.y };
  };
  /** Place une étiquette dans la carte, décalée si une autre occupe déjà la place. */
  const inside = (p: Pt): Pt => {
    const at = { x: Math.min(W - 80, Math.max(80, p.x)), y: Math.min(h - 22, Math.max(22, p.y)) };
    while (edges.some((e) => Math.abs(e.at.x - at.x) < 150 && Math.abs(e.at.y - at.y) < 34)) at.y = at.y + 36 > h - 22 ? at.y - 72 : at.y + 36;
    return at;
  };
  /** Un tronçon a → b sur une carte de région : trait, étoiles, ou étiquette de bord si l'un des deux est ailleurs. */
  const legOnRegion = (key: string, a: IslandView, b: IslandView, travel: Travel, via: number[], isNext = false) => {
    const A = here(a);
    const B = here(b);
    if (A && B) {
      if (travel === "tp") stars.push(px(a), px(b));
      else lines.push({ key, travel, next: isNext, d: smooth([px(a), ...pairs(via).map(px), px(b)]) });
    } else if (A || B) {
      const inner = A ? a : b;
      const outer = A ? b : a;
      const e = edgeFrom(px(inner), towards(inner, outer, A));
      if (travel === "tp") stars.push(px(inner));
      else lines.push({ key, travel, next: isNext, d: smooth(A ? [px(inner), e] : [e, px(inner)]) });
      const where = outer.regionId ? mapName(outer.regionId) : outer.name;
      edges.push({ key, at: inside(e), text: `${A ? "→ vers" : "depuis"} ${where}${travel === "tp" ? " ✦" : ""}`, to: outer.regionId, next: isNext });
    }
  };
  if (level) {
    steps.forEach((s, k) => {
      if (here(s.p)) badges.set(s.p.id, { at: px(s.p), n: k + 1 });
      if (k > 0) legOnRegion(`s${k}`, steps[k - 1].p, s.p, s.travel, s.via);
    });
    if (groupIsle && next && groupIsle.id !== next.id) legOnRegion("next", groupIsle, next, group.nextTravel, [], true);
  } else {
    // Sur la carte globale : d'une région à l'autre (le moyen est celui qui fait entrer dans la région).
    type Node = { key: string; pos: Pt; travel: Travel; via: number[]; global: boolean };
    const nodes: Node[] = [];
    for (const s of steps) {
      const pos = globalPos(s.p);
      if (!pos) continue;
      const key = s.p.regionId ?? s.p.id;
      if (nodes.at(-1)?.key === key) continue;
      nodes.push({ key, pos: px(pos), travel: s.travel, via: s.p.regionId ? [] : s.via, global: !s.p.regionId });
    }
    nodes.forEach((n, k) => {
      badges.set(n.key, { at: n.pos, n: k + 1 });
      if (k === 0) return;
      const a = nodes[k - 1];
      if (n.travel === "tp") stars.push(a.pos, n.pos);
      else lines.push({ key: `g${k}`, travel: n.travel, d: smooth([a.pos, ...(a.global && n.global ? pairs(n.via).map(px) : []), n.pos]) });
    });
    const from = groupIsle ? globalPos(groupIsle) : null;
    const to = next ? globalPos(next) : null;
    if (from && to && groupIsle && next && (groupIsle.regionId ?? groupIsle.id) !== (next.regionId ?? next.id)) {
      if (group.nextTravel === "tp") stars.push(px(to));
      else lines.push({ key: "next", travel: group.nextTravel, next: true, d: smooth([px(from), px(to)]) });
    }
  }

  /** Où dessiner un point sur la carte affichée (null : il est sur une autre carte). */
  const shownAt = (i: IslandView): Pt | null => (level ? (here(i) ? px(i) : null) : (() => {
    const g = globalPos(i);
    return g ? px(g) : null;
  })());
  const pawnAt = groupIsle ? shownAt(groupIsle) : null;
  const shipAt = harbor ? shownAt(harbor) : null;
  const shipBeside = Boolean(shipAt && pawnAt && dist(shipAt, pawnAt) < 30);

  // ---- Actions
  const goTab = (id: string | null) => {
    reset();
    if (mode.kind === "travel") setMode({ ...mode, via: [] });
    else if (mode.kind === "ship") setMode(mode);
    setNewRegion(null);
    setEditRegion(null);
    setBgOpen(false);
    setZoom(1);
    setTab(id);
    if (sel?.type === "point" && (byId.get(sel.id)?.regionId ?? null) !== id) setSel(null);
    if (sel?.type === "region") setSel(null);
  };
  /** Montre un point : ouvre sa carte puis le sélectionne. */
  const focusPoint = (id: string) => {
    const i = byId.get(id);
    if (!i) return;
    if (i.regionId !== level) goTab(i.regionId);
    setSel({ type: "point", id });
  };
  const pointer = (e: MouseEvent<SVGSVGElement>): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 };
  };
  const onMapClick = async (e: MouseEvent<SVGSVGElement>) => {
    if (!isAdmin || idle) return;
    const p = pointer(e);
    if (mode.kind === "add") {
      setDraft(p);
      setSel(null);
    } else if (mode.kind === "draw") setMode({ ...mode, pts: [...mode.pts, p] });
    else if (mode.kind === "travel" && mode.travel !== "tp") setMode({ ...mode, via: [...mode.via, p] });
    else if (mode.kind === "move" && (await run(moveIslandAction(mode.id, p.x, p.y)))) setMode({ kind: "idle" });
  };
  const onPointClick = async (e: MouseEvent, id: string) => {
    // Ajout, déplacement, contour : le clic traverse le point et se pose sur la carte.
    if (mode.kind === "add" || mode.kind === "move" || mode.kind === "draw") return;
    e.stopPropagation();
    if (mode.kind === "travel") {
      if (id === groupIsle?.id) return;
      const via = mode.via.flatMap((p) => [p.x, p.y]);
      if (await run(goToAction(group.id, id, mode.travel, via))) {
        reset();
        setSel({ type: "point", id });
      }
    } else if (mode.kind === "ship") {
      if (await run(setHarborAction(group.id, id))) reset();
    } else {
      setSel({ type: "point", id });
      setDraft(null);
    }
  };
  const finishDraw = async () => {
    if (mode.kind !== "draw" || mode.pts.length < 3) return;
    const flat = mode.pts.flatMap((p) => [p.x, p.y]);
    const r = mode.id ? regionById.get(mode.id) : undefined;
    if (r) {
      if (await run(saveRegionAction({ ...r, groupId: group.id, points: flat }))) {
        setMode({ kind: "idle" });
        setSel({ type: "region", id: r.id });
      }
    } else {
      setNewRegion(flat);
      setSel(null);
      setMode({ kind: "idle" });
    }
  };
  const keyPick = (fn: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  };
  /** Île la plus proche du clic sur cette carte : l'île devinée d'une nouvelle ville ou d'un nouveau lieu. */
  const isleNear = (p: Pt, max = Infinity) => {
    let best: IslandView | undefined;
    for (const i of places) if (i.kind === "isle" && dist(i, p) <= max && (!best || dist(i, p) < dist(best, p))) best = i;
    return best;
  };

  // Aperçu du trajet en cours : depuis le groupe (s'il est sur cette carte), par les points de passage, jusqu'à la souris.
  const preview =
    mode.kind === "travel" && mode.travel !== "tp" && hover
      ? [...(groupIsle && here(groupIsle) ? [px(groupIsle)] : []), ...mode.via.map(px), px(hover)]
      : null;
  const targeting = mode.kind === "travel" || mode.kind === "ship";

  return (
    <div className="stack">
      <nav className="map-tabs" role="tablist" aria-label="Cartes">
        <button type="button" role="tab" aria-selected={!level} className={`map-tab${!level ? " on" : ""}`} onClick={() => goTab(null)}>
          <Icon name="globe" />
          Archipel
          {groupIsle && !groupIsle.regionId && <span className="map-tab-here">Groupe</span>}
        </button>
        {group.regions.map((r) => (
          <button key={r.id} type="button" role="tab" aria-selected={r.id === level} className={`map-tab${r.id === level ? " on" : ""}${r.status === "hidden" ? " hidden" : ""}`} onClick={() => goTab(r.id)}>
            <span className="map-tab-dot" style={{ background: r.color }} aria-hidden="true" />
            {r.name}
            {groupIsle?.regionId === r.id && <span className="map-tab-here">Groupe</span>}
          </button>
        ))}
        {isAdmin && (
          <button
            type="button"
            className="map-tab add"
            onClick={() => {
              goTab(level);
              setSel(null);
              setNewRegion([]);
            }}
          >
            <Icon name="plus" />
            Nouvelle carte
          </button>
        )}
      </nav>

      {isAdmin && (
        <div className="map-toolbar">
          {idle ? (
            <>
              <span className="map-tools" role="group" aria-label="Ajouter un point">
                <span className="map-tools-label">Ajouter</span>
                {KIND_IDS.map((k) => (
                  <button key={k} type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => (setMode({ kind: "add", point: k }), setSel(null))}>
                    <PointIcon kind={k} />
                    {POINT_KINDS[k].label}
                  </button>
                ))}
              </span>
              <span className="map-tools" role="group" aria-label="Le groupe voyage">
                <span className="map-tools-label">Voyager</span>
                {TRAVEL_IDS.map((t) => (
                  <button key={t} type="button" className={`btn btn-ghost btn-small map-travel-${t}`} disabled={busy} onClick={() => setMode({ kind: "travel", travel: t, via: [] })}>
                    <TravelIcon travel={t} />
                    {TRAVELS[t].label}
                  </button>
                ))}
              </span>
              <span className="map-tools">
                <button type="button" className="btn btn-ghost btn-small" disabled={busy || group.islands.length === 0} onClick={() => setMode({ kind: "ship" })}>
                  <Icon name="ship" />
                  Déplacer le Navire
                </button>
              </span>
              <span className="map-tools map-tools-end">
                {!level && (
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => (setMode({ kind: "draw", id: null, pts: [] }), setSel(null))}>
                    Dessiner une région
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => (level ? (setSel(null), setDraft(null), setNewRegion(null), setBgOpen(false), setEditRegion(level)) : setBgOpen((o) => !o))}
                  aria-expanded={!level ? bgOpen : undefined}
                >
                  <Icon name="image" />
                  Fond de carte
                </button>
              </span>
            </>
          ) : (
            <div className="map-hintbar" role="status">
              {mode.kind === "add" && <span>{POINT_KINDS[mode.point].add} : clique sur la carte pour le placer.</span>}
              {mode.kind === "travel" && (
                <span className={`map-travel-${mode.travel}`}>
                  <TravelIcon travel={mode.travel} />
                  <b>{TRAVELS[mode.travel].label}</b>
                  {groupIsle ? ` depuis ${groupIsle.name}` : ""} : clique la destination
                  {mode.travel !== "tp" ? ", ou la carte pour poser un point de passage" : ""}. Une autre carte ? Change d&apos;onglet.
                </span>
              )}
              {mode.kind === "ship" && <span>Clique le point où va {shipName}.</span>}
              {mode.kind === "move" && <span>Clique sur la carte pour déplacer {byId.get(mode.id)?.name}.</span>}
              {mode.kind === "draw" && (
                <span>
                  Clique sur la carte pour poser le contour · {mode.pts.length} point{mode.pts.length > 1 ? "s" : ""}
                </span>
              )}
              {mode.kind === "draw" && (
                <>
                  <button type="button" className="btn btn-small" disabled={busy || mode.pts.length < 3} onClick={() => void finishDraw()}>
                    Terminer le contour
                  </button>
                  <button type="button" className="btn btn-ghost btn-small" disabled={mode.pts.length === 0} onClick={() => setMode({ ...mode, pts: mode.pts.slice(0, -1) })}>
                    Retirer le dernier point
                  </button>
                </>
              )}
              {mode.kind === "travel" && mode.via.length > 0 && (
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setMode({ ...mode, via: mode.via.slice(0, -1) })}>
                  Retirer le dernier point de passage
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-small" onClick={reset}>
                Annuler
              </button>
            </div>
          )}
        </div>
      )}
      {isAdmin && bgOpen && !level && <MapImageEditor group={group} busy={busy} run={run} onDone={() => setBgOpen(false)} />}

      <div className="map-layout">
        <div className="map-frame">
          <div className="map-scroll">
            <svg
              ref={svg}
              viewBox={`0 0 ${W} ${h}`}
              className={`map-sea${img ? " map-sea-image" : ""}${!idle ? " placing" : ""}${targeting ? " targeting" : ""}`}
              style={{ width: `${zoom * 100}%` }}
              onClick={onMapClick}
              onMouseMove={mode.kind === "travel" ? (e) => setHover(pointer(e)) : undefined}
              onMouseLeave={() => setHover(null)}
              role="img"
              aria-label={region ? `Carte de la région ${region.name}` : `Carte globale de l'archipel de ${group.name}`}
            >
              <defs>
                <pattern id="map-waves" width="80" height="60" patternUnits="userSpaceOnUse">
                  <path d="M8 18 q6 -5 12 0 q6 5 12 0 M48 48 q6 -5 12 0 q6 5 12 0" stroke="currentColor" strokeOpacity=".1" fill="none" strokeWidth="1.6" strokeLinecap="round" />
                </pattern>
              </defs>
              {img ? <image href={img} width={W} height={h} preserveAspectRatio="none" /> : <rect width={W} height={H} fill="url(#map-waves)" className="map-waves" />}
              {region && !img && (
                <text x={W / 2} y={H / 2} className="map-empty-note">
                  {isAdmin ? "Ajoute l'image de cette carte (bouton « Fond de carte »)" : "La carte de cette région reste à dessiner"}
                </text>
              )}

              {!level &&
                group.regions
                  .filter((r) => r.center)
                  .map((r) => {
                    const c = px(r.center!);
                    const on = r.id === selRegion?.id;
                    return (
                      <g
                        key={r.id}
                        className={`map-region map-region-${r.status}${on ? " on" : ""}`}
                        style={{ color: r.color }}
                        role="button"
                        tabIndex={0}
                        aria-label={`Région ${r.name}`}
                        aria-pressed={on}
                        onClick={(e) => {
                          if (!idle) return;
                          e.stopPropagation();
                          setSel({ type: "region", id: r.id });
                        }}
                        onDoubleClick={() => idle && goTab(r.id)}
                        onKeyDown={keyPick(() => (on ? goTab(r.id) : setSel({ type: "region", id: r.id })))}
                      >
                        <polygon points={pairs(r.points).map((p) => `${(p.x / 100) * W},${(p.y / 100) * h}`).join(" ")} className="map-region-shape" />
                        <text x={c.x} y={c.y} className="map-region-label">
                          {r.name}
                        </text>
                      </g>
                    );
                  })}

              {lines.map((l) => (
                <path key={l.key} d={l.d} className={`map-route map-route-${l.travel}${l.next ? " map-route-next" : ""}`} />
              ))}
              {preview && <path d={smooth(preview)} className={`map-route map-route-${mode.kind === "travel" ? mode.travel : "sea"} map-route-preview`} />}
              {mode.kind === "travel" && mode.via.map((p, k) => <circle key={k} cx={px(p).x} cy={px(p).y} r={5} className="map-via" />)}

              {places.map((i) => (
                <PointMark
                  key={i.id}
                  point={i}
                  at={px(i)}
                  img={Boolean(img)}
                  big={i.id === group.harborId || i.id === group.nextId || i.id === group.groupAt}
                  selected={i.id === selPoint?.id}
                  isNext={i.id === group.nextId}
                  target={targeting && i.id !== groupIsle?.id}
                  onClick={(e) => void onPointClick(e, i.id)}
                  onKey={keyPick(() => (idle ? setSel({ type: "point", id: i.id }) : undefined))}
                />
              ))}
              {/* Sur la carte globale, un point d'une autre carte n'apparaît que par sa région. */}
              {!level && next?.regionId && (() => {
                const at = shownAt(next);
                return at ? <circle cx={at.x} cy={at.y} r={30} className="map-pulse" /> : null;
              })()}

              {stars.map((s, k) => (
                <path key={k} d={GLYPHS.star} transform={`translate(${s.x + 13} ${s.y - 4}) scale(0.7)`} className="map-star" />
              ))}
              {[...badges.entries()].map(([id, b]) => (
                <g key={id} transform={`translate(${b.at.x + 18} ${b.at.y + 14})`} className="map-badge" aria-hidden="true">
                  <circle r={10} />
                  <text>{b.n}</text>
                </g>
              ))}
              {edges.map((e) => (
                <g
                  key={e.key}
                  transform={`translate(${e.at.x} ${e.at.y})`}
                  className={`map-edge${e.next ? " next" : ""}`}
                  role="button"
                  tabIndex={0}
                  aria-label={e.text}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    goTab(e.to);
                  }}
                  onKeyDown={keyPick(() => goTab(e.to))}
                >
                  <rect x={-74} y={-15} width={148} height={30} rx={15} />
                  <text>{e.text.length > 24 ? `${e.text.slice(0, 23)}…` : e.text}</text>
                </g>
              ))}
              {shipAt && <Ship at={shipBeside ? { x: shipAt.x + 30, y: shipAt.y + 36 } : shipAt} />}
              {pawnAt && <Pawn at={pawnAt} />}
              {draft && <circle cx={px(draft).x} cy={px(draft).y} r={14} className="map-draft" />}
              {mode.kind === "draw" && mode.pts.length > 0 && (
                <g className="map-drawing" style={{ color: (mode.id && regionById.get(mode.id)?.color) || "#fff" }}>
                  <polygon points={mode.pts.map((p) => `${(p.x / 100) * W},${(p.y / 100) * h}`).join(" ")} className="map-drawing-shape" />
                  {mode.pts.map((p, n) => (
                    <circle key={n} cx={(p.x / 100) * W} cy={(p.y / 100) * h} r={n === 0 ? 7 : 5} className="map-drawing-pt" />
                  ))}
                </g>
              )}
            </svg>
          </div>
          <div className="map-under">
            <p className="map-legend muted small">
              <span>
                <PointIcon kind="isle" /> Île
              </span>
              <span>
                <PointIcon kind="town" /> Ville
              </span>
              <span>
                <PointIcon kind="place" /> Lieu
              </span>
              <span>
                <i className="map-key map-key-sea" /> Bateau
              </span>
              <span>
                <i className="map-key map-key-foot" /> À pied
              </span>
              <span className="map-travel-tp">
                <TravelIcon travel="tp" /> Téléportation
              </span>
              <span>
                <i className="map-key map-key-next" /> Prochaine étape
              </span>
              {isAdmin && (
                <span>
                  <i className="map-key map-key-hidden" /> Caché aux joueurs
                </span>
              )}
            </p>
            <span className="map-zoom" role="group" aria-label="Zoom">
              <button type="button" className="btn btn-ghost btn-small" aria-label="Dézoomer" disabled={zoom === ZOOMS[0]} onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])}>
                −
              </button>
              <span className="muted small">×{zoom}</span>
              <button type="button" className="btn btn-ghost btn-small" aria-label="Zoomer" disabled={zoom === ZOOMS.at(-1)} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])}>
                ＋
              </button>
            </span>
          </div>
        </div>

        <aside className="map-side stack">
          {isAdmin && newRegion ? (
            <RegionEditor key="new-region" group={group} points={newRegion} busy={busy} run={run} onDone={(ok) => ok && setNewRegion(null)} onCancel={() => setNewRegion(null)} />
          ) : isAdmin && editRegion && regionById.get(editRegion) ? (
            <RegionEditor key={editRegion} group={group} region={regionById.get(editRegion)} points={regionById.get(editRegion)!.points} busy={busy} run={run} onDone={(ok) => ok && setEditRegion(null)} onCancel={() => setEditRegion(null)} />
          ) : isAdmin && draft && mode.kind === "add" ? (
            <PointEditor
              key={`new-${mode.point}-${draft.x}-${draft.y}`}
              group={group}
              kind={mode.point}
              regionId={level}
              at={draft}
              parentGuess={isleNear(draft, mode.point === "town" ? Infinity : 15)?.id ?? null}
              busy={busy}
              run={run}
              onDone={(ok) => ok && reset()}
              onCancel={reset}
            />
          ) : selPoint ? (
            <PointPanel
              key={selPoint.id}
              point={selPoint}
              group={group}
              isAdmin={isAdmin}
              busy={busy}
              run={run}
              mapName={mapName}
              onPick={focusPoint}
              onMove={() => setMode({ kind: "move", id: selPoint.id })}
              onDeleted={() => setSel(null)}
            />
          ) : selRegion ? (
            <RegionPanel key={selRegion.id} region={selRegion} group={group} isAdmin={isAdmin} busy={busy} run={run} onOpen={() => goTab(selRegion.id)} onEdit={() => setEditRegion(selRegion.id)} onRedraw={() => setMode({ kind: "draw", id: selRegion.id, pts: [] })} onDeleted={() => setSel(null)} />
          ) : region ? (
            <RegionPanel
              key={region.id}
              region={region}
              group={group}
              isAdmin={isAdmin}
              busy={busy}
              run={run}
              inside
              onOpen={() => {}}
              onEdit={() => setEditRegion(region.id)}
              onRedraw={() => {
                goTab(null);
                setMode({ kind: "draw", id: region.id, pts: [] });
              }}
              onDeleted={() => goTab(null)}
            />
          ) : (
            <div className="card stack">
              <h2 className="subtitle">L&apos;archipel</h2>
              <p className="muted">
                {group.regions.length === 0 && group.islands.length === 0
                  ? isAdmin
                    ? "Rien sur la carte pour l'instant. Crée une carte de région (« Nouvelle carte »), ou dessine les régions sur la carte globale."
                    : "Le MJ n'a pas encore dessiné la carte."
                  : "Choisis une région pour lire ce qu'on en sait ; clique deux fois pour ouvrir sa carte."}
              </p>
              {isAdmin && group.regions.some((r) => !r.center) && (
                <p className="muted small">Pas encore placées sur la carte globale : {group.regions.filter((r) => !r.center).map((r) => r.name).join(", ")}. Ouvre leur onglet, puis « Placer sur l&apos;archipel ».</p>
              )}
            </div>
          )}
          {(steps.length > 0 || next) && <Voyage group={group} steps={steps} next={next} isAdmin={isAdmin} busy={busy} run={run} mapName={mapName} onPick={focusPoint} />}
          <ShipCard name={shipName} harbor={harbor} mapName={mapName} isAdmin={isAdmin} busy={busy} onMove={() => setMode({ kind: "ship" })} onPick={focusPoint} onLeave={() => run(setHarborAction(group.id, null))} />
          {places.length > 0 && <PointList places={places} byId={byId} group={group} selected={selPoint?.id} onPick={(id) => idle && setSel({ type: "point", id })} />}
        </aside>
      </div>
    </div>
  );
}

/** Pictogrammes (repère 24 × 24, en aplat). */
const GLYPHS = {
  isle: "M3 15c2-4 5-6 9-6s7 2 9 6c-3 3-15 3-18 0z",
  town: "M4 20V11l5-4 5 4v9zM14 20v-7h6v7z",
  forest: "M8 3l5 8h-3l4 6H2l4-6H3zM16 7l4 6h-2l3 5h-6z",
  mountain: "M2 20l7-13 4 7 2-3 7 9z",
  ruin: "M3 20h18v2H3zM5 20V9h3v11zM10.5 20V6h3v14zM16 20v-5h3v5z",
  other: "M12 4l6 8-6 8-6-8z",
  star: "M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z",
  boat: "M4 16h16l-2.5 4h-11zM12 3v12h6zM11 5l-5 9h5z",
} as const;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const mapLabel = (mapName: (id: string | null) => string, id: string | null) => (id ? mapName(id) : "Carte globale");

/** Un point sur la carte : île (sa forme, ou un repère sur une vraie carte), ville (carré blanc) ou lieu (pastille sombre). */
function PointMark({
  point: i,
  at,
  img,
  big,
  selected,
  isNext,
  target,
  onClick,
  onKey,
}: {
  point: IslandView;
  at: Pt;
  img: boolean;
  /** Point important (le groupe, le Navire ou la prochaine étape y sont) : repère plus grand, nom plus haut. */
  big: boolean;
  selected: boolean;
  isNext: boolean;
  /** Destination possible du trajet ou du Navire en cours. */
  target: boolean;
  onClick: (e: MouseEvent) => void;
  onKey: (e: KeyboardEvent) => void;
}) {
  const size = big ? 34 : 26;
  let mark: ReactNode;
  let labelY = -20;
  let ring = 20;
  if (i.kind === "isle") {
    if (img) {
      // Sur une vraie carte, l'île est déjà dessinée : un simple repère suffit.
      mark = <circle r={big ? 12 : 10} className="map-pin" />;
      labelY = big ? -30 : -22;
    } else {
      mark = (
        <>
          <path d={islandShape(i.id)} transform={`scale(${size * 1.7})`} className="map-shallow" />
          <path d={islandShape(i.id)} transform={`scale(${size})`} className="map-land" />
        </>
      );
      labelY = size + 20;
      ring = size * 1.55;
    }
  } else if (i.kind === "town") {
    mark = (
      <>
        <rect x={-10} y={-10} width={20} height={20} rx={5} className="map-town" />
        <path d={GLYPHS.town} transform="translate(-7 -7) scale(0.58)" className="map-town-ink" />
      </>
    );
    labelY = big ? -28 : -18;
  } else {
    mark = (
      <>
        <circle r={12} className="map-place" />
        <path d={GLYPHS[i.placeKind ?? "other"]} transform="translate(-8 -8) scale(0.66)" className="map-place-ink" />
      </>
    );
    labelY = big ? -30 : -20;
  }
  return (
    <g
      transform={`translate(${at.x} ${at.y})`}
      className={`map-pt map-pt-${i.kind} map-pt-${i.status}${selected ? " on" : ""}${target ? " target" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`${POINT_KINDS[i.kind].label} : ${i.name}`}
      aria-pressed={selected}
      onClick={onClick}
      onKeyDown={onKey}
      style={i.kind === "isle" ? { color: i.color } : undefined}
    >
      <circle r={ring} className="map-hit" />
      {isNext && <circle r={ring * 1.2} className="map-pulse" />}
      {mark}
      {(selected || target) && <circle r={ring} className="map-ring" />}
      <text y={labelY} className={`map-label map-label-${i.kind}`}>
        {i.name}
      </text>
    </g>
  );
}

function PointPanel({
  point,
  group,
  isAdmin,
  busy,
  run,
  mapName,
  onPick,
  onMove,
  onDeleted,
}: {
  point: IslandView;
  group: MapGroup;
  isAdmin: boolean;
  busy: boolean;
  run: Run;
  mapName: (id: string | null) => string;
  onPick: (id: string) => void;
  onMove: () => void;
  onDeleted: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const parent = point.parentId ? group.islands.find((i) => i.id === point.parentId) : undefined;
  const children = group.islands.filter((i) => i.parentId === point.id);
  const towns = children.filter((i) => i.kind === "town");
  const others = children.filter((i) => i.kind !== "town");
  const isShip = point.id === group.harborId;
  const isNext = point.id === group.nextId;
  const isHere = point.id === group.groupAt;
  const open = group.openShops.includes(point.id);
  const shipName = group.shipName || "Le Navire";
  if (editing) return <PointEditor group={group} point={point} busy={busy} run={run} onDone={(ok) => ok && setEditing(false)} onCancel={() => setEditing(false)} />;
  const tint = point.kind === "isle" ? point.color : (parent?.color ?? "var(--text)");
  return (
    <div className="card stack map-panel" style={{ ["--isle-c" as string]: tint }}>
      <div className="stack-xs">
        <span className="chips">
          <span className="chip map-kind-chip">
            <PointIcon kind={point.kind} />
            {POINT_KINDS[point.kind].label}
            {point.kind === "place" && point.placeKind ? ` · ${PLACE_KINDS[point.placeKind]}` : ""}
          </span>
          {isHere && <span className="chip chip-accent">Le groupe est ici</span>}
          {isShip && <span className="chip">{shipName} est ici</span>}
          {isNext && <span className="chip chip-accent">Prochaine étape, {TRAVELS[group.nextTravel].how}</span>}
          {isAdmin && point.status === "hidden" && <span className="chip">Caché aux joueurs</span>}
        </span>
        <h2 className="subtitle">{point.name}</h2>
        <span className="muted small">
          {parent && (
            <>
              Sur{" "}
              <button type="button" className="map-link" onClick={() => onPick(parent.id)}>
                {parent.name}
              </button>{" "}
              ·{" "}
            </>
          )}
          {mapLabel(mapName, point.regionId)}
        </span>
      </div>
      {point.description ? <p className="map-desc">{point.description}</p> : <p className="muted">{isAdmin ? "Pas encore de description." : "On n'en sait pas encore grand-chose."}</p>}
      {[
        ["Villes", towns],
        ["Lieux sur l'île", others],
      ].map(([title, list]) =>
        (list as IslandView[]).length > 0 ? (
          <div key={title as string} className="stack-xs">
            <span className="label">{title as string}</span>
            <ul className="map-sublist">
              {(list as IslandView[]).map((c) => (
                <li key={c.id}>
                  <button type="button" className="map-list-item" onClick={() => onPick(c.id)}>
                    <PointIcon kind={c.kind} />
                    <span>{c.name}</span>
                    {c.visits.length > 0 && <span className="muted small">séance {c.visits.at(-1)!.number}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {point.visits.length > 0 && (
        <div className="stack-xs">
          <span className="label">Séances vécues ici</span>
          {point.visits.map((v) => (
            <Link key={v.number} href="/outils/chronique" className="map-visit">
              Séance {v.number} · {v.title}
            </Link>
          ))}
        </div>
      )}
      {(open || isAdmin) && point.shops > 0 && (
        <Link href="/outils/marche" className="btn btn-small">
          {open ? `Entrer au marché (${point.shops} échoppe${point.shops > 1 ? "s" : ""})` : `${point.shops} échoppe${point.shops > 1 ? "s" : ""} ici (fermée${point.shops > 1 ? "s" : ""})`}
        </Link>
      )}
      {isAdmin && (
        <div className="stack map-admin">
          {!isHere && (
            <div className="stack-xs">
              <span className="label">Le groupe s&apos;y rend</span>
              <div className="chips">
                {TRAVEL_IDS.map((t) => (
                  <button key={t} type="button" className={`btn btn-small btn-ghost map-travel-${t}`} disabled={busy} onClick={() => run(goToAction(group.id, point.id, t))}>
                    <TravelIcon travel={t} />
                    {TRAVELS[t].short}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="stack-xs">
            <span className="label">{isNext ? "Prochaine étape annoncée" : "Annoncer comme prochaine étape"}</span>
            <div className="chips">
              {isNext ? (
                <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(setNextAction(group.id, null))}>
                  Annuler l&apos;annonce
                </button>
              ) : (
                TRAVEL_IDS.map((t) => (
                  <button key={t} type="button" className={`btn btn-ghost btn-small map-travel-${t}`} disabled={busy} onClick={() => run(setNextAction(group.id, point.id, t))}>
                    <TravelIcon travel={t} />
                    {TRAVELS[t].short}
                  </button>
                ))
              )}
            </div>
          </div>
          <div className="chips">
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(setHarborAction(group.id, isShip ? null : point.id))}>
              <Icon name="ship" />
              {isShip ? `${shipName} lève l'ancre` : `${shipName} va ici`}
            </button>
          </div>
          <div className="chips">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(true)}>
              Modifier
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={onMove}>
              Déplacer
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small danger-text"
              disabled={busy}
              onClick={async () => {
                if (!confirm(`Supprimer ${point.name} ?${point.shops ? " Ses échoppes disparaissent aussi." : ""}${children.length ? " Ses villes et lieux restent, sans île." : ""}`)) return;
                if (await run(deleteIslandAction(point.id))) onDeleted();
              }}
            >
              Supprimer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PointEditor({
  group,
  point,
  kind: firstKind = "isle",
  regionId = null,
  at,
  parentGuess = null,
  busy,
  run,
  onDone,
  onCancel,
}: {
  group: MapGroup;
  point?: IslandView;
  kind?: PointKindId;
  /** Carte d'un nouveau point (null : la carte globale). */
  regionId?: string | null;
  at?: Pt;
  /** Île devinée d'après l'endroit du clic. */
  parentGuess?: string | null;
  busy: boolean;
  run: Run;
  onDone: (ok: boolean) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<PointKindId>(point?.kind ?? firstKind);
  const [name, setName] = useState(point?.name ?? "");
  const [color, setColor] = useState(point?.color ?? SEA_COLOR);
  const [status, setStatus] = useState<IslandStatusId>(point?.status ?? "seen");
  const [description, setDescription] = useState(point?.description ?? "");
  const [image, setImage] = useState(point?.image ?? "");
  const [parentId, setParentId] = useState<string>(point ? (point.parentId ?? "") : (parentGuess ?? ""));
  const [placeKind, setPlaceKind] = useState<PlaceKindId>(point?.placeKind ?? "forest");
  const startMap = point ? point.regionId : regionId;
  const [where, setWhere] = useState<string>(startMap ?? "");
  const [step, setStep] = useState<Travel | "">("");
  // Les îles de la même carte d'abord.
  const isles = group.islands
    .filter((i) => i.kind === "isle" && i.id !== point?.id)
    .sort((a, b) => Number((b.regionId ?? "") === where) - Number((a.regionId ?? "") === where) || a.name.localeCompare(b.name));
  const regionName = (id: string | null) => (id ? (group.regions.find((r) => r.id === id)?.name ?? "") : "carte globale");
  const save = async () => {
    // Changer de carte : le point repart au centre de sa nouvelle carte, le MJ le déplace ensuite.
    const moved = (where || null) !== startMap;
    const x = moved ? 50 : (point?.x ?? at?.x ?? 50);
    const y = moved ? 50 : (point?.y ?? at?.y ?? 50);
    const ok = await run(
      saveIslandAction({
        id: point?.id ?? null,
        groupId: group.id,
        regionId: where || null,
        kind,
        parentId: kind === "isle" ? null : parentId || null,
        placeKind: kind === "place" ? placeKind : null,
        name,
        color,
        status,
        description,
        image: kind === "isle" ? image.trim() || null : null,
        x,
        y,
        step: !point && step ? step : null,
      }),
    );
    onDone(ok);
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="subtitle">{point ? `Modifier ${point.name}` : POINT_KINDS[kind].add}</h2>
      <div className="map-kinds" role="radiogroup" aria-label="Type de point">
        {KIND_IDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className={`map-kind${kind === k ? " on" : ""}`} onClick={() => setKind(k)}>
            <PointIcon kind={k} />
            {POINT_KINDS[k].label}
          </button>
        ))}
      </div>
      <label className="field">
        <span className="label">Nom</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={kind === "town" ? "Port-Bas" : kind === "place" ? "La forêt" : "Cap Givrelune"} required autoFocus />
      </label>
      {kind === "place" && (
        <fieldset className="field">
          <legend className="label">Type de lieu</legend>
          <div className="chips">
            {(Object.keys(PLACE_KINDS) as PlaceKindId[]).map((k) => (
              <button key={k} type="button" className="chip-btn" aria-pressed={placeKind === k} onClick={() => setPlaceKind(k)}>
                <PlaceIcon kind={k} />
                {PLACE_KINDS[k]}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {kind !== "isle" && (
        <label className="field">
          <span className="label">{kind === "town" ? "Sur l'île" : "Sur l'île (facultatif)"}</span>
          <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)} required={kind === "town"}>
            {(kind === "place" || !parentId) && <option value="">{kind === "place" ? "Aucune" : "Choisis une île"}</option>}
            {isles.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
                {(i.regionId ?? "") !== where ? ` (${regionName(i.regionId)})` : ""}
              </option>
            ))}
          </select>
          {kind === "town" && isles.length === 0 && <span className="muted small">Ajoute d&apos;abord une île : une ville est toujours sur une île.</span>}
          {!point && parentGuess && parentId === parentGuess && <span className="muted small">Devinée d&apos;après l&apos;endroit du clic.</span>}
        </label>
      )}
      {kind === "isle" && (
        <>
          <fieldset className="field">
            <legend className="label">Couleur de l&apos;île (sur la carte et dans les illustrations)</legend>
            <div className="map-swatches">
              {ISLE_COLORS.map((c) => (
                <button key={c.id} type="button" className={`map-swatch${color === c.id ? " on" : ""}`} style={{ background: c.id }} aria-pressed={color === c.id} title={c.name} aria-label={c.name} onClick={() => setColor(c.id)} />
              ))}
            </div>
          </fieldset>
          <label className="field">
            <span className="label">Illustration (facultatif)</span>
            <input className="input" value={image} onChange={(e) => setImage(e.target.value)} maxLength={500} placeholder="/iles/mon-ile.jpg" />
            <span className="muted small">Image affichée sur le tableau de bord : un fichier du dossier public/ ou une adresse https. Vide : le site dessine la scène.</span>
          </label>
        </>
      )}
      <label className="field">
        <span className="label">Visibilité</span>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value as IslandStatusId)}>
          {Object.entries(ISLAND_STATUS).map(([id, s]) => (
            <option key={id} value={id}>
              {s.label} : {s.hint}
            </option>
          ))}
        </select>
      </label>
      {point && (
        <label className="field">
          <span className="label">Sur quelle carte</span>
          <select className="input" value={where} onChange={(e) => setWhere(e.target.value)}>
            <option value="">La carte globale</option>
            {group.regions.map((r) => (
              <option key={r.id} value={r.id}>
                Région : {r.name}
              </option>
            ))}
          </select>
          {(where || null) !== startMap && <span className="muted small">Le point sera placé au centre de cette carte : déplace-le ensuite.</span>}
        </label>
      )}
      {!point && (
        <fieldset className="field">
          <legend className="label">Le groupe s&apos;y rend ?</legend>
          <div className="chips">
            <button type="button" className="chip-btn" aria-pressed={step === ""} onClick={() => setStep("")}>
              Non, juste le placer
            </button>
            {TRAVEL_IDS.map((t) => (
              <button key={t} type="button" className={`chip-btn map-travel-${t}`} aria-pressed={step === t} onClick={() => setStep(t)}>
                <TravelIcon travel={t} />
                {TRAVELS[t].short}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <label className="field">
        <span className="label">Ce qu&apos;on en sait</span>
        <textarea className="input textarea" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1200} placeholder="Un phare brillerait sous la glace…" />
      </label>
      <div className="chips">
        <button className="btn" disabled={busy}>
          {point ? "Enregistrer" : `Ajouter ${kind === "town" ? "la ville" : kind === "place" ? "le lieu" : "l'île"}`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

function RegionPanel({
  region,
  group,
  isAdmin,
  busy,
  run,
  inside,
  onOpen,
  onEdit,
  onRedraw,
  onDeleted,
}: {
  region: RegionView;
  group: MapGroup;
  isAdmin: boolean;
  busy: boolean;
  run: Run;
  /** Affiché depuis l'onglet de la région elle-même. */
  inside?: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onRedraw: () => void;
  onDeleted: () => void;
}) {
  const inRegion = (id: string | null) => group.islands.some((i) => i.id === id && i.regionId === region.id);
  const groupHere = inRegion(group.groupAt);
  const shipHere = inRegion(group.harborId);
  const nextHere = inRegion(group.nextId);
  const count = group.islands.filter((i) => i.regionId === region.id).length;
  return (
    <div className="card stack map-panel" style={{ ["--isle-c" as string]: region.color }}>
      <div className="stack-xs">
        <span className="chips">
          <span className="chip">Région</span>
          {groupHere && <span className="chip chip-accent">Le groupe est ici</span>}
          {shipHere && <span className="chip">{group.shipName || "Le Navire"} est ici</span>}
          {nextHere && <span className="chip chip-accent">Prochaine étape</span>}
          {!groupHere && !shipHere && !nextHere && <span className="chip">{ISLAND_STATUS[region.status].label}e</span>}
        </span>
        <h2 className="subtitle">{region.name}</h2>
        <span className="muted small">
          {count} point{count > 1 ? "s" : ""}
          {!region.center && isAdmin ? " · pas encore placée sur la carte globale" : ""}
        </span>
      </div>
      {region.description ? <p className="map-desc">{region.description}</p> : <p className="muted">{isAdmin ? "Pas encore de description." : "On n'en sait pas encore grand-chose."}</p>}
      {!inside && (
        <button type="button" className="btn btn-small" onClick={onOpen}>
          Ouvrir la carte de la région
        </button>
      )}
      {isAdmin && (
        <div className="chips map-admin">
          <button type="button" className="btn btn-ghost btn-small" onClick={onEdit}>
            Modifier la région
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={onRedraw}>
            {region.center ? "Redessiner sur l'archipel" : "Placer sur l'archipel"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small danger-text"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Supprimer la région ${region.name} ? Ses points reviennent sur la carte globale.`)) return;
              if (await run(deleteRegionAction(region.id))) onDeleted();
            }}
          >
            Supprimer
          </button>
        </div>
      )}
    </div>
  );
}

function RegionEditor({
  group,
  region,
  points,
  busy,
  run,
  onDone,
  onCancel,
}: {
  group: MapGroup;
  region?: RegionView;
  points: number[];
  busy: boolean;
  run: Run;
  onDone: (ok: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(region?.name ?? "");
  const [color, setColor] = useState<string>(region?.color ?? REGION_COLORS[group.regions.length % REGION_COLORS.length].id);
  const [status, setStatus] = useState<IslandStatusId>(region?.status ?? "seen");
  const [description, setDescription] = useState(region?.description ?? "");
  const [mapImage, setMapImage] = useState(region?.mapImage ?? "");
  const save = async () => {
    onDone(await run(saveRegionAction({ id: region?.id ?? null, groupId: group.id, name, color, status, description, points, mapImage: mapImage.trim() || null })));
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="subtitle">{region ? `Modifier ${region.name}` : "Nouvelle carte de région"}</h2>
      <label className="field">
        <span className="label">Nom</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Haugimun" required autoFocus />
      </label>
      <label className="field">
        <span className="label">Image de la carte</span>
        <input className="input" value={mapImage} onChange={(e) => setMapImage(e.target.value)} maxLength={500} placeholder="/cartes/regions/ma-region.jpg" />
        <span className="muted small">Exporte la carte depuis Inkarnate, dépose-la dans public/cartes/regions/ du projet, puis écris son chemin ici. Une adresse https marche aussi.</span>
      </label>
      <fieldset className="field">
        <legend className="label">Couleur (onglet et carte globale)</legend>
        <div className="map-swatches">
          {REGION_COLORS.map((c) => (
            <button key={c.id} type="button" className={`map-swatch${color === c.id ? " on" : ""}`} style={{ background: c.id }} aria-pressed={color === c.id} title={c.name} aria-label={c.name} onClick={() => setColor(c.id)} />
          ))}
        </div>
      </fieldset>
      <label className="field">
        <span className="label">Visibilité</span>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value as IslandStatusId)}>
          {Object.entries(ISLAND_STATUS).map(([id, s]) => (
            <option key={id} value={id}>
              {s.label}e : {s.hint}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="label">Ce qu&apos;on en sait</span>
        <textarea className="input textarea" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="Le peuple, ses coutumes, ce qu'on raconte au port…" />
      </label>
      {!region && points.length === 0 && <p className="muted small">Tu pourras ensuite la placer sur la carte globale (« Placer sur l&apos;archipel »).</p>}
      <div className="chips">
        <button className="btn" disabled={busy}>
          Enregistrer
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

/** Proportions (hauteur / largeur) de l'image de fond, une fois chargée. */
function useImageRatio(src: string | null): number | null {
  const [ratio, setRatio] = useState<{ src: string; r: number } | null>(null);
  useEffect(() => {
    if (!src) return;
    const im = new Image();
    im.onload = () => im.naturalWidth > 0 && setRatio({ src, r: Math.min(2, Math.max(0.3, im.naturalHeight / im.naturalWidth)) });
    im.src = src;
    return () => void (im.onload = null);
  }, [src]);
  return ratio && ratio.src === src ? ratio.r : null;
}

function MapImageEditor({ group, busy, run, onDone }: { group: MapGroup; busy: boolean; run: Run; onDone: () => void }) {
  const [value, setValue] = useState(group.mapImage ?? "");
  const save = async (image: string | null) => {
    if (await run(setMapImageAction(group.id, image))) onDone();
  };
  return (
    <form
      className="card stack map-bg-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save(value.trim() || null);
      }}
    >
      <label className="field">
        <span className="label">Image de la carte globale de {group.name}</span>
        <input className="input" value={value} onChange={(e) => setValue(e.target.value)} maxLength={500} placeholder="/cartes/ma-carte.jpg ou https://…" />
        <span className="muted small">Dépose l&apos;image dans public/cartes/ du projet, ou colle une adresse https. Les régions gardent leur contour en % de la carte.</span>
      </label>
      <div className="chips">
        <button className="btn btn-small" disabled={busy}>
          Enregistrer
        </button>
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => save(PLACEHOLDER_MAP)}>
          Carte provisoire
        </button>
        {group.mapImage && (
          <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => save(null)}>
            Retirer l&apos;image
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-small" onClick={onDone}>
          Fermer
        </button>
      </div>
    </form>
  );
}

/** Le voyage du groupe : les étapes dans l'ordre, le moyen de chacune, l'endroit où il se trouve et la prochaine étape. */
function Voyage({
  group,
  steps,
  next,
  isAdmin,
  busy,
  run,
  mapName,
  onPick,
}: {
  group: MapGroup;
  steps: Step[];
  next?: IslandView;
  isAdmin: boolean;
  busy: boolean;
  run: Run;
  mapName: (id: string | null) => string;
  onPick: (id: string) => void;
}) {
  return (
    <div className="card stack">
      <h2 className="subtitle">Le voyage du groupe</h2>
      <ol className="map-steps">
        {steps.map((s, k) => {
          const last = k === steps.length - 1;
          const after = TRAVEL_IDS[(TRAVEL_IDS.indexOf(s.travel) + 1) % TRAVEL_IDS.length];
          return (
            <li key={`${s.p.id}-${k}`} className={`map-step map-travel-${s.travel}${k === 0 ? " first" : ""}${last ? " here" : ""}`}>
              <span className="map-step-n">{k + 1}</span>
              <button type="button" className="map-step-name" onClick={() => onPick(s.p.id)}>
                <span>{s.p.name}</span>
                <span className="muted small">
                  {k === 0 ? "Départ" : cap(TRAVELS[s.travel].how)} · {mapLabel(mapName, s.p.regionId)}
                  {last ? " · le groupe est ici" : ""}
                </span>
              </button>
              {isAdmin && (
                <span className="map-step-tools">
                  {k > 0 && (
                    <button type="button" className="btn btn-ghost btn-small map-step-switch" disabled={busy} title={`Passer ${TRAVELS[after].how}`} onClick={() => run(setStepTravelAction(group.id, s.index, after))}>
                      <TravelIcon travel={s.travel} />
                      {TRAVELS[s.travel].short}
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost btn-small map-step-order" disabled={busy || k === 0} aria-label={`Monter ${s.p.name}`} title="Monter" onClick={() => run(moveStepAction(group.id, s.index, -1))}>
                    <Arrow up />
                  </button>
                  <button type="button" className="btn btn-ghost btn-small map-step-order" disabled={busy || last} aria-label={`Descendre ${s.p.name}`} title="Descendre" onClick={() => run(moveStepAction(group.id, s.index, 1))}>
                    <Arrow />
                  </button>
                </span>
              )}
            </li>
          );
        })}
        {next && (
          <li className={`map-step next map-travel-${group.nextTravel}`}>
            <span className="map-step-n">→</span>
            <button type="button" className="map-step-name" onClick={() => onPick(next.id)}>
              <span>{next.name}</span>
              <span className="muted small">
                Prochaine étape, {TRAVELS[group.nextTravel].how} · {mapLabel(mapName, next.regionId)}
              </span>
            </button>
            {isAdmin && (
              <span className="map-step-tools">
                <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(setNextAction(group.id, null))}>
                  Annuler
                </button>
              </span>
            )}
          </li>
        )}
      </ol>
      {isAdmin && steps.length > 0 && (
        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => run(removeLastStepAction(group.id))}>
          Retirer la dernière étape
        </button>
      )}
    </div>
  );
}

/** Le Navire : sa position propre, indépendante de celle du groupe. */
function ShipCard({
  name,
  harbor,
  mapName,
  isAdmin,
  busy,
  onMove,
  onPick,
  onLeave,
}: {
  name: string;
  harbor?: IslandView;
  mapName: (id: string | null) => string;
  isAdmin: boolean;
  busy: boolean;
  onMove: () => void;
  onPick: (id: string) => void;
  onLeave: () => void;
}) {
  return (
    <div className="card map-shipbox">
      <Icon name="ship" />
      <div className="stack-xs">
        <strong>{name}</strong>
        {harbor ? (
          <button type="button" className="map-link muted small" onClick={() => onPick(harbor.id)}>
            {harbor.name} · {mapLabel(mapName, harbor.regionId)}
          </button>
        ) : (
          <span className="muted small">En mer, ou absent du scénario</span>
        )}
      </div>
      {isAdmin && (
        <span className="chips">
          <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={onMove}>
            Déplacer
          </button>
          {harbor && (
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={onLeave}>
              Lever l&apos;ancre
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** Les points de la carte affichée : chaque île avec ses villes et lieux, puis les points seuls. */
function PointList({ places, byId, group, selected, onPick }: { places: IslandView[]; byId: Map<string, IslandView>; group: MapGroup; selected?: string; onPick: (id: string) => void }) {
  const here = new Set(places.map((p) => p.id));
  const isles = places.filter((p) => p.kind === "isle");
  const loose = places.filter((p) => p.kind !== "isle" && !(p.parentId && here.has(p.parentId)));
  const status = (i: IslandView) =>
    i.id === group.groupAt ? "Le groupe est ici" : i.id === group.nextId ? "Prochaine étape" : i.id === group.harborId ? `${group.shipName || "Le Navire"} est ici` : ISLAND_STATUS[i.status].label;
  const item = (i: IslandView) => (
    <button type="button" className={`map-list-item${i.id === selected ? " on" : ""}`} onClick={() => onPick(i.id)} style={i.kind === "isle" ? { color: i.color } : undefined}>
      <PointIcon kind={i.kind} />
      <span className="stack-xs">
        <span className="map-list-name">{i.name}</span>
        <span className="muted small">
          {status(i)}
          {i.kind !== "isle" && i.parentId && !here.has(i.parentId) ? ` · sur ${byId.get(i.parentId)?.name}` : ""}
        </span>
      </span>
    </button>
  );
  return (
    <div className="card stack">
      <h2 className="subtitle">Sur cette carte</h2>
      <ul className="map-list">
        {isles.map((i) => {
          const kids = places.filter((p) => p.parentId === i.id);
          return (
            <li key={i.id}>
              {item(i)}
              {kids.length > 0 && (
                <ul className="map-list map-list-kids">
                  {kids.map((c) => (
                    <li key={c.id}>{item(c)}</li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {loose.map((i) => (
          <li key={i.id}>{item(i)}</li>
        ))}
      </ul>
    </div>
  );
}

function Icon({ name }: { name: "globe" | "plus" | "image" | "ship" }) {
  return (
    <svg className="map-ico" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      {name === "ship" ? (
        <path d={GLYPHS.boat} fill="currentColor" />
      ) : (
        <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          {name === "globe" && <path d="M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />}
          {name === "plus" && <path d="M12 5v14M5 12h14" />}
          {name === "image" && <path d="M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM5 17l5-5 4 4 2-2 3 3" />}
        </g>
      )}
    </svg>
  );
}

function TravelIcon({ travel }: { travel: Travel }) {
  return (
    <svg className="map-ico map-ico-travel" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {travel === "sea" && <path d={GLYPHS.boat} />}
      {travel === "foot" && (
        <>
          <ellipse cx="8" cy="8" rx="2.6" ry="4" />
          <ellipse cx="16" cy="15" rx="2.6" ry="4" />
          <circle cx="8" cy="14.2" r="1.5" />
          <circle cx="16" cy="21" r="1.4" />
        </>
      )}
      {travel === "tp" && <path d={GLYPHS.star} />}
    </svg>
  );
}

function PointIcon({ kind }: { kind: PointKindId }) {
  return (
    <svg className={`map-ico map-ico-${kind}`} width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={kind === "isle" ? GLYPHS.isle : kind === "town" ? GLYPHS.town : GLYPHS.mountain} />
    </svg>
  );
}

function PlaceIcon({ kind }: { kind: PlaceKindId }) {
  return (
    <svg className="map-ico" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={GLYPHS[kind]} />
    </svg>
  );
}

/** Flèche au trait (monter / descendre une étape). */
function Arrow({ up }: { up?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={up ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"} />
    </svg>
  );
}

/** Le pion du groupe : un cercle ambre et trois silhouettes. */
function Pawn({ at }: { at: Pt }) {
  return (
    <g transform={`translate(${at.x} ${at.y})`} className="map-pawn" aria-hidden="true">
      <circle r="22" className="map-pawn-ring" />
      <circle r="15" className="map-pawn-disc" />
      {[-6, 0, 6].map((dx) => (
        <g key={dx}>
          <circle cx={dx} cy={-3.5} r={2.7} className="map-pawn-ink" />
          <path d={`M${dx - 3.4} 8 Q${dx} -0.5 ${dx + 3.4} 8 Z`} className="map-pawn-ink" />
        </g>
      ))}
    </g>
  );
}

/** Le Navire, à côté du point où il se trouve. */
function Ship({ at }: { at: Pt }) {
  return (
    <g transform={`translate(${at.x + 30} ${at.y - 34})`} className="map-ship" aria-hidden="true">
      <g className="map-ship-rock">
        <circle r="17" cy="-3" className="map-ship-disc" />
        <path d="M-12 4 L12 4 L8 11 L-8 11 Z" className="map-ship-hull" />
        <path d="M0 -16 L0 4" stroke="currentColor" strokeWidth="2" />
        <path d="M2 -14 L11 1 L2 1 Z" className="map-ship-sail" />
        <path d="M-2 -11 L-9 1 L-2 1 Z" className="map-ship-sail" />
      </g>
    </g>
  );
}

/** Courbe douce passant par les points (Catmull-Rom → Bézier). */
function smooth(pts: Pt[]): string {
  if (pts.length < 2) return "";
  if (pts.length === 2) {
    const [a, b] = pts;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - Math.abs(b.x - a.x) * 0.12;
    return `M${a.x} ${a.y} Q${mx} ${my} ${b.x} ${b.y}`;
  }
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`;
  }
  return d;
}
