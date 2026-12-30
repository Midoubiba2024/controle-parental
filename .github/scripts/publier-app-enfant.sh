#!/usr/bin/env bash
# =============================================================================
# LOT 18 — Publication de l'app enfant pour la MISE À JOUR AUTOMATIQUE
# (docs/22-MISES-A-JOUR-AUTO.md). Aucun secret : le GITHUB_TOKEN du workflow suffit.
#
#   publier-app-enfant.sh manifeste <apk> <adresse de base> [commit]
#       Écrit sur la sortie standard le manifeste latest.json de cet APK :
#       { versionCode, versionName, apkUrl, sha256, size, signingCertSha256, commit,
#         publishedAt } — apkUrl = <adresse de base>/<nom du fichier APK>.
#       Lu par le téléphone (UpdatePolicy.parseManifest). Sert AUSSI au téléphone
#       virtuel (scénario S22), qui publie ainsi exactement le même manifeste.
#
#   publier-app-enfant.sh publier <apk> <dépôt owner/nom> <commit>
#       Publie l'APK release SIGNÉ puis latest.json dans la Release à étiquette FIXE
#       « app-enfant-v2 » (canal séparé pour fr.coconfamilial.enfant ; l'ancien canal
#       « app-enfant » reste figé pour les téléphones en fr.controleparental.child).
#       Refuse de publier si le nom de paquet ou l'empreinte de signature diffère de
#       ce qui est enregistré chez Google. N'écrase jamais une version plus récente
#       déjà publiée (pas de retour arrière). Garde les 3 derniers APK.
#
# Outils : aapt2 et apksigner du SDK Android ($ANDROID_HOME), jq, sha256sum, gh.
# =============================================================================
set -euo pipefail

TAG="app-enfant-v2"
EXPECTED_PACKAGE="fr.coconfamilial.enfant"
EXPECTED_CERT_SHA256="d26dbcf3d88b7f9ab20c499125f79aae7c1ed49c7e1c3a5e53f44f6653961f30"
GARDER=3

outil() { # $1 = aapt2 | apksigner : version la plus récente des build-tools
  local sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  [ -n "$sdk" ] || { echo "ANDROID_HOME absent : $1 introuvable" >&2; exit 2; }
  local chemin
  chemin="$(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V | tail -1)$1"
  [ -x "$chemin" ] || { echo "$1 introuvable dans $sdk/build-tools" >&2; exit 2; }
  echo "$chemin"
}

paquet_du_badging() { sed -n "s/^package: name='\([^']*\)'.*/\1/p" <<<"$1"; }

manifeste() { # $1 = apk, $2 = adresse de base, $3 = commit (facultatif)
  local apk="$1" base="${2%/}" commit="${3:-}"
  [ -f "$apk" ] || { echo "APK introuvable : $apk" >&2; exit 2; }
  local aapt2 apksigner badging code name sha size cert
  aapt2="$(outil aapt2)"; apksigner="$(outil apksigner)"
  badging="$("$aapt2" dump badging "$apk" | head -1)"
  code="$(sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p" <<<"$badging")"
  name="$(sed -n "s/.*versionName='\([^']*\)'.*/\1/p" <<<"$badging")"
  [ -n "$code" ] || { echo "versionCode illisible dans $apk" >&2; exit 2; }
  # Un APK non signé (secrets de signature absents) n'est jamais publié.
  "$apksigner" verify "$apk" >/dev/null || { echo "APK non signé ou signature invalide : $apk" >&2; exit 3; }
  # Empreinte SHA-256 du certificat de signature (= celle que calcule l'app sur
  # Signature.toByteArray()). apksigner d'abord, keytool (JDK) en repli ; formats
  # « ab12… » ou « AB:12:… » acceptés.
  local certs
  certs="$("$apksigner" verify --print-certs "$apk" 2>&1 || true)"
  cert="$(grep -i 'SHA-256 digest' <<<"$certs" | head -1 | sed 's/.*digest:[[:space:]]*//' | tr -d ': \r' | tr 'A-F' 'a-f' || true)"
  if ! [[ "$cert" =~ ^[0-9a-f]{64}$ ]] && command -v keytool >/dev/null; then
    certs="$certs"$'\n'"$(keytool -printcert -jarfile "$apk" 2>&1 || true)"
    cert="$(grep -E '^[[:space:]]*SHA256:' <<<"$certs" | head -1 | sed 's/.*SHA256:[[:space:]]*//' | tr -d ': \r' | tr 'A-F' 'a-f' || true)"
  fi
  [[ "$cert" =~ ^[0-9a-f]{64}$ ]] || { echo "empreinte du certificat illisible ; sortie des outils :" >&2; echo "$certs" | head -20 >&2; exit 2; }
  sha="$(sha256sum "$apk" | cut -d' ' -f1)"
  size="$(stat -c%s "$apk")"
  jq -n --argjson code "$code" --arg name "$name" --arg url "$base/$(basename "$apk")" --arg sha "$sha" \
        --argjson size "$size" --arg cert "$cert" --arg commit "$commit" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    '{versionCode: $code, versionName: $name, apkUrl: $url, sha256: $sha, size: $size,
      signingCertSha256: $cert, commit: $commit, publishedAt: $at}'
}

publier() { # $1 = apk, $2 = dépôt, $3 = commit
  local source="$1" repo="$2" commit="$3" dir manifest badging pkg code cert actuel apk
  dir="$(mktemp -d)"
  manifest="$dir/latest.json"
  badging="$("$(outil aapt2)" dump badging "$source" | head -1)"
  pkg="$(paquet_du_badging "$badging")"
  code="$(sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p" <<<"$badging")"
  [ -n "$code" ] || { echo "versionCode illisible dans $source" >&2; exit 2; }
  if [ "$pkg" != "$EXPECTED_PACKAGE" ]; then
    echo "::error::Publication refusée : paquet '$pkg' au lieu de '$EXPECTED_PACKAGE'." >&2
    exit 4
  fi
  # Nom stable de l'asset : controle-parental-enfant-v<versionCode>.apk
  apk="$dir/controle-parental-enfant-v$code.apk"
  cp "$source" "$apk"
  manifeste "$apk" "https://github.com/$repo/releases/download/$TAG" "$commit" > "$manifest"
  cert="$(jq -r '.signingCertSha256 // ""' "$manifest")"
  if [ "$cert" != "$EXPECTED_CERT_SHA256" ]; then
    echo "::error::Publication refusée : empreinte de signature '$cert' différente de la clé enregistrée chez Google ('$EXPECTED_CERT_SHA256')." >&2
    exit 4
  fi
  echo "Version à publier : $code ($pkg, cert ${cert:0:12}…, commit ${commit:0:7})"

  if ! gh release view "$TAG" -R "$repo" >/dev/null 2>&1; then
    gh release create "$TAG" -R "$repo" --target "$commit" --latest=false \
      --title "App enfant — dernière version validée" \
      --notes "Dernière version de l'application enfant VALIDÉE (fusion sur main, tous les tests verts, téléphone virtuel compris). Les téléphones des enfants la lisent chaque minute et l'installent d'eux-mêmes (docs/22-MISES-A-JOUR-AUTO.md). Ne pas supprimer cette Release : son adresse est inscrite dans l'application."
  fi

  # Jamais de retour arrière : une version égale ou plus récente déjà publiée est gardée.
  actuel="$(gh release download "$TAG" -R "$repo" -p latest.json -O - 2>/dev/null | jq -r '.versionCode // 0' 2>/dev/null || echo 0)"
  if [ "${actuel:-0}" -ge "$code" ]; then
    echo "::notice title=Rien à publier::La version $actuel est déjà publiée (≥ $code)."
    return 0
  fi

  # 1) l'APK (nouveau nom), 2) le manifeste : un téléphone ne lit jamais un manifeste
  #    qui désigne un APK pas encore en ligne.
  gh release upload "$TAG" "$apk" -R "$repo" --clobber
  gh release upload "$TAG" "$manifest" -R "$repo" --clobber
  # L'étiquette suit le dernier commit publié (transparence : on sait ce qui tourne).
  gh api -X PATCH "repos/$repo/git/refs/tags/$TAG" -f sha="$commit" -F force=true >/dev/null || true

  # Ménage : les 3 derniers APK seulement.
  gh release view "$TAG" -R "$repo" --json assets --jq '.assets[].name' \
    | grep -E '^controle-parental-enfant-v[0-9]+\.apk$' | sort -t v -k2 -n -r | tail -n +$((GARDER + 1)) \
    | while read -r vieux; do gh release delete-asset "$TAG" "$vieux" -R "$repo" -y; done

  {
    echo "## App enfant publiée pour la mise à jour automatique"
    echo
    echo "| | |"; echo "|---|---|"
    echo "| Version | $(jq -r .versionName "$manifest") |"
    echo "| versionCode | $code |"
    echo "| Commit | \`${commit:0:7}\` |"
    echo "| SHA-256 | \`$(jq -r .sha256 "$manifest")\` |"
    echo "| Certificat | \`$(jq -r .signingCertSha256 "$manifest")\` |"
    echo
    echo "Les téléphones l'installent d'eux-mêmes dans la demi-heure."
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  rm -rf "$dir"
}

case "${1:-}" in
  manifeste) shift; manifeste "$@" ;;
  publier)   shift; publier "$@" ;;
  *) echo "usage : $0 manifeste <apk> <adresse de base> [commit] | publier <apk> <dépôt> <commit>" >&2; exit 2 ;;
esac
