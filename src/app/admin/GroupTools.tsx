"use client";
// Outils optionnels d'un groupe (page admin) : le MJ coche ceux que les joueurs du groupe voient.
// La fiche, le planning et la chronique ne sont pas listés : ils restent toujours ouverts.
import { useState } from "react";
import { setGroupTools } from "./actions";

export default function GroupTools({ groupId, groupName, tools, enabled }: { groupId: string; groupName: string; tools: { id: string; name: string; icon: string }[]; enabled: string[] }) {
  const [on, setOn] = useState(enabled);
  const changed = on.length !== enabled.length || on.some((t) => !enabled.includes(t));
  return (
    <form action={setGroupTools} className="group-tools">
      <input type="hidden" name="groupId" value={groupId} />
      <fieldset>
        <legend className="group-tools-head">
          <span>Outils des joueurs</span>
          <span className="muted small num">
            {on.length} sur {tools.length} actifs
          </span>
        </legend>
        <p className="muted small">Toujours ouverts : fiche, planning et chronique.</p>
        <div className="group-tools-list">
          {tools.map((t) => {
            const checked = on.includes(t.id);
            return (
              <label key={t.id} className={`group-tool${checked ? " on" : ""}`}>
                <input
                  type="checkbox"
                  name="tools"
                  value={t.id}
                  checked={checked}
                  onChange={(e) => setOn((s) => (e.target.checked ? [...s, t.id] : s.filter((x) => x !== t.id)))}
                  aria-label={`${t.name} pour ${groupName}`}
                />
                <span aria-hidden="true">{t.icon}</span> {t.name}
              </label>
            );
          })}
        </div>
      </fieldset>
      {changed && (
        <div className="group-tools-save">
          <button className="btn btn-small">Enregistrer</button>
          <button type="button" className="link-btn" onClick={() => setOn(enabled)}>
            Annuler
          </button>
        </div>
      )}
    </form>
  );
}
