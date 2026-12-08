#!/usr/bin/env python3
"""🔭 Upstream-Wache: vergleicht WhiskeySockets Baileys / libsignal-node (Release, Tag, veröffentlichte Sicherheitsmeldungen)
mit .github/upstream-stand.json. Liest nur öffentliche Daten, ändert nichts am Code und plant nichts — meldet nur.

  python3 -I scripts/upstream-wache.py [--stand .github/upstream-stand.json]
Ausgabe: Markdown-Bericht auf stdout. Exit 0 = nichts Neues, 10 = Neues gefunden, 2 = Abfrage gescheitert.
Optional GITHUB_TOKEN/GH_TOKEN für ein höheres Abfrage-Kontingent (wird nie ausgegeben)."""
import json, os, sys, urllib.request, urllib.error

API = "https://api.github.com"
SCHWERE = {"critical": "🔴 kritisch", "high": "🟠 hoch", "medium": "🟡 mittel", "low": "⚪ niedrig"}


def hole(pfad):
    anfrage = urllib.request.Request(API + pfad, headers={"Accept": "application/vnd.github+json", "User-Agent": "neelegirly-upstream-wache"})
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        anfrage.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(anfrage, timeout=30) as antwort:
        return json.load(antwort)


def main(argv):
    stand_datei = ".github/upstream-stand.json"
    if "--stand" in argv:
        stand_datei = argv[argv.index("--stand") + 1]
    with open(stand_datei, encoding="utf-8") as f:
        stand = json.load(f)
    bekannt = stand.get("advisories", {})
    try:
        release = hole("/repos/WhiskeySockets/Baileys/releases/latest").get("tag_name")
        tags = hole("/repos/WhiskeySockets/libsignal-node/tags?per_page=5")
        libsignal = tags[0]["name"] if tags else None
        meldungen = []
        for repo in ("Baileys", "libsignal-node"):
            for a in hole(f"/repos/WhiskeySockets/{repo}/security-advisories?state=published&per_page=100"):
                meldungen.append((repo, a))
    except (urllib.error.URLError, OSError, ValueError, KeyError, IndexError) as fehler:
        print(f"Abfrage gescheitert: {fehler.__class__.__name__}: {fehler}")
        return 2

    neu = []
    if release and release != stand.get("baileys_release"):
        neu.append(f"- 📦 **Baileys-Release {release}** (bekannt: {stand.get('baileys_release')}) — https://github.com/WhiskeySockets/Baileys/releases/tag/{release}")
    if libsignal and libsignal != stand.get("libsignal_tag"):
        neu.append(f"- 🔐 **libsignal-node-Tag {libsignal}** (bekannt: {stand.get('libsignal_tag')}) — https://github.com/WhiskeySockets/libsignal-node/releases/tag/{libsignal}")
    for repo, a in sorted(meldungen, key=lambda x: x[1].get("published_at") or ""):
        gid = a.get("ghsa_id")
        if gid and gid not in bekannt:
            schwere = SCHWERE.get(a.get("severity"), a.get("severity") or "?")
            neu.append(f"- 🛡️ **{gid}** ({schwere}, {repo}, {str(a.get('published_at'))[:10]}): {a.get('summary')} — {a.get('html_url')}")

    if not neu:
        print(f"✅ Nichts Neues. Baileys {release}, libsignal-node {libsignal}, {len(meldungen)} Sicherheitsmeldungen bekannt.")
        return 0
    print("## 🔭 Upstream-Wache: neue Upstream-Stände\n")
    print("\n".join(neu))
    print("\nNächster Schritt: prüfen und von Hand portieren (wie 2.5.0), danach `.github/upstream-stand.json` ergänzen."
          " Die Wache selbst ändert keinen Code und veröffentlicht nichts.")
    return 10


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
