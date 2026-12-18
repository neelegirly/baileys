<div align="center">

<img src="https://raw.githubusercontent.com/neelegirly/baileys/main/docs/banner-ultra.svg" width="100%" alt="NEELEGIRLY BAILEYS ULTRA · @neelegirly/baileys" />

<br />

[![npm](https://img.shields.io/npm/v/%40neelegirly%2Fbaileys?style=for-the-badge&color=ff8fc7&logo=npm&label=%40neelegirly%2Fbaileys)](https://www.npmjs.com/package/@neelegirly/baileys)
[![Downloads](https://img.shields.io/npm/dm/%40neelegirly%2Fbaileys?style=for-the-badge&color=ffb7d5&label=Downloads)](https://www.npmjs.com/package/@neelegirly/baileys)
[![Node](https://img.shields.io/node/v/%40neelegirly%2Fbaileys?style=for-the-badge&color=c9a7ff&logo=node.js&label=Node)](https://nodejs.org)
[![Lizenz](https://img.shields.io/npm/l/%40neelegirly%2Fbaileys?style=for-the-badge&color=b39ddb&label=Lizenz)](https://github.com/neelegirly/baileys/blob/main/LICENSE)

[![Release](https://img.shields.io/github/actions/workflow/status/neelegirly/baileys/release.yml?style=for-the-badge&color=ff8fc7&label=Release&logo=githubactions&logoColor=white)](https://github.com/neelegirly/baileys/actions/workflows/release.yml)
[![ProtoUpdater](https://img.shields.io/github/actions/workflow/status/neelegirly/baileys/onimai-protoupdater.yml?style=for-the-badge&color=c9a7ff&label=ProtoUpdater&logo=githubactions&logoColor=white)](https://github.com/neelegirly/baileys/actions/workflows/onimai-protoupdater.yml)
[![libsignal](https://img.shields.io/npm/v/%40neelegirly%2Flibsignal?style=for-the-badge&color=ffb7d5&label=libsignal)](https://www.npmjs.com/package/@neelegirly/libsignal)
[![wa-api](https://img.shields.io/npm/v/%40neelegirly%2Fwa-api?style=for-the-badge&color=b39ddb&label=wa-api)](https://www.npmjs.com/package/@neelegirly/wa-api)

### 🌸 Multi-Device WhatsApp-Web-API für Node.js — entwickelt von Neele, Powered by Onimai 🌸

<sub>Interaktive Nachrichten (Native Flow, Karussell, Listen) · Sound-Sticker · Self-Healing WA-Web-Version · NEELE-Message-IDs · Sicherheitskorrekturen aus WhiskeySockets 7.0.2</sub>

<br />

[**✨ Neu**](#-whats-new-in-neelegirly-ultra) ·
[**📦 Installation**](#-installation) ·
[**⚡ Schnellstart**](#-schnellstart) ·
[**💬 Interaktiv**](#-next-generation-interactive-messages) ·
[**🧭 Kompatibilität**](#-kompatibilität) ·
[**🛡️ Sicherheit**](#-sicherheit) ·
[**🔁 Migration**](#-migration-von-24x-auf-250) ·
[**📝 Release Notes**](#-release-notes)

</div>

---

> [!IMPORTANT]
> **Das hier ist NICHT `WhiskeySockets/Baileys`.**
> `@neelegirly/baileys` ist ein **eigenständiger Fork**, entwickelt und gepflegt von **Neele**. Eigene Versionszählung
> (`2.x`, **nicht** `6.x` / `7.x`) und eigene Anpassungen: interaktive Nachrichten (`interactiveMessage` / `carouselMessage` /
> `nativeFlowMessage`), QR-/Pairing-Stabilität, self-healing WA-Web-Version, NEELE-Message-IDs, `Store`-Layer sowie
> Mongo- und Single-File-Auth-States.
>
> Bug-Reports bitte an **[neelegirly/baileys/issues](https://github.com/neelegirly/baileys/issues)** — nicht ins Upstream-Repo.
> Upstream-Issues treffen hier oft nicht zu, weil der Fork strukturell abweicht.
> Nicht offiziell mit WhatsApp, Meta oder dem Baileys-Upstream verbunden.

---

## 💎 WHAT'S NEW IN NEELEGIRLY ULTRA

**`@neelegirly/baileys` 2.8.0-next.0** (Vorabstand, **nur gegen eine lokale WhatsApp-Attrappe getestet**) übernimmt die
Stabilitätskorrekturen aus WhiskeySockets 7.2.3/7.2.4 von Hand (Keep-alive beendet tote Verbindungen, keine verlorenen
Nachrichten bei gescheiterter Quittung, Platzhalter-Schranken), meldet Trennungsgründe strukturiert (`lastDisconnect.info`),
bremst Pairing-Codes nach 429 und meldet einen falsch eingegebenen Code, und bietet einen SQLite-Speicher mit Umzug
(Opt-in, Node 22.13+). Abschnitt „Neu in 2.8“, Details: `CHANGELOG.md`.

**`@neelegirly/baileys` 2.7.0** (Kandidat, **nur gegen eine lokale WhatsApp-Attrappe getestet, gegen das echte WhatsApp
ungeprüft**) bringt Communities verbinden/lösen, Kanäle zurückblättern und als gesehen zählen, eine Vorprüfung für
Buttons/Listen/Carousels, Schutz beim Koppeln (Passkey-Meldung, `expectedPhoneNumber`), Prüfsummen beim Medien-Download,
einmalige Token-Erneuerung beim Upload und eine Ablage, die Einmalansichten und selbstlöschende Nachrichten respektiert.
Mit `@neelegirly/libsignal` 1.1.0 sind Signaturen etwa zehnmal schneller (lokal gemessen). Vor einer Veröffentlichung
steht ein Test mit einer autorisierten Testnummer aus (Abschnitt „Messaging Next Generation“, Details: `CHANGELOG.md` v2.7.0).

**`@neelegirly/baileys` 2.6.0** ordnet Nummern bei eigenen Nachrichten der richtigen LID zu, verschickt auch dann, wenn
einzelne Geräte abgelehnt werden, und `requestPairingCode` wirft, wenn WhatsApp die Anfrage ablehnt. Mindestens Node 20.3
(Details: `CHANGELOG.md` v2.6.0).

**`@neelegirly/baileys` 2.5.1** behebt das Nachsenden: Seit Anfang Dezember 2026 lehnt WhatsApp eine
Schlüsselabfrage mit Telefonnummer-Adresse eines LID-Kontakts ab; Empfänger blieben auf „Warte auf diese Nachricht“.
Die Schlüssel für die Nummer kommen jetzt über die LID, als eigene Sitzung je Adresse (Details: `CHANGELOG.md` v2.5.1).

**`@neelegirly/baileys` 2.5.0** ist ein Sicherheits-Release. Grundlage ist **WhiskeySockets Baileys 7.1.1**; der
Sicherheitsteil stammt aus **7.0.2** und wurde **von Hand in unseren Code übertragen** — kein Austausch gegen den
Upstream-Code. Die eigene Versionsnummer `2.5.0` ist unabhängig von der WhiskeySockets-Zählung.

### 🛡️ Aus dem Upstream übernommen (WhiskeySockets 7.0.0-rc12 / 7.0.2 / 7.1.1)

| | Was | Kurz erklärt |
|---|---|---|
| 🚫 | **Keine gefälschten Nachrichten** | Verlaufs-, App-State- und placeholderResend-Nachrichten zählen nur vom eigenen Gerät (GHSA-qvv5, kritisch — fehlte bisher im Fork). |
| 🔏 | **Server-Zertifikat geprüft** | Der Noise-Handshake prüft die ganze Kette (WhatsApp-Wurzel → Zwischenzertifikat → Blatt) samt Signaturen, wie WhatsApp Web. `Curve.verify` liefert bei falscher Signatur `false`. |
| 🧯 | **Keine Prozessabstürze** | Ein werfender Stanza-Listener, ein abgebrochener Medien-Download oder eine Präsenz ohne Kind beendet weder Verbindung noch Prozess. |
| 🖼️ | **Medien nur von WhatsApp** | `url` zählt nur auf `https://*.whatsapp.net`, Weiterleitungen sind begrenzt, volle Downloads prüfen den Medien-MAC. |
| 🔗 | **Link-Vorschau ohne SSRF** | Seite, Weiterleitungen und Vorschaubild holt Baileys selbst; jeder Sprung muss auf öffentliche Adressen auflösen. |
| 🗂️ | **Auth-Dateien bleiben im Ordner** | Sender-Key-IDs nur als Gruppen-/Broadcast-JID, `useMultiFileAuthState` ersetzt auch `\`. |
| 🔌 | **Stabilität aus 7.1.1** | „Hosted“-Konten koppeln wieder, ein WebSocket-Upgrade ohne 101 hängt nicht mehr, Anruf-Ereignisse behalten `groupJid` und Angebotsdaten. |

### 🎀 Neelegirly-eigene Erweiterungen

| | Was | Seit |
|---|---|---|
| 🧩 | Neue Exporte rund um die Sicherheitsprüfungen: `verifyNoiseCertificateChain`, `isWhatsAppMediaHost`, `assertPublicHttpUrl`; Socket-Option `noiseCertificateRoot` (nur für Tests/Spezialfälle) | `2.5.0` |
| 💬 | Interaktive Nachrichten ohne patch-package: `interactiveButtons`, `cards` (Karussell), MD-Hülle `prepareInteractiveMessageForMd`, rohes Karussell bleibt unverpackt | `2.2.31`–`2.2.33` |
| 🎵 | Sound-Sticker senden (`{ sticker, audio }`) und empfangen (`extractStickerAudio`) | `2.4.0` |
| 🧬 | WAProto aus WhatsApp Web `2.3000.1056665813`, gehärteter Dekoder (Tiefengrenze, `__proto__`-Schutz) | `2.4.0` |
| 🛡️ | Onimai-Versionswächter (`fetchLatestBaileysVersion` fragt WhatsApp Web selbst) + Onimai ProtoUpdater | `2.3.2` |
| 🔁 | `makeReconnectBackoff()`, sauberer Verbindungsabbau, schlanke Abhängigkeiten | `2.3.0` |
| 💖 | NEELE-Message-IDs, QR-Branding, eigener Pairing-Code, `Store`-Layer, Mongo-/Single-File-Auth | dauerhaft |

### ⏳ Noch nicht enthalten

Diese Punkte aus WhiskeySockets 7.1.1 sind **bewusst nicht übernommen** (sie brauchen eine eigene Prüfung am echten Kanal)
und werden hier **nicht** angeboten:

- 🦀 Rust-Kern (`@whiskeysockets/baileys-core`, noch `0.x`)
- 🖼️ HD-Doppel-Uploads (HD-Medien)
- 📰 Kanal-/Newsletter-Verbesserungen: Kanal-Medien, -Umfragen und -Bearbeiten
- 🍸 `protococktail`

Schwesterpakete: 🔐 [`@neelegirly/libsignal`](https://www.npmjs.com/package/@neelegirly/libsignal) (Signal-Krypto; Grundlage
WhiskeySockets libsignal 6.0.1 mit Sicherheitsfix) · 💌 [`@neelegirly/wa-api`](https://www.npmjs.com/package/@neelegirly/wa-api)
(Multi-Session-Wrapper für Bots).

---

## 📦 Installation

```bash
# npm
npm install @neelegirly/baileys@2.7.0 @neelegirly/libsignal@1.1.0 --save-exact

# pnpm
pnpm add @neelegirly/baileys@2.7.0 @neelegirly/libsignal@1.1.0 --save-exact

# yarn
yarn add @neelegirly/baileys@2.7.0 @neelegirly/libsignal@1.1.0 --exact
```

Für Bots mit mehreren Sitzungen passt dazu **`@neelegirly/wa-api` 1.11.0**:

```bash
npm install @neelegirly/wa-api@1.11.0 --save-exact
```

### Optionale Pakete

Diese Pakete werden seit `2.3.0` **nicht automatisch** mitinstalliert (optionale Peer-Abhängigkeiten). Wer die Funktion
nutzt, installiert sie selbst:

| Paket | Wofür | Ohne das Paket |
| --- | --- | --- |
| `audio-decode@^2.1.3` | Wellenform bei Sprachnachrichten und Sound-Stickern | Nachricht wird ohne Wellenform gesendet |
| `cache-manager@^4.0.1` | `makeCacheManagerAuthState` | Aufruf scheitert mit klarer Meldung samt Installationsbefehl |
| `sharp` oder `jimp` | Vorschaubilder | keine Vorschau |
| `link-preview-js` | Link-Vorschauen (wertet seit `2.5.0` nur noch das HTML aus) | keine Vorschau |
| `qrcode-terminal` | QR im Terminal (`printQRInTerminal`) | kein Terminal-QR |

```bash
npm install audio-decode@2 cache-manager@4 --save-exact   # nur bei Bedarf
```

### Update eines bestehenden Setups

```bash
npm install @neelegirly/baileys@latest @neelegirly/libsignal@latest @neelegirly/wa-api@latest --save-exact
```

Nach dem Update genügt ein App-Neustart. Bitte vorher den Abschnitt [Migration](#-migration-von-24x-auf-250) lesen.

---

## ⚡ Schnellstart

**TypeScript**

```ts
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeReconnectBackoff,
  DisconnectReason,
  Browsers
} from '@neelegirly/baileys'

const backoff = makeReconnectBackoff() // 1 s, 2 s, 4 s … höchstens 60 s (±20 %)

async function start(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState('./auth')
  const { version } = await fetchLatestBaileysVersion({ timeout: 10_000 }) // self-healing WA-Web-Version

  const sock = makeWASocket({
    auth: state,
    version,
    browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: true // braucht das optionale Paket qrcode-terminal
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      backoff.reset()
      console.log('Verbunden 💖')
      return
    }
    if (connection === 'close') {
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
      if (statusCode !== DisconnectReason.loggedOut) {
        setTimeout(() => start().catch(console.error), backoff.next())
      }
    }
  })
}

start().catch(console.error)
```

**JavaScript (CommonJS)**

```js
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeReconnectBackoff,
  DisconnectReason,
  Browsers
} = require('@neelegirly/baileys')

const backoff = makeReconnectBackoff()

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth')
  const { version, quelle } = await fetchLatestBaileysVersion({ timeout: 10_000 })
  console.log('WhatsApp-Web-Version', version.join('.'), 'aus', quelle) // 'whatsapp-web' | 'upstream-pin' | 'eingebaut'

  const sock = makeWASocket({ auth: state, version, browser: Browsers.ubuntu('Chrome'), printQRInTerminal: true })
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') return backoff.reset()
    if (connection === 'close' && lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut) {
      setTimeout(() => start().catch(console.error), backoff.next())
    }
  })
}

start().catch(console.error)
```

> [!TIP]
> **Pairing-Code statt QR:** `await sock.requestPairingCode(nummer)` (`nummer` = Rufnummer international, nur Ziffern, ohne `+`). Der Code ist
> zufällig; ein eigener geht als zweites Argument, genau 8 Zeichen. Ein schon verknüpftes Gerät bekommt keinen Code (Fehler, Status 409).
>
> **Statuscode 405** bei `connection.update` heißt meist „Client veraltet“: Version mit `fetchLatestBaileysVersion()` neu
> holen und neu verbinden. `@neelegirly/wa-api` macht das automatisch.

---

## 💬 NEXT GENERATION INTERACTIVE MESSAGES

Interaktive Nachrichten laufen in diesem Fork über **Native Flow**: Jeder Knopf ist ein Objekt
`{ name, buttonParamsJson }`, wobei `buttonParamsJson` ein **JSON-String** ist. `sendMessage` baut daraus eine
`interactiveMessage`; `relayMessage` hängt den nötigen `<biz>`-Knoten (`native_flow`) automatisch an — außer bei Kanälen
(Newsletter).

| Knopf-Typ (`name`) | Zweck | Wichtige Felder in `buttonParamsJson` |
|---|---|---|
| `quick_reply` | Schnellantwort | `display_text`, `id` |
| `cta_url` | Link öffnen | `display_text`, `url` |
| `cta_copy` | Text in die Zwischenablage | `display_text`, `copy_code` |
| `single_select` | Auswahlliste | `title`, `sections[].title`, `sections[].rows[]` (`title`, `id`, optional `header`, `description`) |

> [!WARNING]
> **Darstellung ist clientabhängig und in dieser Runde nicht auf Geräten getestet.** Die Tests im Paket prüfen Aufbau und
> Protobuf-Kodierung (`tests/interactive-envelope.test.cjs`, `tests/carousel-wire.test.cjs`), **nicht**, ob iPhone, Android,
> WhatsApp Web oder Desktop einen Knopf anzeigen. Es gibt **keine** Zusage, dass z. B. `single_select` auf iOS erscheint,
> und **keine eingebaute Text-Ersatzfassung** für Clients ohne Interaktiv-Unterstützung. Bitte vor dem Einsatz auf den
> eigenen Ziel-Clients prüfen — siehe [Kompatibilität](#-kompatibilität).

Alle Beispiele setzen ein verbundenes `sock` (aus dem [Schnellstart](#-schnellstart)) und eine Ziel-`jid` voraus,
also `nummer + '@s.whatsapp.net'` (Ziffern ohne `+`). Sie nutzen diesen kleinen Helfer:

**JavaScript**

```js
const { proto, prepareInteractiveMessageForMd, generateWAMessageFromContent,
        normalizeMessageContent } = require('@neelegirly/baileys')

// Ein Native-Flow-Knopf: buttonParamsJson ist immer ein JSON-String
const knopf = (name, params) => ({ name, buttonParamsJson: JSON.stringify(params) })
```

**TypeScript**

```ts
import makeWASocket, { proto, prepareInteractiveMessageForMd, generateWAMessageFromContent,
  normalizeMessageContent } from '@neelegirly/baileys'

type WASocket = ReturnType<typeof makeWASocket>
type Knopf = proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton

// Ein Native-Flow-Knopf: buttonParamsJson ist immer ein JSON-String
const knopf = (name: string, params: Record<string, unknown>): Knopf =>
  ({ name, buttonParamsJson: JSON.stringify(params) })
```

### 🔘 Interactive Buttons

Text, Kopfzeile, Fußzeile und mehrere Knopf-Typen in **einer** Nachricht.

```js
// JavaScript
await sock.sendMessage(jid, {
  text: '🌸 Willkommen! Was möchtest du tun?',
  title: 'Onimai Menü',          // Kopfzeile
  subtitle: 'Neelegirly Ultra',
  footer: 'Powered by Onimai',
  interactiveButtons: [
    knopf('quick_reply', { display_text: '💖 Profil', id: 'menu:profil' }),
    knopf('cta_url', { display_text: '🌐 Webseite', url: 'https://onimai.eu' }),
    knopf('cta_copy', { display_text: '📋 Code kopieren', copy_code: 'SAKURA-2026' })
  ]
})
```

```ts
// TypeScript
async function sendeWillkommen(sock: WASocket, jid: string): Promise<void> {
  await sock.sendMessage(jid, {
    text: '🌸 Willkommen! Was möchtest du tun?',
    title: 'Onimai Menü',
    subtitle: 'Neelegirly Ultra',
    footer: 'Powered by Onimai',
    interactiveButtons: [
      knopf('quick_reply', { display_text: '💖 Profil', id: 'menu:profil' }),
      knopf('cta_url', { display_text: '🌐 Webseite', url: 'https://onimai.eu' }),
      knopf('cta_copy', { display_text: '📋 Code kopieren', copy_code: 'SAKURA-2026' })
    ]
  })
}
```

**Mit Multi-Device-Hülle (opt-in, seit `2.2.32`):** `prepareInteractiveMessageForMd` legt um **eine** interaktive Karte
genau einen `viewOnceMessageV2Extension`-Umschlag mit `deviceListMetadataVersion: 2`. Medien, Knöpfe, IDs und Zitat bleiben
in derselben Nachricht; der Helfer sendet nichts selbst. Gesendet wird dann über `relayMessage`:

```js
// JavaScript
const karte = {
  interactiveMessage: {
    header: { title: 'Onimai', hasMediaAttachment: false },
    body: { text: 'Wähle eine Kategorie 🌷' },
    footer: { text: 'Powered by Onimai' },
    nativeFlowMessage: {
      buttons: [
        knopf('quick_reply', { display_text: '🎮 Spiele', id: 'menu:spiele' }),
        knopf('quick_reply', { display_text: '🎵 Musik', id: 'menu:musik' })
      ]
    }
  }
}
const msg = generateWAMessageFromContent(jid, prepareInteractiveMessageForMd(karte), { userJid: sock.user.id })
await sock.relayMessage(jid, msg.message, { messageId: msg.key.id })
```

```ts
// TypeScript
async function sendeKarteMitHuelle(sock: WASocket, jid: string): Promise<void> {
  const karte: proto.IMessage = {
    interactiveMessage: {
      header: { title: 'Onimai', hasMediaAttachment: false },
      body: { text: 'Wähle eine Kategorie 🌷' },
      footer: { text: 'Powered by Onimai' },
      nativeFlowMessage: {
        buttons: [
          knopf('quick_reply', { display_text: '🎮 Spiele', id: 'menu:spiele' }),
          knopf('quick_reply', { display_text: '🎵 Musik', id: 'menu:musik' })
        ]
      }
    }
  }
  const msg = generateWAMessageFromContent(jid, prepareInteractiveMessageForMd(karte), { userJid: sock.user!.id })
  await sock.relayMessage(jid, msg.message!, { messageId: msg.key?.id ?? undefined })
}
```

> Für eine GIF-/Video-Karte mit direkten Auswahlknöpfen `quick_reply` verwenden (Hinweis aus `2.2.32`). Ein rohes
> Karussell (`interactiveMessage.carouselMessage`) wird **nicht** in diese Hülle gesteckt (`2.2.33`).

### ⚡ Quick-Replies

Antwort mit einem Tipp — die `id` kommt in der Antwort zurück (siehe [Auswertung](#-auswertung-der-antworten)).

```js
// JavaScript
await sock.sendMessage(jid, {
  text: 'Hat dir das Lied gefallen? 🎶',
  footer: 'Radio Onimai',
  interactiveButtons: [
    knopf('quick_reply', { display_text: '💖 Ja!', id: 'umfrage:ja' }),
    knopf('quick_reply', { display_text: '🌧️ Eher nicht', id: 'umfrage:nein' })
  ]
})
```

```ts
// TypeScript
async function sendeSchnellantwort(sock: WASocket, jid: string): Promise<void> {
  await sock.sendMessage(jid, {
    text: 'Hat dir das Lied gefallen? 🎶',
    footer: 'Radio Onimai',
    interactiveButtons: [
      knopf('quick_reply', { display_text: '💖 Ja!', id: 'umfrage:ja' }),
      knopf('quick_reply', { display_text: '🌧️ Eher nicht', id: 'umfrage:nein' })
    ]
  })
}
```

### 📋 Copy-Buttons

```js
// JavaScript
await sock.sendMessage(jid, {
  text: 'Dein Einladungscode ist bereit ✨',
  interactiveButtons: [knopf('cta_copy', { display_text: '📋 Code kopieren', copy_code: 'SAKURA-2026' })]
})
```

```ts
// TypeScript
async function sendeCode(sock: WASocket, jid: string, code: string): Promise<void> {
  await sock.sendMessage(jid, {
    text: 'Dein Einladungscode ist bereit ✨',
    interactiveButtons: [knopf('cta_copy', { display_text: '📋 Code kopieren', copy_code: code })]
  })
}
```

### 🌐 URL-Buttons

```js
// JavaScript
await sock.sendMessage(jid, {
  text: 'Alles Neue rund um Onimai 🌸',
  interactiveButtons: [knopf('cta_url', { display_text: '🌐 onimai.eu öffnen', url: 'https://onimai.eu' })]
})
```

```ts
// TypeScript
async function sendeLink(sock: WASocket, jid: string): Promise<void> {
  await sock.sendMessage(jid, {
    text: 'Alles Neue rund um Onimai 🌸',
    interactiveButtons: [knopf('cta_url', { display_text: '🌐 onimai.eu öffnen', url: 'https://onimai.eu' })]
  })
}
```

### 📜 Interaktive Listen

**Native Flow `single_select`** — eine Auswahlliste mit Abschnitten. Die `id` der gewählten Zeile kommt in der Antwort zurück.

```js
// JavaScript
await sock.sendMessage(jid, {
  text: 'Wähle eine Kategorie 🌷',
  footer: 'Onimai',
  interactiveButtons: [
    knopf('single_select', {
      title: '📂 Kategorien',
      sections: [
        { title: 'Spaß', rows: [
          { header: '🎮', title: 'Spiele', description: 'Minispiele', id: 'kat:spiele' },
          { header: '🎵', title: 'Musik', description: 'Radio & Lieder', id: 'kat:musik' }
        ] },
        { title: 'Hilfe', rows: [{ title: 'Support', id: 'kat:support' }] }
      ]
    })
  ]
})
```

```ts
// TypeScript
async function sendeListe(sock: WASocket, jid: string): Promise<void> {
  await sock.sendMessage(jid, {
    text: 'Wähle eine Kategorie 🌷',
    footer: 'Onimai',
    interactiveButtons: [
      knopf('single_select', {
        title: '📂 Kategorien',
        sections: [
          { title: 'Spaß', rows: [
            { header: '🎮', title: 'Spiele', description: 'Minispiele', id: 'kat:spiele' },
            { header: '🎵', title: 'Musik', description: 'Radio & Lieder', id: 'kat:musik' }
          ] },
          { title: 'Hilfe', rows: [{ title: 'Support', id: 'kat:support' }] }
        ]
      })
    ]
  })
}
```

**Klassische Liste (`listMessage`)** — über `sections` + `buttonText`; die Auswahl kommt als
`listResponseMessage.singleSelectReply.selectedRowId` zurück. Ob ein Client diese ältere Form noch anzeigt, ist nicht geprüft.

```js
await sock.sendMessage(jid, {
  text: 'Bitte wählen',
  title: 'Menü',
  buttonText: 'Öffnen',
  footer: 'Onimai',
  sections: [{ title: 'Bereich', rows: [{ title: 'Eins', rowId: 'eins', description: 'die erste Wahl' }] }]
})
```

### 🎠 Carousel mit Bildern / Karten

Mehrere wischbare Karten, jede mit **eigenem Bild** (oder `video`), Titel, Text, Fußzeile und eigenen Knöpfen. Die Bilder
werden beim Senden normal verschlüsselt und hochgeladen. Das rohe Karussell wird ohne MD-Hülle gesendet (`2.2.33`).

```js
// JavaScript
const fs = require('fs')

await sock.sendMessage(jid, {
  text: '✨ Unsere Highlights',
  footer: 'Neelegirly Ultra',
  cards: [
    {
      image: fs.readFileSync('./karte-radio.jpg'),     // Buffer, { url } (Datei oder https) oder { stream }
      title: '📻 Radio Onimai',
      body: 'Rund um die Uhr Musik',
      footer: 'Live',
      buttons: [
        knopf('quick_reply', { display_text: '💗 Einschalten', id: 'karte:radio' }),
        knopf('cta_url', { display_text: '🔗 Mehr', url: 'https://onimai.eu' })
      ]
    },
    {
      image: { url: './karte-studio.jpg' },
      title: '🎨 Studio',
      body: 'Eigene Lieder erstellen',
      footer: 'Neu',
      buttons: [knopf('quick_reply', { display_text: '💗 Öffnen', id: 'karte:studio' })]
    }
  ]
})
```

```ts
// TypeScript — Karten-Knöpfe sind im Typ `Carousel` die Protobuf-Klasse, daher mit .create()
import { readFileSync } from 'fs'

const kartenKnopf = (name: string, params: Record<string, unknown>) =>
  proto.Message.InteractiveMessage.NativeFlowMessage.NativeFlowButton.create({
    name, buttonParamsJson: JSON.stringify(params)
  })

async function sendeKarussell(sock: WASocket, jid: string): Promise<void> {
  await sock.sendMessage(jid, {
    text: '✨ Unsere Highlights',
    footer: 'Neelegirly Ultra',
    cards: [
      {
        image: readFileSync('./karte-radio.jpg'),
        title: '📻 Radio Onimai',
        body: 'Rund um die Uhr Musik',
        footer: 'Live',
        buttons: [
          kartenKnopf('quick_reply', { display_text: '💗 Einschalten', id: 'karte:radio' }),
          kartenKnopf('cta_url', { display_text: '🔗 Mehr', url: 'https://onimai.eu' })
        ]
      },
      {
        image: { url: './karte-studio.jpg' },
        title: '🎨 Studio',
        body: 'Eigene Lieder erstellen',
        footer: 'Neu',
        buttons: [kartenKnopf('quick_reply', { display_text: '💗 Öffnen', id: 'karte:studio' })]
      }
    ]
  })
}
```

> [!NOTE]
> `InteractiveMessage.CarouselMessage.CarouselCardType` hat seit dem Schema aus `2.4.0` neue Bedeutungen
> (`UNKNOWN = 0`, `HSCROLL_CARDS = 1`, `ALBUM_IMAGE = 2`). `lib/` setzt das Feld nicht.

### 📥 Auswertung der Antworten

Antworten kommen als normale Nachricht über das Ereignis **`messages.upsert`**. Je nach Knopf-Typ steckt die Wahl in einem
anderen Feld:

| Antwort auf | Feld in `msg.message` |
|---|---|
| Native Flow (`quick_reply`, `single_select`, …) | `interactiveResponseMessage.nativeFlowResponseMessage` → `name`, `paramsJson` (JSON-String) |
| klassische Liste (`sections`) | `listResponseMessage.singleSelectReply.selectedRowId` |
| klassische Knöpfe (`buttons`) | `buttonsResponseMessage.selectedButtonId` |
| Vorlagen-Knöpfe (`templateButtons`) | `templateButtonReplyMessage.selectedId` |

`paramsJson` reicht die Bibliothek unverändert durch; den Inhalt schreibt der WhatsApp-Client. Deshalb defensiv lesen
und mehrere übliche Schlüssel probieren:

```js
// JavaScript
function auswahlLesen(message) {
  const m = normalizeMessageContent(message) // packt viewOnce-/ephemeral-Hüllen aus
  if (!m) return undefined
  const nf = m.interactiveResponseMessage?.nativeFlowResponseMessage
  if (nf?.paramsJson) {
    try {
      const p = JSON.parse(nf.paramsJson)
      return p.id ?? p.selectedId ?? p.rowId
    } catch { return undefined }
  }
  return m.listResponseMessage?.singleSelectReply?.selectedRowId
    ?? m.buttonsResponseMessage?.selectedButtonId
    ?? m.templateButtonReplyMessage?.selectedId
}

sock.ev.on('messages.upsert', ({ messages, type }) => {
  if (type !== 'notify') return
  for (const msg of messages) {
    if (msg.key.fromMe) continue
    const auswahl = auswahlLesen(msg.message)
    if (auswahl) console.log('🌸 Gewählt:', auswahl, 'von', msg.key.remoteJid)
  }
})
```

```ts
// TypeScript
function auswahlLesen(message: proto.IMessage | null | undefined): string | undefined {
  const m = normalizeMessageContent(message)
  if (!m) return undefined
  const nf = m.interactiveResponseMessage?.nativeFlowResponseMessage
  if (nf?.paramsJson) {
    try {
      const p = JSON.parse(nf.paramsJson) as { id?: string, selectedId?: string, rowId?: string }
      return p.id ?? p.selectedId ?? p.rowId
    } catch { return undefined }
  }
  return m.listResponseMessage?.singleSelectReply?.selectedRowId
    ?? m.buttonsResponseMessage?.selectedButtonId
    ?? m.templateButtonReplyMessage?.selectedId
    ?? undefined
}

function hoereAufAntworten(sock: WASocket): void {
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
      if (msg.key?.fromMe) continue
      const auswahl = auswahlLesen(msg.message)
      if (auswahl) console.log('🌸 Gewählt:', auswahl, 'von', msg.key?.remoteJid)
    }
  })
}
```

> Zum Lesen **empfangener** interaktiver Nachrichten (z. B. für Logs) liefert `extractMessageContent(msg.message)` den
> Haupttext einer `interactiveMessage` (`body.text`) bzw. das Header-Medium als einfache Nachricht.

### 🧭 Menü-Navigation

Ein Menübaum über `quick_reply`-IDs: Jede Wahl schickt das nächste Menü, „Zurück“ führt eine Ebene hoch.

```js
// JavaScript
const MENUES = {
  'menu:start':  { text: '🌸 Hauptmenü', knoepfe: [['🎮 Spiele', 'menu:spiele'], ['🎵 Musik', 'menu:musik']] },
  'menu:spiele': { text: '🎮 Spiele',    knoepfe: [['🎲 Würfeln', 'aktion:wuerfeln'], ['⬅️ Zurück', 'menu:start']] },
  'menu:musik':  { text: '🎵 Musik',     knoepfe: [['📻 Radio', 'aktion:radio'], ['⬅️ Zurück', 'menu:start']] }
}

async function zeigeMenue(sock, jid, id) {
  const menue = MENUES[id] ?? MENUES['menu:start']
  await sock.sendMessage(jid, {
    text: menue.text,
    footer: 'Onimai',
    interactiveButtons: menue.knoepfe.map(([text, ziel]) => knopf('quick_reply', { display_text: text, id: ziel }))
  })
}

sock.ev.on('messages.upsert', async ({ messages, type }) => {
  if (type !== 'notify') return
  for (const msg of messages) {
    if (msg.key.fromMe || !msg.key.remoteJid) continue
    const auswahl = auswahlLesen(msg.message)                 // aus „Auswertung der Antworten“
    if (auswahl?.startsWith('menu:')) await zeigeMenue(sock, msg.key.remoteJid, auswahl)
    else if (auswahl === 'aktion:wuerfeln') {
      await sock.sendMessage(msg.key.remoteJid, { text: `🎲 ${1 + Math.floor(Math.random() * 6)}` })
    }
  }
})
```

```ts
// TypeScript
type Menue = { text: string, knoepfe: Array<[text: string, ziel: string]> }

const MENUES: Record<string, Menue> = {
  'menu:start':  { text: '🌸 Hauptmenü', knoepfe: [['🎮 Spiele', 'menu:spiele'], ['🎵 Musik', 'menu:musik']] },
  'menu:spiele': { text: '🎮 Spiele',    knoepfe: [['🎲 Würfeln', 'aktion:wuerfeln'], ['⬅️ Zurück', 'menu:start']] },
  'menu:musik':  { text: '🎵 Musik',     knoepfe: [['📻 Radio', 'aktion:radio'], ['⬅️ Zurück', 'menu:start']] }
}

async function zeigeMenue(sock: WASocket, jid: string, id: string): Promise<void> {
  const menue = MENUES[id] ?? MENUES['menu:start']
  await sock.sendMessage(jid, {
    text: menue.text,
    footer: 'Onimai',
    interactiveButtons: menue.knoepfe.map(([text, ziel]) => knopf('quick_reply', { display_text: text, id: ziel }))
  })
}

function starteMenue(sock: WASocket): void {
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
      const chat = msg.key?.remoteJid
      if (msg.key?.fromMe || !chat) continue
      const auswahl = auswahlLesen(msg.message)
      if (auswahl?.startsWith('menu:')) await zeigeMenue(sock, chat, auswahl)
    }
  })
}
```

### 🧷 Weitere Formen im Code

Für Spezialfälle versteht `sendMessage` außerdem `buttons` (klassisches `buttonsMessage`), `templateButtons`
(`templateMessage.hydratedTemplate`), `shop`, `collection` und `productList`. Diese älteren bzw. geschäftlichen Formen
sind im Code vorhanden, aber nicht Teil der Paket-Tests und nicht auf Geräten geprüft.

---

## 📡 Messaging Next Generation (seit `2.7.0`)

Alles hier ist gegen eine lokale WhatsApp-Attrappe getestet, **nicht** gegen ein echtes Konto. Was nur WhatsApp selbst
beantworten kann (Passkey-Ablauf, Grenzen für Buttons am verknüpften Gerät), ist **ungeprüft**.

```js
// Kopplung: nur dieses Konto darf sich verknüpfen; Passkey-Wunsch wird gemeldet
const sock = makeWASocket({ auth: state, expectedPhoneNumber: '15550100009' }) // Beispielnummer aus dem fiktiven 555-01xx-Bereich
sock.ev.on('connection.update', ({ passkeyRequired }) => {
    if (passkeyRequired) console.log('WhatsApp verlangt einen Passkey – bitte am Handy bestätigen')
})

// Communities
await sock.communityLinkGroup(['1203…@g.us'], '1203…@g.us')
const { linkedGroups } = await sock.communityFetchLinkedGroups('1203…@g.us')
await sock.communityDeactivate('1203…@g.us', { confirm: true }) // ohne confirm passiert nichts

// Kanäle: zurückblättern und als gesehen zählen
const posts = await sock.newsletterFetchMessages('jid', '1203…@newsletter', 20, { before: 120 })
await sock.newsletterMarkViewed('1203…@newsletter', posts.map(p => p.server_id)) // → gemeldete IDs

// Kanal-Fehler: Vorgabe 'compat' wirft genau wie 2.6.0 (Onimai V5 braucht das); 'strict' liefert klare Fehler
const strict = makeWASocket({ auth: state, newsletterErrors: 'strict' })
const meta = await sock.newsletterMetadata('jid', '1203…@newsletter', undefined, { strict: true }) // auch je Aufruf

// Buttons/Listen vor dem Senden prüfen
const check = checkInteractiveContent(content, { target: 'linked' }) // { kind, errors, warnings }
await sock.sendMessage(jid, content, { validateInteractive: 'strict' }) // bricht bei Formfehlern ab

// Medien: Prüfsumme wird bei vollständigen Downloads geprüft
const stream = await downloadContentFromMessage(msg.message.imageMessage, 'image') // fileSha256/fileEncSha256 aus der Nachricht
```

`makeInMemoryStore` legt empfangene Einmalansichten nur als Hülle ohne Inhalt ab und entfernt abgelaufene selbstlöschende
Nachrichten. `expectedPhoneNumber` beendet bei einem fremden Konto mit **400** (`data.reason: 'expected-phone-number'`),
nicht mit 403, damit Multi-Session-Wrapper das nicht als Sperre der Nummer lesen. Herkunft: Ideen aus whalibmob (nur
gelesen, nie ausgeführt, kein Code; zwei zu eng angelehnte Stellen wurden vor jeder Veröffentlichung neu geschrieben,
deren Registrierung, Attestierung und Push wurden nicht übernommen), Community-Knoten nach WhiskeySockets 7.2.x (MIT),
siehe `THIRD_PARTY_NOTICES.md`.

## 🔌 Neu in 2.8 (Vorabstand `2.8.0-next.0`)

Gegen die lokale WhatsApp-Attrappe getestet, **nicht** gegen ein echtes Konto. Sitzungsordner und alle bisherigen Exporte
bleiben unverändert; `useMultiFileAuthState` bleibt Standard, SQLite ist Opt-in. Teile aus WhiskeySockets 7.2.3/7.2.4 (MIT)
sind von Hand übernommen (Keep-alive #3146, Quittungen #3143/#3140, Platzhalter-Schranken #3142/#3127, Retry-Grund #3113,
SQLite #3179), Details in `CHANGELOG.md`.

### Trennungsgründe

`statusCode` und `error.data` bleiben wie bisher. Neu ist `lastDisconnect.info` (auch als `classifyDisconnect(error)`):

```js
sock.ev.on('connection.update', ({ connection, lastDisconnect, sendRestriction, pairingCodeRefresh }) => {
    if (connection === 'close') {
        const info = lastDisconnect.info // { statusCode, name, action, permanent, reconnect, verified, until?, banReason? }
        if (info.permanent) melden('Nummer gesperrt/abgemeldet – nicht neu verbinden', info.name)      // 401, 403 locked, 406 banned, 411
        else if (info.action === 'wait') späterVerbinden(info.until)                                    // 402 (Grund in info.banReason), 429
        else if (info.action === 'update') waVersionErneuern()                                          // 405, 409 – keine Schleife
        else if (info.reconnect) neuVerbinden({ sofort: info.action === 'restart' })                    // 515 sofort, 408/428/500/503 mit Wartezeit
        // 440 (anderswo verbunden): stop. Die Bibliothek verbindet, koppelt und löscht selbst nie etwas.
    }
    if (sendRestriction) bremsen(sendRestriction.code, sendRestriction.hint) // 463/475: nicht wiederholen, nicht neu koppeln
    if (pairingCodeRefresh) knopfZeigen('Neuen Code anfordern')               // falscher Code am Handy; neuer Code nur auf Klick
})
```

| Code | `name` | `action` | Hinweis |
|---|---|---|---|
| 401 | loggedOut | stop | dauerhaft |
| 402 | tempBanned | wait | `until`, `expireSeconds`, `banReason` (101–104, 106, sonst „unbekannt“); Format von `expire` ungeprüft |
| 403 | locked / forbidden | stop | dauerhaft; `locked`, wenn aus `<failure>` |
| 405 / 409 | clientOutdated / badUserAgent | update | WA-Version bzw. Kennung erneuern |
| 406 / 411 | banned / multideviceMismatch | stop | dauerhaft |
| 408, 428, 500, 503 | … | reconnect | mit wachsender Wartezeit |
| 413, 414, 501 | catExpired, catInvalid, experimental | reconnect | **ungeprüft** (`verified: false`) |
| 415, 418 | notFound, clientUnknown | stop | **ungeprüft** |
| 429 | rateLimited | wait | |
| 440 | connectionReplaced | stop | ein Schloss pro Nummer |
| 515 | restartRequired | restart | sofort |

`DisconnectReason` hat zusätzlich `tempBanned`, `locked`, `clientOutdated`, `banned`, `badUserAgent`.

### Pairing-Code-Bremse

Lehnt WhatsApp einen Code mit 429/`rate-overlimit` ab, gilt mindestens **40 Minuten** Pause (`creds.pairingCodeBlockedUntil`,
übersteht einen Neustart, sobald `creds.update` gespeichert wird). Bis dahin wirft `requestPairingCode` ohne Netz:

```js
try { await sock.requestPairingCode(nummer) }
catch (e) {
    if (e.data?.reason === 'pairing-code-cooldown') warteBis(e.data.until) // Boom 429, data.retryAfterMs
}
const sock2 = makeWASocket({ auth: state, pairingCodeCooldownMs: 2 * 60 * 60 * 1000 }) // nur verlängern möglich
```

### SQLite-Speicher (Node 22.13+, Opt-in)

```js
const { useMultiFileAuthState, useSqliteAuthState, migrateAuthState } = require('@neelegirly/baileys')
// einmalig, bei GESTOPPTEM Socket und mit Sicherung; der alte Ordner bleibt liegen
const alt = await useMultiFileAuthState('./sitzung')
const neu = await useSqliteAuthState({ dbPath: './sitzung.db', lock: true }) // 0600, ein Prozess pro Nummer
const r = await migrateAuthState({ from: alt.state, to: neu.state, saveCreds: neu.saveCreds })
if (!r.verified) console.warn(r.warnings) // nur Art:Kennung, nie Schlüssel
// danach
const sock = makeWASocket({ auth: neu.state })
sock.ev.on('creds.update', neu.saveCreds)
```

Unter Node 20 wirft `useSqliteAuthState` einen klaren Fehler (`SQLITE_UNAVAILABLE`); dort bleibt der Ordner. Kaputte
Zugangsdaten in der Datei werfen `AuthFileCorruptError` wie beim Ordner. Rückweg SQLite → Ordner geht genauso.

### Gruppendaten zwischenspeichern

```js
const groupCache = makeGroupMetadataCache({ ttlMs: 5 * 60_000, max: 1000 })
const sock = makeWASocket({ auth: state, cachedGroupMetadata: groupCache.cachedGroupMetadata })
groupCache.bind(sock) // verwirft bei jedem Teilnehmerereignis, fragt gleichzeitige Abrufe nur einmal ab
```

## 🎵 Sound-Sticker (seit `2.4.0`)

Ein Sound-Sticker ist **eine** Nachricht: ein Sticker (WebP) mit eingebettetem Ton (Ogg/Opus). Im Schema heißt das
`audioStickerMessage` (Feld 134) mit `stickerMessage.audioMessage` (Feld 26).

**Senden** — `sticker` und `audio` zusammen angeben:

```js
const fs = require('fs')

await sock.sendMessage(jid, {
  sticker: fs.readFileSync('./sticker.webp'), // WebP, am besten 512 × 512
  audio: fs.readFileSync('./ton.ogg'),        // muss Ogg/Opus sein
  emojis: '🔊'                                 // optional; seconds und waveform werden sonst aus der Datei bestimmt
})
```

- Der Ton geht immer als `audio/ogg; codecs=opus` mit `ptt: false` raus (mit nur `audio/ogg` bleibt der Sticker laut
  echten Proben aus Upstream-Issue #2932 stumm). Anderes als Ogg/Opus wird mit Fehler 400 abgelehnt.
- Die Wellenform (64 Werte) braucht das optionale Paket `audio-decode`; ohne es wird ohne Wellenform gesendet.
- Über etwa 1 000 000 Byte Ton gibt es eine Warnung (Grenze unbestätigt).
- Sticker-**Pakete** mit Ton gehen über WhatsApp Web nicht; die Bibliothek sendet einzelne Sound-Sticker.
- Verhaltensänderung seit `2.4.0`: `{ sticker, audio }` sendet einen Sound-Sticker statt still nur den Sticker.

**Empfangen** — `normalizeMessageContent` packt die Hülle aus; danach ist ein Sound-Sticker ein `stickerMessage`. Den Ton
liefert `extractStickerAudio`:

```js
const { extractStickerAudio, downloadContentFromMessage, downloadMediaMessage } = require('@neelegirly/baileys')

sock.ev.on('messages.upsert', async ({ messages }) => {
  for (const msg of messages) {
    const teile = extractStickerAudio(msg)                        // ohne Download
    if (!teile?.isAudioSticker) continue
    const bild = await downloadMediaMessage(msg, 'buffer', {})    // Sticker-Bild wie bei jedem Sticker
    const ton = []
    for await (const chunk of await downloadContentFromMessage(teile.audio, 'audio')) ton.push(chunk)
    console.log('Sound-Sticker', teile.audio.seconds, 's ·', Buffer.concat(ton).length, 'Byte Ton ·', bild.length, 'Byte Bild')
  }
})
```

Ob ein echter Sound-Sticker auf jedem Gerät mit Ton erscheint, ist **noch nicht belegt**: Die Abnahme-Anleitung
[`docs/onimai-abnahme-sound-sticker.md`](https://github.com/neelegirly/baileys/blob/main/docs/onimai-abnahme-sound-sticker.md)
(nur im Repository) enthält die Ergebnistabelle für iPhone, Android, Web und Desktop — sie ist noch leer.

---

## 🛰️ Onimai-Versionswächter & ProtoUpdater

WhatsApp nimmt nur aktuelle Web-Client-Versionen an; ältere werden mit **405** abgewiesen. Seit `2.3.2` fragt
`fetchLatestBaileysVersion()` **WhatsApp Web selbst** (`sw.js`) und den Upstream-Pin gleichzeitig, nimmt die höchste
plausible Version und nie eine ältere als die mitgelieferte. Ohne Netz bleibt die mitgelieferte Version (`isLatest: false`).

```js
const { version, isLatest, quelle } = await fetchLatestBaileysVersion({ timeout: 10_000 })
// quelle: 'whatsapp-web' | 'upstream-pin' | 'eingebaut' — timeout ist eine Gesamtfrist für beide Abrufe
```

**Onimai ProtoUpdater** (nur im Repository, nicht im npm-Paket): Der Workflow `onimai-protoupdater.yml` prüft täglich die
WhatsApp-Web-Version und das Schema und öffnet bei einer neuen Version einen Pull Request. Nichts wird zur Laufzeit
ausgetauscht; veröffentlicht wird nur über `release.yml` per Tag.

```bash
node scripts/onimai-proto-extract.cjs version
node scripts/onimai-proto-extract.cjs extract --out /tmp/WAProto.proto --vergleich WAProto/WAProto.proto --bericht /tmp/bericht.md
node scripts/onimai-proto-generate.cjs            # WAProto/index.js + index.d.ts neu (protobufjs-cli 1.1.3)
node scripts/onimai-proto-generate.cjs kompat     # nur den Kompatibilitätsblock erneuern
```

---

## 💖 Message-ID-Anpassung (NEELE)

Dieser Fork erzeugt Message-IDs im **iOS-Stil mit eingebetteter `NEELE`-Signatur** (20 Zeichen). `generateMessageID` und
`generateMessageIDV2` werden **nie** durch die Upstream-Variante ersetzt.

```js
const { generateMessageID } = require('@neelegirly/baileys')
generateMessageID() // → z. B. "3AC18D8ANEELE3B14420"
```

---

## 🧭 Kompatibilität

### Node.js

| | Wert | Quelle |
|---|---|---|
| Mindestversion (`engines`) | `node >= 20.3.0` | `package.json` |
| In CI geprüft | Node **22** und **24** | `.github/workflows/release.yml` (Job „Prüfen“) |

### Paket-Kombinationen

| `@neelegirly/baileys` | `@neelegirly/libsignal` | `@neelegirly/wa-api` | Beleg |
|---|---|---|---|
| **`2.7.0`** (Kandidat) | **`1.1.0`** | – (1.11.0 pinnt 2.6.0) | `CHANGELOG.md` v2.7.0 |
| `2.6.0` | `1.0.39` | `1.11.0` | `CHANGELOG.md` v2.6.0 |
| `2.5.1` | `1.0.37` | `1.10.1` | `CHANGELOG.md` v2.5.1 |
| `2.5.0` | `1.0.37` | `1.10.0` | `CHANGELOG.md` v2.5.0 |
| `2.3.1` – `2.4.2` | `1.0.35` | – | `CHANGELOG.md` v2.3.1 |
| `2.3.0` | `1.0.34` | – | `CHANGELOG.md` v2.3.0 |
| `2.2.31` | `1.0.33` | `1.8.14` | Release Notes 2.2.31 |
| `2.2.30` | `1.0.33` | `1.8.13` | Release Notes 2.2.30 |

### Geräte und Clients

Für diese Version gab es **keine Gerätetests**. Die Paket-Tests prüfen Aufbau, Kodierung und Verschlüsselung — nicht die
Anzeige in einer WhatsApp-App. Ein Eintrag steht nur dann auf etwas anderem als *Not Tested*, wenn es einen schriftlichen
Beleg im Repository gibt.

| Funktion | Android | iOS | WhatsApp Web | Desktop | Quelle |
|---|---|---|---|---|---|
| Native-Flow-Knöpfe (`quick_reply`, `cta_url`, `cta_copy`) | Not Tested | Not Tested | Not Tested | Not Tested | CHANGELOG v2.2.32 / v2.2.33: Darstellung am Client prüfen |
| `single_select`-Liste | Not Tested | Not Tested | Not Tested | Not Tested | CHANGELOG v2.2.32: „keine Zusage, dass iOS Native-Flow-`single_select` … unterstützt“ |
| Karussell (`cards`) | Not Tested | Not Tested | Not Tested | Not Tested | CHANGELOG v2.2.33: Transporttest ist keine Gerätebestätigung |
| Klassische Liste (`sections`) | Not Tested | Not Tested | Not Tested | Not Tested | kein Beleg |
| Sound-Sticker senden/empfangen | Not Tested | Not Tested | Not Tested | Not Tested | `docs/onimai-abnahme-sound-sticker.md`: Ergebnistabelle leer |
| Sound-Sticker-**Pakete** senden | Unsupported | Unsupported | Unsupported | Unsupported | `docs/onimai-abnahme-sound-sticker.md`: die Bibliothek sendet nur einzelne Sound-Sticker (Upstream-Issue #2932) |

Belegt ist für `2.5.0` nur der **Server-Handshake** mit der neuen Zertifikatsprüfung: echter Handshake gegen WhatsApp, der
QR wird angeboten; mit falscher Wurzel bricht er mit 400 ab (`CHANGELOG.md` v2.5.0). Das ist kein App- oder Gerätetest.

---

## 🔒 Sicherheit

`2.5.0` behebt die folgenden Upstream-Advisories in unserem Code. **Bitte aktualisieren.**

| Advisory | Schwere | Thema | Stand in `2.5.0` |
|---|---|---|---|
| [GHSA-qvv5-jq5g-4cgg](https://github.com/advisories/GHSA-qvv5-jq5g-4cgg) | kritisch | Gefälschte Nachrichten (`messages.upsert`), App-State-Schlüssel und Verläufe von fremden Absendern über Protokoll-Nachrichten | behoben (Upstream 7.0.0-rc12) |
| [GHSA-xq6x-f65q-gm4j](https://github.com/advisories/GHSA-xq6x-f65q-gm4j) | hoch | Server-Zertifikatskette im Noise-Handshake ungeprüft; `Curve.verify` lieferte `true` bei falscher Signatur | behoben |
| [GHSA-mpch-h3qj-2v56](https://github.com/advisories/GHSA-mpch-h3qj-2v56) | hoch | Prozessabsturz durch werfende Listener, abgebrochene Downloads, Präsenz ohne Kind | behoben |
| [GHSA-j837-5w38-8ccf](https://github.com/advisories/GHSA-j837-5w38-8ccf) | mittel | Medien-Download von fremden Hosts, fehlende MAC-Prüfung | behoben |
| [GHSA-cwvh-p3gm-x27q](https://github.com/advisories/GHSA-cwvh-p3gm-x27q) | mittel | SSRF über die Link-Vorschau | behoben |
| [GHSA-6v5f-rv4q-qmqr](https://github.com/advisories/GHSA-6v5f-rv4q-qmqr) | niedrig | Pfade außerhalb des Auth-Ordners | behoben |
| [GHSA-mchp-4q3r-rw7m](https://github.com/advisories/GHSA-mchp-4q3r-rw7m) | — | Retry-Receipts | **kein Code-Fix in dieser Version** — siehe unten |

Dazu hängt `2.5.0` an `@neelegirly/libsignal` **1.0.37**: strengere MAC-Länge, keine Sitzungsschlüssel in Logs.

### ⚠️ `getMessage` selbst filtern (GHSA-mchp-4q3r-rw7m)

Der interne Cache für Retry-Antworten enthielt hier schon immer nur **eigene gesendete** Nachrichten. Wer aber
`getMessage` setzt und darin auch **empfangene** Nachrichten liefert, muss selbst auf eigene Nachrichten (`key.fromMe`)
filtern:

```js
const sock = makeWASocket({
  auth: state,
  getMessage: async (key) => {
    const gespeichert = await meinSpeicher.lade(key.remoteJid, key.id) // eigene Ablage, liefert eine WAMessage
    if (!gespeichert?.key?.fromMe) return undefined                    // nur EIGENE Nachrichten erneut ausliefern
    return gespeichert.message ?? undefined
  }
})
```

### 🔧 Neue Hilfsfunktionen

| Export | Wofür |
|---|---|
| `verifyNoiseCertificateChain(certChain, serverStaticKey, root?)` | prüft die Zertifikatskette des Handshakes (wirft bei Fehler) |
| `isWhatsAppMediaHost(host)` | `true` nur für WhatsApp-Medien-Hosts |
| `assertPublicHttpUrl(url)` | wirft, wenn eine http(s)-Adresse nicht nur auf öffentliche Adressen auflöst |

> [!CAUTION]
> **`noiseCertificateRoot` nur für Tests und Spezialfälle.** Die Socket-Option
> `noiseCertificateRoot?: { publicKey: Uint8Array, serial?: number }` ersetzt die feste WhatsApp-Wurzel der
> Zertifikatsprüfung (z. B. für einen lokalen Test-Server). Im normalen Betrieb **nicht setzen** — weglassen oder `null`
> heißt: feste WhatsApp-Wurzel.

---

## 🔁 Migration von `2.4.x` auf `2.5.0`

Bestehende Sitzungen und Auth-Ordner bleiben unverändert, die Exporte behalten ihre Namen. Geändert hat sich, **was als
gültig gilt**:

| Bereich | Bisher | Ab `2.5.0` |
|---|---|---|
| Handshake | nur Seriennummer des Zwischenzertifikats geprüft | ganze Kette mit Signaturen; falsche Wurzel → Abbruch mit 400 |
| `Curve.verify` | `true` bei falscher, wohlgeformter Signatur | `false` |
| Stanza-Listener wirft | konnte Verbindung/Prozess beenden | wird geloggt; ein synchron werfender Listener stoppt wie bei Node üblich nur die nach ihm registrierten Listener desselben Ereignisses |
| Medien `directPath` | beliebig | muss mit genau einem `/` beginnen, sonst 400 (leerer `directPath` liefert wie bisher nur den Host) |
| Medien `url` aus der Nachricht | jede Adresse | nur `https://*.whatsapp.net` ohne Port/Zugangsdaten; eigener Host über Option `host` |
| Weiterleitungen beim Download | unbegrenzt | nur https, selber Host oder WhatsApp-Medien-Host, höchstens 5; `Authorization`/`Cookie`/`Proxy-Authorization` nie an fremde Ursprünge |
| Volle Medien-Downloads | ohne MAC-Prüfung | Fehler `Media MAC mismatch` bzw. `Media file is truncated or malformed`; Teil-Downloads (`startByte`/`endByte`, eigener `Range`-Header) ohne Prüfung |
| Abgelaufene Medien (404/410) | Neu-Anforderung beim Handy | unverändert |
| Link-Vorschau | `link-preview-js` holte selbst | Baileys holt Seite (max. 2 MiB), Weiterleitungen (max. 5) und Bild; private Ziele → einfach keine Vorschau, kein Fehler |
| Sender-Key-Gruppen-IDs | beliebige Zeichenkette | nur Gruppen-/Broadcast-JID |
| `useMultiFileAuthState` Dateinamen | `/` → `__`, `:` → `-` | zusätzlich `\` → `__` |

**Aus früheren Versionen (falls du von `2.3.x` kommst):**

- `2.4.0`: `{ sticker, audio }` sendet einen Sound-Sticker; `HistorySyncType` liegt unter `proto.Message.HistorySyncType`
  (alter Pfad bleibt als Alias); `pollCreationMessageV5` ist Feld 111 — `getPollCreationMessage(msg)` liest alle Versionen;
  `CarouselCardType` hat neue Bedeutungen (kein Alias).
- `2.3.0`: `audio-decode` und `cache-manager` sind optionale Peer-Abhängigkeiten.

**Von `@whiskeysockets/baileys`:**

```diff
- import makeWASocket from '@whiskeysockets/baileys'
+ import makeWASocket from '@neelegirly/baileys'
```

Der Fork weicht strukturell ab (eigener `Store`-Layer, `WASignalGroup`, NEELE-Message-IDs); Code für
Upstream `7.x` mit Rust-Kern ist hier nicht 1:1 übertragbar.

---

## 🧱 Architektur

```text
@neelegirly/libsignal        ← Signal-Protokoll-Krypto
        ↓
@neelegirly/baileys          ← dieser Fork · Socket, Events, Messaging
        ↓
@neelegirly/wa-api           ← Multi-Session-Wrapper (Lifecycle, QR, Update Notify)
        ↓
App (z. B. von PM2 verwaltet)
```

> **PM2-Regel:** `@neelegirly/wa-api` verwaltet Sitzungen intern. PM2 startet nur **die App**, nicht einen Prozess je Sitzung.

### 🔢 Zwei Versionsnummern

| Nummer | Beispiel | Bedeutung |
| --- | --- | --- |
| **Fork-Version** | `2.5.0` | npm-Version dieses Pakets — eigenes Schema, **nicht** die Upstream-Baileys-Version. |
| **WhatsApp-Web-Version** | `2.3000.…` | Client-Version im Handshake, zur Laufzeit über `fetchLatestBaileysVersion()` aktuell gehalten. |

### 🩷 QR Branding & Update-Status

Beim QR-Scan erscheinen Markenzeilen ober- und unterhalb des QR-Codes. Versionen werden aus `package.json` gelesen, der
Update-Status robust verarbeitet und optionaler Kontext aus `@neelegirly/wa-api` angezeigt. Der Boot-Banner zeigt die
aktive WhatsApp-Web-Version.

---

## 📝 Release Notes

Alle Details stehen im **[CHANGELOG.md](https://github.com/neelegirly/baileys/blob/main/CHANGELOG.md)** und unter
**[GitHub Releases](https://github.com/neelegirly/baileys/releases)**.

| Version | Highlights |
|---|---|
| **`2.8.0-next.0`** (Vorabstand, gegen echtes WhatsApp ungeprüft) | 🔌 Keep-alive, Quittungen und Platzhalter aus 7.2.3, Trennungsgründe (`lastDisconnect.info`), Pairing-Bremse und `refresh_code`, SQLite-Speicher und Umzug, Gruppen-Cache |
| **`2.7.0`** (Kandidat, gegen echtes WhatsApp ungeprüft) | 📡 Communities, Kanäle, Vorprüfung interaktiver Nachrichten, Kopplungsschutz, Medien-Prüfsummen, Einmalansicht in der Ablage, libsignal `1.1.0` |
| `2.6.0` | 🧭 LID-Zuordnung eigener Nachrichten, Versand trotz abgelehnter Geräte, Kopplung meldet Ablehnungen |
| `2.5.1` | 📮 Nachsenden wieder zuverlässig: Schlüssel für Nummer-Adressen über die LID, eigene Sitzung je Adresse |
| `2.5.0` | 🛡️ Sicherheitskorrekturen aus WhiskeySockets 7.0.2 + Stabilität aus 7.1.1, libsignal `1.0.37`, `noiseCertificateRoot` |
| `2.4.2` / `2.4.1` | 🖼️ nur Beschreibung (Bilder, Badges) — kein Code geändert |
| `2.4.0` | 🧬 WAProto `2.3000.1056665813`, 🎵 Sound-Sticker, 📊 Umfragen V5/V6, 👤 `fetchStatus` mit `state`, gehärteter Dekoder |
| `2.3.2` | 🛰️ Onimai-Versionswächter (WhatsApp Web + Upstream-Pin, Feld `quelle`), 🧬 Onimai ProtoUpdater |
| `2.3.1` | 🔐 libsignal `1.0.35`: Event-Loop wird beim Durchprobieren vieler Sitzungen freigegeben |
| `2.3.0` | 📦 schlanker (128 → 101 Pakete), sauberer Verbindungsabbau, `makeReconnectBackoff()`, 48 Tests |
| `2.2.33` | 🎠 rohes Karussell bleibt unverpackt |
| `2.2.32` | 💬 `prepareInteractiveMessageForMd` |
| `2.2.31` | 🔁 „Warte auf diese Nachricht“: Gerät beim Entschlüsseln erhalten, Retry repariert, Multi-Buttons ohne patch-package |
| `2.2.30` | 🔧 `fetchLatestWaWebVersion()` repariert, LICENSE mit Upstream-Copyright |

---

## 🔗 Links

- 📦 npm: [@neelegirly/baileys](https://www.npmjs.com/package/@neelegirly/baileys) ·
  [@neelegirly/libsignal](https://www.npmjs.com/package/@neelegirly/libsignal) ·
  [@neelegirly/wa-api](https://www.npmjs.com/package/@neelegirly/wa-api)
- 🐙 GitHub: [neelegirly/baileys](https://github.com/neelegirly/baileys) ·
  [Issues](https://github.com/neelegirly/baileys/issues) ·
  [Releases](https://github.com/neelegirly/baileys/releases)
- 🌸 Onimai: [https://onimai.eu](https://onimai.eu)

---

## ⚖️ Lizenz & Attribution

**MIT**, einzelne Teile **GPL-3.0** (`MIT AND GPL-3.0-only`) — siehe [LICENSE](https://github.com/neelegirly/baileys/blob/main/LICENSE) und [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

> Copyright (c) 2025 Rajeh Taher/WhiskeySockets  (Baileys, upstream)
> Copyright (c) 2025 Neele Girl                 (@neelegirly/baileys, fork)
>
> This project is a fork of Baileys (https://github.com/WhiskeySockets/Baileys)
> and contains substantial portions of that software. The upstream copyright
> notice above is retained as required by the MIT license.

Nicht alles im Paket ist MIT: Der Ordner `lib/Signal/WASignalGroup` stammt aus
[pokearaujo/libsignal-node](https://github.com/pokearaujo/libsignal-node) und steht unter **GPL-3.0**, ebenso die feste
Abhängigkeit `@neelegirly/libsignal`. Einzelheiten und Lizenztext: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Wer
dieses Paket oder ein Programm damit weitergibt, muss die GPL-3.0 beachten.

Danke an **[WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys)** (MIT) für die Grundlage. 🌸

Die Signal-Krypto kommt aus dem eigenen Paket [`@neelegirly/libsignal`](https://www.npmjs.com/package/@neelegirly/libsignal).
Dessen Grundlage ist libsignal-node — ursprünglich von Open Whisper Systems, weitergeführt von adiwajshing und
WhiskeySockets (Upstream-Lizenz GPL-3.0). Lizenz und Attribution stehen in jenem Paket.

---

<div align="center">

<img src="https://raw.githubusercontent.com/neelegirly/baileys/main/docs/bilder/neele-1.jpg" width="220" alt="Neele · @neelegirly/baileys" />

<sub>🌸 Entwickelt und gepflegt von **Neele** · Powered by **Onimai** · [onimai.eu](https://onimai.eu) 🌸</sub>

<sub>Fork von WhiskeySockets/Baileys · Nicht offiziell mit WhatsApp oder Meta verbunden</sub>

</div>
