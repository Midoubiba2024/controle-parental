import { useEffect, useId, useState } from "react";
import { errorMessage, useI18n } from "../i18n";
import { useActions } from "../lib/pageActions";
import { supabase } from "../lib/supabase";
import type { Child } from "../lib/types";
import { ActionError } from "./ActionError";
import { ConfirmBox } from "./ConfirmBox";

export function StrictConfirm({ name, count, question, onCancel, onApply, removing = false }: {
  name: string; count: number; question?: string; removing?: boolean;
  onCancel: () => void; onApply: () => void;
}) {
  const { t } = useI18n();
  const description = useId();
  return (
    <ConfirmBox focusFirstAction style={{ marginTop: 10 }}
      question={question ?? t("views.filtering.strict.question", { name })}
      actions={<>
        <button type="button" className="ghost" aria-describedby={description} onClick={onCancel}>
          {t("views.filtering.status.presetConfirm.cancel")}
        </button>
        <button type="button" className="btn-danger solid" aria-describedby={description} onClick={onApply}>
          {t(removing ? "views.filtering.strict.remove" : "views.filtering.status.presetConfirm.apply")}
        </button>
      </>}>
      <strong id={description} style={{ color: count === 0 ? "var(--c-danger)" : undefined }}>
        {count === 0 ? t("views.filtering.strict.empty", { name }) : t("views.filtering.status.presetConfirm.effect", { count })}
      </strong>
    </ConfirmBox>
  );
}

export function StrictWarning({ name, count, busy, error, reopen }: {
  name: string; count: number | null; busy: boolean | undefined; error: string | null; reopen: () => void;
}) {
  const { t } = useI18n();
  const detail = useId();
  return (
    <div className={count === 0 ? "strict-warning empty" : "strict-warning"}>
      <div id={detail}>
        <strong role="status">{count === null ? t("views.filtering.strict.unknown", { name })
          : count === 0 ? t("views.filtering.strict.closed", { name }) : t("views.filtering.strict.active", { name, count })}</strong>
        <span className="small">{t("views.filtering.strict.kept")}</span>
        <ActionError text={error} />
      </div>
      <button type="button" aria-describedby={detail} aria-busy={busy} onClick={reopen}>
        {t("views.filtering.strict.reopen")}
      </button>
    </div>
  );
}

/** L’accueil ne charge ni le journal ni les domaines. Suivre les actualisations du relevé. */
export function OverviewStrictWarning({ child, refreshed }: { child: Child; refreshed: number | null }) {
  const actions = useActions();
  const [active, setActive] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    async function read() {
      const policy = await supabase.from("filter_policy").select("enabled, whitelist_only").eq("child_id", child.id).maybeSingle();
      if (!current || policy.error) return;
      if (!policy.data?.enabled || !policy.data.whitelist_only) { setActive(false); return; }
      const rules = await supabase.from("filter_rules").select("id", { count: "exact", head: true })
        .eq("child_id", child.id).eq("action", "allow");
      if (current) { setCount(rules.count); setActive(true); }
    }
    void read();
    return () => { current = false; };
  }, [child.id, refreshed, revision]);

  if (!active) return null;
  return <StrictWarning name={child.display_name} count={count} busy={actions.busy("reopen")} error={actions.errorOf("reopen")}
    reopen={() => void actions.run("reopen", async () => {
      const { error } = await supabase.from("filter_policy").update({ whitelist_only: false }).eq("child_id", child.id);
      if (!error) { setActive(false); setRevision((n) => n + 1); }
      return { error: error ? errorMessage(error) : null };
    })} />;
}
