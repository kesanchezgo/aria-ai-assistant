"""Verifica cobertura fonemica de un texto en espanol (aproximacion
ortografia->fonema, suficiente para planear scripts de grabacion TTS).
Uso: python src/voice/check_phonemes.py "texto..." """
import re
import sys

# Inventario fonemico del espanol (Castellano estandar + America):
# 5 vocales + consonantes, incluyendo alofonos ortograficamente distinguibles.
INVENTORY = {
    "a", "e", "i", "o", "u",
    "b", "d", "f", "g", "k", "l", "m", "n", "p", "r", "rr", "s", "t",
    "ch", "y_ll", "n_tilde", "j_ge", "ks", "w",
    "bl", "pl", "tr", "gr", "fl", "dr", "cl", "fr", "pr", "br", "g_w",
}

def to_phonemes(text: str) -> set:
    t = text.lower()
    t = t.replace("á", "a").replace("é", "e").replace("í", "i")
    t = t.replace("ó", "o").replace("ú", "u").replace("ü", "u")
    tokens = re.findall(r"[a-zñ]+", t)
    found = set()
    for word in tokens:
        w = word
        w = w.replace("ch", "C").replace("ll", "Y").replace("rr", "RR")
        w = w.replace("ñ", "NT")
        # qu(e/i) -> k ; gu(e/i) -> g ; gue/gui -> g+u
        w = re.sub(r"qu([ei])", "K\1", w)
        w = re.sub(r"gu([ei])", "G\1", w)
        # c(e/i) -> s ; resto c -> k
        w = re.sub(r"c([ei])", "S\1", w)
        w = w.replace("c", "K")
        # g(e/i) -> j ; resto g -> g
        w = re.sub(r"g([ei])", "J\1", w)
        w = w.replace("x", "KS")
        w = w.replace("z", "S")
        w = w.replace("v", "B")
        w = w.replace("h", "")
        w = w.replace("y", "Y") if re.search(r"^y$|^y[a-z]", word) else w
        orig = word
        found.update({
            "ch": "C" in w, "y_ll": "Y" in w, "rr": "RR" in w,
            "n_tilde": "NT" in w, "j_ge": "J" in w, "ks": "KS" in w,
            "s_ce": "S" in w, "g_w": re.search(r"gu[aou]", orig) is not None,
            "w": "w" in orig,
            "a": "a" in w, "e": "e" in w, "i": "i" in w,
            "o": "o" in w, "u": "u" in w,
            "b": "b" in w, "d": "d" in w, "f": "f" in w,
            "g": "g" in w, "k": "K" in w, "l": "l" in w,
            "m": "m" in w, "n": "n" in w, "p": "p" in w,
            "r": re.search(r"r", w) is not None, "s": "s" in w,
            "t": "t" in w,
        } | {k: v for k, v in {
            "bl": "bl" in orig, "pl": "pl" in orig, "tr": "tr" in orig,
            "gr": "gr" in orig, "fl": "fl" in orig, "dr": "dr" in orig,
            "cl": "cl" in orig, "fr": "fr" in orig, "pr": "pr" in orig,
            "br": "br" in orig,
        }.items() if v})
    return found

def main():
    text = sys.argv[1] if len(sys.argv) > 1 else ""
    if not text:
        print(__doc__)
        return
    found = to_phonemes(text)
    missing = sorted(INVENTORY - found)
    covered = sorted(found & INVENTORY)
    print(f"cobertura: {len(covered)}/{len(INVENTORY)} ({round(100*len(covered)/len(INVENTORY))}%)")
    if missing:
        print("faltantes:", ", ".join(missing))
    else:
        print("cobertura completa")

if __name__ == "__main__":
    main()
