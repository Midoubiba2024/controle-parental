-- =============================================================================
-- LOT 19 (3/3) — Droit d'accès : les accusés du téléphone de l'enfant
-- (public.command_receipts, 0066 : « J'ai lu » d'un message Important, fin de la
-- sonnerie et sa raison) figurent dans l'export de ses données. Métadonnées seules.
--
-- Décision d'architecture (orchestrateur) : public.export_child_data n'est PAS
-- redéfinie ici. Le LOT 17 (0061) tient un registre app.rgpd_export_parts
-- (clé → fonction) et la dernière définition de l'export ajoute une clé par ligne.
-- Ce lot fournit sa fonction et s'y inscrit (inscription obligatoire).
--
-- Effacement : les accusés partent en cascade avec leurs commandes (inchangé).
-- ADDITIF et IDEMPOTENT.
-- =============================================================================
create or replace function app.export_command_receipts(p_child uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at), '[]'::jsonb)
    from public.command_receipts t
   where t.child_id = p_child;
$$;
revoke execute on function app.export_command_receipts(uuid) from public, anon;
grant  execute on function app.export_command_receipts(uuid) to authenticated;

comment on function app.export_command_receipts(uuid) is
  'LOT19 : accusés du téléphone de l''enfant pour l''export RGPD (sous la RLS de l''appelant).';

-- Inscription INCONDITIONNELLE au registre d'export du LOT 17 (0061, appliquée avant
-- celle-ci) : si le registre manquait, la migration échouerait bruyamment plutôt que
-- de laisser un export RGPD incomplet sans erreur. Le déclencheur du registre vérifie
-- le contrat (STABLE, SECURITY INVOKER, (uuid) → jsonb, clé hors rubriques de base).
insert into app.rgpd_export_parts (key, fn, note)
values ('command_receipts', 'app.export_command_receipts', 'LOT 19 : accusés de lecture des messages')
on conflict (key) do update set fn = excluded.fn, note = excluded.note;
