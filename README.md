<div align="center">

# 🌸 @neelegirly/baileys 🌸

### *Die WhatsApp-Web-API mit sauberem Neelegirly-Glow-up*
### *QR Branding · Self-Healing WA-Web-Version · Wrapper-Aware Update Notify · LID · Smart Queue*

[![npm](https://img.shields.io/npm/v/%40neelegirly%2Fbaileys?style=for-the-badge&color=ff69b4&logo=npm)](https://www.npmjs.com/package/@neelegirly/baileys)
[![wa-api](https://img.shields.io/npm/v/%40neelegirly%2Fwa-api?style=for-the-badge&color=c77dff&label=wa-api)](https://www.npmjs.com/package/@neelegirly/wa-api)
[![libsignal](https://img.shields.io/npm/v/%40neelegirly%2Flibsignal?style=for-the-badge&color=f4a261&label=libsignal)](https://www.npmjs.com/package/@neelegirly/libsignal)
[![WA-Web](https://img.shields.io/badge/WhatsApp--Web-2.3000.1056665813-25D366?style=for-the-badge&logo=whatsapp)](https://web.whatsapp.com)
[![Node](https://img.shields.io/badge/Node-16+-4caf50?style=for-the-badge&logo=node.js)](https://nodejs.org)

<p align="center">
  <img src="https://raw.githubusercontent.com/neelegirly/baileys/main/docs/bilder/neele-1.jpg" width="320" alt="Neele · @neelegirly/baileys" />
</p>

<p align="center"><sub>2026 Glow-Up Edition · self-healing QR/Pairing · Companion-Stack auf <strong>2.4.2 / 1.9.x / 1.0.35</strong></sub></p>

[**Neu**](#-neu-in-24) · [**Installation**](#-installation) · [**Quickstart**](#-quickstart) · [**Was ist dieser Fork?**](#-was-ist-dieser-fork) · [**Versionsschema**](#-versionsschema) · [**Message-ID**](#-message-id-anpassung-neele) · [**Sound-Sticker**](#-sound-sticker-ab-240) · [**Release Notes**](#-release-notes-242)

</div>

---

> ### ⚠️ Das hier ist **NICHT** `WhiskeySockets/Baileys`
>
> `@neelegirly/baileys` ist ein **eigenständiger Fork**, gepflegt von **Neele Girl**.
> Eigene Versionszählung (`2.x`, **nicht** `6.7.x` / `7.x`), eigene Anpassungen:
> **Multi-Buttons** (`interactiveMessage` / `carouselMessage` / `nativeFlow`),
> **QR-/Pairing-Stabilität**, self-healing WA-Web-Version, eigene Message-ID-Signatur,
> `Store`-Layer und Mongo-/Single-File-Auth-States.
>
> Bug-Reports gehören zu **[neelegirly/baileys/issues](https://github.com/neelegirly/baileys/issues)** —
> **nicht** ins Upstream-Repo. Umgekehrt gilt: Upstream-Issues/PRs treffen auf diesen Fork
> oft nicht zu, weil er strukturell abweicht.
>
> Basiert auf **[Baileys](https://github.com/WhiskeySockets/Baileys)** von Rajeh Taher/WhiskeySockets,
> MIT-lizenziert — deren Copyright-Vermerk bleibt in der [LICENSE](LICENSE) erhalten. Danke für die Grundlage. 🌸
> Nicht offiziell mit WhatsApp, Meta oder dem Baileys-Upstream verbunden.

---

## ✨ Neu in 2.4

| | Was | Kurz erklärt |
|---|---|---|
| 🎵 | **Sound-Sticker** | Sticker mit Ton senden (`{ sticker, audio }`) und empfangen (`extractStickerAudio`) — [so geht's](#-sound-sticker-ab-240) |
| 🧬 | **Neues WhatsApp-Schema** | WAProto aus WhatsApp Web `2.3000.1056665813`: 857 Typen, 280 davon neu; alte Pfade bleiben als Alias |
| 🛡️ | **Gehärteter Dekoder** | Tiefengrenze wie protoc (keine Stack-Überläufe mehr durch endlose Zitatketten), Bereichsprüfungen, `__proto__`-Schutz |
| 📊 | **Umfragen V5 und V6** | gehen beim Normalisieren nicht mehr verloren; neu `getPollCreationMessage` |
| 👤 | **`fetchStatus` repariert** | kein 01.01.1970 mehr, Fehler je Nutzer, neues Feld `state` |
| 🎙️ | **Medien & Sprachnachrichten** | Upload wartet auf die fertige Datei; Wellenform auch mit `seconds` |

Schwesterpakete: 🔐 [`@neelegirly/libsignal`](https://www.npmjs.com/package/@neelegirly/libsignal) (Krypto-Kern, jetzt ohne Hänger bei vielen Sessions) · 💌 [`@neelegirly/wa-api`](https://www.npmjs.com/package/@neelegirly/wa-api) (Multi-Session für Bots)

---

## 🌷 Was ist dieser Fork?

`@neelegirly/baileys` ist ein gepflegter **Fork von [Baileys](https://github.com/WhiskeySockets/Baileys)** (multi-device WhatsApp-Web-API für Node.js). Er bleibt nah am Upstream, ergänzt aber ein paar fokussierte Neelegirly-Eigenheiten:

- 💖 **Eigene Message-ID-Generierung** (iOS-Style mit `NEELE`-Signatur) – siehe [unten](#-message-id-anpassung-neele).
- 🌐 **Self-Healing WA-Web-Version** – die Verbindung zieht sich die aktuelle WhatsApp-Web-Version automatisch, damit der QR-/Pairing-Login nicht durch veraltete Versionsangaben mit `statusCode 405` abbricht.
- 📷 **QR Branding** – Header/Footer + Versionskontext direkt im QR-Flow.
- 🔔 **Wrapper-Aware Update Notify** – Statuszeilen für Baileys **und** den optionalen `@neelegirly/wa-api`-Wrapper.
- 🎀 **Sauberer `@neelegirly/*`-Scope** mit gepinntem Begleit-Ökosystem.

> Hinweis: Dieses Projekt ist nicht offiziell mit WhatsApp, Meta oder dem Baileys-Upstream verbunden.

---

## 🧱 Architektur

```text
@neelegirly/libsignal        ← Signal-Protokoll-Krypto
        ↓
@neelegirly/baileys          ← dieser Fork · Socket, Events, Messaging
        ↓
@neelegirly/wa-api           ← Multi-Session-Wrapper (Lifecycle, QR, Update Notify)
        ↓
App (PM2 managed)
        ↓
@neelegirly/downloader       ← optionale Media-Utility
```

> **PM2-Regel:** `@neelegirly/wa-api` verwaltet Sessions intern. PM2 startet nur **die App**, nicht einen Prozess pro Session.

---

## 🔢 Versionsschema

Wichtig zu verstehen — hier laufen **zwei voneinander unabhängige** Versionsnummern:

| Nummer | Beispiel | Bedeutung |
| --- | --- | --- |
| **Fork-Version** | `2.3.1` | Die npm-Version *dieses Pakets*. Eigenes semver-Schema von Neelegirly – **nicht** identisch mit der Upstream-Baileys-Versionsnummer. |
| **WhatsApp-Web-Baseline** | `2.3000.1043857760` | Die Client-Version, die im Handshake an WhatsApp gemeldet wird. Wird zur Laufzeit aktuell gehalten (self-healing). |

Die Fork-Version `2.2.x` ist also reines Paket-Versioning. Welche WhatsApp-Web-Version tatsächlich verbunden wird, zeigt der Boot-Banner und `fetchLatestBaileysVersion()`.

---

## 💖 Message-ID-Anpassung (NEELE)

Dieser Fork erzeugt Message-IDs in einem **iOS-Style-Format mit eingebetteter `NEELE`-Signatur** (z. B. `3A…NEELE…`, 20 Zeichen). Das ist eine bewusste, dauerhafte Anpassung – `generateMessageID` und `generateMessageIDV2` werden **niemals** durch die Upstream-Variante überschrieben.

```js
const { generateMessageID } = require('@neelegirly/baileys')
generateMessageID() // → z. B. "3AC18D8ANEELE3B14420"
```

> Beim Abgleich mit dem Upstream bleibt diese Logik 1:1 erhalten.

---

## 🚀 Installation

```bash
npm install @neelegirly/baileys@2.4.2 @neelegirly/libsignal@1.0.35 --save-exact
```

```bash
yarn add @neelegirly/baileys@2.4.2 @neelegirly/libsignal@1.0.35 --exact
```

### Optionale Pakete (ab 2.3.0)

Diese Pakete werden **nicht mehr automatisch** mitinstalliert. Wer die Funktion nutzt, installiert sie selbst:

| Paket | Wofür | Ohne das Paket |
| --- | --- | --- |
| `audio-decode@^2.1.3` | Wellenform bei Sprachnachrichten (`ptt`) | Sprachnachricht wird ohne Wellenform gesendet |
| `cache-manager@^4.0.1` | `makeCacheManagerAuthState` | Aufruf scheitert mit klarer Meldung samt Installationsbefehl |
| `sharp` oder `jimp` | Vorschaubilder | wie bisher: keine Vorschau |
| `link-preview-js` | Link-Vorschauen | wie bisher: keine Vorschau |
| `qrcode-terminal` | QR im Terminal | wie bisher: kein Terminal-QR |

```bash
npm install audio-decode@2 cache-manager@4 --save-exact   # nur bei Bedarf
```

> Für den kompletten Stack passt dazu `@neelegirly/wa-api` ab `1.9.4` (bringt die 2.4er-Reihe mit; `1.9.3` pinnt noch `2.3.2`).

### Update eines bestehenden Setups

```bash
npm install @neelegirly/baileys@latest @neelegirly/wa-api@latest --save-exact
```

Nach dem Update genügt ein App-Neustart. Der QR-/Pairing-Login zieht sich die aktuelle WhatsApp-Web-Version automatisch.

---

## ⚡ Quickstart

```ts
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeReconnectBackoff,
  DisconnectReason,
  Browsers
} from '@neelegirly/baileys'

const backoff = makeReconnectBackoff() // 1 s, 2 s, 4 s … höchstens 60 s (±20 %)

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth')
  const { version } = await fetchLatestBaileysVersion() // self-healing WA-Web-Version

  const sock = makeWASocket({
    auth: state,
    version,
    browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: true
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      backoff.reset()
      return console.log('Verbunden 💖')
    }
    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode
      if (statusCode !== DisconnectReason.loggedOut) {
        setTimeout(() => start().catch(console.error), backoff.next())
      }
    }
  })
}

start().catch(console.error)
```

> `fetchLatestBaileysVersion()` ist die empfohlene Quelle für `version`: Sie liefert die aktuell gültige WhatsApp-Web-Version und fällt bei Netzwerkfehlern auf die gebündelte Baseline zurück.

---

## 🧩 Companion Stack

| Paket | Version | Rolle |
|------|---------|-------|
| `@neelegirly/baileys` | `2.4.2` | Socket, Events, Messaging |
| `@neelegirly/libsignal` | `1.0.35` | Signal-Protokoll-Komponente |
| `@neelegirly/wa-api` | `1.9.4` (folgt) | Lifecycle-, Session- und Update-Wrapper |

---

## 🩷 QR Branding & Update Status

Beim QR-Scan werden Markenzeilen ober- und unterhalb des QR-Codes ausgegeben. Versionen werden dynamisch aus `package.json` gelesen, Update-Status robust verarbeitet und optionaler Wrapper-Kontext aus `@neelegirly/wa-api` dargestellt. Der Boot-Banner zeigt zusätzlich die aktive **WhatsApp-Web-Baseline**.

---

## 🌐 Namespace-Migration

```diff
- import makeWASocket from '@whiskeysockets/baileys'
+ import makeWASocket from '@neelegirly/baileys'
```

---

## 🛡️ Onimai-Versionswächter & ProtoUpdater (ab `2.3.2`)

WhatsApp nimmt nur aktuelle Web-Client-Versionen an. Ältere werden mit **405** abgewiesen, dann hängt jede Sitzung fest.
Seit `2.3.2` holt `fetchLatestBaileysVersion()` die Version direkt bei **WhatsApp Web** (`sw.js`) und nimmt nie eine
ältere als die mitgelieferte:

```js
const { default: makeWASocket, fetchLatestBaileysVersion } = require('@neelegirly/baileys')

const { version, isLatest, quelle } = await fetchLatestBaileysVersion({ timeout: 10_000 })
// quelle: 'whatsapp-web' | 'upstream-pin' | 'eingebaut'
const sock = makeWASocket({ version /* , auth, logger, … */ })
```

Tipp: Bei `connection.update` mit Statuscode **405** die Version neu holen und neu verbinden.
`@neelegirly/wa-api` macht das automatisch.

**Onimai ProtoUpdater** (nur im Repository, nicht im npm-Paket):

```bash
node scripts/onimai-proto-extract.cjs version
node scripts/onimai-proto-extract.cjs extract --out /tmp/WAProto.proto --vergleich WAProto/WAProto.proto --bericht /tmp/bericht.md
```

Der Workflow `onimai-protoupdater.yml` prüft täglich und öffnet bei einer neuen WhatsApp-Web-Version einen Pull Request.
Nichts wird zur Laufzeit ausgetauscht, und veröffentlicht wird nur über `release.yml` per Tag.

Nach einem Schema-Tausch werden `WAProto/index.js` und `index.d.ts` so neu erzeugt (protobufjs-cli 1.1.3, danach die
Onimai-Kompatibilitäts-Aliase für verschobene Pfade):

```bash
node scripts/onimai-proto-generate.cjs            # lädt protobufjs-cli@1.1.3 über npx
node scripts/onimai-proto-generate.cjs kompat     # nur den Kompatibilitätsblock erneuern
```

---

## 🎵 Sound-Sticker (ab `2.4.0`)

Ein Sound-Sticker ist **eine** Nachricht: ein Sticker (WebP) mit eingebettetem Ton (Ogg/Opus), nicht Sticker plus
Sprachnachricht. Im Schema heißt das `audioStickerMessage` (Feld 134) mit `stickerMessage.audioMessage` (Feld 26).

**Senden** — einfach `sticker` und `audio` zusammen angeben:

```js
const fs = require('fs')

await sock.sendMessage(jid, {
    sticker: fs.readFileSync('./sticker.webp'),   // WebP, am besten 512 × 512
    audio: fs.readFileSync('./ton.ogg'),          // muss Ogg/Opus sein
    emojis: '🔊'                                   // optional; seconds und waveform werden sonst aus der Datei bestimmt
})
```

- Der Ton geht immer als `audio/ogg; codecs=opus` mit `ptt: false` raus. Mit nur `audio/ogg` bleibt der Sticker laut
  echten Proben (Upstream-Issue #2932) stumm. Anderes als Ogg/Opus wird mit Fehler 400 abgelehnt.
- Die Wellenform (64 Werte) braucht das optionale Paket `audio-decode`. Fehlt es, wird der Sticker ohne Wellenform
  gesendet (mit Warnung im Log).
- Über etwa 1 000 000 Byte Ton gibt es eine Warnung; die Grenze ist noch unbestätigt.
- Sticker-Pakete mit Ton gehen über WhatsApp Web nicht.
- Bisher wurde bei `{ sticker, audio }` still nur der Sticker gesendet. Ab 2.4.0 wird daraus ein Sound-Sticker.

**Empfangen** — `normalizeMessageContent` packt die Hülle aus, ein Sound-Sticker ist danach ein `stickerMessage`.
Bestehende Sticker-Verarbeitung funktioniert also weiter. Den Ton holst du dir mit `extractStickerAudio`:

```js
const { extractStickerAudio, downloadContentFromMessage, downloadMediaMessage } = require('@neelegirly/baileys')

sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const msg of messages) {
        const teile = extractStickerAudio(msg)          // ohne Download
        if (!teile?.isAudioSticker) continue
        const bild = await downloadMediaMessage(msg, 'buffer', {})   // das Sticker-Bild wie bei jedem Sticker
        const ton = []
        for await (const chunk of await downloadContentFromMessage(teile.audio, 'audio')) ton.push(chunk)
        console.log('Sound-Sticker', teile.audio.seconds, 's', Buffer.concat(ton).length, 'Byte Ton', bild.length, 'Byte Bild')
    }
})
```

Ob ein echter Sound-Sticker genau in dieser Form ankommt und auf allen Geräten mit Ton erscheint, prüft die Abnahme in
`docs/onimai-abnahme-sound-sticker.md` (nur im Repository).

## 📝 Release Notes `2.4.2`

- 🖼️ Nur Beschreibung: ein Kopfbild statt drei (die anderen zieren jetzt libsignal und wa-api), neue Übersicht
  [„Neu in 2.4“](#-neu-in-24), Links zu den Schwesterpaketen. Kein Code geändert.

## 📝 Release Notes `2.4.1`

- 🖼️ Nur Beschreibung: neue Bilder im Kopf, Badges zeigen die aktuellen npm-Versionen und WhatsApp Web `2.3000.1056665813`,
  Installationsbefehle und Companion-Stack auf `2.4.1`. Kein Code geändert.

## 📝 Release Notes `2.4.0`

- 🧬 WAProto aus WhatsApp Web `2.3000.1056665813` (857 Typen, 280 neu), erzeugt mit protobufjs-cli 1.1.3 über
  `scripts/onimai-proto-generate.cjs`. Alte Pfade (`Message.HistorySyncNotification.HistorySyncType`,
  `Message.PollCreationMessage.PollType`, `Message.BotFeedbackMessage`) bleiben als Alias.
- 🛡️ Dekoder mit Tiefengrenze wie protoc (tiefe Zitatketten ab der 34. Ebene abgelehnt statt Stack-Überlauf),
  Bereichsprüfungen und `__proto__`-Schutz; `protobufjs` ab `^7.6.6`.
- 🎵 Sound-Sticker senden (`{ sticker, audio }`) und empfangen (`extractStickerAudio`), siehe oben.
- 📊 Umfragen V5 (jetzt Feld 111) und V6 gehen beim Normalisieren nicht mehr verloren; neu `getPollCreationMessage`.
- 👤 `fetchStatus`: kein 01.01.1970 mehr, Fehler je Nutzer, neues Feld `state`.
- 🔧 Medien-Upload wartet, bis die verschlüsselte Datei fertig geschrieben ist; Wellenform von Sprachnachrichten auch
  mit `seconds`.
- ⚠️ Karussell: `CarouselCardType` hat im neuen Schema andere Bedeutungen (`UNKNOWN`, `HSCROLL_CARDS`,
  `ALBUM_IMAGE`). Details im CHANGELOG.

## 📝 Release Notes `2.3.2`

- 🛡️ Versionswächter: WhatsApp Web (`sw.js`) und Upstream-Pin parallel, höchste plausible Version, Feld `quelle`.
- 📦 Mitgelieferte Version `2.3000.1056633114` (statt der abgelaufenen `2.3000.1043857760`).
- 🧬 Onimai ProtoUpdater: Extraktor, Schema-Prüfung, Vergleichsbericht und täglicher Workflow mit Pull Request.
- 🎵 Belegt aus WhatsApp Web: Sound-Sticker = `Message.audioStickerMessage` (134) + `StickerMessage.audioMessage` (26).
  Schema-Tausch folgt in `2.4.0`.

## 📝 Release Notes `2.3.1`

- **libsignal 1.0.35:** Beim Durchprobieren vieler Sitzungen (z. B. „Bad MAC“ gegen einen Datensatz mit
  Tausenden Sitzungen) gibt die Entschlüsselung den Event-Loop regelmäßig frei. Gemessen über
  `decryptMessage` mit 2 850 Sitzungen: längste Blockade 1,8–2,2 s → 43–54 ms. Andere Sitzungen und Timer
  laufen in der Zwischenzeit weiter.
- Sonst keine Änderung an Code, API oder Abhängigkeiten.

## 📝 Release Notes `2.3.0`

Schlanker und robuster bei mehreren Sitzungen – ohne API-Bruch:

- **Weniger Abhängigkeiten:** `futoin-hkdf`, `uuid`, `node-cache`, `libphonenumber-js` und `lodash` entfernt
  (wurden nicht oder nur für `chunk` gebraucht); `audio-decode` und `cache-manager` sind jetzt optionale
  Peer-Abhängigkeiten (siehe [Optionale Pakete](#optionale-pakete-ab-230)). Frische Produktivinstallation:
  128 → 101 Pakete, `node_modules` 72 → 25 MB.
- **Sauberer Verbindungsabbau:** `end()` beendet wartende Abfragen sofort (statt bis zu 60 s Timer),
  schließt die selbst erzeugten Caches samt Prüf-Intervallen und bricht Retry-/Sync-Timer ab.
- **Eine kaputte Sitzung reißt keine andere mit:** Ein werfender `connection.update`-Listener beendet beim
  Schließen nicht mehr den ganzen Prozess.
- **Neu:** `makeReconnectBackoff()` für Wiederverbindungen mit wachsender Wartezeit (opt-in).
- WhatsApp-Web-Version bleibt bei der bewährten `2.3000.1043857760`.
- 48 Tests (`npm test`, Node-Testrunner, nur Fixtures – keine WhatsApp-Verbindung).

## 📝 Release Notes `2.2.33`

`patchMessageForMdIfRequired` erhält jetzt die vom Aufrufer übergebene rohe
`interactiveMessage.carouselMessage`-Struktur. Der bisherige automatische
View-once-Patch für einzelne Karten wird nicht mehr auf rohe Karussells
angewendet. Bereits ausdrücklich umhüllte Nachrichten bleiben erhalten;
einzelne interaktive Karten, Listen und Templates behalten ihren bisherigen
MD-Patch. Die Darstellung der verwendeten Knöpfe muss weiterhin auf den
jeweiligen WhatsApp-Clients geprüft werden.

## 📝 Release Notes `2.2.32`

`prepareInteractiveMessageForMd(message)` ergänzt für eine interaktive Karte
genau einen Multi-Device-Umschlag mit `deviceListMetadataVersion: 2`. Ein
vorhandener View-once-Umschlag bleibt erhalten. GIF/Video im Header, Text,
Knöpfe und Zitat bleiben gemeinsam in einer Nachricht. Der Helper sendet
nichts selbst und verändert weder Socket-Verbindungen noch Konten.

```js
const { prepareInteractiveMessageForMd, generateWAMessageFromContent } = require('@neelegirly/baileys')
// card: vorhandenes { interactiveMessage: { header, body, footer, nativeFlowMessage } }
const msg = generateWAMessageFromContent(jid, prepareInteractiveMessageForMd(card), {
  userJid: sock.user.id
})
await sock.relayMessage(jid, msg.message, { messageId: msg.key.id })
```

Für eine GIF-Karte mit direkten Auswahlknöpfen `quick_reply` verwenden.
`single_select` ist ein anderer Knopftyp; der Helper macht ihn nicht durch
einen Umschlag automatisch auf jedem iOS-/Android-Client sichtbar. Die
Darstellung muss auf den verwendeten WhatsApp-Clients geprüft werden.
Es gibt keine automatische Umstellung vorhandener Nachrichten.

## 📝 Release Notes `2.2.31`

- 🔐 **„Warte auf diese Nachricht“: Gerät beim Entschlüsseln erhalten.** Sessions von Zweitgeräten (WhatsApp Web/Desktop) landeten im Datensatz des Handys, der Bot verschlüsselte ans Handy danach mit dem falschen Schlüssel.
- 🔁 **Retry repariert.** Neuzustellung an die echte Geräteadresse (vorher eine erfundene `<lid>@s.whatsapp.net`), beide Adressen (LID + Nummer) frisch, Schlüssel direkt aus der Retry-Anfrage (portiert aus WhiskeySockets 7.0.0-rc14, MIT), Logzeile `[ONIMAI retry]`.
- 🗝️ **Signal-Sessions:** kein Ersatz durch fremde Geräte, max. 40 Sessions je Datensatz, keine ~200 Lesezugriffe je Nachricht mehr.
- 🧩 **Multi-Buttons / Native Flow / Carousel** und **Umfrage-Stimmen** ohne patch-package.
- 🧷 NEELE-Message-IDs, QR/Pairing, Store, Auth-Helfer unverändert. Details: `CHANGELOG.md`.
- 🔗 Companion-Stack: `2.2.31 / 1.8.14 / 1.0.33`.

## 📝 Release Notes `2.2.30`

- 🔧 **`fetchLatestWaWebVersion()` repariert.** Die Guard-Zeile las `match?.match[1]` statt `match?.[1]` und warf dadurch **bei jedem Aufruf** einen `TypeError`, der im `catch` verschwand. Die Funktion fiel deshalb *immer* still auf die eingebaute Baseline zurück und meldete `isLatest: false` — sie hat nie funktioniert. Jetzt liefert sie die echte Live-Version von `web.whatsapp.com/sw.js`.
- 📌 **WA-Web-Baseline aktualisiert** auf `2.3000.1043857760` (vorher `2.3000.1035194821`). Das ist nur der Offline-Notnagel: `fetchLatestBaileysVersion()` holt die Version weiterhin zur Laufzeit. Greift also, wenn beim Start kein Netz zur Versionsquelle besteht.
- ⚖️ **LICENSE korrigiert.** Der MIT-Copyright-Vermerk des Upstreams (Rajeh Taher/WhiskeySockets) war entfernt worden — MIT verlangt ihn aber bei substanziellen Teilen. Er steht jetzt wieder drin, neben dem Fork-Copyright.
- 🏷️ **Klarere Abgrenzung.** README-Kopf, `description` und `contributors` machen unmissverständlich, dass dies ein eigenständiger Fork von Neele Girl ist und **nicht** `WhiskeySockets/Baileys`.
- 🧷 **Message-ID- und QR-/Pairing-Logik unverändert.** Kein Byte an `generateMessageID` / `generateMessageIDV2` (`NEELE`-Signatur) oder am QR-/Pairing-Flow.
- 🔗 Companion-Stack: `2.2.30 / 1.8.13 / 1.0.33`.

> **Kein Upstream-Merge.** Dieser Fork weicht strukturell von `WhiskeySockets/Baileys` ab
> (eigener `Store`-Layer, `Socket/registration`, `WASignalGroup`, eigene Message-IDs; Upstream 7.x
> setzt inzwischen auf `whatsapp-rust-bridge` und hat `Store` entfernt). Ein mechanischer Merge
> würde den Fork zerlegen. Der einzige Punkt, der Logins wirklich bricht — die WhatsApp-Web-Version —
> wird zur Laufzeit self-healing nachgezogen.

---

<div align="center">
<sub>Made with 🎀 by Neelegirly · Fork von WhiskeySockets/Baileys</sub>
</div>
