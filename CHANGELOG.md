# Changelog

## v2.8.0-next.0 – 🔌 Stabilität aus Upstream 7.2.3/7.2.4, Trennungsgründe, Pairing-Bremse, SQLite-Speicher (Vorabstand, nicht veröffentlicht)

MINOR: Sitzungsordner und Sitzungsformat bleiben unverändert, `useMultiFileAuthState` bleibt Standard, alle bisherigen
Exporte bleiben (SQLite nur Opt-in). `statusCode` und `error.data` einer Trennung sind unverändert (wa-api 1.11 liest
401/403 und `data.expire`). Kein Rebase: Der Fork bleibt von Hand gepflegtes CommonJS (Stand Upstream 6.7.x, Sicherheit etwa
7.2.2); Teile aus WhiskeySockets/Baileys **7.2.3** (15.12.) und **7.2.4** (17.12.) sind gezielt von Hand übernommen, je mit
PR-Nummer (MIT, siehe `THIRD_PARTY_NOTICES.md`). Abweichungen vom Upstream stehen unter „**Anders:**“. Getestet gegen die
lokale WhatsApp-Attrappe (127.0.0.1), **nicht** mit einem echten Konto; was nur WhatsApp beantworten kann, ist **ungeprüft**.
`@neelegirly/libsignal` bleibt bei **1.1.0**. Keine neue Abhängigkeit.

### 🔌 Verbindung
- **Keep-alive beendet tote Verbindungen** (7.2.3, #3146): Der Ping hat eine eigene Frist (`keepAliveIntervalMs` + 5 s).
  Bleibt die Antwort aus oder scheitert der Versand, endet die Verbindung mit **408** (`connectionLost`) — bisher wurde das
  nur geloggt, und eine halbtote Verbindung blieb offen, solange andere Frames kamen. Auch eine Fehlerantwort zählt als
  Antwort. Ein Generationszähler verhindert, dass ein später Fehler eine neue Verbindung beendet. **Anders:** Es kann mehr
  408-Trennungen geben; der Neuverbinder behandelt sie wie bisher.
- **Strukturierte Trennungsgründe** (eigen): `lastDisconnect.info` in `connection.update` und neuer Export
  `classifyDisconnect(error)` mit `{ statusCode, name, action, permanent, reconnect, verified, until?, expireSeconds?,
  banReason?, serverMessage? }`. `action`: `restart` (515), `reconnect` (408, 428, 500, 503, 413/414/501), `wait` (402 bis
  `until`, 429), `stop` (401, 403, 406, 411, 440, 400, 415/418), `update` (405 Programm veraltet, 409 Kennung). 403 aus
  `<failure>` heißt `locked`, sonst `forbidden`. 402: Ablauf aus `expire` (relative Sekunden, Werte über 1e9 als Unix-Zeit),
  Grund 101–104/106, sonst „unbekannt“. Bedeutung nach der Logik von whatsmeow (kein Code). **Ungeprüft:** 413, 414, 415,
  418, 501 (`verified: false`) und das Format von `expire`. Die Bibliothek verbindet, koppelt und löscht selbst nie etwas.
- `DisconnectReason` **ergänzt**: `tempBanned` 402, `locked` 403, `clientOutdated` 405, `banned` 406, `badUserAgent` 409
  (`forbidden` 403 und alle bisherigen Werte bleiben).

### 📨 Empfang
- **Nachricht geht nicht verloren, wenn die Quittung scheitert** (7.2.3, #3143): Die entschlüsselte Nachricht kommt trotzdem
  in `messages.upsert`; ersatzweise ein einfaches ack, wenn die Verbindung noch offen ist. Auch ein gescheitertes ack oder
  `hist_sync` hält die Nachricht nicht mehr auf. Vorher war sie nach dem Neuverbinden nicht mehr zu entschlüsseln.
- **Absender-Quittung für eigene Nachrichten von anderen Geräten** (7.2.3, #3140): an das sendende Gerät, der Chat als
  `recipient` (ohne Gerät) — jetzt auch für LID-, `@hosted`- und `@hosted.lid`-Chats. Bisher fehlte dort `to`, was
  „Stream Errored (ack)“ auslösen kann. `sendReceipt(…, 'sender')` ohne Gerät bleibt bei der alten Form.
- **Platzhalter-Nachforderung mit Schranken** (7.2.2/7.2.3, #3142, #3127, #3113): Das Handy wird nicht gefragt bei
  `<unavailable>` `sender_drop` (eingeschränkte Chats), `hosted="true"`, `view_once`, `*_unavailable_fanout` und bei
  Nachrichten älter als 14 Tage. Der Platzhalter kommt trotzdem, Grund in `messageStubParameters[1]` (`sender_drop`,
  `hosted`, `view_once`, …, `too_old`). Kommt die echte Nachricht, wird die laufende Anfrage abgebrochen; beim Beenden des
  Sockets werden offene Anfragen abgebrochen und ihr Eintrag in einem übergebenen `placeholderResendCache` entfernt.
  Anfrageschlüssel ohne Gerät, ohne Autor bei eigenen Nachrichten. **Anders:** Upstream gibt bei den ausgeschlossenen
  Arten keinen Platzhalter aus; hier kommt er wie bisher (V5 sieht weiter jede Nachricht). Die 5 s Wartezeit vor der
  Anfrage bleiben (Upstream fragt im Hintergrund).
- **Korrektur:** Die Kennung der Nachforderung landet jetzt wirklich in `messageStubParameters[1]` (wurde vor `decrypt()`
  gesetzt und ging verloren).
- **Retry-Quittung mit Grund** (7.2.2, #3113): `error="1"` bei fehlender Sitzung bzw. fehlendem Sender-Key, `error="7"` bei
  Bad MAC, sonst kein Attribut; neue Exporte `retryReasonFromError`, `RETRY_REASON`. **Anders:** Der Sammelfehler
  „No matching sessions found for message“ von `@neelegirly/libsignal` bekommt keinen Grund. Ein zusätzliches 500-nack nach
  der Retry-Quittung gab es in diesem Fork nie.
- **Korrektur:** Scheitert die Anfrage ans Handy oder der Retry selbst, wird das geloggt; vorher eine unbehandelte
  Ablehnung (kann den Prozess beenden).
- **Senderschranke 463/475 als Ereignis** (eigen): Bei ack-Fehler 463 oder 475 einmal je Verbindung und Code
  `connection.update { sendRestriction: { code, at, hint } }`. 463 heißt „Kontobeschränkung ODER fehlendes
  Privatsphäre-Token (tctoken)“ (Einordnung wie Upstream 7.2.4), 475 ist **ungeprüft**. `messages.update` mit
  `['463', 'Your account has been restricted']` und `fetchAccountReachoutTimelock` bleiben wie bisher. Keine Wiederholung,
  kein Neukoppeln.

### 🔐 Kopplung
- **`refresh_code` wird gemeldet** (eigen, Logik nach whatsmeow #1405): Gibt jemand am Handy einen falschen Code ein, kommt
  einmal `connection.update { pairingCodeRefresh: { at } }` — nur bei laufender eigener Code-Anfrage, nicht verknüpfter
  Sitzung und passender Kennung (falls der Knoten eine trägt). Die wartende Kennung wird verworfen. **Kein** automatisch
  neuer Code: den fordert die Anwendung auf Klick mit `requestPairingCode` an. Code und Kennung stehen in keinem Log.
  **Ungeprüft**, ob WhatsApp hier eine Kennung mitschickt.
- **Bremse nach 429** (eigen, Baileys-Issue #2008): Lehnt WhatsApp `requestPairingCode` mit 429/`rate-overlimit` ab, setzt
  das Paket nach der bestehenden Rücknahme `creds.pairingCodeBlockedUntil` = jetzt + max(40 min, `pairingCodeCooldownMs`)
  und meldet `creds.update` (übersteht einen Neustart). Weitere Aufrufe vor Ablauf werfen **ohne Netz** Boom 429 mit
  `data: { reason: 'pairing-code-cooldown', until, retryAfterMs, retryAfter }` — wa-api erkennt das als Rate-Limit.
  Neue Socket-Option `pairingCodeCooldownMs` (kann die 40 min nur verlängern). Ältere Fassungen ignorieren das neue Feld.

### 🗄️ Speicher
- **`useSqliteAuthState({ dbPath, lock? })`** (7.2.4, #3179, nur der `node:sqlite`-Zweig): Schema `creds`/`signal_keys`
  wie Upstream, WAL, `busy_timeout` 5000, je `set()` eine Transaktion (`BEGIN IMMEDIATE`, Savepoint in einer offenen),
  `app-state-sync-key` wieder als WAProto, `list`/`listIds`, `close()`. **Nur Opt-in.** **Anders:** kein `better-sqlite3`
  (keine neue Abhängigkeit); `node:sqlite` wird erst beim Aufruf geladen (keine ExperimentalWarning für alle anderen), unter
  Node 20 kommt ein klarer Fehler (`code: 'SQLITE_UNAVAILABLE'`); eine kaputte oder unbrauchbare creds-Zeile wirft
  `AuthFileCorruptError` (ohne Inhalt in der Meldung) statt still neue Zugangsdaten anzulegen; Datei, `-wal` und `-shm`
  mit Rechten **0600**; optionales Besitzerschloss `lock: true` lehnt einen zweiten lebenden Prozess auf derselben Datei
  mit `AuthStoreLockedError` (`code: 'AUTH_STORE_LOCKED'`) ab (ein Schloss pro Nummer). `node:sqlite` ist in Node 22
  noch experimentell.
- **`migrateAuthState({ from, to, saveCreds? })`** (7.2.4): Ordner → SQLite und zurück. **Anders:** Typliste dieses Pakets
  (`AUTH_STATE_KEY_TYPES`: pre-key, session, sender-key, sender-key-memory, app-state-sync-key, app-state-sync-version,
  lid-mapping, **pn-mapping**, device-list, tctoken) statt der aus Upstream — dort fehlt pn-mapping, die LID-Zuordnung
  ginge verloren. Unbekannte Arten in der Quelle kommen als Warnung (`unknownTypes`), mitgenommen nur mit
  `includeUnknownTypes`. Die Quelle wird nie verändert; Abgleich der Kennungen beider Seiten (`verified`). Die Zugangsdaten
  des Ziels werden vollständig ersetzt und erst **nach** allen Schlüsseln gespeichert (`saveCreds`), ein abgebrochener
  Umzug sieht also nicht fertig aus; eine Wiederholung überspringt schon Kopiertes. Nur bei gestopptem Socket, mit
  Sicherung, den alten Ordner nicht löschen.
- `useMultiFileAuthState` kann jetzt `list`/`listIds`/`listStoredTypes` (Kennungen zurückübersetzt: sender-key `--` → `::`,
  app-state-sync-key `__` → `/`; sender-key ohne sender-key-memory; `.tmp` übersprungen). `makeCacheableSignalKeyStore` und
  `addTransactionCapability` reichen sie durch, nur wenn der Speicher sie hat. Typen: `SignalDataTypeMap` um lid-mapping,
  pn-mapping, device-list, tctoken ergänzt; `SignalKeyStore.list?`/`listIds?`/`listStoredTypes?`.

### 👥 Gruppen
- **`makeGroupMetadataCache({ ttlMs, max })`** (eigen, optional) liefert die Funktion für die schon vorhandene Socket-Option
  `cachedGroupMetadata`: LRU mit Ablaufzeit (lru-cache, schon Abhängigkeit), `bind(sock)` fragt bei Fehlschlag einmal und
  fasst gleichzeitige Abfragen zusammen; `groups.update` gleicht ab, **jedes** Teilnehmerereignis verwirft den Eintrag
  (sonst bekämen neue Mitglieder keinen Sender-Key). Bei Treffer geht kein groupMetadata-IQ hinaus.

### Nicht übernommen (bewusst)
Kein Rebase/Merge auf das ESM-TypeScript-Monorepo 7.2.4 (Neukopplung bzw. Datenumzug aller Nummern, Verlust der
V5-Verträglichkeit). Nicht: #3184 (Ablehnen von `buttonsMessage` — widerspricht den Multi-Buttons), `better-sqlite3`,
`ALL_TYPES` aus Upstream, automatisches Neukoppeln oder neuer Code (auch nicht nach `refresh_code`), Auto-Reconnect bei
401/403/406/429, Löschen der Sitzung bei 403/406, Passkey-Unterschrift, jede Registrierung oder Geräteprüfung. Für ein
eigenes Paket **2.9** vorgemerkt: tctoken beim 1:1-Versand samt 463-Wiederherstellung (`tc-token-utils.ts`), #3080 (Status
mit Chat-Schlüssel), Reaktionen in Kanälen (#3141/#3144). Später/prüfen: geplante Nachrichten, Sticker-Pakete,
Benutzernamen, #3128, #3154.

### Tests
Neu: `tests/keep-alive.test.cjs`, `tests/empfang-7-2-3.test.cjs`, `tests/trennungsgruende.test.cjs`,
`tests/pairing-2-8.test.cjs`, `tests/sqlite-auth-state.test.cjs` (Rundreise Ordner → SQLite → Ordner Byte für Byte mit
künstlichen Sitzungen 1:1/LID/Gruppe/App-State, Abbruch zwischen zwei Paketen, kaputte creds, zweiter Prozess, ohne
`node:sqlite`, Rechte 0600), `tests/group-metadata-cache.test.cjs`; Hilfe `tests/hilfe/kuenstliche-sitzung.cjs`.
Typprüfung der neuen Schnittstellen in `tests/typen-pruefung.ts` (`tsc --noEmit`). Alle Tests offline mit Attrappen.

## v2.7.0 – 📡 Messaging Next Generation: Communities, Kanäle, Kopplungsschutz, Medienprüfung (Kandidat, nicht veröffentlicht)

MINOR: Sitzungsordner bleiben unverändert, keine Signatur eines bestehenden Exports wird enger. Einige Abläufe verhalten
sich anders (unten mit „**Anders:**“ markiert). Zweite Fassung des Kandidaten nach einer unabhängigen Prüfung am
16.12. (Abschnitt „Nachbesserung“ unten). Benötigt `@neelegirly/libsignal` **1.1.0** (Signaturen etwa zehnmal
schneller, Byte für Byte wie bisher). Getestet gegen die lokale WhatsApp-Attrappe (echter Noise-Handshake auf 127.0.0.1)
und eine entschlüsselnde Gegenstelle, **nicht** mit einem echten Konto: alles, was nur WhatsApp selbst beantworten
kann, ist unten als **ungeprüft** markiert. Ideen teils aus der Doku/Analyse von whalibmob (nur gelesen, nie ausgeführt;
Registrierung, Attestierung und Push von dort bewusst nicht). Zwei Stellen der ersten Fassung lehnten sich in Aufbau und
Namen zu eng an whalibmob an; sie sind neu geschrieben (siehe „Nachbesserung“ und `THIRD_PARTY_NOTICES.md`).

### 🔐 Kopplung
- **Passkey-Anforderung erkannt:** Verlangt WhatsApp beim Verknüpfen einen Passkey (`passkey_prologue_request`), meldet
  `connection.update` einmal je Verbindung `passkeyRequired: { at }`. Kein neuer Code, Zugangsdaten unverändert.
  Fremde Absender und bereits verknüpfte Geräte lösen nichts aus. Die Passkey-Unterschrift selbst gibt es nicht (offen).
  **Ungeprüft** gegen WhatsApp.
- **`expectedPhoneNumber` (neu, optional):** Meldet sich im `pair-success` ein anderes Konto, wird abgelehnt
  (`iq type=error` 500), die Verbindung endet mit **400** (`data.reason: 'expected-phone-number'`), nichts wird gespeichert.
  Bewusst nicht 403: Das liest wa-api 1.11.0 als „Nummer gesperrt“ und sperrt jeden Neuversuch; 401 löschte den Ordner.
- **Kopplungs-Kennung:** Ein `primary_hello` mit fremder Kennung (nicht die der laufenden Code-Anfrage) wird ignoriert.
- **Absagen wie WhatsApp:** falsches HMAC → 401 `hmac-mismatch`, falsche Unterschrift → 401 `signature-mismatch`, sonst
  500 `internal-error` an den Server (Protokollwerte). Neue Helfer `pairingRejected(message, reason)` und
  `pairRejectionNode(id, reason)`; der Fehler trägt `pairRejectReason`. **Anders:** Der lokale Fehler hat immer Status
  500 — nie 401, damit kein Bot einen Kopplungsfehler als Abmeldung liest und Sitzungsordner löscht.

### 🏘️ Communities, 📢 Kanäle, 👥 Gruppen
- Neu: `communityLinkGroup`, `communityUnlinkGroup`, `communityFetchLinkedGroups`, `communityFetchLinkedGroupsParticipants`,
  `communityDeactivate(jid, { confirm: true })` (ohne Bestätigung wird nichts gesendet). Knotenform wie WhiskeySockets
  7.2.x (MIT), Code eigen.
- Kanäle: `newsletterFetchMessages(…, { before })` blättert zurück, `newsletterMarkViewed(jid, serverIds)` zählt Beiträge
  als gesehen (nur ganze Zahlen, jede einmal; Ergebnis: die gemeldeten IDs). **Anders:** Ohne Angabe kommen die neuesten
  Beiträge (bis 2.6.0 stand fest `after=100`; **ungeprüft**, ob WhatsApp beide Formen gleich beantwortet). Fehlt der
  `messages`-Knoten, kommt 502 statt eines TypeError. Unbekannte `newsletterAction` → 400 ohne Versand.
- **Fehlerform der Kanal-Aufrufe wählbar** (Socket-Option `newsletterErrors`, Baustein 8):
  - `'compat'` (**Vorgabe**): genau wie 2.6.0. `newsletterMetadata`/`newsletterCreate` lesen die Antwort unverändert —
    fehlen Felder, kommt derselbe TypeError wie bisher; abgelehnte Änderungen (folgen, umbenennen, löschen …) werfen
    nicht und stehen nur im Protokoll. Onimai V5 (`lib/waKanal.js`) braucht diese Formen: An ihnen erkennt es, wann es
    mit der eigenen rc14-Abfrage nachfragt und einen zweiten Beleg holt, bevor ein Kanal als gelöscht gilt.
  - `'strict'`: klare Fehler. Abgelehnte Abfrage → Boom „Newsletter GraphQL request returned errors“, die Liste steht in
    `data.errors` (der Servertext bewusst nicht in der Meldung: „Persisted query not found“ sagt etwas über die Abfrage,
    nicht über den Kanal). 404 „Newsletter not found“ nur, wenn WhatsApp den Kanal ausdrücklich mit `null` und ohne
    `errors` beantwortet; keine Kanaldaten → 502; fehlen nur `thread_metadata` oder `state`, kommen Teil-Metadaten mit
    `incomplete: true`. Je Aufruf: `newsletterMetadata(type, key, role, { strict: true })`. **Nicht für V5**, bevor V5
    angepasst ist (im Sandkasten 12 rote V5-Tests mit strict).
  - Neu `newsletterWMexMutation(jid, queryId, content)`: meldet Ablehnungen immer als Fehler.
- `groupParticipantsUpdate(…, 'add')`: Bei 403 liegt der Einladungscode als `addRequest: { code, expiration }` bei.
- **Anders:** `createCallLink` wirft 502, wenn WhatsApp keinen Token liefert (bisher kam „…/undefined“ zurück).

### 💬 Nachrichten
- **Vorprüfung für Buttons, Listen, Carousels** (`checkInteractiveContent`): Formfehler und Grenzen werden vor dem Senden
  geloggt; `sendMessage(…, { validateInteractive: 'strict' })` bricht bei Fehlern mit 400 ab, `false` schaltet ab.
  Ohne Option wird wie bisher gesendet. `getInteractiveResponse` liest Antworten aus allen vier Formaten.
  Grenzen beim verknüpften Gerät sind **ungeprüft** (nur Warnung).
- **Anders: Weiterleiten.** Über `sendMessage(jid, { forward })` hat 2.6.0 nie als weitergeleitet markiert, weil
  `contextInfo` überschrieben wurde. 2.7.0: ohne `force` werden fremde Nachrichten markiert (wie die App), eigene nicht;
  `force: true` markiert immer; `force: false` markiert nicht neu, behält aber eine schon vorhandene Markierung samt
  Zähler (z. B. `forwardingScore` 2 bleibt; 2.6.0 ließ sie fallen). Für V5 heißt das: `m.forward(jid)` (Vorgabe
  `force: false`) markiert wie bisher nichts neu, eine schon vorhandene Markierung bleibt jetzt aber stehen;
  `copyNForward` liefert in beiden Fassungen dasselbe (gemessen mit `generateWAMessageContent`).
- Getestet bis zur entschlüsselnden Gegenstelle: Text, Zitat, Reaktion, Bearbeiten, Weiterleiten, Standort, Kontakt,
  Umfrage und Stimmen, Buttons/Listen/Native-Flow, Call-Link, Reachout-Timelock. Status, Sound-Sticker und
  Gruppenereignisse unverändert aus 2.4–2.6.

### 🖼️ Medien und Verlauf
- **Upload:** Bei 401/403 wird der Upload-Token genau einmal erneuert und derselbe Host erneut versucht. Die Originaldatei
  bleibt unverändert; offene Dateien werden immer geschlossen.
- **Anders: Prüfsumme beim Herunterladen:** `downloadContentFromMessage` prüft bei Nachrichten-Medien (Bild, Video, GIF,
  PTV, Audio, PTT, Dokument, Sticker) `fileEncSha256` und `fileSha256` bei vollständigen Downloads; Abweichung → Fehler
  „Media checksum mismatch“. Teil-Downloads (Range) werden nicht geprüft, `verifyChecksum: false` schaltet ab, Nachrichten
  ohne Prüfsumme verhalten sich wie bisher. Verlauf, App-State und Vorschaubilder prüfen nur mit ausdrücklichem
  `checksums` (gegen WhatsApp ungeprüft, daher kein Risiko für die Synchronisierung).
- Verlauf: eingebetteter Verlauf (`initialHistBootstrapInlinePayload`) wird gelesen; entpackter Verlauf ist auf 256 MiB
  begrenzt (Schutz vor Zip-Bomben).

### 🙈 Einmalansicht und selbstlöschende Nachrichten
- **Anders: `makeInMemoryStore`** legt empfangene Einmalansichten nur noch als Hülle ohne Inhalt ab und entfernt
  zitierte Einmalansichten; abgelaufene selbstlöschende Nachrichten werden stündlich (und beim Speichern/Laden) entfernt
  und von `loadMessage` nicht mehr geliefert. Neu: `sweepExpiredMessages`, `stopExpirySweep`, `isViewOnceContent`,
  `getMessageExpiry`, `toStorableMessage`. Knöpfe in einer viewOnce-Hülle zählen nicht als Einmalansicht.

### 🧹 Entfernt
- **Anders:** Die Handy-Registrierung in `lib/Socket/registration.js` und `lib/Socket/Client/mobile-socket-client.js` ist
  entfernt (nie lauffähig: es fehlten die App-Konstanten; ein Hauptgerät lässt sich ohne die offizielle App nur mit
  gefälschten Nachweisen registrieren). Beide Pfade bleiben als **Platzhalter** ladbar (MINOR), dieselben Namen werfen
  bei jedem Aufruf Boom 410 `primary-registration-unavailable`; kein Netz, keine Konstanten.

### 🩹 Nachbesserung nach der Prüfung vom 16.12. (vor jeder Veröffentlichung)
- **V5-Verträglichkeit der Kanal-Fehler** (Befund „hoch“): Die erste Fassung warf bei kaputten Kanal-Antworten
  „Newsletter not found“ bzw. „Newsletter request refused: …“; V5 las das als „Kanal schon weg“ und hätte beim Umzug einen
  bestehenden Kanal als gelöscht verbucht. Jetzt Vorgabe `'compat'` (siehe oben): 94 Antwortformen ergeben dieselben
  Werte bzw. Fehler wie 2.6.0, und die Kanal-Tests von V5 laufen in einem Sandkasten mit der echten Bibliothek wie mit
  2.6.0 (144 von 148; die 4 roten brauchen Webseiten-Dateien außerhalb der Kopie und sind mit 2.5.1/2.6.0 genauso rot).
- **Herkunft** (Befund „mittel“): Absage auf `pair-success` und `newsletterMarkViewed` neu geschrieben, ohne Aufbau und
  Namen aus whalibmob; die Werte auf der Leitung sind Protokollwerte (auch in whatsmeow, MPL-2.0, nur als Beleg gelesen).
- `expectedPhoneNumber` endet mit 400 statt 403; README nennt den Vorbehalt „gegen echtes WhatsApp ungeprüft“ auch im
  Teaser und in der Versionstabelle; Typen für `validateInteractive`, `expirySweepIntervalMs`, `newsletterErrors`,
  `newsletterMetadata(…, { strict })`, `downloadHistory(…, { maxBytes })`; Kommentar zur Verlaufsgrenze berichtigt
  (es gab keine Option `maxHistoryBytes`); Test für die Verlaufsgrenze im Download-Weg; README-Zeile zu
  `Socket/registration` bereinigt.
- **Fehler aus 2.6.0 behoben:** `communityAcceptInviteV4` brach nach angenommener Einladung mit `ReferenceError: sock is
  not defined` ab; jetzt Beitritt als Ereignis mit der eigenen Nummer (getestet).

### ✅ Tests
- 35 neue Tests (Kopplung 8, Messaging 19, Medien/Ablage 5, Nachbesserung 3); gesamt 280 (279 bestanden, 1 übersprungen),
  Node 20, 22 und 24 grün; Typprüfung der neuen Schnittstellen mit `tsc --noEmit` (`tests/typen-pruefung.ts`).

### ⏳ Offen (nicht in 2.7.0)
- Passkey-Unterschrift, tctoken beim Senden, verschlüsselte Zusätze (Reaktionen/Kommentare in Kanälen),
  Empfängerliste für Status-Privatsphäre, QR-Plattform-ID, LID-Zuordnungen aus dem Verlauf.

## v2.6.0 – 🧭 LID-Zuordnung, Teilversand und Kopplung: Korrekturen aus WhiskeySockets 7.2.x + eigener Fund

MINOR: keine entfernten Exporte, keine geänderten Signaturen, Sitzungsordner bleiben unverändert. Einige Abläufe
verhalten sich anders (unten mit „**Anders:**“ markiert). Upstream-Grundlage: WhiskeySockets Baileys 7.2.0–7.2.2, einzeln
geprüft und von Hand übertragen. Getestet gegen eine lokale WhatsApp-Attrappe (echter Noise-Handshake auf 127.0.0.1),
**nicht** mit einem echten Konto.

### 🛡️ Sicherheit
- **LID-Zuordnung eigener Nachrichten (eigener Fund):** Bei Nachrichten, die vom eigenen Handy kommen, gehört
  `peer_recipient_pn` zum Empfänger. Bisher wurde die Nummer der eigenen LID zugeordnet. Jetzt lernt `sender_pn` nur
  den Absender und `peer_recipient_pn` nur den Empfänger. Bereits falsch gespeicherte Einträge werden beim Lesen an der
  Gegenrichtung erkannt, nicht benutzt und neu abgefragt.
- **GHSA-gr39-hf76-ppfv (LID-Vergiftung über gefälschte Anrufe):** nicht betroffen — Anruf-Angebote speichern hier keine
  Zuordnung. Ein Test hält das fest.
- **Abhängigkeiten:** `music-metadata` 11 (Endlosschleife bei präparierten ASF-Dateien; Version 7 hing im Test
  tatsächlich fest), `axios` ab 1.20.0, `ws` ab 8.23.0. `npm audit --omit=dev`: 0 Funde.

### 🔑 Sitzungen und Schlüssel
Die Sitzungsdateien behalten ihr Format. Hin- und Rückweg zwischen 2.5.1 und 2.6.0 ist mit künstlichen Sitzungen geprüft
(1:1, Gruppen, Nummer/LID, App-State).
- **Anders: `useMultiFileAuthState` hält bei einer leeren, abgeschnittenen oder unlesbaren `creds.json` an**
  (`AuthFileCorruptError`). Bisher entstanden still neue Zugangsdaten, die die alte Datei beim nächsten Speichern
  überschrieben. Nur wenn es die Datei nicht gibt, beginnt eine neue Anmeldung. Lesefehler einzelner Schlüsseldateien
  (z. B. fehlende Rechte) werden ebenfalls gemeldet. Auch `useMongoFileAuthState` unterscheidet jetzt Fehler und „nicht da“.
- **Transaktionen:** Ein gescheiterter Versand verwirft keine Schlüssel mehr, die gleichzeitig für andere Nachrichten
  gespeichert wurden. Jede Transaktion hat ihren eigenen Puffer; Sitzungen und Schlüssel werden sofort gespeichert.
  **Anders:** Scheitert das Speichern endgültig, ist das ein Fehler (vorher nur ein Logeintrag). `transaction(work, name)`
  führt Transaktionen mit gleichem Namen nacheinander aus.
- **Zwischenspeicher** (`makeCacheableSignalKeyStore`): zeigt nach einem Schreibfehler keinen Stand mehr, den es auf der Platte nicht
  gibt. Schreiben zwei Aufrufe gleichzeitig denselben Schlüssel, laufen sie nacheinander, und überall gilt der zuletzt begonnene.
- **Gruppen:** Die Schlüssel übersprungener Nachrichten werden gespeichert; bisher landeten leere Einträge in der Datei, und
  verspätete Gruppennachrichten blieben unlesbar. Beim Senden wird kein Schlüssel mehr übersprungen.
- **Nummer und LID:** Beide Adressen eines Geräts benutzen dieselbe Sitzung. Bisher kopierte `migrateSession` sie; die Kopien
  liefen auseinander, Nachrichten wurden unlesbar. Vorhandene Kopien werden beim ersten Gebrauch zusammengeführt. Offen bleibt der
  Stand, dem die Gegenstelle folgt, nicht einfach der zuletzt gelesene; der andere bleibt als geschlossene Sitzung lesbar. Haben
  beide geantwortet, ist das den Dateien nicht immer anzusehen. Dann wird spätestens mit der nächsten Antwort der Gegenstelle
  gewechselt. Getrennt ausgehandelte Sitzungen bleiben getrennt. Neu: `findSessions`.
- **App-State:** Nach dem Entfernen eines Eintrags passte der eigene Stand nicht mehr zur Prüfsumme. Ein Patch, der nicht passt,
  wird nicht mehr gespeichert, sondern der Gesamtstand neu geholt. Falsche Stände aus älteren Versionen werden vor der ersten
  eigenen Änderung erkannt und ersetzt. Ob eingehende Prüfsummen verglichen werden, regelt wie bisher `appStateMacVerification`.
- `@neelegirly/libsignal` `1.0.39`: 1:1-Sitzungen wachsen nicht mehr unbegrenzt, Signaturen werden mit Node-Bordmitteln
  geprüft (rund 100-mal schneller, gleiches Ergebnis), gescheiterte Entschlüsselungsversuche verändern keine Sitzung.

### 📮 Versand
- **Eigene Dateien bleiben erhalten:** Der Versand an einen Kanal (`@newsletter`) löschte eine per Pfad übergebene Datei nach dem
  Hochladen. Gelöscht wird jetzt nur, was das Paket selbst angelegt hat, auch nach einem Fehler. Der Upload beginnt erst, wenn
  die Datei vollständig geschrieben ist. `file://`-Adressen gehen jetzt auch als Text.
- Eine nicht lesbare Datei führt immer zu einem abgelehnten Versand, ebenso, wenn sich im Ordner `tmp` nichts anlegen lässt (keine
  Rechte, Platte voll). Bisher konnte beides den ganzen Prozess beenden.
- Gruppen: Scheitert ein Versand, gelten neue Geräte nicht mehr als mit dem Sender-Key versorgt, auch nicht im Zwischenspeicher.
- **Anders:** Lehnt WhatsApp die Schlüssel **einzelner** Geräte ab, geht die Nachricht an alle übrigen (vorher scheiterte
  der ganze Versand). Abgelehnte Geräte gelten in Gruppen nicht als versorgt und bekommen den Sender-Key beim nächsten
  Mal. Sind alle Geräte des Empfängers abgelehnt oder wird die ganze Abfrage abgelehnt (z. B. 429), bleibt es beim
  Fehler; nichts wird automatisch wiederholt. `parseAndInjectE2ESessions` nennt die Adressen in `error.refusedJids`.
- Zitate: `contextInfo.remoteJid` nur noch, wenn wirklich aus einem anderen Chat zitiert wird.
- Upload: Steht ein Upload still (keine Daten abgenommen, keine Antwort), kommt nach `mediaUploadTimeoutMs` (neu,
  Standard 60 s) der nächste Medien-Host. Langsame, aber laufende Uploads werden nicht abgebrochen.
- Wellenform kurzer Sprachnachrichten unter Node 24 (fehlte dort, weil `audio-decode` geteilte Puffer falsch liest).

### 📥 Empfang
- Die Retry-Grenze `maxMsgRetryCount` hält jetzt: Der Zähler wurde beim Erreichen gelöscht und begann von vorn.
- Verpasste Nachrichten werden paketweise bis zur Ende-Meldung nachgefordert (vorher nur das erste Paket). Lässt sich
  eine Anfrage nicht senden, wächst der Abstand bis zum nächsten Versuch von 0,1 s auf höchstens 30 s.
- Ein werfender Verarbeiter hält die Nachlieferung nicht mehr an; die übrigen Nachrichten kommen an.
- `server_sync` gleicht alle genannten Sammlungen ab, nicht nur die erste.
- `encrypt`-Meldung ohne `<count>` und Kopplungs-Meldungen vor `primary_hello` lösen keinen Fehler mehr aus.
- Teil-Download mit `startByte` ohne `endByte` liefert den Rest der Datei.

### 🔗 Verbindung und Kopplung
- **Anders:** `requestPairingCode` wartet auf die Antwort von WhatsApp und **wirft** bei Ablehnung (`error.data`, z. B. 429)
  oder Zeitüberschreitung; die halb gesetzten Zugangsdaten werden zurückgenommen. Wer den Aufruf wiederholt, muss
  selbst lange genug warten — nicht in einer Schleife anfragen.
- **Anders: Ohne Wunschcode ist der Pairing-Code zufällig.** Bisher war es immer `ONIMAIII`, der feste Wert ist öffentlich bekannt. Ein
  Wunschcode als zweites Argument geht weiter.
- **Anders: `requestPairingCode` lehnt bei einer verknüpften Sitzung ab** (Status 409, erkannt an Konto oder Gerätenummer). Bisher gingen dabei
  Gerätenummer und LID in `creds.me` verloren. An den Zugangsdaten ändert sich nichts.
- Nach einem angeforderten, aber nie bestätigten Code meldet sich die nächste Verbindung als neues Gerät an. Bisher meldete sie sich nur mit
  der Telefonnummer an, also für ein Gerät, das es nicht gibt. Verknüpfte Sitzungen sind nicht betroffen: Konto und Gerätenummer
  speichert `pair-success` zusammen, und eines von beiden genügt für die gewohnte Anmeldung. Neu: `isLinkedDevice` und `isUnconfirmedPairing`.
- **Anders: `creds.registered` wird erst mit `pair-success` `true`**, nicht mehr schon nach dem Eintippen des Codes. Bricht die Kopplung
  dazwischen ab, gilt die Sitzung weiter als nicht verknüpft, und ein neuer Code geht. Wer selbst `registered` abfragt, um einen Code
  anzufordern: `isLinkedDevice(creds)` benutzen und nach einem Abbruch nicht von selbst neu anfordern.
- `sock.user` bleibt leer, solange die Kopplung nicht bestätigt ist. Bisher stand dort nach einem ungenutzten Code die Telefonnummer, und die
  Verbindung sah angemeldet aus.
- Beim Koppeln per QR wird `registered` jetzt ebenfalls gesetzt. Das schützt die Sitzung auch beim Rückweg auf
  ältere Fassungen von `@neelegirly/wa-api`, die nur dieses Feld prüfen.
- Unbekannte Browser-/App-Namen werden bei der Code-Anfrage als `Chrome (Mac OS)` gemeldet (neu:
  `getPairingCodePlatform`); bekannte Namen bleiben.
- `companion_reg_refresh` erneuert das QR-Geheimnis und den QR.
- **Anders:** Ein Stream-Fehler **ohne** Code gilt als Verbindungsverlust (408) statt als kaputte Sitzung (500).
  Gelieferte Codes bleiben unverändert; 516 und Konflikte werden bewusst nicht auf 401 umgebogen.
- Keine Präsenz mehr ohne Namen.

### ⚖️ Lizenz
- **`package.json` nennt jetzt `MIT AND GPL-3.0-only`** (bisher nur `MIT`). Der Ordner `lib/Signal/WASignalGroup` stammt aus
  einem GPL-3.0-Projekt, das stand bisher nur in der dortigen `readme.md`. Am Code ändert das nichts, die Angabe war
  vorher unvollständig. Alles Übrige bleibt MIT.
- Neu: `THIRD_PARTY_NOTICES.md` mit Herkunft, Daten und Art der Änderungen und vollständigem GPL-3.0-Text, Hinweise in `LICENSE` und README.
- `@neelegirly/libsignal` nennt seit `1.0.38` GPL-3.0 als Lizenz.

### 🧩 Sonstiges
- `engines.node` ist jetzt `>=20.3.0`: Schon `lru-cache` 11 verlangt das, die bisherige Angabe 16 stimmte nicht. Die 3 kommt von `AbortSignal.any` beim Medien-Download.
- Neue Tests `tests/upstream-7-2-2.test.cjs`, `tests/kopplungsschutz.test.cjs`, `tests/schluessel-und-zugangsdaten.test.cjs` und
  `tests/temporaere-dateien.test.cjs`. Alle Tests laufen unter Node 20, 22 und 24.

### Bewusst nicht übernommen
Rust-Kern für Signal, Anrufe mit Ton, Nachrichtenverlauf für neue Gruppenmitglieder, Retry-Antwort mit Grund.
Die ersten drei wären eine Umstellung, die letzte braucht einen Test mit echtem Konto.

## v2.5.1 – 📮 Nachsenden wieder zuverlässig („Warte auf diese Nachricht“)

PATCH, keine API-Änderung.

- **Retry-Schlüsselabruf:** Seit Anfang Dezember 2026 beantwortet WhatsApp eine Schlüsselabfrage, die die
  Telefonnummer-Adresse eines Kontakts mit LID enthält, als Ganzes mit `bad-request`. Jede Neuzustellung nach einer
  Retry-Anfrage scheiterte daran; Empfänger blieben auf „Warte auf diese Nachricht“. `assertSessions` holt in diesem
  Fall zuerst alles ohne diese Nummern und danach die Schlüssel für die Nummern über die LID (wie WhiskeySockets 7),
  mit Geräteteil. Eingespielt werden sie direkt unter der Nummer, über die der Sendeweg dieses Forks verschlüsselt —
  als **eigene Sitzung** mit eigenem Einmal-Prekey. Eine Kopie derselben Sitzung unter beiden Adressen würde die Kette
  spalten (gleicher Zähler zweimal → „Key used already“ beim Empfänger). Eine Sitzung aus dem Schlüsselbündel der
  Retry-Anfrage bleibt unangetastet; fehlt unter der LID noch jede Sitzung, wird sie ebenfalls frisch geholt, damit
  `migrateSession` später keine Kopie der Nummer-Sitzung dorthin legt. Passt eine Antwort nicht zur Anfrage, bleibt
  es beim ursprünglichen Fehler (statt einer Nummer ohne eigene Sitzung). Andere Fehler bleiben unverändert.
- Neuer Test `tests/retry-lid-keys.test.cjs` (13 Fälle) mit dem echten Signal-Repository auf Absender- und
  Empfängerseite: abwechselnd über LID und Nummer gesendete Nachrichten an dasselbe Gerät werden alle entschlüsselt,
  auch nachdem eine Antwort über die LID `migrateSession` ausgelöst hat.

## v2.5.0 – 🛡️ Sicherheits-Release: Fixes aus WhiskeySockets 7.0.2 + Stabilität aus 7.1.1

- Abhängigkeit `@neelegirly/libsignal` auf `1.0.37` angehoben (veröffentlicht).

MINOR: Sicherheitskorrekturen mit Verhaltensänderungen (siehe unten), neue Option `noiseCertificateRoot`, neue
Hilfsfunktionen `verifyNoiseCertificateChain`, `isWhatsAppMediaHost`, `assertPublicHttpUrl`. Bestehende Sitzungen und
Auth-Ordner bleiben unverändert; bisherige Exporte behalten ihre Namen, prüfen Eingaben aber strenger (siehe unten).
Hängt an `@neelegirly/libsignal` 1.0.37 (strengere MAC-Länge, keine Sitzungsschlüssel in Logs). Upstream-Grundlage: WhiskeySockets Baileys 7.1.1
(Sicherheitsteil aus 7.0.2), von Hand in unseren Code übertragen — kein Upstream-Ersatz.

### 🛡️ Behobene Lücken (Upstream-Advisories)
- **Server-Zertifikat (GHSA-xq6x-f65q-gm4j, hoch):** Der Noise-Handshake prüfte bisher nur die Seriennummer des
  Zwischenzertifikats, keine Signatur. Jetzt wie WhatsApp Web: Zwischenzertifikat von der festen WhatsApp-Wurzel
  ausgestellt **und signiert**, Blatt vom Zwischenzertifikat signiert, Blatt-Schlüssel = statischer Server-Schlüssel
  des Handshakes. Dazu `Curve.verify`: lieferte bei einer falschen, aber wohlgeformten Signatur `true` — jetzt `false`.
  Echter Handshake gegen WhatsApp geprüft (QR wird angeboten); mit falscher Wurzel bricht er mit 400 ab.
- **Prozessabstürze (GHSA-mpch-h3qj-2v56, hoch):** Ein Listener, der bei einer Stanza wirft (synchron oder async),
  wird geloggt und beendet weder die Verbindung noch den Prozess; Listener anderer Ereignisse und async-Listener
  bekommen die Stanza weiter (ein synchron werfender Listener stoppt wie bei Node üblich nur die nach ihm
  registrierten Listener desselben Ereignisses).
  Abbruch mitten im Medien-Download → Fehler im Stream statt Absturz (`pipeline` statt `pipe`). Präsenz ohne Kind
  wirft nicht mehr.

- **Medien-Download (GHSA-j837-5w38-8ccf, mittel):** `directPath` muss mit genau einem `/` beginnen, sonst 400.
  Eine `url` aus der Nachricht zählt nur auf `https://*.whatsapp.net` (ohne Port/Zugangsdaten). Weiterleitungen nur
  über https zum selben Host oder einem WhatsApp-Medien-Host, höchstens 5; `Authorization`/`Cookie`/
  `Proxy-Authorization` nie an einen anderen Ursprung. Volle Downloads prüfen den Medien-MAC
  (`Media MAC mismatch` / `Media file is truncated or malformed`); Teil-Downloads (`startByte`/`endByte` oder ein
  eigener `Range`-Header) nicht. Eigener Host: Option `host` (gilt dann auch für eine `url` auf diesem Host).
  Abgelaufene Medien (404/410) lösen wie bisher die Neu-Anforderung beim Handy aus. Ein leerer `directPath`
  (Kanal ohne Bild) liefert wie bisher nur den Host.
- **Link-Vorschau-SSRF (GHSA-cwvh-p3gm-x27q, mittel):** Seite, jede Weiterleitung (höchstens 5) und Vorschaubild
  holt Baileys selbst (link-preview-js wertet nur noch das HTML aus): jeder Sprung muss http(s) sein und nur auf
  öffentliche Adressen auflösen — geprüft vor jedem Sprung (auch IP-Literale) und beim direkten Abruf zusätzlich beim
  Verbindungsaufbau (eigener DNS-lookup, gegen DNS-Umbindung). Eigene Header gehen nur an den angefragten Ursprung,
  an fremde nur Accept/User-Agent/Cache-Header. Seiten höchstens 2 MiB, Vorschaubilder höchstens 5 MiB (oder `maxContentLength`),
  höchstens 3 gestapelte Content-Encodings.
  Eigene `httpAgent`/`httpsAgent` aus den axios-Optionen gelten für Vorschauen nicht mehr (sonst entfiele die Prüfung
  beim Verbindungsaufbau) — Proxys über `fetchOpts.proxyUrl` bzw. `fetchOpts.dispatcher` (dann gilt die Vorprüfung je
  Sprung). Die Vorschau braucht Node 18+ (`fetch`/`Headers`). Blockiert → einfach keine Vorschau, kein Fehler.
- **Gefälschte Nachrichten / App-State (GHSA-qvv5-jq5g-4cgg, kritisch, Upstream 7.0.0-rc12 / 6.7.22):** Fehlte in
  unserem Fork bisher. Protokoll-Typen, die nur vom eigenen Gerät kommen dürfen (Verlaufs-Benachrichtigung,
  App-State-Schlüssel, LID-Zuordnung, Antwort auf placeholderResend), werden von fremden Absendern verworfen — sonst
  konnte jeder ein gefälschtes `messages.upsert` (beliebiger Schlüssel und Inhalt), fremde App-State-Schlüssel oder
  einen gefälschten Verlauf einschleusen. Löschen, Bearbeiten, Verschwinden-Einstellung von anderen laufen weiter.
  Eine kaputte placeholderResend-Antwort bricht den Empfang nicht mehr ab. Zusätzlich (über Upstream hinaus): eine fremde
  Verlaufs-Benachrichtigung bzw. ein fremder Schlüsselaustausch schaltet den Sync-Zustand beim ersten Verbinden nicht mehr um,
  und eine schon bekannte eigene LID wird beim Verbinden nicht mehr mit „leer“ überschrieben (sonst gälten LID-Nachrichten des
  eigenen Handys als fremd).
- **Auth-Dateien (GHSA-6v5f-rv4q-qmqr, niedrig):** Sender-Key-Gruppen-IDs nur noch als Gruppen-/Broadcast-JID;
  `useMultiFileAuthState` ersetzt auch `\` durch `__`, damit jede Datei im Auth-Ordner bleibt.

### 🔌 Stabilität aus 7.1.1
- Neue Kopplung von „hosted“-Konten: Konto-Signatur mit dem Präfix [6,5] wie Upstream (wurde erst durch das echte
  `Curve.verify` nötig).
- WebSocket: ein Upgrade ohne 101 (z. B. 403 vom Proxy) bleibt nicht mehr ewig in CONNECTING hängen.
- Anrufe: Zeitstempel-Fallback, `groupJid` bleibt bei Folge-Ereignissen erhalten, nach `timeout` bleiben die
  Angebotsdaten für ein späteres `terminate`.

### 🧪 Nachweis
- Neu `tests/security-7-0-2.test.cjs` (33 Tests, nur künstliche Daten, lokaler Server auf 127.0.0.1), darunter
  Weiterleitung öffentlich → intern, gefälschte placeholderResend-Antwort und App-State-Schlüssel von fremden
  Absendern, kaputtes gzip-Vorschaubild ohne Absturz, Neu-Anforderung bei 410, leerer
  `directPath`, eigener Range-Header.
- **Retry-Receipts (GHSA-mchp-4q3r-rw7m) — kein Code-Fix in dieser Version:** Der Cache für Retry-Antworten enthielt
  hier schon immer nur eigene gesendete Nachrichten. Wer `getMessage` setzt und darin auch **empfangene** Nachrichten
  liefert, muss selbst auf eigene Nachrichten (`key.fromMe`) filtern; Onimai V5 tut das (Guardian, 27.11.).
- Nicht übernommen (eigene Prüfung am echten Kanal nötig): Kanal-Medien/-Umfragen/-Bearbeiten aus 7.1.1,
  HD-Doppel-Uploads, protococktail, Rust-Kern (`@whiskeysockets/baileys-core` ist 0.x).

## v2.4.2 – 🖼️ Beschreibung: ein Bild je Paket, Übersicht „Neu in 2.4“

PATCH, nur README: ein Kopfbild statt drei (die beiden anderen stehen jetzt in den READMEs von
`@neelegirly/libsignal` und `@neelegirly/wa-api`), neue Übersicht „Neu in 2.4“, Links zu den Schwesterpaketen,
Installationsbefehle auf `2.4.2`. Kein Code geändert.

## v2.4.1 – 🖼️ Beschreibung: neue Bilder, aktuelle Badges

PATCH, nur README: neue Kopfbilder (ohne Metadaten, im Repository unter `docs/bilder/`, nicht im npm-Paket),
Badges für wa-api/libsignal lesen die Version live von npm, WhatsApp-Web-Badge auf `2.3000.1056665813`,
Installationsbefehle und Companion-Stack auf `2.4.1`. Kein Code geändert.

## v2.4.0 – 🎵 WAProto auf WhatsApp Web 2.3000.1056665813: Sound-Sticker, Umfrage V5/V6, Dekoder-Härtung

MINOR: neue Nachrichtentypen (Sound-Sticker, Umfrage V6, 280 neue Schema-Typen) und neue Hilfsfunktionen. Verträglich:
alte Schema-Pfade bleiben als Alias, bestehende Sticker-/Umfrage-Verarbeitung funktioniert weiter. Verhaltensänderung:
`{ sticker, audio }` sendet jetzt einen Sound-Sticker statt still nur den Sticker.

### 🛡️ Dekoder-Härtung (gleiches Schema, eigener Commit — notfalls allein als 2.3.3)
- `WAProto/index.js` + `index.d.ts` mit protobufjs-cli 1.1.3 neu erzeugt. `decode()` hat jetzt eine Tiefengrenze wie
  protoc (100 Stufen): eine Zitatkette `extendedTextMessage → contextInfo → quotedMessage → …` wird ab der 34. Ebene
  mit „maximum nesting depth exceeded“ abgelehnt (bisher: 20 000 Ebenen → Stack-Überlauf). Im Empfangsweg wird daraus
  wie bei jedem kaputten Inhalt ein CIPHERTEXT-Stub.
- Länge über das Pufferende → `RangeError`; `__proto__` in Konstruktor/`fromObject` verändert keinen Prototyp mehr.
- `protobufjs` `^7.2.4` → `^7.6.6` (Tiefengrenze und `util.makeProp` gibt es erst ab 7.5.6).

### 🧬 Schema-Tausch
- `WAProto/WAProto.proto` aus WhatsApp Web `2.3000.1056665813` (Onimai ProtoUpdater, 857 Typen). Gegenüber
  `2.3000.1025995023`: 280 neue Typen, 371 neue Felder, 5 geänderte und 17 entfernte Felder, 39 entfernte/verschobene
  Typen, 239 neue Enum-Werte — darunter `Message.audioStickerMessage = 134` und `StickerMessage.audioMessage = 26`.
- Neues Erzeugungsskript `scripts/onimai-proto-generate.cjs` (nicht im npm-Paket): pbjs/pbts mit protobufjs-cli 1.1.3
  und danach ein Kompatibilitätsblock. Ergebnis byte-gleich zur Handerzeugung.
- Größe: `index.js` 10,2 → 14,2 MB, `index.d.ts` 2,8 → 3,9 MB; npm-Paket gepackt 1,24 → 1,62 MB (entpackt 14,7 → 20,0 MB).
  `require('@neelegirly/baileys')`: Median 451–485 → 484–526 ms (je 7 Läufe, gleiche Maschine).

### 🔧 Verträglichkeit (Bruchstellen)
- `HistorySyncType` liegt jetzt unter `proto.Message.HistorySyncType` (gleiche Werte, neu `MESSAGE_ACCESS_STATUS = 8`,
  `RECENT_CONVERSATIONS_ON_DEMAND = 9`). `PROCESSABLE_HISTORY_TYPES` nutzt den neuen Pfad. Der alte Pfad
  `proto.Message.HistorySyncNotification.HistorySyncType` bleibt als Alias, ebenso `proto.Message.PollCreationMessage.PollType`
  (→ `proto.Message.PollType`) und `proto.Message.BotFeedbackMessage` (→ `proto.BotFeedbackMessage`), alle mit
  `@deprecated` in den Typen. `proto.HistorySync.HistorySyncType` ist unverändert.
- **Umfragen:** `pollCreationMessageV5` ist jetzt Feld 111 und direkt eine `PollCreationMessage` (bisher Feld 94,
  `FutureProofMessage`); neu ist `pollCreationMessageV6 = 119`. `normalizeMessageContent` packte V5 bisher als Hülle aus und
  lieferte mit dem neuen Schema `undefined` (Umfrage verloren) — behoben. Neu: `getPollCreationMessage(msg)` (V1, V2, V3, V5,
  V6, V4 über die Hülle) und `POLL_CREATION_KEYS`; `getAggregateVotesInPollMessage` und das Senden (`polltype`-Meta,
  Stanza-Typ `poll`) nutzen sie. `getContentType` erkennt jedes Feld mit `V<Zahl>` am Ende.
- Altes V5 auf Feld 94 ist im neuen Schema unbekannt und wird übersprungen (kein Fehler, aber auch kein Inhalt).
- Entfallen, von `lib/` nicht genutzt: `mediaKeyDomain` (Audio/Document/Image/Sticker/Video/MMSThumbnail) samt
  `proto.Message.MediaKeyDomain`. Alte Bytes werden übersprungen.
- **Achtung Karussell:** `InteractiveMessage.CarouselMessage.CarouselCardType` hat neue Bedeutungen (`UNKNOWN = 0`,
  `HSCROLL_CARDS = 1`, `ALBUM_IMAGE = 2`; bisher `DEFAULT = 0`, `ALBUM = 1`). Kein Alias, `lib/` setzt das Feld nicht.
- Kein Dekoder wirft wegen fehlender Felder (`REQUIRED` steht im Schema als `optional`); geprüft für alle 633 Nachrichtentypen.
- Tests `tests/waproto-schema.test.cjs` (10 Fälle) und 4 Härtungsfälle in `tests/proto-roundtrip.test.cjs`.

### 🎵 Sound-Sticker empfangen
- Ein Sound-Sticker kommt als `audioStickerMessage` (Feld 134, Hülle `FutureProofMessage`) mit `stickerMessage` und darin
  `audioMessage` (Feld 26, `oneof audio`). `normalizeMessageContent` packt die Hülle jetzt aus wie `ephemeralMessage`:
  `getContentType` liefert danach `stickerMessage`, der Ton steckt in `stickerMessage.audioMessage`. Damit zählt ein
  Sound-Sticker als echte Nachricht, `downloadMediaMessage` lädt das Sticker-Bild wie bei jedem Sticker, und Bots, die
  Sticker schon verarbeiten, sehen ihn ohne Änderung als Sticker. Roh (`getContentType(msg.message)`) heißt er weiter
  `audioStickerMessage`.
- Neu: `extractStickerAudio(msg)` liefert `{ sticker, audio, isAudioSticker }` ohne etwas herunterzuladen (auch in
  `ephemeralMessage`/`viewOnce` und aus einer ganzen `WAMessage`). Den Ton lädt man bei Bedarf mit
  `downloadContentFromMessage(audio, 'audio')`. Liegt `audioMessage` neben statt im Sticker, wird es als Rückfall ebenfalls
  erkannt (an einer echten Nachricht noch nicht belegt).
- Neu exportiert: `getFutureProofMessage(msg)` (eine Hüllen-Ebene); die Liste der Hüllen ist dieselbe wie bisher, plus
  `audioStickerMessage`.
- Unbekannte Felder (alle Wire-Typen, auf jeder Ebene) und eine Hülle ohne bekannten Inhalt brechen nichts ab.
- Tests `tests/sound-sticker.test.cjs` mit einem von Hand gebauten Testvektor (125 Byte, keine echten Schlüssel).

### 🎵 Sound-Sticker senden
- `sendMessage(jid, { sticker, audio, emojis?, seconds?, waveform? })` sendet EINE `audioStickerMessage` mit
  `stickerMessage.audioMessage` (bisher wurde bei `{ sticker, audio }` still nur der Sticker gesendet). Sticker und Ton
  werden einzeln normal verschlüsselt und hochgeladen (`/mms/image` bzw. `/mms/audio`, HKDF „Image“/„Audio“).
- Belegt aus echten Proben (Upstream-Issue #2932): Ton immer `audio/ogg; codecs=opus` mit `ptt: false` (mit nur
  `audio/ogg` bleibt er stumm), Wellenform 64 Werte (Feld 19). Ton, der kein Ogg/Opus ist, wird mit 400 abgelehnt.
  Über etwa 1 000 000 Byte gibt es nur eine Warnung (Grenze unbestätigt). Auf dem Draht ist er ein Sticker
  (`mediatype='sticker'`, weil `normalizeMessageContent` die Hülle auspackt).
- Neu exportiert: `AUDIO_STICKER_MIMETYPE`, `AUDIO_STICKER_SIZE_HINT`, `isOggOpus`, `buildAudioStickerMessage`
  (baut die Nachricht aus fertigen Teilen) und `prepareAudioStickerMessage`. Typen: eigener Fall in `AnyMediaMessageContent`.
- **Behoben (alle Medien):** `encryptedStream` gab zurück, bevor die verschlüsselte Datei und die Originaldatei
  fertig geschrieben waren. Upload, Dauer und Wellenform konnten so eine halbe Datei lesen; der neue Sendetest war ohne
  die Korrektur 3/3 rot.
- **Behoben:** Die Wellenform einer Sprachnachricht fehlte, wenn `seconds` mitgegeben wurde (die Originaldatei wurde dann
  nicht gespeichert).
- Abnahme mit echtem WhatsApp (nicht in den Tests): `scripts/onimai-abnahme-soundsticker.cjs` (protokolliert nur die
  Struktur, ohne Schlüssel, Hashes, Links und volle Nummern) und die Anleitung `docs/onimai-abnahme-sound-sticker.md`
  mit Ergebnistabelle für iPhone, Android, Web und Desktop. Beides nicht im npm-Paket.

### 👤 fetchStatus ehrlich (Upstream-Issue #2448)

- `USyncStatusProtocol.parser`: ohne gültigen Zeitstempel (`t` fehlt, `0` oder kaputt) fehlt `setAt` jetzt (`undefined`),
  statt 01.01.1970 zu melden.
- Ein Fehlerknoten bei EINEM Nutzer bricht `fetchStatus(...jids)` nicht mehr für alle ab: dieser Nutzer bekommt
  `state: 'error'` mit `code` und `error`, die anderen ihr Ergebnis.
- Neues Feld `state`: `'available'` (Text vorhanden, Emojis/Zeilenumbrüche bleiben) · `'not_authorized'` (Code 401, `status`
  bleibt `''` wie bisher) · `'not_returned'` (kein Text, ohne Begründung — ausdrücklich NICHT „leer gesetzt“) · `'error'`.
  Dazu `code`, wenn WhatsApp einen Statuscode sendet.
- Verträglich: `status` hat dieselben Werte wie bisher; geprüft, dass Onimai und DarkBot `setAt` aus `fetchStatus` nicht lesen.
- Tests `tests/usync-status.test.cjs` (6 Fälle, gegen den alten Parser alle rot).

## v2.3.2 – 🌸 Onimai-Versionswächter + Onimai ProtoUpdater (Ausfall „405“ vom 01.12.2026)

**Anlass:** Am 01.12.2026 gegen 01:10 MEZ lehnte WhatsApp alle Anmeldungen mit `Connection Failure (405)` ab
(„Client veraltet“). Die Bibliothek nahm die Web-Version nur aus dem Versions-Pin von WhiskeySockets/Baileys
(`master`), und der stand seit dem 26.07.2026 auf `2.3000.1043857760`. Probe-Handshakes mit Wegwerf-Zugangsdaten:
`1043857760` → 405, `1056616254` (aktuelle WhatsApp-Web-Revision) → angenommen.

### 🛡️ Versionswächter (`lib/Utils/generics.js`)
- `fetchLatestBaileysVersion()` fragt jetzt **WhatsApp Web selbst** (`client_revision` aus
  `https://web.whatsapp.com/sw.js`) und den Upstream-Pin **gleichzeitig** und nimmt die höchste plausible Version.
  Nie älter als die mitgelieferte, unplausible Werte (kaputt, falsche Form, absurd groß) werden verworfen.
- Ohne Netz bleibt die mitgelieferte Version (`isLatest: false`, `error` gesetzt) — wie bisher.
- Neues Feld `quelle`: `'whatsapp-web' | 'upstream-pin' | 'eingebaut'`. Form `{ version, isLatest[, error] }` unverändert.
- `fetchLatestWaWebVersion()`: Browser-Kopfzeilen, Text-Antwort, eigene Kopfzeilen/Zeitgrenze bleiben erhalten,
  Argument optional.
- **Zeitgrenze = Gesamtfrist:** axios' `timeout` ist in Node nur eine Leerlaufgrenze; ein Server, der langsam
  tröpfelt, hielt den Abruf unbegrenzt offen (und damit jeden Sitzungsstart in `@neelegirly/wa-api`). Eine positive
  `timeout` bricht jetzt beide Abrufe nach genau dieser Zeit ab (`signal` + Frist), danach gilt die mitgelieferte
  Version. Ein eigenes `signal` wird weiter beachtet; ohne `timeout` bleibt alles wie bisher.
- `lib/Defaults/baileys-version.json` → `2.3000.1056633114` (WhatsApp Web am 01.12.2026).

### 🧬 Onimai ProtoUpdater (`scripts/onimai-proto-extract.cjs`, nicht im npm-Paket)
- Holt die aktuelle WhatsApp-Web-Version und baut `WAProto.proto` direkt aus dem Bootstrap-Bundle von WhatsApp Web.
  Grundlage ist `proto-extract` aus WhiskeySockets/Baileys (MIT), erweitert um nur-`https://*.whatsapp.com|net`,
  Zeit-/Größengrenzen, einen eigenen AST-Läufer (auf dem echten Bundle byte-gleich zu acorn-walk 8) und eine
  proto3-Korrektur (`REQUIRED` → `optional` + Vermerk; sonst wäre die Datei ungültig).
- Prüft jedes Ergebnis (Pflichttypen, ≥ 90 % der bisherigen obersten Typen, Rundreise `proto.Message`) und schreibt
  einen Vergleichsbericht (neue/geänderte/entfernte Typen, Felder, Enum-Werte).
- Neuer Workflow `.github/workflows/onimai-protoupdater.yml` (täglich): vergleicht mit WhatsApp Web statt nur mit
  dem Upstream-Fork und öffnet bei neuer Version einen Pull Request mit `baileys-version.json` und dem Bericht.
  **Kein** Austausch zur Laufzeit, **kein** automatisches Veröffentlichen — das bleibt `release.yml` per Tag.
  Ersetzt `waproto-monitor.yml`, der nur mit dem Upstream-Fork verglich (der selbst veraltet war).
- Erster Lauf (01.12.2026, `2.3000.1056633114`): 857 Typen; gegenüber dem mitgelieferten Schema
  (`2.3000.1025995023`) 280 neue Typen und 371 neue Felder, darunter **Sound-Sticker** (`Message.audioStickerMessage = 134`
  als FutureProofMessage, `StickerMessage.audioMessage = 26` im oneof `audio`). Das Schema selbst wird in 2.3.2
  **nicht** getauscht: 5 geänderte Felder (u. a. `pollCreationMessageV5` 94 → 111) und verschobene Enums brauchen
  eine eigene Verträglichkeitsprüfung → 2.4.0.

### ✅ Tests
- `tests/onimai-protoupdater.test.cjs` (18 Fälle, ohne Netz nach außen): Versionswahl in allen Lagen, Kopfzeilen/Zeitgrenze,
  Gesamtfrist (hängender Adapter, tröpfelnder Server auf 127.0.0.1, eigenes Signal),
  Adressprüfung, Baumläufer, Mini-Bundle → erwartetes Schema, Schema-Prüfung und -Vergleich.
- `acorn` als devDependency (8.19.0, war schon im Lockfile); der Laufzeit-Code braucht es nicht.

PATCH: Fehlerbehebung, öffentliche API unverändert (nur zusätzliches Feld `quelle`).

## v2.3.1 – libsignal 1.0.35 — Event-Loop-Freigabe beim Durchprobieren vieler Sitzungen

- Abhängigkeit `@neelegirly/libsignal` exakt auf `1.0.35` angehoben (in `dependencies` und `overrides`).
- libsignal 1.0.35 lässt beim Durchprobieren der Sitzungen eines Datensatzes nach spätestens 15 ms den
  Event-Loop laufen (`setImmediate`). Reihenfolge und Ergebnis bleiben gleich.
- Gemessen über `makeLibSignalRepository().decryptMessage` (Node 22, frische Produktivinstallation,
  Datensatz mit 2 850 Sitzungen, Nachricht mit falschem MAC, je 3 Läufe):
  - 1.0.34: längste Event-Loop-Blockade 1 802–2 228 ms (ein einziger Block, Gesamtdauer gleich).
  - 1.0.35: längste Blockade 43–54 ms (davon ~20–25 ms das Laden des Datensatzes), Gesamtdauer
    1,8–2,1 s, dazwischen laufen Timer und andere Sitzungen weiter.
- PATCH, weil sich weder API noch Verhalten ändern. Sonst keine Abhängigkeit geändert.

## v2.3.0 – Schlanker, sauberer Verbindungsabbau, echte Tests

- Abhängigkeit `@neelegirly/libsignal` auf `1.0.34` angehoben (veröffentlicht).

MINOR, weil sich die Installation ändert (optionale Peer-Abhängigkeiten).
Öffentliche API und Fehlerform (`lastDisconnect.error.output.statusCode`) bleiben gleich.

### 📦 Abhängigkeiten
- Entfernt (im Code nicht geladen bzw. nativ ersetzt): `futoin-hkdf`, `uuid`, `node-cache`,
  `libphonenumber-js`, `lodash` (`chunk` jetzt nativ in `lib/Utils/chunk.js`, gleiche Randfälle).
- Optionale Peer-Abhängigkeiten statt fester Abhängigkeiten:
  - `audio-decode` (^2.1.3) – nur für die Wellenform bei Sprachnachrichten. Ohne das Paket wird die
    Nachricht wie bisher bei Fehlern ohne Wellenform gebaut.
  - `cache-manager` (^4.0.1) – nur für `makeCacheManagerAuthState`; wird erst beim Aufruf geladen.
    Ohne das Paket: Fehler mit Installationshinweis. Der Typ hängt nicht mehr an `cache-manager`.
- Unverändert: axios, @hapi/boom, async-mutex, pino, protobufjs, ws, @cacheable/node-cache,
  lru-cache, music-metadata, @adiwajshing/keyed-db, @neelegirly/libsignal (1.0.33).
- Gemessen (frisches `npm ci --omit=dev --ignore-scripts`, Node 22): direkte Abhängigkeiten 18 → 11,
  Pakete 128 → 101, `node_modules` 72 240 → 25 320 KiB (`du -sk`). `require()`-Kaltstart unverändert
  (Median 469 → 466 ms, n = 21, im Rauschen). Paket: 1 131 690 → 1 136 537 Byte (4 neue kleine Dateien).

### 🔌 Verbindungsabbau und mehrere Sitzungen
- `end()` beendet wartende Abfragen (`query`, Handshake, `waitForSocketOpen`) sofort mit
  `Connection Closed` (428). Vorher hingen sie nach dem Schließen bis zu ihrem Timeout (20–60 s).
- Beim Schließen werden die vom Socket **selbst erzeugten** Caches geschlossen (stoppt ihre
  Prüf-Intervalle, die bisher je Wiederverbindung liegen blieben). Vom Aufrufer übergebene Caches
  (`msgRetryCounterCache`, `userDevicesCache`, …) bleiben unberührt.
- Ebenfalls abgebrochen: geplante Retry-Telefonanfragen (`MessageRetryManager.clear()`, neu),
  der 20-s-Timer des Initial-Syncs und die 15-s-Timer der Platzhalter-Neuanforderung.
- Wirft ein `connection.update`-Listener beim Schließen, wird der Fehler geloggt und das Aufräumen
  läuft weiter. Vorher wurde daraus ein ungefangener Fehler im WebSocket-Handler, der den ganzen
  Prozess samt allen anderen Sitzungen beenden konnte.
- `WebSocketClient`: `isClosing`/`isConnecting` lieferten mangels `return` immer `undefined`;
  ohne Socket (nach `close()`) gilt die Verbindung jetzt als geschlossen (wie Upstream).
- Neu: `makeReconnectBackoff()` – exponentielle Wartezeit für Wiederverbindungen (opt-in,
  Baileys verbindet weiterhin nicht selbst neu).

### 🔧 Weitere Korrekturen
- `hkdf()` nutzt `crypto.webcrypto` statt des globalen `crypto` (fehlt ohne Flag vor Node 19) und
  akzeptiert `info` auch als Bytes. Ergebnisse unverändert (RFC-5869-Vektoren + frühere Werte).
- `generateWAMessageFromContent(jid, { conversation })` stürzte ab (`contextInfo` auf einem String).

### 🧪 Tests (`npm test`, Node-Testrunner, 48 Tests, nur Fixtures)
- HKDF: RFC 5869 A.1–A.3, alle Medientypen gegen `crypto.hkdfSync`, feste Werte (mit futoin-hkdf
  gegengeprüft) für Medien, App-State, Medien-Retry, `adv_secret`, Noise.
- `chunk` (Rest-Stück, Randfälle wie lodash) und Einspielen von 205 Signal-Sessions in 100er-Runden.
- Optionale Pakete: Laden ohne sie, klare Meldung, Store-Rundlauf mit v4-kompatibler Attrappe.
- Protobuf-Rundläufe (Text, Umfrage, Knöpfe, Liste, Standort, Kontakt, Reaktion, Löschen,
  Bearbeiten, WebMessageInfo, Handshake, ClientPayload mit WA-Version).
- Interaktiv/Karussell erweitert: Erzeugung über die API (Bildkarten mit Upload-Attrappe,
  `interactiveButtons` byte-genau).
- Gruppen-Ereignisse (Teilnehmer, Einstellungen, Beitrittsanfragen, Metadaten PN/LID, w:gp2-Binärweg).
- Retry-Manager und Caches (Grenze 512, TTLs, Zähler, Telefonanfragen, Ablauf mit Mock-Zeit).
- Sitzungs-Lebenszyklus gegen lokalen Fixture-WebSocket-Server (127.0.0.1): keine hängenden
  Timer/Intervalle/Listener, Fehlerform 428, kaputte Sitzungen (Abbruch, Müll, werfender
  Listener) reißen andere nicht mit, Wiederverbindung mit Backoff ohne Intervall-Lecks.

### 📡 WAProto / WhatsApp-Version
- **Bleibt bei der bewährten Version:** WhatsApp-Web `2.3000.1043857760`, Schema-Kopf
  `2.3000.1025995023`.
- Geprüft am 2026-11-22 (nur lesend): Upstream-Hauptzweig (Commit bb0a87e, 14.11.2026) und die
  npm-Releases `baileys@7.0.0-rc14`/`6.7.24` nutzen ebenfalls `2.3000.1043857760`; Upstream-Schema
  `2.3000.1029496320`. Für die Kandidaten `2.3000.1055724655` und `2.3000.1055737332` gibt es dort
  keinen Beleg; der offizielle Generierungsweg (Extraktion aus WhatsApp Web) war in der
  Prüfumgebung nicht erreichbar. Daher keine Änderung an generierten Dateien oder der Version.
- Optional: `.github/workflows/waproto-monitor.yml` vergleicht wöchentlich mit dem Upstream und
  schreibt nur einen Hinweis (nur Leserechte, veröffentlicht nichts).

## v2.2.33 – Preserve Raw Carousel Transport

- Der automatische MD-Patch erhält rohe `interactiveMessage.carouselMessage`
  statt den Legacy-View-once-Patch für Einzelkarten darauf anzuwenden.
- Ausdrücklich umhüllte Karussells bleiben erhalten; Einzelkarten, Listen,
  Templates und normale Nachrichten behalten das bisherige Verhalten.
- Transporttests mit zwei Bildkarten, drei `single_select` und drei
  `cta_url`, echten Protobuf-Rundläufen und Metadatenerhalt.
- Die Darstellung auf iOS, Android und Web ist am jeweiligen Client zu
  prüfen. Ein erfolgreicher Transporttest ist keine Gerätebestätigung.

## v2.2.32 – Single-card Multi-Device Envelope

- Neuer opt-in Helper `prepareInteractiveMessageForMd(message)`, über den
  Paketexport und `lib/Utils/interactive-envelope.js` verfügbar, mit Typen.
- Eine interaktive GIF-/Video-Karte erhält genau einen MD-Umschlag; vorhandene
  View-once-/Ephemeral-Umschläge, Medien, Knöpfe, IDs und Zitate bleiben erhalten.
- Ergänzt fehlende Device-List-Metadaten ohne Netzwerkzugriff, Medienupload,
  Nachrichtenteilung oder automatische Knopf-/Socket-Änderungen.
- Echte Protobuf-Tests für GIF und zehn Knöpfe in einer Karte, Idempotenz,
  Metadatenerhalt und Ephemeral-Nachrichten; im veröffentlichten Paket enthalten.
- Knopfdarstellung bleibt clientabhängig. Dies ist keine Zusage, dass iOS
  Native-Flow-`single_select` dadurch unterstützt.

## v2.2.31 – Message Recovery & Decryption Stability

Behebt die Hauptursachen für dauerhaftes „Warte auf diese Nachricht" / "Waiting for this message".
Gefunden an einem Produktiv-Bot über die Signal-Schlüsseldateien (registrationId je Session).

### 🔐 Entschlüsseln: Gerät des Absenders bleibt erhalten
- `Utils/decode-wa-message.js`: `normalizeDecryptJid` benutzte `jidNormalizedUser` und strich damit die
  Gerätenummer weg. Ein `pkmsg` von WhatsApp Web (z. B. Gerät 5) baute seine Session im Datensatz von
  Gerät 0 (Handy) und wurde dort die offene Session; Nachrichten an das Handy waren danach mit dem
  Schlüssel des anderen Geräts verschlüsselt. Das Gerät kommt jetzt aus `participant`/`from` (auch
  wenn `participant_pn` keins trägt).

### 🔁 Retry / Neuzustellung
- `relayMessage`: bei gezielter Neuzustellung bleiben Server + JID des anfragenden Geräts erhalten.
  Vorher entstand im Gruppenzweig `<lid-nummer>:<gerät>@s.whatsapp.net` — eine Nummer, die es nicht gibt.
  (Gleiche Fix-Klasse wie in WhiskeySockets/Baileys 7.x: `devices.push({ …, jid: participant.jid })`.)
- `sendMessagesAgain`: Session des anfragenden Geräts unter **beiden** Adressen (LID + Telefonnummer)
  frisch, damit auch der normale Sendeweg die neue Session benutzt.
- Schlüssel aus der Retry-Anfrage selbst (`<keys>`) werden für den Neuaufbau benutzt — portiert aus
  WhiskeySockets/Baileys 7.0.0-rc14 (`extractE2ESessionFromRetryReceipt`, MIT). Ohne/fehlerhaft: wie bisher vom Server.
- Hauptgerät → an alle, Zweitgerät → gezielt (wie Upstream). In Gruppen beim „an alle" keine
  Neuabfrage der Gerätelisten aller Mitglieder (vermeidet `rate-overlimit`).
- Gezielte Neuzustellung scheitert nicht mehr an einer gedrosselten Gruppenabfrage.
- Sichtbarkeit: Zeile `[ONIMAI retry] resent|failed|limit|missing` (max. 30/min, aus mit `ONIMAI_LOG_RETRY_RESEND=0`),
  da der Baileys-Logger in Bots meist `silent` steht.

### 🗝️ Signal-Sessions
- `loadSession`: Ersatz nur noch durch DASSELBE Gerät unter der anderen Adresse (PN ↔ LID), nie durch Gerät 0.
- Session-Suche beim Entschlüsseln: dasselbe Gerät unter PN + LID statt Geräte 0–99 beider Adressen
  (vorher ~200 Lesezugriffe je Nachricht); Rückgriff auf Gerät 0 nur für Altbestand (siehe oben).
- Höchstens 40 Sessions je Datensatz auch beim Neuaufbau (`initOutgoing` kappte nicht: im Feld 1207 Sessions / 1 MB für ein Gerät).

### 🧩 Bisher nur per patch-package in Onimai, jetzt im Paket
- `generateWAMessageContent`: `interactiveMessage` / `viewOnceMessage*` werden durchgereicht (Multi-Buttons, Native Flow, Carousel).
- `process-message.js`: Umfrage-Stimmen warfen `ReferenceError` (`pollMsg` vor der Initialisierung benutzt).

### 📦 Fehlende Abhängigkeiten
- `lodash` (Utils/signal.js) und `lru-cache` (Utils/message-retry-manager.js) wurden benutzt, standen aber nicht in
  `dependencies`. Ein frisches `npm i @neelegirly/baileys` brach deshalb schon beim `require` ab (betraf auch 2.2.30) —
  in Bots fiel es nur nicht auf, weil andere Pakete beides mitbrachten. Jetzt deklariert (`lru-cache ^11.1.0` wie Upstream).

### Unverändert erhalten
NEELE-Message-IDs, QR-Branding, Pairing-Code, Store, Multi-/Single-File-Auth, CommonJS, WA-Web-Versionserkennung.
Kein Merge von Baileys 7.x — nur die oben genannten Fix-Klassen.

## v2.2.30

### 🔧 Fix: `fetchLatestWaWebVersion()` hat nie funktioniert

- Die Guard-Zeile prüfte `match?.match[1]` statt `match?.[1]`. `match` ist das Ergebnis von
  `String.prototype.match`, hat also keine Eigenschaft `.match` — der Zugriff warf bei **jedem**
  Aufruf `TypeError: Cannot read properties of undefined (reading '1')`. Der `try/catch` schluckte
  das und gab stumm die eingebaute Baseline mit `isLatest: false` zurück.
- Die Regex selbst war korrekt. Nach dem Fix liefert die Funktion die echte Live-`client_revision`
  von `https://web.whatsapp.com/sw.js`.
- Zusätzlich `String(data)` vor dem `.match()`, damit ein nicht-String-Body (je nach
  axios-`responseType`) nicht erneut in denselben stillen Fallback läuft.

### 📌 WA-Web-Baseline aktualisiert

- `lib/Defaults/baileys-version.json`: `2.3000.1035194821` → **`2.3000.1043857760`**.
- Reiner Offline-Fallback. Der reguläre Weg bleibt `fetchLatestBaileysVersion()`, das die Version
  zur Laufzeit zieht — der Wert greift nur, wenn beim Start die Versionsquelle nicht erreichbar ist.

### ⚖️ LICENSE: Upstream-Copyright wiederhergestellt

- Der MIT-Vermerk von Rajeh Taher/WhiskeySockets fehlte. MIT verlangt ihn bei substanziellen
  Teilen der Software — dieser Fork enthält solche. Steht jetzt wieder in `LICENSE`, zusammen
  mit dem Fork-Copyright und einem Hinweis auf die Herkunft.

### 🏷️ Klarere Fork-Abgrenzung

- README-Kopf mit deutlichem „Das hier ist **NICHT** WhiskeySockets/Baileys"-Block, inkl. Hinweis,
  wohin Bug-Reports gehören und warum Upstream-Issues hier oft nicht zutreffen.
- `description` und neue `contributors` in `package.json`; `author` → `Neele Girl (neelegirly)`.
- README-Versionsangaben waren seit 2.2.26 stehengeblieben (Badges, Installationsbefehle,
  Stack-Tabelle, Release-Notes) — jetzt auf `2.2.30 / 1.8.13 / 1.0.33` und die neue WA-Baseline.
- Bild/Logo und die inhaltliche Beschreibung des Forks bleiben unverändert.

### 🧷 Bewusst NICHT angefasst

- Message-ID-Logik (`generateMessageID`, `generateMessageIDV2`, `NEELE`-Signatur) — 1:1 wie in 2.2.29.
- QR-/Pairing-Flow, Noise-Handler, Auth-State, Signal-Layer.
- Kein Upstream-Merge: Der Fork weicht strukturell zu weit ab (eigener `Store`-Layer,
  `Socket/registration.js`, `Signal/WASignalGroup/`; Upstream 7.x nutzt `whatsapp-rust-bridge`
  und hat `Store` entfernt). Ein Merge würde den Fork zerlegen, ohne ein reales Problem zu lösen.

## v2.2.29

### 📱 Fix: instant device-change detection (no stale "Waiting for this message")

- On a contact’s `devices` notification, force-refresh that contact’s device list (bypassing the 5-min USER_DEVICES cache) so the next message reaches the new/changed device immediately.
- Fail-safe (try/catch, worst case one extra usync). Pairs with the existing trust-on-change identity handling so device switches recover cleanly.

## v2.2.28

### 🔗 Fix: dependency pin so the WFTM fix installs transitively

- Bumped declared `@neelegirly/libsignal` dependency (and matching override) 1.0.32 → **1.0.33**.
- Code identical to 2.2.27 — corrects metadata so a clean `npm install` resolves the intended versions.

## v2.2.27

### 🔓 Fix: peers stuck on "Waiting for this message" (outbound retry receipts)

- `sendMessagesAgain()` now falls back to the `messageRetryManager` recent-message
  cache when `getMessage` returns nothing. Previously, with the default
  `getMessage: async () => undefined`, every incoming retry receipt died with
  "message not available", leaving the **recipient** stuck on WhatsApp's
  "Waiting for this message" placeholder forever.
- Restores upstream Baileys behaviour. No security/E2E check is touched — only a
  message we just sent is re-encrypted for the **same** recipient via the normal
  `relayMessage` path.

## v2.2.26

### 🛠️ QR-/Pairing-Login-Fix + Self-Healing WA-Web-Version

- Fixed QR/pairing login that died with `statusCode 405` ("Multi-device mismatch") because of a stale WhatsApp-Web version. Baseline updated to `2.3000.1035194821`.
- `fetchLatestBaileysVersion()` now self-heals: it reads the upstream-maintained version pin instead of a dead neelegirly `/src/` URL (which 404'd and silently pinned a stale version).
- Message-ID logic (`NEELE` signature in `generateMessageID` / `generateMessageIDV2`) preserved 1:1.
- Refreshed README: version scheme (fork version vs. WA-Web baseline), message-ID note, install/update.
- Modernized boot banner with an honest WhatsApp-Web-baseline line.
- Companion stack aligned to `2.2.26 / 1.8.10 / 1.0.32`.

## v2.2.24-ecosystem-clean

### 💖 Neelegirly Ecosystem Clean Stability Update

- Removed workspace/core confusion from documentation.
- Clarified the 4-package architecture.
- Clarified that PM2 only runs the app.
- Clarified that WA-API handles sessions internally.
- Improved beginner-facing usage documentation.
