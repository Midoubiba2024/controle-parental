"""Couche Hafs, sans texte. Voir docs/28-CORAN.md pour les crédits et limites."""
import ligatures
import madd_naturel
import csv
import difflib
import hashlib
import io
import json
import pathlib
import re
import subprocess
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict

ROOT = pathlib.Path(__file__).resolve().parents[2]
ASSETS = ROOT / "apps/child-android/app/src/main/assets/coran"
SOURCES = {
    "tanzil": ("https://github.com/cpfair/quran-tajweed/files/7281388/quran-uthmani.txt",
               "abe6447a5d29bb126383ba9120628060cf96dc9ef5b402a506fc251f6ed0b9a2"),
    "cpfair": ("https://raw.githubusercontent.com/cpfair/quran-tajweed/496f71cd191da00fa2a37ded79dbbddb033bb0ad/output/tajweed.hafs.uthmani-pause-sajdah.json",
               "151d616ad37a4cc21a80f20d5e1104c5b408375107ddd4d71247dea4c05ebf67"),
    "controle": ("https://api.quran.com/api/v4/quran/verses/uthmani_tajweed",
                 "280608b003fac23a75ae3ea30f922c820acc30ed7bc67f583ad32acee7b0b6f3"),
    "decoupage": ("https://tanzil.net/res/text/metadata/quran-data.xml",
                  "8867c1d88191472adec9db694b3cd9f135b1a2ef580574d32cf888dcb22c5c7a"),
}

# Identifiant stable de l'application et nom de contrôle dans la seconde édition.
REGLES = {
    "madd_2": ("2", "madda_normal"),
    "madd_munfasil": ("F", "madda_obligatory"),
    "madd_muttasil": ("4", "madda_obligatory"),
    "madd_6": ("6", "madda_necessary"),
    "madd_246": ("A", "madda_permissible"),
    "ghunnah": ("G", "ghunnah"),
    "idghaam_ghunnah": ("D", "idgham_ghunnah"),
    "idghaam_no_ghunnah": ("P", "idgham_wo_ghunnah"),
    "idghaam_mutajanisayn": ("J", "idgham_mutajanisayn"),
    "idghaam_mutaqaribayn": ("R", "idgham_mutaqaribayn"),
    "idghaam_shafawi": ("M", "idgham_shafawi"),
    "ikhfa": ("K", "ikhafa"),
    "ikhfa_shafawi": ("H", "ikhafa_shafawi"),
    "iqlab": ("I", "iqlab"),
    "qalqalah": ("Q", "qalaqah"),
    "hamzat_wasl": ("W", "ham_wasl"),
    "lam_shamsiyyah": ("L", "laam_shamsiyah"),
    "silent": ("S", "slnt"),
}


def source(nom):
    url, empreinte = SOURCES[nom]
    resultat = subprocess.run(["curl", "-fsSL", "--max-time", "120", url], check=True,
                              capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if hashlib.sha256(resultat.stdout).hexdigest() != empreinte:
        raise ValueError(f"{nom} a changé, vérifier cette nouvelle édition")
    return resultat.stdout.decode("utf-8-sig")


def comparer(texte, hafs):
    """Chaque unité de comparaison garde sa position originale. Aucune recherche par proximité."""
    # Deux codages du soukoun, du zéro, du tanwin ouvert, du petit ya et de la hamza.
    formes = ({"أٓ": "ءَا", "يٕ": "ئ", "وٕ": "ؤ", "ۡ": "ْ", "ْ": "۟", "ٗ": "ً",
               "ٞ": "ٌ", "ٖ": "ٍ", "ۧ": "ۦ"} if hafs else
              {"ًۢ": "َۢ", "ٌۢ": "ُۢ", "ٍۭ": "ِۭ"})
    i = 0
    while i < len(texte):
        deux = texte[i:i+2]
        if len(deux) == 2 and deux in formes:
            for j, lettre in enumerate(formes[deux]):
                yield lettre, i + min(j, 1)
            i += 2
            continue
        signe = texte[i]
        # Allonge typographique, arrêts et marques de section. Les espaces entre mots restent.
        if signe not in "ـۖۗۘۚۛ۞۩\u00a0":
            yield formes.get(signe, "ي" if signe == "ى" else signe), i
        i += 1


def aligner(ancien, officiel, annotations, debut):
    """Rend None au moindre écart. Aucune correction dans l'un ou l'autre des textes."""
    gauche = list(comparer(ancien[debut:], False))
    droite = list(comparer(officiel, True))
    if [x for x, _ in gauche] != [x for x, _ in droite]:
        return None
    positions = defaultdict(list)
    for (_, i), (_, j) in zip(gauche, droite):
        positions[i + debut].append(j)

    def signe(i):
        return unicodedata.category(officiel[i]).startswith("M") or officiel[i] in "ۥۦ"

    plages = []
    for a in annotations:
        if not debut <= a["start"] < a["end"] <= len(ancien):
            return None
        indices = [j for i in range(a["start"], a["end"]) for j in positions[i]]
        if not indices:
            return None
        lo, hi = indices[0], indices[-1] + 1
        while lo and signe(lo):
            lo -= 1
        while hi < len(officiel) and signe(hi):
            hi += 1
        if officiel[lo].isspace() or officiel[hi-1].isspace() or signe(lo):
            return None
        plages.append(f'{REGLES[a["rule"]][0]}{lo}:{hi}')
    return plages


def _mots(texte, debut=0):
    return [(debut + m.start(), debut + m.end(), m.group(0))
            for m in re.finditer(r"[^\s\u00a0]+", texte[debut:]) if m.group(0) not in ("۞", "۩")]


def _plages_qcom(html):
    html = re.sub(r"\s*<span class=end>.*?</span>\s*$", "", html)
    texte, plages, pos, pile = [], [], 0, []
    for morceau in re.split(r"(<[^>]+>)", html):
        if not morceau:
            continue
        if morceau.startswith("<tajweed class="):
            pile.append((pos, morceau[len("<tajweed class="):-1]))
        elif morceau == "</tajweed>":
            if pile:
                debut, regle = pile.pop()
                plages.append((debut, pos, regle))
        elif morceau.startswith("<"):
            raise ValueError(f"Balise inattendue : {morceau}")
        else:
            texte.append(morceau)
            pos += len(morceau)
    return "".join(texte), plages


def _squelette(mot):
    rep = {"ٱ": "ا", "أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي", "ئ": "ي", "ؤ": "و", "ة": "ه", "ٮ": "ي", "ٲ": "ا"}
    return "".join(rep.get(c, c) for c in mot
                   if not unicodedata.category(c).startswith("M") and c not in "ـۖۗۘۚۛ۞۩ۥۦ\u200c\u200d>ء")


def _mots_touches(mots, debut, fin):
    return tuple(i for i, (lo, hi, _) in enumerate(mots) if max(debut, lo) < min(fin, hi))


def aligner_partiel(ancien, officiel, annotations, debut, html_controle):
    """Ne retient que les règles sur des mots alignés à l'identique et en accord avec Quran.com.
    Aucun décalage deviné, aucune règle devinée ; tout ce qui diverge reste sans couleur.
    """
    mots_t = _mots(ancien, debut)
    mots_h = _mots(officiel, 0)
    seqs_t = [tuple(x for x, _ in comparer(w, False)) for _, _, w in mots_t]
    seqs_h = [tuple(x for x, _ in comparer(w, True)) for _, _, w in mots_h]
    t_vers_h, positions = {}, defaultdict(list)
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, seqs_t, seqs_h, autojunk=False).get_opcodes():
        if tag == "equal":
            for ti, hi in zip(range(i1, i2), range(j1, j2)):
                t_vers_h[ti] = hi
                tlo, _, wt = mots_t[ti]
                hlo, _, wh = mots_h[hi]
                for (_, gi), (_, dj) in zip(comparer(wt, False), comparer(wh, True)):
                    positions[tlo + gi].append(hlo + dj)

    qtexte, qplages = _plages_qcom(html_controle)
    mots_q = _mots(qtexte, 0)
    h_vers_q = {}
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(
        None, [_squelette(w) for _, _, w in mots_h], [_squelette(w) for _, _, w in mots_q], autojunk=False
    ).get_opcodes():
        if tag == "equal":
            for hi, qi in zip(range(i1, i2), range(j1, j2)):
                if ">" not in mots_q[qi][2]:
                    h_vers_q[hi] = qi
    q_vers_h = {qi: hi for hi, qi in h_vers_q.items()}

    def signe(i):
        return unicodedata.category(officiel[i]).startswith("M") or officiel[i] in "ۥۦ"

    cp_par_mots = defaultdict(list)
    ecartees = 0
    for a in annotations:
        if not debut <= a["start"] < a["end"] <= len(ancien):
            ecartees += 1
            continue
        mt = _mots_touches(mots_t, a["start"], a["end"])
        if not mt or any(ti not in t_vers_h for ti in mt):
            ecartees += 1
            continue
        mh = tuple(t_vers_h[ti] for ti in mt)
        indices = [j for i in range(a["start"], a["end"]) for j in positions[i]]
        if not indices:
            ecartees += 1
            continue
        lo, hi = indices[0], indices[-1] + 1
        while lo and signe(lo):
            lo -= 1
        while hi < len(officiel) and signe(hi):
            hi += 1
        if officiel[lo].isspace() or officiel[hi - 1].isspace() or signe(lo):
            ecartees += 1
            continue
        code, qcls = REGLES[a["rule"]]
        cp_par_mots[mh].append((qcls, f"{code}{lo}:{hi}"))

    qc_par_mots = defaultdict(list)
    for qlo, qhi, qcls in qplages:
        mq = _mots_touches(mots_q, qlo, qhi)
        if not mq or any(qi not in q_vers_h for qi in mq):
            continue
        qc_par_mots[tuple(q_vers_h[qi] for qi in mq)].append(qcls)

    retenues = []
    for mh, items in cp_par_mots.items():
        if not all(hi in h_vers_q for hi in mh):
            ecartees += len(items)
            continue
        cp_cls = [c for c, _ in items]
        qc_cls = qc_par_mots.get(mh, [])
        if cp_cls == qc_cls:
            retenues.extend(plage for _, plage in items)
        else:
            cp_cnt, qc_cnt = Counter(cp_cls), Counter(qc_cls)
            for c, plage in items:
                if cp_cnt[c] == 1 and qc_cnt[c] == 1:
                    retenues.append(plage)
                else:
                    ecartees += 1
    retenues.sort(key=lambda p: (int(p[1:p.index(":")]), int(p[p.index(":") + 1:])))
    return retenues, ecartees


def produire():
    meta = ET.fromstring(source("decoupage"))
    pages = {(int(p.attrib["sura"]), int(p.attrib["aya"])): int(p.attrib["index"]) for p in meta.find("pages")}
    noms = []
    for s in meta.find("suras"):
        n = int(s.attrib["index"])
        nom = s.attrib["tname"].replace("aa", "a").replace("oo", "u").replace("ee", "i")
        nom = {3: "Al Imran", 36: "Ya-Sin", 40: "Ghafir"}.get(n, nom)
        noms.append(f"{n}|{s.attrib['ayas']}|{s.attrib['name']}|{nom}|{'M' if s.attrib['type'] == 'Meccan' else 'D'}")
    ancien = {(int(s), int(a)): t for s, a, t in re.findall(r"^(\d+)\|(\d+)\|([^\r\n]+)", source("tanzil"), re.M)}
    regles = json.loads(source("cpfair"))
    verification = json.loads(source("controle"))["verses"]
    hafs = (ASSETS / "hafs-texte.csv").read_bytes()
    if hashlib.sha256(hafs).hexdigest() != "b8a49f903ade78a444c918d584f26ca184b5446720419a1d80b71a29573b3310":
        raise ValueError("Édition Hafs différente")
    lignes = csv.DictReader(io.StringIO(hafs.decode("utf-8-sig")))
    rapport = defaultdict(list)
    bilan_madd = Counter()
    ecarts_madd = Counter()
    bilan_partiel = Counter()
    # Quran.com emploie madda_normal pour les petites lettres, pas pour les
    # porteuses pleines. Refuser silencieusement une nouvelle convention serait risqué.
    controles = Counter()
    for verset in verification:
        for segment in re.findall(r"<tajweed class=madda_normal>(.*?)</tajweed>", verset["text_uthmani_tajweed"]):
            petits = [x for x in segment if x in "ٰٲۥۦۧ"]
            if len(petits) != 1 or any(x in "اوي" for x in segment):
                raise ValueError(f"madda_normal à examiner : {verset['verse_key']}")
            controles[petits[0]] += 1
    print("Quran.com, madda_normal par petite lettre", dict(controles))
    verifier = ligatures.detecteur(ASSETS.parent.parent / "res/font/coran_hafs.ttf")
    sortie, page = [], 0
    for ligne, r, v in zip(lignes, regles, verification, strict=True):
        cle = s, a = int(ligne["sura"]), int(ligne["aya"])
        ref = f"{s}:{a}"
        if (r["surah"], r["ayah"]) != cle or v["verse_key"] != ref:
            raise ValueError(ref)
        if cle in pages:
            page += 1
            if pages[cle] != page:
                raise ValueError(ref)
        texte = ancien[cle]
        debut = 0
        if a == 1 and s not in (1, 9):
            prefixe = ancien[1, 1] + " "
            if s in (95, 97):
                prefixe = prefixe.replace("بِ", "بِّ", 1)
            if not texte.startswith(prefixe):
                raise ValueError(ref)
            debut = len(prefixe)
        annotations = r["annotations"]
        plages = aligner(texte, ligne["uthmani"], annotations, debut)
        seconde = re.findall(r"<tajweed class=([^>]+)>", v["text_uthmani_tajweed"])
        naturels, bilan_aya = madd_naturel.calculer(ligne["uthmani"])
        bilan_madd += bilan_aya
        if plages is None:
            rapport["Incertain — alignement partiel entre Tanzil 2017 et Hafs"].append(ref)
            plages, ecartees = aligner_partiel(texte, ligne["uthmani"], annotations, debut, v["text_uthmani_tajweed"])
            bilan_partiel["regles_retenues_32"] += len(plages)
            bilan_partiel["regles_ecartees_32"] += ecartees
            naturels, ecarts_aya = madd_naturel.recouper(naturels, plages)
            ecarts_madd += ecarts_aya
        elif [REGLES[x["rule"]][1] for x in annotations] != seconde:
            rapport["Incertain — désaccord partiel entre cpfair et Quran.com"].append(ref)
            naturels, ecarts_aya = madd_naturel.recouper(naturels, plages)
            ecarts_madd += ecarts_aya
            plages, ecartees = aligner_partiel(texte, ligne["uthmani"], annotations, debut, v["text_uthmani_tajweed"])
            bilan_partiel["regles_retenues_188"] += len(plages)
            bilan_partiel["regles_ecartees_188"] += ecartees
        else:
            naturels, ecarts_aya = madd_naturel.recouper(naturels, plages)
            ecarts_madd += ecarts_aya
            if not plages:
                rapport["Aucune règle dans les deux sources"].append(ref)
        toutes = [*plages, *naturels]
        sortie.append(" ".join([str(page), *toutes, *verifier(ligne["uthmani"], toutes)]))
    if (len(noms), len(sortie), page) != (114, 6236, 604):
        raise ValueError("Découpage incomplet")
    for nom, donnees in [("sourates.txt", noms), ("hafs-reperes.txt", sortie)]:
        (ASSETS / nom).write_bytes(("\n".join(donnees) + "\n").encode())
    bilan = [
        "# Mon Coran — ayas incertaines ou sans règle",
        "Généré par outils/coran/tajwid.py. Voir [les sources](28-CORAN.md).\n\n"
        "Les 220 ayas incertaines (188 désaccords partiels et 32 alignements partiels) ne sont plus "
        "retirées en entier : seules les règles où les deux sources concordent mot à mot sont colorées ; "
        "les autres restent sans couleur. Les 63 ayas « aucune règle » n’ont aucune annotation chez "
        "cpfair ni chez Quran.com (la couche calculée des allongements naturels s’y applique s’il y en a).",
    ]
    for raison in [
        "Incertain — désaccord partiel entre cpfair et Quran.com",
        "Incertain — alignement partiel entre Tanzil 2017 et Hafs",
        "Aucune règle dans les deux sources",
    ]:
        refs = rapport[raison]
        print(raison, len(refs))
        bilan.extend([f"## {raison} ({len(refs)})", ", ".join(refs)])
    print("Couleurs partielles (220 ayas):", dict(bilan_partiel))
    print("Madd naturel (calculé):", dict(bilan_madd))
    print("Écarts recoupement madd naturel:", dict(ecarts_madd))
    (ROOT / "docs/28-AYAS-SANS-COULEUR.md").write_text("\n\n".join(bilan) + "\n", "utf-8")


if __name__ == "__main__":
    produire()
