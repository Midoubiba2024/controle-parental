"""Tests unitaires de la couche calculée d'allongements naturels (madd tabi'i)."""
import csv
import io
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import madd_naturel

ROOT = pathlib.Path(__file__).resolve().parents[2]
HAFS_CSV = ROOT / "apps/child-android/app/src/main/assets/coran/hafs-texte.csv"


def _segments(texte):
    plages, _ = madd_naturel.calculer(texte)
    mots = []
    for p in plages:
        lo, hi = map(int, p[1:].split(":"))
        wlo = texte.rfind(" ", 0, lo) + 1
        whi = texte.find(" ", hi)
        whi = len(texte) if whi < 0 else whi
        mots.append((texte[wlo:whi], texte[lo:hi]))
    return mots


class MaddNaturelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        hafs = HAFS_CSV.read_text("utf-8-sig")
        cls.ayas = {
            (int(r["sura"]), int(r["aya"])): r["uthmani"]
            for r in csv.DictReader(io.StringIO(hafs))
        }

    def test_exemples_du_parent(self):
        # 1:5 إِيَّاكَ نَعۡبُدُ وَإِيَّاكَ نَسۡتَعِينُ
        self.assertEqual(
            _segments(self.ayas[1, 5]),
            [("إِيَّاكَ", "ا"), ("وَإِيَّاكَ", "ا")],
        )
        # 1:7 ٱلَّذِينَ et ٱلۡمَغۡضُوبِ (وَلَا chute devant ٱلضَّآلِّينَ)
        self.assertEqual(
            _segments(self.ayas[1, 7]),
            [("ٱلَّذِينَ", "ي"), ("ٱلۡمَغۡضُوبِ", "و")],
        )
        # 2:3 ٱلَّذِينَ, يُؤۡمِنُونَ, وَيُقِيمُونَ (ي et و), وَمِمَّا
        self.assertEqual(
            _segments(self.ayas[2, 3]),
            [
                ("ٱلَّذِينَ", "ي"),
                ("يُؤۡمِنُونَ", "و"),
                ("وَيُقِيمُونَ", "ي"),
                ("وَيُقِيمُونَ", "و"),
                ("وَمِمَّا", "ا"),
            ],
        )

    def test_lettre_portant_un_signe_exclue(self):
        # يَوۡمِ (soukoun ۡ), إِيَّاكَ (يَّ), بِمَآ (madda ٓ), أُوْلَٰٓئِكَ (وْ), عِوَجَاۜ (sakta ۜ)
        self.assertEqual(_segments(self.ayas[1, 4]), [])
        self.assertEqual(_segments(self.ayas[2, 5]), [])
        self.assertEqual(_segments(self.ayas[18, 1]), [])
        self.assertNotIn(("بِمَآ", "آ"), _segments(self.ayas[2, 4]))

    def test_hamza_ou_soukoun_ensuite_exclus(self):
        # Règle directe sur texte synthétique (même sans madda ٓ)
        self.assertEqual(_segments("سَمَاءُ"), [])
        self.assertEqual(_segments("بِمَا أُنزِلَ"), [])
        self.assertEqual(_segments("ٱلضَّالِّينَ"), [])
        self.assertEqual(_segments("ءَالۡـَٰٔنَ"), [])
        # Fin d'aya (madd 'arid 2/4/6) et arrêt obligatoire ۘ
        self.assertEqual(_segments(self.ayas[1, 1]), [])
        self.assertEqual(_segments(self.ayas[1, 2]), [])
        self.assertNotIn(("يَسۡمَعُونَۘ", "و"), _segments(self.ayas[6, 36]))
        self.assertNotIn(("لُوطٞۘ", "و"), _segments(self.ayas[29, 26]))

    def test_alif_apres_waw_du_pluriel_exclu_mais_waw_retenu(self):
        # 2:6 كَفَرُواْ : و est madd naturel, اْ muet ne l'est pas
        segs = _segments(self.ayas[2, 6])
        self.assertIn(("كَفَرُواْ", "و"), segs)
        self.assertNotIn(("كَفَرُواْ", "اْ"), segs)
        self.assertNotIn(("كَفَرُواْ", "ا"), segs)

    def test_alif_du_tanwin_et_iqlab_exclus(self):
        # 112:4 كُفُوًا (tanwin ً) ; 2:10 مَرَضٗاۖ (tanwin ٗ) ; 2:95 أَبَدَۢا (iqlab َۢ)
        self.assertEqual(_segments(self.ayas[112, 4]), [])
        self.assertNotIn(("مَرَضٗاۖ", "ا"), _segments(self.ayas[2, 10]))
        self.assertNotIn(("أَبَدَۢا", "ا"), _segments(self.ayas[2, 95]))

    def test_alif_de_ana_et_sept_alifs_exclus(self):
        # 2:258 أَنَا۠ ; 33:10 ٱلظُّنُونَا۠ ; 76:15 قَوَارِيرَا۠
        self.assertNotIn(("أَنَا۠", "ا"), _segments(self.ayas[2, 258]))
        self.assertNotIn(("أَنَا۠", "ا۠"), _segments(self.ayas[2, 258]))
        self.assertNotIn(("ٱلظُّنُونَا۠", "ا۠"), _segments(self.ayas[33, 10]))
        self.assertNotIn(("قَوَارِيرَا۠", "ا۠"), _segments(self.ayas[76, 15]))

    def test_chute_devant_alif_wasl(self):
        # 1:6 ٱهۡدِنَا ٱلصِّرَٰطَ ; 1:7 وَلَا ٱلضَّآلِّينَ ; 2:11 فِي ٱلۡأَرۡضِ ; 2:14 لَقُواْ ٱلَّذِينَ ; 5:8 تَعۡدِلُواْۚ ٱعۡدِلُواْ
        self.assertEqual(_segments(self.ayas[1, 6]), [])
        self.assertNotIn(("فِي", "ي"), _segments(self.ayas[2, 11]))
        self.assertNotIn(("لَقُواْ", "و"), _segments(self.ayas[2, 14]))
        self.assertNotIn(("تَعۡدِلُواْۚ", "و"), _segments(self.ayas[5, 8]))

    def test_recoupement_retire_tout_chevauchement(self):
        retenues, ecarts = madd_naturel.recouper(["N5:6", "N10:11"], ["A5:6", "G20:22"])
        self.assertEqual(retenues, ["N10:11"])
        self.assertEqual(ecarts["chevauchement_A"], 1)

    def test_32_ayas_alignement_partiel_sans_signe_sur_madd_naturel(self):
        import re
        import unicodedata

        bilan = (ROOT / "docs/28-AYAS-SANS-COULEUR.md").read_text("utf-8")
        m = re.search(r"## Incertain — alignement partiel entre Tanzil 2017 et Hafs \((\d+)\)\n\n([^\n]+)", bilan)
        self.assertIsNotNone(m)
        refs = [r.strip() for r in m.group(2).split(",")]
        self.assertEqual(int(m.group(1)), 32)
        self.assertEqual(len(refs), 32)
        reperes = (ROOT / "apps/child-android/app/src/main/assets/coran/hafs-reperes.txt").read_text("utf-8").splitlines()
        hafs_rows = list(csv.DictReader(io.StringIO(HAFS_CSV.read_text("utf-8-sig"))))
        par_ref = {f"{r['sura']}:{r['aya']}": (r["uthmani"], l) for r, l in zip(hafs_rows, reperes)}
        for ref in refs:
            texte, ligne = par_ref[ref]
            for tok in ligne.split(" ")[1:]:
                if not tok.startswith("N"):
                    continue
                lo, hi = map(int, tok[1:].split(":"))
                self.assertIn(texte[lo], "اوي", ref)
                for ch in texte[lo + 1 : hi]:
                    self.assertIn(ch, madd_naturel.ARRETS, f"{ref} {texte[lo:hi]!r}")
                    self.assertTrue(unicodedata.category(ch).startswith("M"))


if __name__ == "__main__":
    unittest.main()
