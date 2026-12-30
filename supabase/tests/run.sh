#!/usr/bin/env bash
# =============================================================================
# Banc de test LOCAL et jetable des migrations Supabase (LOT 12 : appairage RPC).
#
#   1. initdb + démarrage d'un Postgres jetable (utilisateur système postgres) ;
#   2. stubs Supabase (tests/stubs.sql) ;
#   3. TOUTES les migrations supabase/migrations/*.sql, dans l'ordre ;
#   4. tests SQL (01_pairing_complete_test.sql), course concurrente (deux
#      connexions psql en parallèle), tests RGPD (03_rgpd_test.sql : effacement,
#      purge, fins d'appareil), LOT 13b : filter_status (04) et garde des
#      demandes d'accès (05), LOT 13a : demandes de l'enfant et bonus (06), garde
#      des demandes en attente (07), puis LOT 13d (08_commands_test.sql : commandes,
#      compte rendu tardif, état de supervision, SOS, device_supervision_state) ;
#      les trois migrations du LOT 13d (003[456]_l13d_*.sql) sont ensuite
#      rejouées chacune deux fois de suite (idempotence) ; puis LOT 14
#      (rejeu de 0040–0044 APRÈS celui de 0036 : la garde des SOS unifiée de 0043
#      doit être la dernière installée ; 04_alerts_test.sql) ; puis LOT 15
#      (15_compte_conformite_test.sql, 15b_…) ; puis LOT 17
#      (0057–0061 rejouées deux fois ; 09_releves_test.sql : fréquence des
#      relevés, signal « règles modifiées », commande refresh_report) ; puis LOT 18
#      (rejeu de 0062–0064, 09_app_update_test.sql : mises à jour automatiques) ; puis LOT 19
#      (0065–0067 rejouées deux fois ; 09_l19_messages_sonnerie_test.sql) ;
#      puis LOT 22 (0075 rejouée deux fois ; 22_inscriptions_invitation_test.sql :
#      hook « Before User Created », inscriptions sur invitation) ; puis LOT 26
#      (0085 rejouée deux fois ; 26_sms_operateurs_test.sql : SMS par opérateur, Free) ; puis LOT 25
#      (0086 rejouée deux fois ; 25_effacer_historique_test.sql : effacement des historiques) ; puis
#      LOT 28 (0087 rejouée deux fois ; 28_telegram_test.sql : alertes SOS par Telegram) ;
#      À PARTIR DU LOT 29, rien à écrire ici : les migrations 0088 et suivantes et tout nouveau
#      fichier <…>_test.sql sont découverts tout seuls (section 4c terdecies) ; un fichier .sql
#      qui n'a rien vérifié fait échouer le banc ;
#   5. arrêt du serveur (toujours, même en cas d'échec).
#
# Usage : supabase/tests/run.sh            (PGBIN, PGDIR, PGPORT surchargeables)
# Aucune connexion à la production. Aucun secret.
#
# CONVENTION D'IDENTIFIANTS DES FICHIERS DE TEST (à partir du LOT 13b) — les
# fichiers s'enchaînent dans la MÊME base, ils ne doivent jamais se marcher dessus :
#   * UUID posés à la main (parents, comptes anonymes d'appareils…) préfixés par
#     le numéro du LOT écrit en hexadécimal valide, puis des zéros :
#       LOT 13b → 13b00000-0000-0000-0000-0000000000NN   (LOT 14 → 14000000-…,
#       LOT 15a → 15a00000-…) ; NN = <chiffre du fichier><rang de l'acteur>
#       (04 → …41, …42 ; 05 → …51, …52) ;
#   * noms de familles et e-mails PROPRES AU FICHIER (« DURAND 13b-04 »,
#     parent-13b04@exemple.fr) ; données fictives uniquement (dépôt public) ;
#   * chaque fichier SUPPRIME en fin de parcours tout ce qu'il a créé (familles →
#     cascade : enfants, appareils, demandes, filter_status, audit_log… ; puis ses
#     comptes auth.users → app.pairing_attempts en cascade) et le VÉRIFIE avec
#     t.leftovers(<tables>, <identifiants>) : aucune colonne uuid de ces tables ne
#     référence plus ses identifiants. audit_log est append-only pour son
#     CONTENU (UPDATE refusé) mais part en cascade avec sa famille (RGPD) : il n'est
#     jamais nettoyé directement ;
#   * LA VÉRIFICATION DE NETTOYAGE NE PORTE QUE SUR LES TABLES QUE LE FICHIER ÉCRIT
#     (directement, ou par ses RPC, triggers d'audit et cascades) : liste EXPLICITE
#     dans le fichier (variable psql TABLES_ECRITES), tenue à jour avec lui ; une
#     table listée absente de la base fait échouer le test. UNE TABLE DE RÉTENTION
#     D'UN AUTRE LOT N'EST JAMAIS COMPTÉE, même alimentée par un trigger pendant le
#     nettoyage (ex. app.device_endings du LOT 13d, qui garde l'identifiant d'un
#     appareil après sa suppression) : on ne balaie plus tous les schémas, sinon
#     chaque lot qui ajoute une telle table casserait les tests des précédents.
#   01-03 (LOT 12, antérieurs) partagent volontairement leur état (03 et la course
#   réutilisent les données de 01) : ils gardent leurs identifiants historiques
#   (1111…, 2222…, 3333…, 4444…, 5555…, aaaaaaaa-…) et ne sont pas nettoyés ; ne
#   pas réutiliser ces préfixes.
# =============================================================================
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS="$(cd "$HERE/../migrations" && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDIR="${PGDIR:-$(cd "$HERE/../../.." && pwd)/pg12}"
PGPORT="${PGPORT:-55433}"
PGSOCK="${PGSOCK:-/tmp}"
RUNAS=(runuser -u postgres --)

PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h "$PGSOCK" -p "$PGPORT" -U postgres)

stop_server() {
  if [ -f "$PGDIR/data/postmaster.pid" ]; then
    "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$PGDIR/data" -m fast stop >/dev/null 2>&1 || \
      kill "$(head -1 "$PGDIR/data/postmaster.pid")" 2>/dev/null || true
  fi
}
trap stop_server EXIT

# Le serveur tourne sous l'utilisateur postgres : il doit pouvoir TRAVERSER les
# répertoires parents (droit x seulement, sans lecture/listing).
d="$PGDIR"
while d="$(dirname "$d")" && [ "$d" != "/" ]; do
  if ! "${RUNAS[@]}" test -x "$d"; then chmod o+x "$d"; fi
done

# --- 1) Serveur jetable --------------------------------------------------------
stop_server
rm -rf "$PGDIR"
mkdir -p "$PGDIR"
chown postgres:postgres "$PGDIR"
"${RUNAS[@]}" "$PGBIN/initdb" -D "$PGDIR/data" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$PGDIR/data" -l "$PGDIR/server.log" -w \
  -o "-p $PGPORT -k $PGSOCK -c listen_addresses=''" start >/dev/null
echo "== Postgres jetable démarré (port $PGPORT, données $PGDIR/data)"

# Noms : NNNN_<sujet>.sql, un numéro par fichier (clé du registre de migrations de Supabase).
if ls "$MIGRATIONS" | grep -vE '^[0-9]{4}_[a-z0-9_]+\.sql$'; then echo "!! nom de migration inattendu (attendu : NNNN_<sujet>.sql, en minuscules, chiffres et « _ »)"; exit 1; fi
DOUBLES="$(ls "$MIGRATIONS" | cut -c1-4 | sort | uniq -d)"
if [ -n "$DOUBLES" ]; then echo "!! numéro de migration pris deux fois : $DOUBLES"; exit 1; fi
# Un rejeu ancien remet d'anciens corps de fonctions : les migrations 0088 et suivantes
# repassent aussitôt, pour que le test qui suit voie le comportement de production.
repasser_recentes() {
  local f n
  for f in "$MIGRATIONS"/*.sql; do
    n="$(basename "$f")"
    if [ "$((10#${n:0:4}))" -lt 88 ]; then continue; fi
    "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! $n n'est pas rejouable"; cat "$PGDIR/migration.err"; exit 1; }
  done
}

# --- 2) Stubs + 3) migrations -------------------------------------------------
"${PSQL[@]}" -d postgres -f "$HERE/stubs.sql" >/dev/null
for f in "$MIGRATIONS"/*.sql; do
  if [[ "$(basename "$f")" == 0118_* ]]; then
    "${PSQL[@]}" -d postgres -f "$HERE/migrations/role_0118.sql" -f "$f" -c rollback >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! 0118 exige des droits supplémentaires"; cat "$PGDIR/migration.err"; exit 1; }
    echo "== 0118 appliquée sans superutilisateur (essai annulé)"
  fi
  "${PSQL[@]}" -d postgres -f "$f" -f "$HERE/migrations/check_function_settings.sql" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! Échec de la migration $(basename "$f")"; cat "$PGDIR/migration.err"; exit 1; }
  # Les NOTICE (ex. « relation existe déjà ») ne sont pas des erreurs.
done
echo "== $(ls "$MIGRATIONS"/*.sql | wc -l) migrations appliquées"
# Idempotence : la DERNIÈRE migration doit pouvoir être rejouée sans erreur.
LAST="$(ls "$MIGRATIONS"/*.sql | tail -1)"
"${PSQL[@]}" -d postgres -f "$LAST" >/dev/null 2>"$PGDIR/migration.err" || {
  echo "!! $(basename "$LAST") n'est pas idempotente"; cat "$PGDIR/migration.err"; exit 1; }
echo "== $(basename "$LAST") rejouée sans erreur (idempotente)"
# LOT 15 : les migrations 0045 à 0054 sont rejouées EN ENTIER, dans l'ordre.
for f in "$MIGRATIONS"/004[5-9]_*.sql "$MIGRATIONS"/005[0-4]_*.sql; do
  [ -f "$f" ] || continue
  "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "$f") n'est pas idempotente"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "== migrations du LOT 15 (0045 à 0054) rejouées sans erreur (idempotentes)"
repasser_recentes

# --- 4a) Tests principaux -------------------------------------------------------
OUT="$PGDIR/test.out"
"${PSQL[@]}" -d postgres -f "$HERE/01_pairing_complete_test.sql" >"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests principaux"; exit 1; }

# --- 4b) Course : deux appareils, MÊME code, deux connexions en parallèle --------
race() { # $1 = utilisateur anonyme
  "${PSQL[@]}" -d postgres -At <<SQL
select t.act('$1', true) \\g /dev/null
begin;
set local role authenticated;
select public.pairing_complete((select code from t.race), '{"platform":"android","model":"Course"}');
select pg_sleep(2) \\g /dev/null
commit;
SQL
}
race 'aaaaaaaa-0000-0000-0000-000000000011' >"$PGDIR/race1.out" 2>&1 &
P1=$!
sleep 0.5
race 'aaaaaaaa-0000-0000-0000-000000000012' >"$PGDIR/race2.out" 2>&1 &
P2=$!
# Pendant que la connexion 1 garde sa transaction ouverte, un AUTRE appelant
# (code faux) ne doit pas attendre : verrou par utilisateur, pas de verrou global
# (revue L12 #5). statement_timeout 1 s : un verrou global le ferait expirer.
"${PSQL[@]}" -d postgres -At >"$PGDIR/race3.out" 2>&1 <<SQL &
select t.act('aaaaaaaa-0000-0000-0000-000000000020', true) \\g /dev/null
set statement_timeout = '1s';
set role authenticated;
select public.pairing_complete('0000000001', '{"platform":"android"}');
SQL
P3=$!
wait "$P1"; wait "$P2"; wait "$P3" || true
echo "   course, connexion 3 (autre appelant) : $(grep -v '^$' "$PGDIR/race3.out" | tr '\n' ' ')"
if ! grep -q '"error": "code_not_found"' "$PGDIR/race3.out"; then
  echo "ECHEC RACE un autre appelant est bloqué par un appairage en cours"; exit 1
fi
echo "OK  RACE un autre appelant n'attend pas un appairage en cours (pas de verrou global)" >>"$OUT"
echo "   course, connexion 1 : $(grep -v '^$' "$PGDIR/race1.out" | tr '\n' ' ')"
echo "   course, connexion 2 : $(grep -v '^$' "$PGDIR/race2.out" | tr '\n' ' ')"
"${PSQL[@]}" -d postgres -v r1="$(grep '{' "$PGDIR/race1.out")" -v r2="$(grep '{' "$PGDIR/race2.out")" \
  -f "$HERE/02_race_check.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC du test de course"; exit 1; }

# --- 4c) RGPD : effacement enfant / famille + purge des anonymes orphelins ------
"${PSQL[@]}" -d postgres -f "$HERE/03_rgpd_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests RGPD"; exit 1; }

# --- 4c bis) LOT 13b : filter_status (état « contourné », demande de réactivation) --
"${PSQL[@]}" -d postgres -f "$HERE/04_filter_status_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests filter_status (LOT 13b)"; exit 1; }

# --- 4c ter) LOT 13b : garde serveur des demandes d'accès à un site (0038) --------
"${PSQL[@]}" -d postgres -f "$HERE/05_browse_guard_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests de la garde des demandes d'accès (LOT 13b)"; exit 1; }

# --- 4c quater) LOT 13a : demandes de validation et bonus (l'appareil ne s'accorde rien) --
"${PSQL[@]}" -d postgres -f "$HERE/06_requests_validation_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests des demandes (LOT 13a)"; exit 1; }

# --- 4c quinquies) LOT 13a K16 : une demande en attente ne peut pas être réécrite --
"${PSQL[@]}" -d postgres -f "$HERE/07_requests_guard_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests de la garde des demandes (LOT 13a, K16)"; exit 1; }

# --- 4c sexies) LOT 13d : commandes (date limite, résultat), état supervision, SOS --
"${PSQL[@]}" -d postgres -f "$HERE/08_commands_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests LOT 13d (commandes)"; exit 1; }
# Idempotence des trois migrations du LOT 13d : rejouées APRÈS les tests, chacune
# DEUX FOIS DE SUITE (une 2e passe sur un état déjà « rejoué » doit aussi tenir).
L13D=("$MIGRATIONS"/003[456]_l13d_*.sql)
if [ "${#L13D[@]}" -ne 3 ] || [ ! -f "${L13D[0]}" ]; then
  echo "!! migrations LOT 13d attendues : 3 fichiers 003[456]_l13d_*.sql (trouvé : ${L13D[*]})"; exit 1
fi
for f in "${L13D[@]}"; do
  for pass in 1 2; do
    "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! $(basename "$f") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
  done
  echo "OK  L13D $(basename "$f") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
done
# Après rejeu : les objets du lot sont toujours en place (rien de supprimé / doublé).
"${PSQL[@]}" -d postgres -At >>"$OUT" 2>&1 <<'SQL' || { cat "$OUT"; echo "!! ÉCHEC après rejeu LOT 13d"; exit 1; }
select t.ok((select count(*) from pg_trigger where tgrelid = 'public.devices'::regclass and tgname = 'trg_devices_record_ending') = 1
            and to_regprocedure('public.device_supervision_state(uuid)') is not null
            and (select count(*) from pg_constraint where conname in ('commands_result_code_format', 'device_status_supervision_state_known')) = 2
            and not has_function_privilege('anon', 'public.device_supervision_state(uuid)', 'execute'),
            'L13D après rejeu : trigger, RPC, contraintes et droits inchangés');
SQL
# Retour à l'ordre de PRODUCTION (0036 en production, LOT 15 appliqué après) : le
# rejeu ci-dessus a remis le corps 13d de public.device_supervision_state, que
# 0053 redéfinit (W12, fin « majority » lisible par l'application installée).
"${PSQL[@]}" -d postgres -f "$MIGRATIONS/0053_l15_fin_appareil_majorite.sql" >/dev/null 2>"$PGDIR/migration.err" || {
  echo "!! 0053 ne se réapplique pas après le rejeu LOT 13d"; cat "$PGDIR/migration.err"; exit 1; }
repasser_recentes

# --- 4c septies) LOT 15 : compte, second parent, âge, consentements, journal, purge
"${PSQL[@]}" -d postgres -f "$HERE/15_compte_conformite_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests du LOT 15"; exit 1; }
# Tests issus de la revue de couverture (mutations) : à la suite, mêmes aides.
"${PSQL[@]}" -d postgres -f "$HERE/15b_compte_conformite_revue_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests du LOT 15 (revue de couverture)"; exit 1; }

# --- 4c septies) LOT 14 : idempotence des migrations 0040–0044, puis alertes / envoi / SOS ---
for f in "$MIGRATIONS"/004[0-4]_*.sql; do
  "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "$f") n'est pas idempotente"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L14 migrations 0040–0044 rejouées sans erreur (idempotentes)" >>"$OUT"
# Retour à l'ordre de PRODUCTION (LOT 14 en production, LOT 15 appliqué après) :
# 0054 redéfinit app.is_adult_account (0042) et garde app.push_subscriptions
# (double authentification) ; 0051 branche app.alerts_export_child (0044).
for f in "$MIGRATIONS/0051_l15_droits_rgpd.sql" "$MIGRATIONS/0054_l15_alertes.sql"; do
  "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "$f") ne se réapplique pas après le rejeu LOT 14"; cat "$PGDIR/migration.err"; exit 1; }
done
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/04_alerts_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests d'alertes (LOT 14)"; exit 1; }
# LOT 15 × LOT 14 : double authentification des abonnements, export, effacement.
"${PSQL[@]}" -d postgres -f "$HERE/15c_alertes_conformite_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests LOT 15 × LOT 14 (alertes)"; exit 1; }

# --- 4c octies) LOT 17 : fréquence des relevés, signal « règles modifiées », actualisation --
# Migrations 0057–0061 rejouées chacune DEUX FOIS DE SUITE (idempotence), puis tests.
L17=("$MIGRATIONS"/005[7-9]_l17_*.sql "$MIGRATIONS"/006[01]_l17_*.sql)
L17=($(ls "${L17[@]}" 2>/dev/null))
if [ "${#L17[@]}" -ne 5 ]; then
  echo "!! migrations LOT 17 attendues : 5 fichiers 0057–0061 *_l17_*.sql (trouvé : ${L17[*]})"; exit 1
fi
for f in "${L17[@]}"; do
  for pass in 1 2; do
    "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! $(basename "$f") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
  done
  echo "OK  L17 $(basename "$f") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
done
repasser_recentes
"${PSQL[@]}" -d postgres -At >>"$OUT" 2>&1 <<'SQL' || { cat "$OUT"; echo "!! ÉCHEC après rejeu LOT 17"; exit 1; }
select t.ok((select count(*) from pg_trigger where tgname = 'trg_l17_sync_bump' and tgrelid in (
             'public.access_policies'::regclass, 'public.screen_time_limits'::regclass, 'public.app_rules'::regclass,
             'public.child_schedules'::regclass, 'public.time_grants'::regclass, 'public.location_settings'::regclass,
             'public.geofences'::regclass, 'public.report_settings'::regclass, 'public.schedules'::regclass,
             'public.schedule_windows'::regclass)) = 10
            and (select count(*) from pg_policy where polrelid = 'public.report_settings'::regclass and polname like 'report_settings_%') = 4
            and (select count(*) from pg_trigger where tgname in ('trg_l17_track_granted', 'trg_report_settings_audit')) = 2
            and (select count(*) from pg_policy where polname = 'mfa_required'
                   and polrelid in ('public.report_settings'::regclass, 'public.device_report_state'::regclass)) = 2
            and (select count(*) from pg_trigger where tgname = 'zz_family_consistency'
                   and tgrelid in ('public.report_settings'::regclass, 'public.device_report_state'::regclass)) = 2
            and (select count(*) from pg_enum where enumtypid = 'app.command_type'::regtype and enumlabel = 'refresh_report') = 1,
            'L17 après rejeu : déclencheurs, règles RLS, double authentification et cohérence de famille (LOT 15) sur les tables du lot, un seul type refresh_report');
SQL
"${PSQL[@]}" -d postgres -f "$HERE/09_releves_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests des relevés (LOT 17)"; exit 1; }

# --- 4c octies) LOT 18 : mises à jour automatiques (compte rendu, alerte, commande) ---
for f in "$MIGRATIONS"/006[234]_l18_*.sql; do
  "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "$f") n'est pas idempotente"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L18 migrations 0062–0064 rejouées sans erreur (idempotentes)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/09_app_update_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests de mise à jour automatique (LOT 18)"; exit 1; }
# --- 4c nonies) LOT 20 : rejeu de 0070–0072 APRÈS celui de 0040–0044 (sos_delivery_state
# relais compris doit être la dernière installée), deux fois (idempotence), puis tests --
for f in "$MIGRATIONS"/007[0-4]_l20_*.sql; do
  for pass in 1 2; do
    "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! $(basename "$f") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
  done
done
echo "OK  L20 migrations 0070–0074 rejouées deux fois sans erreur (idempotentes)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/09_sos_enrichi_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests du SOS enrichi (LOT 20)"; exit 1; }
# Schéma FINAL (0074 en dernier : attestation exigée sur la version en vigueur) : les
# parcours de conformité du LOT 15 passent aussi sur une base NEUVE où toutes les
# migrations sont appliquées dans l'ordre (sans le rejeu de 0048 qui les précède plus haut).
"${PSQL[@]}" -d postgres -c "drop database if exists finale" -c "create database finale" >/dev/null
"${PSQL[@]}" -d finale -f "$HERE/stubs.sql" >/dev/null 2>"$PGDIR/finale.err" || {
  cat "$PGDIR/finale.err"; echo "!! stubs sur la base finale"; exit 1; }
for f in "$MIGRATIONS"/*.sql; do
  "${PSQL[@]}" -d finale -f "$f" >/dev/null 2>"$PGDIR/finale.err" || {
    echo "!! $(basename "$f") sur la base finale"; cat "$PGDIR/finale.err"; exit 1; }
done
for f in 01_pairing_complete_test.sql 15_compte_conformite_test.sql 15b_compte_conformite_revue_test.sql 15c_alertes_conformite_test.sql; do
  "${PSQL[@]}" -d finale -f "$HERE/$f" >>"$OUT" 2>&1 || {
    tail -40 "$OUT"; echo "!! ÉCHEC de $f sur le schéma final (après le LOT 20)"; exit 1; }
done
"${PSQL[@]}" -d postgres -c "drop database finale" >/dev/null
echo "OK  L20 parcours 01, 15, 15b, 15c rejoués sur une base neuve au schéma final (attestation versionnée)" >>"$OUT"

# --- 4c nonies) LOT 19 : idempotence de 0065–0067 (deux passes), puis niveau du message,
#     commande ring_stop et accusés de l'appareil (lecture, fin de sonnerie) ----------
for f in "$MIGRATIONS"/006[5-7]_l19_*.sql; do
  for pass in 1 2; do
    "${PSQL[@]}" -d postgres -f "$f" >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! $(basename "$f") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
  done
  echo "OK  L19 $(basename "$f") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
done
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/09_l19_messages_sonnerie_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT"; echo "!! ÉCHEC des tests LOT 19 (messages, sonnerie)"; exit 1; }

# --- 4c nonies) LOT 22 : inscriptions sur invitation (hook « Before User Created ») ---
# 0075 rejouée DEUX FOIS DE SUITE (idempotence), puis le hook est appelé directement.
L22=("$MIGRATIONS"/0075_l22_*.sql)
if [ "${#L22[@]}" -ne 1 ] || [ ! -f "${L22[0]}" ]; then
  echo "!! migration LOT 22 attendue : 1 fichier 0075_l22_*.sql (trouvé : ${L22[*]})"; exit 1
fi
for pass in 1 2; do
  "${PSQL[@]}" -d postgres -f "${L22[0]}" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "${L22[0]}") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L22 $(basename "${L22[0]}") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/22_inscriptions_invitation_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests des inscriptions sur invitation (LOT 22)"; exit 1; }

# --- 4c decies) LOT 24 : SOS répété (0084). Rejouée DEUX FOIS DE SUITE (idempotence)
#     APRÈS les rejeux de 0071 plus haut (elle étend relay_enqueue / relay_payload /
#     relay_dispatch / relay_counted au type « repress »), puis tests -------------------
L24=("$MIGRATIONS"/0084_l24_*.sql)
if [ "${#L24[@]}" -ne 1 ] || [ ! -f "${L24[0]}" ]; then
  echo "!! migration LOT 24 attendue : 1 fichier 0084_l24_*.sql (trouvé : ${L24[*]})"; exit 1
fi
for pass in 1 2; do
  "${PSQL[@]}" -d postgres -f "${L24[0]}" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "${L24[0]}") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L24 $(basename "${L24[0]}") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/24_sos_relance_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests du SOS répété (LOT 24)"; exit 1; }

# --- 4c undecies) LOT 26 : SMS par opérateur, Free Mobile (0085). Rejouée DEUX FOIS DE
#     SUITE (idempotence) APRÈS les rejeux de 0071 et celle de 0084 (LOT 24) : elle redéfinit la mise en
#     file, l'envoi, la lecture des réponses, la sonde et les RPC du relais), puis tests.
#     Toujours la DERNIÈRE section de rejeu des fonctions du relais. ----------------------
L26=("$MIGRATIONS"/0085_l26_*.sql)
if [ "${#L26[@]}" -ne 1 ] || [ ! -f "${L26[0]}" ]; then
  echo "!! migration LOT 26 attendue : 1 fichier 0085_l26_*.sql (trouvé : ${L26[*]})"; exit 1
fi
for pass in 1 2; do
  "${PSQL[@]}" -d postgres -f "${L26[0]}" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "${L26[0]}") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L26 $(basename "${L26[0]}") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/26_sms_operateurs_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests des SMS par opérateur (LOT 26)"; exit 1; }
# Le SOS répété (LOT 24) fonctionne toujours avec les fonctions du relais redéfinies par 0085.
"${PSQL[@]}" -d postgres -f "$HERE/24_sos_relance_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests du SOS répété (LOT 24) après 0085"; exit 1; }

# --- 4c nonies) LOT 25 : effacer tout ou partie des historiques ----------------------
# 0086 rejouée DEUX FOIS DE SUITE (idempotence), puis droits, cascade, SOS en cours,
# journal de l'enfant, et rien qui revienne par l'appareil.
L25=("$MIGRATIONS"/0086_l25_*.sql)
if [ "${#L25[@]}" -ne 1 ] || [ ! -f "${L25[0]}" ]; then
  echo "!! migration LOT 25 attendue : 1 fichier 0086_l25_*.sql (trouvé : ${L25[*]})"; exit 1
fi
for pass in 1 2; do
  "${PSQL[@]}" -d postgres -f "${L25[0]}" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "${L25[0]}") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L25 $(basename "${L25[0]}") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/25_effacer_historique_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests de l'effacement des historiques (LOT 25)"; exit 1; }

# --- 4c duodecies) LOT 28 : alertes SOS par Telegram (0087). Rejouée DEUX FOIS DE SUITE
#     APRÈS les rejeux de 0085 (elle redéfinit à son tour la mise en file, l'envoi, la
#     lecture des réponses, la sonde et les RPC du relais), puis tests. Désormais la
#     DERNIÈRE section de rejeu des fonctions du relais. ---------------------------------
L28=("$MIGRATIONS"/0087_l28_*.sql)
if [ "${#L28[@]}" -ne 1 ] || [ ! -f "${L28[0]}" ]; then
  echo "!! migration LOT 28 attendue : 1 fichier 0087_l28_*.sql (trouvé : ${L28[*]})"; exit 1
fi
for pass in 1 2; do
  "${PSQL[@]}" -d postgres -f "${L28[0]}" >/dev/null 2>"$PGDIR/migration.err" || {
    echo "!! $(basename "${L28[0]}") n'est pas idempotente (passe $pass)"; cat "$PGDIR/migration.err"; exit 1; }
done
echo "OK  L28 $(basename "${L28[0]}") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
repasser_recentes
"${PSQL[@]}" -d postgres -f "$HERE/28_telegram_test.sql" >>"$OUT" 2>&1 || {
  cat "$OUT" | tail -40; echo "!! ÉCHEC des tests des alertes Telegram (LOT 28)"; exit 1; }
# Non-régression : les parcours du LOT 20 (SMS / WhatsApp officiels), du LOT 24 (relance) et du LOT 26 (Free,
# CallMeBot) repassent sur les fonctions du relais REDÉFINIES par 0087 (cible numéro OU
# compte Telegram, requête v2 commune, textes 2026-12-12 à trois niveaux).
for f in 09_sos_enrichi_test.sql 24_sos_relance_test.sql 26_sms_operateurs_test.sql; do
  "${PSQL[@]}" -d postgres -f "$HERE/$f" >>"$OUT" 2>&1 || {
    cat "$OUT" | tail -40; echo "!! ÉCHEC de $f sur les fonctions du relais du LOT 28"; exit 1; }
done
echo "OK  L28 parcours des LOT 20, 24 et 26 rejoués sur les fonctions du relais du LOT 28 (aucune régression)" >>"$OUT"

# --- 4c terdecies) À PARTIR DU LOT 29 : RIEN À AJOUTER DANS CE FICHIER -------------------
# Plusieurs lots avancent en parallèle : une section écrite à la main par lot, au même
# endroit, les mettrait en conflit. Sont donc pris en compte tout seuls :
#   1. les migrations 0088 et suivantes, rejouées DANS L'ORDRE, chacune DEUX FOIS DE SUITE
#      (idempotence). Les rejeux des sections précédentes ont remis d'anciennes versions de
#      certaines fonctions (ex. 0066 remet app.commands_before_insert) : l'ordre de
#      production est ainsi rétabli avant les tests ;
#   2. les tests supabase/tests/<…>_test.sql qu'aucune section plus haut n'a lancés, dans
#      l'ordre, à la suite des précédents (mêmes aides t.act / t.ok / t.err / t.leftovers) ;
#   3. les tests des lots précédents dont les fonctions sont souvent redéfinies (commandes,
#      relevés, mises à jour, messages et sonnerie, effacement) : ils repassent sur le
#      schéma final, pour qu'une nouvelle migration ne casse pas un lot déjà livré.
rejouer_deux_fois() { # $1 = fichier de migration
  local passe
  for passe in 1 2; do
    "${PSQL[@]}" -d postgres -f "$1" >/dev/null 2>"$PGDIR/migration.err" || {
      echo "!! $(basename "$1") n'est pas idempotente (passe $passe)"; cat "$PGDIR/migration.err"; exit 1; }
  done
  echo "OK  $(basename "$1") rejouée deux fois de suite sans erreur (idempotente)" >>"$OUT"
}
for f in "$MIGRATIONS"/[0-9][0-9][0-9][0-9]_*.sql; do
  n="$(basename "$f")"; n="${n%%_*}"
  if [ "$((10#$n))" -ge 88 ]; then rejouer_deux_fois "$f"; fi
done
for f in "$HERE"/*_test.sql; do
  if grep -q "/$(basename "$f"):" "$OUT"; then continue; fi   # déjà lancé par une section plus haut
  "${PSQL[@]}" -d postgres -f "$f" >>"$OUT" 2>&1 || {
    tail -40 "$OUT"; echo "!! ÉCHEC de $(basename "$f")"; exit 1; }
done
for f in 08_commands_test.sql 09_releves_test.sql 09_app_update_test.sql \
         09_l19_messages_sonnerie_test.sql 25_effacer_historique_test.sql; do
  "${PSQL[@]}" -d postgres -f "$HERE/$f" >>"$OUT" 2>&1 || {
    tail -40 "$OUT"; echo "!! ÉCHEC de $f sur le schéma final (une migration récente casse un lot livré)"; exit 1; }
done
for f in "$HERE"/*.sql; do
  n="$(basename "$f")"
  if [ "$n" = stubs.sql ]; then continue; fi
  grep -q "/$n:[0-9]*: NOTICE:  OK " "$OUT" || {
    echo "!! $n n'a rien vérifié (nom attendu : NN_<sujet>_test.sql, avec au moins un t.ok)"; exit 1; }
done
echo "OK  schéma final : commandes, relevés, mises à jour, messages et effacement repassent (aucune régression)" >>"$OUT"

# --- 4d) Edge Functions retirées (revue L12 #4) : bouchons 410, sans clé ni base --
FUNCS="$(cd "$HERE/../functions" && pwd)"
for fn in pairing-complete pairing-start create-family; do
  f="$FUNCS/$fn/index.ts"
  if grep -qE 'SERVICE_ROLE|createClient|Deno\.env' "$f"; then
    echo "ECHEC EDGE $fn utilise encore une clé, un secret ou la base" >>"$OUT"
  elif grep -q 'status: 410' "$f"; then
    echo "OK  EDGE $fn est un bouchon 410 (aucune clé, aucun accès base, aucun oracle de codes)" >>"$OUT"
  else
    echo "ECHEC EDGE $fn ne répond pas 410" >>"$OUT"
  fi
done

# --- 4d bis) LOT 14 : contrat base ↔ Edge Function `push-send` ---------------------
# Une VRAIE requête signée par app.push_dispatch (dernière notification « push »
# de la file du banc) est rejouée dans la fonction (Node, sans réseau) : la
# signature calculée par PostgreSQL doit être acceptée telle quelle.
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'channel' = 'push'
    and (convert_from(q.body, 'UTF8')::jsonb ->> 'payload') like '%Léa%' order by q.id desc limit 1" >"$PGDIR/contract.body"
"${PSQL[@]}" -d postgres -At -c "select hmac_secret from app.push_config" >"$PGDIR/contract.secret"
chmod 600 "$PGDIR/contract.secret"
if command -v node >/dev/null 2>&1; then
  if CP_CONTRACT_BODY="$PGDIR/contract.body" CP_CONTRACT_SECRET="$PGDIR/contract.secret" \
     node --test "$FUNCS/push-send/core.test.ts" >"$PGDIR/node.out" 2>&1; then
    echo "OK  EDGE push-send : $(grep -c '^ok ' "$PGDIR/node.out") tests, dont le contrat de signature base ↔ fonction" >>"$OUT"
  else
    cat "$PGDIR/node.out"; echo "ECHEC EDGE tests de push-send" >>"$OUT"
  fi
else
  echo "   (node absent : tests de push-send non lancés — node --test supabase/functions/push-send/core.test.ts)"
fi
rm -f "$PGDIR/contract.secret"

# --- 4d ter) LOT 20 : contrat base ↔ Edge Function `sos-relay` -------------------------
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'channel' = 'sms'
    and convert_from(q.body, 'UTF8')::jsonb ->> 'kind' = 'sos'
    and convert_from(q.body, 'UTF8')::jsonb ->> 'v' = '1'
    and (convert_from(q.body, 'UTF8')::jsonb ->> 'payload') like '%Léa%' order by q.id desc limit 1" >"$PGDIR/relay.body"
# LOT 26 : une VRAIE requête v2 (route Free, identifiants FICTIFS du banc) signée par la base.
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'route' = 'free'
    and convert_from(q.body, 'UTF8')::jsonb ->> 'kind' = 'sos' order by q.id desc limit 1" >"$PGDIR/relay-free.body"
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'route' = 'callmebot'
    and convert_from(q.body, 'UTF8')::jsonb ->> 'kind' = 'update' order by q.id desc limit 1" >"$PGDIR/relay-cmb.body"
# LOT 28 : VRAIES requêtes Telegram signées par la base (jeton FICTIF du banc) : un message
# de l'enfant ajouté au SOS (contenu minimal) et une liaison (empreinte du code).
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'route' = 'telegram'
    and convert_from(q.body, 'UTF8')::jsonb ->> 'kind' = 'update' order by q.id desc limit 1" >"$PGDIR/relay-tg.body"
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'route' = 'telegram'
    and convert_from(q.body, 'UTF8')::jsonb ->> 'kind' = 'link' order by q.id desc limit 1" >"$PGDIR/relay-tg-link.body"
"${PSQL[@]}" -d postgres -At -c "select hmac_secret from app.relay_config" >"$PGDIR/relay.secret"
chmod 600 "$PGDIR/relay.secret"
if command -v node >/dev/null 2>&1; then
  if CP_RELAY_CONTRACT_BODY="$PGDIR/relay.body" CP_RELAY_CONTRACT_SECRET="$PGDIR/relay.secret" \
     CP_RELAY_FREE_CONTRACT_BODY="$PGDIR/relay-free.body" CP_RELAY_FREE_CONTRACT_SECRET="$PGDIR/relay.secret" \
     CP_RELAY_CMB_CONTRACT_BODY="$PGDIR/relay-cmb.body" \
     CP_RELAY_TG_CONTRACT_BODY="$PGDIR/relay-tg.body" CP_RELAY_TG_LINK_CONTRACT_BODY="$PGDIR/relay-tg-link.body" \
     node --test "$FUNCS/sos-relay/core.test.ts" "$FUNCS/sos-relay/core.free.test.ts" "$FUNCS/sos-relay/core.callmebot.test.ts" \
       "$FUNCS/sos-relay/core.telegram.test.ts" >"$PGDIR/node-relay.out" 2>&1 \
     && ! grep -q '^# skipped [1-9]' "$PGDIR/node-relay.out"; then
    echo "OK  EDGE sos-relay : $(grep -c '^ok ' "$PGDIR/node-relay.out") tests, dont le contrat de signature base ↔ fonction" >>"$OUT"
  else
    cat "$PGDIR/node-relay.out"; echo "ECHEC EDGE tests de sos-relay" >>"$OUT"
  fi
else
  echo "   (node absent : tests de sos-relay non lancés — node --test supabase/functions/sos-relay/core.test.ts)"
fi
rm -f "$PGDIR/relay.secret"

# --- 4d quater) 0110 : contrat base ↔ Edge Function `invite-mail` ----------------------
# Une VRAIE requête signée par app.invite_mail_post (dernière invitation de « Maman »
# laissée par 50_invitation_mail_test.sql) est rejouée dans la fonction, devant un faux
# serveur SMTP (Node, sans réseau) : la signature calculée par PostgreSQL doit être
# acceptée telle quelle, et l'e-mail porter le code, le lien et l'échéance envoyés.
"${PSQL[@]}" -d postgres -At -c "select convert_from(q.body, 'UTF8') from net.http_request_queue q
  where convert_from(q.body, 'UTF8')::jsonb ->> 'kind' = 'invite'
    and (convert_from(q.body, 'UTF8')::jsonb ->> 'payload') like '%Maman%' order by q.id desc limit 1" >"$PGDIR/invite.body"
"${PSQL[@]}" -d postgres -At -c "select hmac_secret from app.invite_mail_config" >"$PGDIR/invite.secret"
chmod 600 "$PGDIR/invite.secret"
if command -v node >/dev/null 2>&1; then
  if CP_INVITE_CONTRACT_BODY="$PGDIR/invite.body" CP_INVITE_CONTRACT_SECRET="$PGDIR/invite.secret" \
     node --test "$FUNCS/invite-mail/core.test.ts" >"$PGDIR/node-invite.out" 2>&1 \
     && ! grep -q '^# skipped [1-9]' "$PGDIR/node-invite.out"; then
    echo "OK  EDGE invite-mail : $(grep -c '^ok ' "$PGDIR/node-invite.out") tests, dont le contrat de signature base ↔ fonction" >>"$OUT"
  else
    cat "$PGDIR/node-invite.out"; echo "ECHEC EDGE tests de invite-mail" >>"$OUT"
  fi
else
  echo "   (node absent : tests de invite-mail non lancés — node --test supabase/functions/invite-mail/core.test.ts)"
fi
rm -f "$PGDIR/invite.secret"

# --- 4e) LOT 14 : plus AUCUNE Edge Function n'utilise service_role ni la base -----
if [ -e "$FUNCS/dispatch-push" ]; then
  echo "ECHEC EDGE dispatch-push existe encore (dernier usage de service_role)" >>"$OUT"
else
  echo "OK  EDGE dispatch-push est retirée" >>"$OUT"
fi
if grep -rqE 'SERVICE_ROLE|createClient|supabase-js' "$FUNCS"; then
  echo "ECHEC EDGE une fonction utilise encore service_role ou un client Supabase" >>"$OUT"
else
  echo "OK  EDGE aucune fonction n'utilise service_role ni de client Supabase" >>"$OUT"
fi

grep -E 'OK  |ECHEC' "$OUT" | sed 's/^.*NOTICE:  //'
N_OK=$(grep -c 'OK  ' "$OUT" || true)
if grep -q 'ECHEC' "$OUT"; then echo "!! ÉCHEC"; exit 1; fi
echo "== TOUS LES TESTS PASSENT ($N_OK assertions)"
