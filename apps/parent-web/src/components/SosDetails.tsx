import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { Image as ImageIcon, MessageSquareText, Phone, Send } from "lucide-react";
import { useI18n } from "../i18n";
import { fmtAgo } from "../lib/format";
import {
  formatPhone, loadChildPhone, loadRelayStatus, loadSosNotes, loadSosPhotos, normalizePhone, saveChildPhone,
  type RelayItem, type SosNote, type SosPhotoView,
} from "../lib/sosRelay";
import { ic } from "./icons";

/* =============================================================================
   LOT 20 — Fiche du SOS : ce que l'enfant a ajouté (messages), comment les
   parents ont été prévenus (SMS / WhatsApp, par numéro et par envoi), et le
   bouton « Appeler <prénom> » (numéro de l'enfant saisi par un parent). Relu
   toutes les 10 s tant que le SOS est ouvert.
   ============================================================================= */

export function SosDetails({ sosId, open, childId, familyId, childName }: {
  sosId: string; open: boolean; childId: string; familyId: string; childName: string;
}) {
  const { t, fmt } = useI18n();
  const [notes, setNotes] = useState<SosNote[]>([]);
  const [relay, setRelay] = useState<RelayItem[]>([]);
  const [photos, setPhotos] = useState<SosPhotoView[]>([]);
  const photoCount = useRef<number | null>(null);

  const reload = useCallback(async () => {
    const [n, r] = await Promise.all([loadSosNotes(sosId), loadRelayStatus(sosId)]);
    setNotes(n);
    setRelay(r.data?.items ?? []);
    // Photos : relues seulement quand leur nombre change (chaque lecture d'image est journalisée).
    const { count } = await supabase.from("sos_photos").select("id", { count: "exact", head: true }).eq("sos_id", sosId);
    if (count !== photoCount.current) {
      photoCount.current = count ?? 0;
      setPhotos(await loadSosPhotos(sosId));
    }
  }, [sosId]);

  useEffect(() => {
    void reload();
    if (!open) return;
    const id = window.setInterval(() => { void reload(); }, 10_000);
    return () => window.clearInterval(id);
  }, [reload, open]);

  return (
    <div className="sos-details" data-testid="sos-details">
      <CallChild childId={childId} familyId={familyId} childName={childName} />

      <h3 className="settings-h3"><MessageSquareText {...ic} size={18} /> {t("views.security.extras.notesTitle", { name: childName })}</h3>
      {notes.length === 0 ? (
        <p className="muted small" style={{ marginTop: 0 }}>{t("views.security.extras.notesEmpty", { name: childName })}</p>
      ) : (
        <ul className="sos-notes">
          {notes.map((n) => (
            <li key={n.id}>
              <strong>« {n.quick_code ? t(`views.security.extras.quick.${n.quick_code}`) : n.body} »</strong>
              <span className="muted small"> · {fmt.time(n.created_at)} ({fmtAgo(n.created_at)})</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="settings-h3"><ImageIcon {...ic} size={18} /> {t("views.security.extras.photosTitle", { name: childName })}</h3>
      {photos.length === 0 ? (
        <p className="muted small" style={{ marginTop: 0 }}>{t("views.security.extras.photosEmpty", { name: childName })}</p>
      ) : (
        <>
          <div className="sos-photos" data-testid="sos-photos">
            {photos.map((p, i) => p.url && (
              <img key={p.id} src={p.url} alt={t("views.security.extras.photoAlt", { n: i + 1, name: childName, time: fmt.time(p.created_at) })} />
            ))}
          </div>
          <p className="muted small">{t("views.security.extras.photosRetention")}</p>
        </>
      )}

      <h3 className="settings-h3"><Send {...ic} size={18} /> {t("views.security.extras.relayTitle")}</h3>
      {relay.length === 0 ? (
        <p className="muted small" style={{ marginTop: 0 }}>{t("views.security.extras.relayEmpty")}</p>
      ) : (
        <ul className="sos-relay">
          {relay.map((r, i) => (
            <li key={`${r.channel}-${r.kind}-${r.created_at}-${i}`}>
              <span className={`badge ${r.status === "sent" ? "good" : r.status === "failed" || r.status === "capped" ? "danger" : "warn"}`}>
                {t(`views.security.extras.status.${r.status}`)}
              </span>{" "}
              {r.label !== null
                ? t("views.security.extras.relayLine", {
                    kind: t(`views.security.extras.kind.${r.kind}`),
                    channel: t(`views.settings.sosRelay.channel.${r.channel}`),
                    label: r.label,
                    time: fmt.time(r.sent_at ?? r.created_at),
                  })
                : t("views.security.extras.relayLineAccount", {
                    kind: t(`views.security.extras.kind.${r.kind}`),
                    channel: t(`views.settings.sosRelay.channel.${r.channel}`),
                    who: t(`views.security.extras.relayWho.${r.mine ? "mine" : "other"}`),
                    time: fmt.time(r.sent_at ?? r.created_at),
                  })}
              {r.status === "capped" && <span className="muted small"> — {t("views.security.extras.capped")}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** « Appeler <prénom> » : lien tel: vers le numéro de l'enfant, ou champ pour le saisir. */
function CallChild({ childId, familyId, childName }: { childId: string; familyId: string; childName: string }) {
  const { t } = useI18n();
  const [phone, setPhone] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { void loadChildPhone(childId).then(setPhone); }, [childId]);

  async function save() {
    const n = draft.trim() ? normalizePhone(draft) : null;
    if (draft.trim() && !n) { setErr(t("views.settings.sosRelay.invalidPhone")); return; }
    const e = await saveChildPhone(childId, familyId, n);
    if (e) { setErr(e); return; }
    setPhone(n); setEditing(false); setErr(null);
  }

  if (editing) {
    return (
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12 }}>
        <label className="fld">
          {t("views.security.extras.childPhoneLabel", { name: childName })}
          <input type="tel" inputMode="tel" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)}
            placeholder={t("views.settings.sosRelay.phonePlaceholder")} />
        </label>
        <button type="button" onClick={() => { void save(); }}>{t("views.security.extras.childPhoneSave")}</button>
        <button type="button" className="ghost" onClick={() => setEditing(false)}>{t("views.security.extras.cancel")}</button>
        {err && <p className="msg error" role="status">{err}</p>}
      </div>
    );
  }
  return (
    <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
      {phone ? (
        <>
          <a className="btn" href={`tel:${phone}`} data-testid="call-child">
            <Phone {...ic} size={18} />{t("views.security.extras.callChild", { name: childName })}
          </a>
          <span className="muted small">{formatPhone(phone)}</span>
          <button type="button" className="ghost" onClick={() => { setDraft(formatPhone(phone)); setEditing(true); }}>
            {t("views.security.extras.childPhoneEdit")}
          </button>
        </>
      ) : (
        <button type="button" className="ghost" onClick={() => { setDraft(""); setEditing(true); }}>
          <Phone {...ic} size={18} />{t("views.security.extras.childPhoneAdd", { name: childName })}
        </button>
      )}
    </div>
  );
}
