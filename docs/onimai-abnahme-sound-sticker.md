# 🎵 Abnahme Sound-Sticker (@neelegirly/baileys 2.4.0)

Diese Abnahme braucht eine echte WhatsApp-Sitzung und wird darum **von dir selbst** gemacht. Die Tests im Paket prüfen
Aufbau, Kodierung und Verschlüsselung, aber nicht, ob WhatsApp die Nachricht auf jedem Gerät richtig zeigt.

Zwei Fragen soll die Abnahme beantworten:

1. **Empfangen:** Kommt ein echter Sound-Sticker so an, wie das Schema es sagt:
   `audioStickerMessage → message → stickerMessage → audioMessage`? Noch nicht belegt; der Code erkennt zur Sicherheit auch
   `audioMessage` neben dem Sticker.
2. **Senden:** Zeigen iPhone, Android, WhatsApp Web und WhatsApp Desktop einen von der Bibliothek gesendeten Sound-Sticker
   als Sticker **mit Ton**?

## Was du brauchst

- Eine **angemeldete Testsitzung** (Ordner mit `creds.json`, z. B. aus `useMultiFileAuthState`). Bitte keine Bot-Sitzung,
  die gerade läuft: dieselbe Sitzung darf nicht zweimal gleichzeitig verbunden sein.
- Dein Telefon mit einer anderen Nummer als die Testsitzung.
- Ein Sticker-Bild `sticker.webp` (WebP, am besten 512 × 512) und ein kurzer Ton `ton.ogg` (Ogg/Opus). Mit ffmpeg zum
  Beispiel:
  ```
  ffmpeg -i bild.png -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=0x00000000" sticker.webp
  ffmpeg -i ton.mp3 -t 5 -ac 1 -c:a libopus -b:a 64k ton.ogg
  ```
  Die Bibliothek nimmt nur Ogg/Opus an und sendet den Ton immer als `audio/ogg; codecs=opus` mit `ptt: false`. Mit nur
  `audio/ogg` bleibt der Sticker laut echten Proben stumm. Größer als etwa 1 000 000 Byte sollte der Ton nicht sein;
  diese Grenze ist noch unbestätigt, darum gibt es oberhalb nur eine Warnung.

## Ablauf

Im Ordner des Pakets (Version 2.4.0 aus dem Auftragszweig):

### A — Empfangen (Telefon → Testsitzung)

1. Starte: `node scripts/onimai-abnahme-soundsticker.cjs empfangen --sitzung <ordner> --minuten 10`
2. Warte auf `verbunden`.
3. Schicke vom Telefon einen **Sound-Sticker** an die Testnummer (einen Sticker, der beim Antippen einen Ton abspielt).
4. Schicke zum Vergleich auch einen **normalen Sticker**.
5. Im Terminal erscheint je Sticker eine Zeile. Alles steht zusätzlich in `abnahme-soundsticker.jsonl`.
   Darin stehen nur die Struktur und Längen, keine Medienschlüssel, Hashes, Links oder vollen Nummern.
6. Wichtig für den Beleg sind die Felder `stickerPfad` und `tonImSticker`:
   - `…audioStickerMessage.message.stickerMessage` mit `tonImSticker: true` → Annahme bestätigt.
   - Sonst schick bitte die Zeile mit (sie enthält nichts Geheimes).

### B — Senden (Testsitzung → Telefon)

1. `node scripts/onimai-abnahme-soundsticker.cjs senden --sitzung <ordner> --an <deine Nummer> --sticker sticker.webp --ton ton.ogg --emojis 🔊`
2. Schau auf jedem Gerät, das mit deiner Nummer verbunden ist, in den Chat mit der Testnummer und trag es unten ein.

## Ergebnis je Gerät

Bitte je Gerät getrennt ausfüllen (✅ / ❌ / – nicht geprüft) und App-Version notieren.

| Gerät | App-Version | A: Sound-Sticker an Testsitzung — `stickerPfad` / `tonImSticker` | B: kommt als Sticker an | B: Ton spielt | B: Ton-Symbol sichtbar | Bemerkung |
|---|---|---|---|---|---|---|
| iPhone | | | | | | |
| Android | | | | | | |
| WhatsApp Web | | | | | | |
| WhatsApp Desktop (Windows/Mac) | | | | | | |

Hinweise:
- Sticker-Pakete **mit Ton** lassen sich über WhatsApp Web nicht senden (Upstream-Issue #2932); die Bibliothek sendet
  einzelne Sound-Sticker.
- Kommt der Sticker ohne Ton an, bitte die gesendete Zeile aus `abnahme-soundsticker.jsonl` (`richtung: "gesendet"`)
  mitschicken: Dort stehen `mimetype`, `ptt`, `seconds`, `waveformBytes` und `fileLength` des Tons.
- Fehlt `waveformBytes`, war das optionale Paket `audio-decode` nicht installiert. Der Ton wird trotzdem gesendet.
