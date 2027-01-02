"""Repère les mots dont un glyphe recouvre une frontière de couleur. Dépend de uharfbuzz."""
import re
from functools import lru_cache

import uharfbuzz as hb


def detecteur(police):
    fonte = hb.Font(hb.Face(police.read_bytes()))

    @lru_cache(maxsize=16384)
    def limites(mot, calt):
        buf = hb.Buffer()
        buf.add_str(mot)
        buf.guess_segment_properties()
        buf.cluster_level = hb.BufferClusterLevel.MONOTONE_CHARACTERS
        hb.shape(fonte, buf, {} if calt else {"calt": 0})
        return {g.cluster for g in buf.glyph_infos}

    def verifier(texte, plages):
        bords = {int(i) for plage in plages for i in plage[1:].split(":")}
        for m in re.finditer(r"\S+", texte):
            requis = {i - m.start() for i in bords if m.start() < i < m.end()}
            if requis and not requis <= limites(m[0], True):
                if not requis <= limites(m[0], False):
                    raise ValueError(f"Ligature à vérifier dans {m[0]}")
                yield f"X{m.start()}:{m.end()}"
    return verifier
