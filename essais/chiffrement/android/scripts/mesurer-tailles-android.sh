#!/usr/bin/env bash
set -euo pipefail

# Mesure exacte sur Android : lignes de code Kotlin (utiles et totales),
# taille DEX non compressée et taille APK (isMinifyEnabled = false, comme apps/child-android)
# entre le module témoin, la Solution A (tink-android:1.17.0) et la Solution B (0 dépendance).

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RACINE_ANDROID="$(cd "$SCRIPT_DIR/.." && pwd)"

python3 - "$RACINE_ANDROID" <<'PY'
import json, os, sys, zipfile

racine = sys.argv[1]

def compter_lignes(chemin):
    with open(chemin, encoding="utf-8") as f:
        lignes = f.read().splitlines()
    utiles = [l for l in lignes if l.strip() and not l.strip().startswith("//") and not l.strip().startswith("*") and not l.strip().startswith("/*")]
    return {"total": len(lignes), "utiles": len(utiles)}

def mesurer_apk(chemin_apk):
    taille_apk = os.path.getsize(chemin_apk)
    dex_brut = 0
    dex_compresse = 0
    with zipfile.ZipFile(chemin_apk) as z:
        for info in z.infolist():
            if info.filename.endswith(".dex"):
                dex_brut += info.file_size
                dex_compresse += info.compress_size
    return {
        "apk_octets": taille_apk,
        "dex_octets": dex_brut,
        "dex_compresse_octets": dex_compresse,
    }

apk_temoin = os.path.join(racine, "taille-temoin/build/outputs/apk/release/taille-temoin-release-unsigned.apk")
apk_a = os.path.join(racine, "taille-solution-a/build/outputs/apk/release/taille-solution-a-release-unsigned.apk")
apk_b = os.path.join(racine, "taille-solution-b/build/outputs/apk/release/taille-solution-b-release-unsigned.apk")

m_temoin = mesurer_apk(apk_temoin)
m_a = mesurer_apk(apk_a)
m_b = mesurer_apk(apk_b)

rapport = {
    "android": {
        "note": "Build release avec isMinifyEnabled=false (identique à apps/child-android). apps/child-android embarque déjà tink-android:1.17.0 pour UnifiedPush/security-crypto.",
        "temoin": m_temoin,
        "solution_A": {
            "dependance": "com.google.crypto.tink:tink-android:1.17.0",
            "lignes_code": compter_lignes(os.path.join(racine, "app/src/solutionA/java/fr/controleparental/preuve/chiffrement/HpkeSolutionA.kt")),
            "mesure_brute": m_a,
            "delta_apk_octets": m_a["apk_octets"] - m_temoin["apk_octets"],
            "delta_dex_octets": m_a["dex_octets"] - m_temoin["dex_octets"],
        },
        "solution_B": {
            "dependance": "aucune (JCA / AndroidKeyStore natif)",
            "lignes_code": compter_lignes(os.path.join(racine, "app/src/solutionB/java/fr/controleparental/preuve/chiffrement/HpkeSolutionB.kt")),
            "mesure_brute": m_b,
            "delta_apk_octets": m_b["apk_octets"] - m_temoin["apk_octets"],
            "delta_dex_octets": m_b["dex_octets"] - m_temoin["dex_octets"],
        },
        "communs": {
            "format_binaire": compter_lignes(os.path.join(racine, "app/src/main/java/fr/controleparental/preuve/chiffrement/FormatBinaire.kt")),
            "messagerie_preuve": compter_lignes(os.path.join(racine, "app/src/main/java/fr/controleparental/preuve/chiffrement/MessageriePreuve.kt")),
            "stockage_cles_android": compter_lignes(os.path.join(racine, "app/src/main/java/fr/controleparental/preuve/chiffrement/StockageClesAndroid.kt")),
        },
    }
}
print(json.dumps(rapport, indent=2, ensure_ascii=False))
PY
