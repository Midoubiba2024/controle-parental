"""Couche séparée des allongements naturels (madd tabi'i) portés par ا و ي.

Calculée par la règle classique sur le texte Hafs officiel, sans modifier un octet
du texte. Recoupée avec la source cpfair ; en cas de doute ou de chevauchement,
aucune couleur n'est posée. Voir docs/28-CORAN.md.
"""
import unicodedata
from collections import Counter

VOYELLES_MADD = {"\u0627": "\u064E", "\u0648": "\u064F", "\u064A": "\u0650"}
ARRETS = frozenset("\u06D6\u06D7\u06D8\u06DA\u06DB")
ARRET_OBLIGATOIRE = "\u06D8"
HAMZAS = frozenset("ءأإؤئ\u0654\u0655")
TANWINS = frozenset("\u064B\u064C\u064D\u0656\u0657\u065E\u06E2\u06ED")
SYMBOLES = frozenset("\u06DE\u06E9")


def _unites(texte):
    """Découpe le texte en unités (lettre de base + signes attachés)."""
    out, i, n = [], 0, len(texte)
    while i < n:
        j = i + 1
        while j < n and (unicodedata.category(texte[j]).startswith("M") or texte[j] in "\u06E5\u06E6"):
            j += 1
        out.append((i, j, texte[i], texte[i + 1 : j]))
        i = j
    return out


def calculer(texte):
    """Calcule les plages N<debut>:<fin> d'allongement naturel sur ا و ي.

    Retourne (plages, bilan) où bilan compte chaque cas retenu et chaque exception.
    """
    unites = _unites(texte)
    plages = []
    bilan = Counter()
    for idx, (lo, hi, ch, signes) in enumerate(unites):
        if ch not in VOYELLES_MADD:
            continue
        # 1. Toute marque autre qu'un signe de pause exclut la lettre
        # (voyelle, chadda, soukoun ۡ, madda ٓ, petit zéro ْ de اْ après و du pluriel,
        # zéro droit ۠ de أَنَا۠, alif suscrit ٰ, sakta ۜ, etc.).
        autres = [m for m in signes if m not in ARRETS]
        if autres:
            bilan["signe_sur_lettre"] += 1
            continue
        # 2. Lettre initiale (ex. الٓمٓ) : pas de voyelle précédente.
        if idx == 0:
            bilan["debut_mot"] += 1
            continue
        _, _, pch, psignes = unites[idx - 1]
        if pch.isspace() or pch in SYMBOLES:
            bilan["debut_mot"] += 1
            continue
        # 3. Tanwin (y compris iqlab َۢا) : ا du tanwin exclu.
        if any(m in TANWINS for m in psignes):
            bilan["tanwin"] += 1
            continue
        # 4. Voyelle précédente obligatoire : fatha avant ا, damma avant و, kasra avant ي.
        if VOYELLES_MADD[ch] not in psignes:
            bilan["voyelle_differente"] += 1
            continue
        # 5. Regard en avant : passer اْ muet du pluriel, espaces et marques de section.
        suiv = idx + 1
        traverse_espace = False
        while suiv < len(unites):
            _, _, nch, nsignes = unites[suiv]
            if not traverse_espace and nch == "\u0627" and "\u0652" in nsignes:
                suiv += 1
                continue
            if nch.isspace() or nch in SYMBOLES:
                traverse_espace = True
                suiv += 1
                continue
            break
        if suiv < len(unites):
            _, _, nch, nsignes = unites[suiv]
            # 6. Chute devant ٱ (hamzat al-wasl).
            if nch == "\u0671":
                bilan["chute_devant_wasl"] += 1
                continue
            # 7. Hamza ensuite (madd muttasil ou munfasil).
            if nch in HAMZAS or any(m in HAMZAS for m in nsignes):
                bilan["hamza_ensuite"] += 1
                continue
            # 8. Soukoun ou chadda dans le même mot (madd lazim).
            if not traverse_espace and ("\u06E1" in nsignes or "\u0651" in nsignes):
                bilan["soukoun_ou_chadda"] += 1
                continue
            if not traverse_espace:
                # 9. Avant-dernière lettre de l'aya : madd 'arid à l'arrêt (2/4/6 temps).
                reste = [u for u in unites[suiv + 1 :] if not u[2].isspace() and u[2] not in SYMBOLES]
                if not reste:
                    bilan["fin_aya_madd_246"] += 1
                    continue
                # 10. Arrêt obligatoire ۘ sur la consonne suivante : madd 'arid.
                fin_mot = suiv + 1 >= len(unites) or unites[suiv + 1][2].isspace()
                if ARRET_OBLIGATOIRE in nsignes and fin_mot:
                    bilan["arret_obligatoire"] += 1
                    continue
                if any(m in ARRETS for m in nsignes) and fin_mot:
                    bilan["avant_arret_facultatif"] += 1
        if pch in HAMZAS or any(m in HAMZAS for m in psignes):
            bilan["madd_badal"] += 1
        bilan["retenu"] += 1
        plages.append(f"N{lo}:{hi}")
    return plages, bilan


def recouper(plages_naturelles, plages_source):
    """Recoupe avec la source alignée : retire tout chevauchement (en cas de doute : pas de couleur)."""
    source = [(p[0], int(p[1:p.index(":")]), int(p[p.index(":") + 1:])) for p in plages_source]
    retenues = []
    ecarts = Counter()
    for p in plages_naturelles:
        lo, hi = map(int, p[1:].split(":"))
        conflits = [code for code, slo, shi in source if max(lo, slo) < min(hi, shi)]
        if conflits:
            for code in sorted(set(conflits)):
                ecarts[f"chevauchement_{code}"] += 1
        else:
            retenues.append(p)
    return retenues, ecarts
