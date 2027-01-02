#!/usr/bin/env bash
set -euo pipefail

# Orchestre les 3 phases sur un émulateur Android réel :
#   Phase 1 : installation APK v1 -> RFC 9180, vecteurs croisés, création clés, mesures texte & vidéo 20 Mio
#   Phase 2 : mise à jour APK v2 par `adb install -r` -> réouverture des clés de Phase 1
#   Phase 3 : redémarrage complet `adb reboot` (contrôle boot_id) -> réouverture des clés de Phase 1

APKS_DIR="${1:?Usage: $0 <dossier_apks> <dossier_sortie>}"
OUT_DIR="${2:?Usage: $0 <dossier_apks> <dossier_sortie>}"
PKG="fr.controleparental.preuve.chiffrement"
RUNNER="${PKG}.test/androidx.test.runner.AndroidJUnitRunner"

mkdir -p "$OUT_DIR"
LOG_FILE="$OUT_DIR/logs-instrument.txt"
: > "$LOG_FILE"

executer_test() {
  local classe="$1"
  local etiquette="$2"
  echo "=== Exécution $etiquette ($classe) ===" | tee -a "$LOG_FILE"
  local sortie
  set +e
  sortie="$(adb shell am instrument -w -e class "${PKG}.${classe}" "$RUNNER" 2>&1)"
  local rc=$?
  set -e
  printf '%s\n' "$sortie" | tee -a "$LOG_FILE"
  if [ "$rc" -ne 0 ] || ! printf '%s' "$sortie" | grep -q "OK (1 test)"; then
    echo "ÉCHEC sur $etiquette (rc=$rc)" | tee -a "$LOG_FILE"
    return 1
  fi
  return 0
}

extraire_json() {
  local nom="$1"
  adb exec-out run-as "$PKG" cat "files/$nom" > "$OUT_DIR/$nom"
}

API_LEVEL="$(adb shell getprop ro.build.version.sdk | tr -d '\r\n')"
RELEASE="$(adb shell getprop ro.build.version.release | tr -d '\r\n')"
BOOT_ID_AVANT="$(adb exec-out cat /proc/sys/kernel/random/boot_id | tr -d '\r\n')"
echo "Émulateur prêt : Android $RELEASE (API $API_LEVEL), boot_id=$BOOT_ID_AVANT" | tee -a "$LOG_FILE"

# --- PHASE 1 : APK v1 ---
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb uninstall "${PKG}.test" >/dev/null 2>&1 || true
adb install -t "$APKS_DIR/preuve-v1.apk" | tee -a "$LOG_FILE"
adb install -t "$APKS_DIR/preuve-androidTest.apk" | tee -a "$LOG_FILE"

P1_OK=false
if executer_test "Phase1CreationEtVecteursTest" "Phase 1 (APK v1)"; then
  P1_OK=true
  extraire_json "rapport-phase1.json"
  extraire_json "vecteur-android-vers-web.json"
fi

# --- PHASE 2 : mise à jour APK v2 via adb install -r ---
P2_OK=false
VERSION_APRES_MAJ=""
if [ "$P1_OK" = true ]; then
  echo "=== Mise à jour APK v1 -> v2 (adb install -r) ===" | tee -a "$LOG_FILE"
  adb install -r -t "$APKS_DIR/preuve-v2.apk" | tee -a "$LOG_FILE"
  VERSION_APRES_MAJ="$(adb shell dumpsys package "$PKG" | grep -m1 'versionCode=' | tr -d '\r\n')"
  echo "Version après adb install -r : $VERSION_APRES_MAJ" | tee -a "$LOG_FILE"
  if executer_test "Phase2SurvieMiseAJourTest" "Phase 2 (après adb install -r)"; then
    P2_OK=true
    extraire_json "rapport-phase2.json"
  fi
fi

# --- PHASE 3 : redémarrage complet de l'émulateur ---
P3_OK=false
BOOT_ID_APRES=""
REDEMARRAGE_EFFECTIF=false
if [ "$P2_OK" = true ]; then
  echo "=== Redémarrage de l'émulateur (adb reboot) ===" | tee -a "$LOG_FILE"
  adb reboot || true
  sleep 8
  delai=0
  max_delai=300
  while [ "$delai" -lt "$max_delai" ]; do
    timeout 12 adb wait-for-device >/dev/null 2>&1 || adb reconnect offline >/dev/null 2>&1 || true
    boot_done="$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r\n' || true)"
    boot_now="$(timeout 10 adb exec-out cat /proc/sys/kernel/random/boot_id 2>/dev/null | tr -d '\r\n' || true)"
    pkg_srv="$(timeout 10 adb shell service check package 2>/dev/null | grep -c 'found' || true)"
    if [ "$boot_done" = "1" ] && [ -n "$boot_now" ] && [ "$boot_now" != "$BOOT_ID_AVANT" ] && [ "$pkg_srv" -ge 1 ]; then
      BOOT_ID_APRES="$boot_now"
      REDEMARRAGE_EFFECTIF=true
      break
    fi
    sleep 4
    delai=$((delai + 4))
    echo "Attente redémarrage ($delai s / $max_delai s) : boot_completed=$boot_done boot_id=$boot_now" | tee -a "$LOG_FILE"
  done
  if [ "$REDEMARRAGE_EFFECTIF" = true ]; then
    echo "Émulateur redémarré : boot_id=$BOOT_ID_APRES (différent de $BOOT_ID_AVANT)" | tee -a "$LOG_FILE"
    sleep 5
    if executer_test "Phase3SurvieRedemarrageTest" "Phase 3 (après adb reboot)"; then
      P3_OK=true
      extraire_json "rapport-phase3.json"
    fi
  else
    echo "ÉCHEC : délai d'attente de redémarrage dépassé" | tee -a "$LOG_FILE"
  fi
fi

# Assembler le bilan consolidé de cet émulateur
python3 - "$OUT_DIR" "$API_LEVEL" "$RELEASE" "$BOOT_ID_AVANT" "$BOOT_ID_APRES" "$REDEMARRAGE_EFFECTIF" "$VERSION_APRES_MAJ" "$P1_OK" "$P2_OK" "$P3_OK" <<'PY'
import json, os, sys
out_dir, api, rel, b1, b2, reb, ver, p1, p2, p3 = sys.argv[1:]

def lire(nom):
    p = os.path.join(out_dir, nom)
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return None

bilan = {
    "api_level": int(api),
    "android_release": rel,
    "statut_global": "VERT" if (p1 == "true" and p2 == "true" and p3 == "true" and reb == "true") else "ROUGE",
    "phase1_ok": p1 == "true",
    "phase2_survie_maj_apk_ok": p2 == "true",
    "version_apres_maj": ver.strip(),
    "redemarrage_effectif": reb == "true",
    "boot_id_avant": b1,
    "boot_id_apres": b2,
    "phase3_survie_redemarrage_ok": p3 == "true",
    "phase1": lire("rapport-phase1.json"),
    "phase2": lire("rapport-phase2.json"),
    "phase3": lire("rapport-phase3.json"),
}
dest = os.path.join(out_dir, "bilan-emulateur.json")
with open(dest, "w", encoding="utf-8") as f:
    json.dump(bilan, f, indent=2, ensure_ascii=False)
    f.write("\n")
print(json.dumps(bilan, indent=2, ensure_ascii=False))
PY

if [ "$P1_OK" != true ] || [ "$P2_OK" != true ] || [ "$P3_OK" != true ] || [ "$REDEMARRAGE_EFFECTIF" != true ]; then
  exit 1
fi
