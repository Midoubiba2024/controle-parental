#!/usr/bin/env python3
"""Prépare les données du Coran de l'application enfant (lecture Hafs) à partir des sources.

Usage : python3 outils/coran/preparer.py
Écrit dans apps/child-android/app/src/main/ (assets/coran et res/font). Rien n'est corrigé ni
réécrit dans le texte du Coran : le fichier officiel est copié à l'octet près, puis comparé,
lettre par lettre, à un second texte indépendant (Tanzil). Le moindre écart arrête tout.
Sources, licences et mentions à afficher : docs/28-CORAN.md.
"""
import csv
import gzip
import hashlib
import io
import json
import pathlib
import re
import subprocess
import xml.etree.ElementTree as ET
import zipfile

RACINE = pathlib.Path(__file__).resolve().parents[2] / "apps/child-android/app/src/main"
COMPLEXE = "https://quranenc.com/downloads/assets/Hafs_20.zip"
NOMS = "https://quranenc.com/api/v1/translations/sowar_names?iso_code=fr"
TANZIL = "https://tanzil.net/pub/download/index.php?quranType=uthmani&outType=txt-2&agree=true"
DECOUPAGE = "https://tanzil.net/res/text/metadata/quran-data.xml"
SENS = "https://api.quranpedia.net/dumps/meanings.json.gz"
LIVRE_DU_SENS = 491  # « السراج في بيان غريب القرآن », Muhammad Al-Khudayri
SONS = "https://everyayah.com/data/Husary_64kbps/000_checksum.md5"


def lire(url):
    return subprocess.run(["curl", "-fsSL", "--max-time", "120", url], check=True, capture_output=True).stdout


def squelette(texte):
    """Lettres seules : les deux éditions notent autrement certains signes, jamais les lettres."""
    texte = re.sub("[ٱأإآ]", "ا", texte).replace("ى", "ي").replace("ؤ", "و").replace("ئ", "ي")
    return re.sub("[^\u0621-\u064a]", "", texte.replace("ـ", "")).replace("ء", "")


def main():
    coran = RACINE / "assets/coran"
    coran.mkdir(parents=True, exist_ok=True)
    archive = zipfile.ZipFile(io.BytesIO(lire(COMPLEXE)))
    officiel = archive.read("Quran_text.csv")
    lignes = list(csv.DictReader(io.StringIO(officiel.decode("utf-8-sig"))))
    textes = {(int(x["sura"]), int(x["aya"])): x["uthmani"] for x in lignes}

    sourates = [(int(s.get("index")), int(s.get("ayas")), s.get("name"), s.get("type"))
                for s in ET.fromstring(lire(DECOUPAGE)).find("suras")]
    attendues = [(n, a) for n, total, _, _ in sourates for a in range(1, total + 1)]
    assert len(attendues) == 6236 and [(int(x["sura"]), int(x["aya"])) for x in lignes] == attendues

    tanzil = {}
    for ligne in lire(TANZIL).decode("utf-8").splitlines():
        trouve = re.match(r"(\d+)\|(\d+)\|(.*)", ligne)
        if trouve:
            tanzil[int(trouve[1]), int(trouve[2])] = trouve[3]
    basmala = squelette(tanzil[1, 1])
    for cle in attendues:
        autre = squelette(tanzil[cle])
        if cle[1] == 1 and cle[0] not in (1, 9):  # Tanzil écrit la basmala devant la première aya
            assert autre.startswith(basmala), cle
            autre = autre[len(basmala):]
        assert squelette(textes[cle]) == autre, f"texte différent en {cle}"

    noms = json.loads(lire(NOMS))
    (coran / "hafs-texte.csv").write_bytes(officiel)
    (RACINE / "res/font/coran_hafs.ttf").write_bytes(archive.read("Hafs_20.ttf"))
    (coran / "sourates.txt").write_text("".join(
        f"{n}|{total}|{arabe}|{noms[str(n)]}|{'M' if lieu == 'Meccan' else 'D'}\n" for n, total, arabe, lieu in sourates), "utf-8")

    sens = json.loads(gzip.decompress(lire(SENS)))
    sortie = [f"# Quranpedia.net, version {sens['license']['version']} - https://quranpedia.net\n"]
    for aya in sens["data"]:
        for livre in aya["meanings"]:
            if livre["book_info"]["id"] != LIVRE_DU_SENS:
                continue
            for mot in livre["words"]:
                champs = [" ".join(mot[c].split()) for c in ("text", "meaning")]
                assert (aya["surah"], aya["ayah"]) in textes and all(champs) and "|" not in "".join(champs), aya
                sortie.append(f"{aya['surah']}|{aya['ayah']}|{champs[0]}|{champs[1]}\n")
    (coran / "sens-siraj.txt").write_text("".join(sortie), "utf-8")

    empreintes = {nom: md5 for md5, nom in re.findall(r"([0-9a-f]{32}) \*Husary_64kbps/(\d{6})\.mp3", lire(SONS).decode())}
    (coran / "husary-64.md5").write_bytes(b"".join(bytes.fromhex(empreintes[f"{s:03d}{a:03d}"]) for s, a in attendues))

    for fichier in sorted(coran.iterdir()) + [RACINE / "res/font/coran_hafs.ttf"]:
        print(hashlib.sha256(fichier.read_bytes()).hexdigest(), fichier.stat().st_size, fichier.name)


if __name__ == "__main__":
    main()
