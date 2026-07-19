# -*- coding: utf-8 -*-
"""
One-time builder: download the McGraw-Hill idioms dataset + an English word
frequency list, clean each idiom into {i: idiom, m: meaning, e: example},
rank them so the most common/well-known idioms come first, and write a compact
embedded JS file (idioms-data.js) the website can load via <script>.
"""
import json, re, urllib.request, sys

IDIOMS_URL = "https://raw.githubusercontent.com/zaghloul404/englishidioms/main/englishidioms/phrases.json"
FREQ_URL   = "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt"
OUT_PATH   = r"C:\Users\Yuval\Desktop\projects\improve_english\idioms-data.js"
CAP        = 10000  # keep the N most common idioms

def fetch(url):
    print("Downloading", url, "...", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode("utf-8", "replace")

# ---- frequency map: word -> rank (0 = most common) ----
freq = {}
for i, line in enumerate(fetch(FREQ_URL).splitlines()):
    w = line.split(" ")[0].strip().lower()
    if w and w not in freq:
        freq[w] = i
MAXR = 50001

# ---- idioms ----
data = json.loads(fetch(IDIOMS_URL))
entries = data.get("dictionary", data if isinstance(data, list) else [])
print("Raw idiom entries:", len(entries), flush=True)

def clean(t):
    t = re.sub(r"\s+", " ", t or "").strip()
    return t

def split_meaning_example(definition):
    d = definition or ""
    # Examples are marked with a leading underscore in this dataset.
    parts = re.split(r"\s*_\s*", d)
    meaning = clean(parts[0])
    # strip leading sense numbering and register/Lit./Fig. markers
    meaning = re.sub(r"^\s*\d+\.\s*", "", meaning)
    meaning = re.sub(r"^\s*(Lit\.|Fig\.|Inf\.|Sl\.|Rur\.|Prov\.|Cliché\.?)\s*", "", meaning)
    meaning = re.sub(r"^\s*(Lit\.|Fig\.|Inf\.|Sl\.|Rur\.|Prov\.|Cliché\.?)\s*", "", meaning)
    meaning = re.sub(r"^\s*and\b.*?:\s*", "", meaning, flags=re.I)
    # remove parenthetical usage notes, and any dangling "(" fragment
    meaning = re.sub(r"\([^)]*\)", "", meaning)
    meaning = re.sub(r"\(.*$", "", meaning)
    meaning = clean(meaning)
    example = ""
    if len(parts) > 1:
        ex = clean(parts[1])
        # cut off where the next sense begins (e.g. " 2. Fig. ...")
        ex = re.split(r"\s+\d+\.\s+(?:Lit\.|Fig\.)?", ex)[0]
        ex = re.sub(r"\(.*?can be replaced.*?\)", "", ex, flags=re.I)
        example = clean(ex)
    return meaning, example

STOP = set("a an the to of in on at for and or but with as is are be it its "
           "you your i me my we our he she they them his her their this that "
           "do does did so not no out up off over into one's someone something "
           "oneself somebody from by".split())

PLACEHOLDERS = {"someone", "something", "oneself", "somebody", "one's",
                "someone's", "somebody's", "one", "so", "sth"}

def score(phrase):
    toks = re.findall(r"[a-z']+", phrase.lower())
    content = [w for w in toks if w not in STOP] or toks
    ranks = [freq.get(w.replace("'s", "").replace("'", ""), MAXR) for w in content]
    base = max(ranks)
    avg = sum(ranks) / len(ranks)
    # Vivid, "impressive" idioms rarely contain someone/something placeholders;
    # phrasal-verb dictionary entries almost always do -> push those down.
    penalty = 25000 if any(t in PLACEHOLDERS for t in toks) else 0
    return (base + penalty, avg, len(toks))

def is_content(phrase):
    words = re.findall(r"[a-z']+", phrase.lower())
    content = [w for w in words if w not in STOP]
    return len(words) >= 3 and len(content) >= 2

seen = set()
out = []
for e in entries:
    phrase = clean(e.get("phrase", "")).lstrip("*").strip()
    if not phrase:
        continue
    # drop sentence-like / conversational fragments ("Do what?", "This is it.")
    if re.search(r"[.?!]", phrase):
        continue
    # require a real multi-word figurative phrase, not mostly function words
    if not is_content(phrase):
        continue
    key = phrase.lower()
    if key in seen:
        continue
    meaning, example = split_meaning_example(e.get("definition", ""))
    # strip editorial notes like "(*Typically: get ~; give someone ~.)"
    meaning = re.sub(r"\(\*?\s*Typically.*?\)", "", meaning, flags=re.I).strip()
    meaning = meaning.lstrip("*").strip()
    # strip square-bracket editorial notes from both fields
    meaning = clean(re.sub(r"\[.*$", "", re.sub(r"\[[^\]]*\]", "", meaning)))
    example = clean(re.sub(r"\[.*$", "", re.sub(r"\[[^\]]*\]", "", example)))
    # drop cross-reference / empty / junk definitions
    if not meaning or len(meaning) < 4:
        continue
    if re.match(r"^(go to|see|and )", meaning, flags=re.I):
        continue
    if len(meaning) > 240:
        meaning = meaning[:237].rstrip() + "..."
    if len(example) > 200:
        example = example[:197].rstrip() + "..."
    seen.add(key)
    out.append((score(phrase), {"i": phrase, "m": meaning, "e": example}))

out.sort(key=lambda x: x[0])
kept = [o[1] for o in out[:CAP]]
print("Usable idioms:", len(out), "-> keeping", len(kept), flush=True)
print("Top 15 (most common first):", flush=True)
for o in kept[:15]:
    print("  -", o["i"], "=>", o["m"][:60], flush=True)

payload = json.dumps(kept, ensure_ascii=False, separators=(",", ":"))
with open(OUT_PATH, "w", encoding="utf-8") as f:
    f.write("/* Auto-generated idioms DB (most common first). ")
    f.write("Source: McGraw-Hill Dictionary of American Idioms via zaghloul404/englishidioms. */\n")
    f.write("var IDIOMS_DB = ")
    f.write(payload)
    f.write(";\n")

import os
print("Wrote %s (%.1f MB)" % (OUT_PATH, os.path.getsize(OUT_PATH) / 1e6), flush=True)
