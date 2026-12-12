'use strict'
// Schlüsselabruf beim Nachsenden (Retry): WhatsApp lehnt seit Anfang 12/2026 eine Abfrage, die eine
// Telefonnummer-Adresse eines LID-Kontakts enthält, als Ganzes mit "bad-request" ab. assertSessions holt dann
// zuerst alles ohne diese Nummern und danach die Schlüssel für die Nummern über die LID — eingespielt direkt unter
// der Nummer, als EIGENE Session (eigener Einmal-Prekey, eigener baseKey).
// Geprüft wird der echte Funktionsrumpf aus lib/Socket/messages-send.js: mit dem echten Signal-Repository dieses
// Forks auf beiden Seiten (Absender und Empfänger) und echten Schlüsseln; nur das Netz ist eine Attrappe.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { Boom } = require('@hapi/boom')
const WABinary_1 = require('../lib/WABinary')
const Utils_1 = require('../lib/Utils')
const { makeLibSignalRepository } = require('../lib/Signal/libsignal')
const { Curve, signedKeyPair } = require('../lib/Utils/crypto')
const libsignal = require('@neelegirly/libsignal')

const quelle = fs.readFileSync(path.join(__dirname, '..', 'lib', 'Socket', 'messages-send.js'), 'utf8')
const start = quelle.indexOf('    const assertSessions = async (jids, force) => {')
const ende = quelle.indexOf('    /** Send Peer Operation */')
assert.ok(start > 0 && ende > start, 'assertSessions nicht gefunden')
const rumpf = quelle.slice(start, ende)

// erfundene Nummern (Vorwahl 555, Amt 010 gibt es nicht)
const NUMMER = '15550100001' // Empfänger, Nummer-Adresse
const LID = '95300000000001' // derselbe Empfänger, LID-Adresse
const FREMD = '15550100002' // Kontakt ohne LID-Zuordnung
const ABSENDER = '15550100009'

function konto () {
  const daten = {}
  const keys = {
    get: async (typ, ids) => Object.fromEntries(ids.filter((id) => daten[`${typ}/${id}`] != null).map((id) => [id, daten[`${typ}/${id}`]])),
    set: async (o) => {
      for (const typ in o) {
        for (const id in o[typ]) {
          if (o[typ][id] == null) delete daten[`${typ}/${id}`]
          else daten[`${typ}/${id}`] = o[typ][id]
        }
      }
    }
  }
  const identitaet = Curve.generateKeyPair()
  const creds = { signedIdentityKey: identitaet, signedPreKey: signedKeyPair(identitaet, 1), registrationId: 4711 }
  return { creds, keys }
}

// Empfänger mit einem Vorrat an Einmal-Prekeys; jede Abfrage verbraucht einen neuen (wie der Server)
function empfaenger () {
  const k = konto()
  const repo = makeLibSignalRepository({ creds: k.creds, keys: k.keys })
  let naechsterPrekey = 10
  const zahl = (n, len) => { const b = Buffer.alloc(len); b.writeUIntBE(n, 0, len); return b }
  const bundleKnoten = async (jid) => {
    const id = naechsterPrekey++
    const pk = Curve.generateKeyPair()
    await k.keys.set({ 'pre-key': { [id]: pk } })
    return {
      tag: 'user',
      attrs: { jid },
      content: [
        { tag: 'registration', attrs: {}, content: zahl(k.creds.registrationId, 4) },
        { tag: 'identity', attrs: {}, content: k.creds.signedIdentityKey.public },
        { tag: 'skey', attrs: {}, content: [
          { tag: 'id', attrs: {}, content: zahl(k.creds.signedPreKey.keyId, 3) },
          { tag: 'value', attrs: {}, content: k.creds.signedPreKey.keyPair.public },
          { tag: 'signature', attrs: {}, content: k.creds.signedPreKey.signature }
        ] },
        { tag: 'key', attrs: {}, content: [
          { tag: 'id', attrs: {}, content: zahl(id, 3) },
          { tag: 'value', attrs: {}, content: pk.public }
        ] }
      ]
    }
  }
  return { repo, bundleKnoten }
}

const antwort = (users) => ({ tag: 'iq', attrs: {}, content: [{ tag: 'list', attrs: {}, content: users }] })

async function aufbau ({ ablehnen = 'pn-mit-lid', fehlerText = 'bad-request', fehlerCode = 400, zweiteScheitert = false, antwortJid = (j) => j } = {}) {
  const ab = konto()
  await ab.keys.set({
    'pn-mapping': { [`${NUMMER}@s.whatsapp.net`]: { lid: `${LID}@lid` } },
    'lid-mapping': { [`${LID}@lid`]: { pn: `${NUMMER}@s.whatsapp.net` } }
  })
  const signalRepository = makeLibSignalRepository({ creds: ab.creds, keys: ab.keys })
  const em = empfaenger()
  const anfragen = []
  const query = async (node) => {
    const liste = node.content[0].content.map((u) => u.attrs.jid)
    anfragen.push(liste)
    const hatNummerMitLid = liste.some((j) => j.endsWith('@s.whatsapp.net') && j.startsWith(NUMMER))
    const hatNummer = liste.some((j) => j.endsWith('@s.whatsapp.net'))
    if ((ablehnen === 'pn-mit-lid' && hatNummerMitLid) || (ablehnen === 'jede-nummer' && hatNummer) ||
      (zweiteScheitert && anfragen.length > 1)) {
      throw new Boom(fehlerText, { data: fehlerCode })
    }
    const users = []
    for (const jid of liste) users.push(await em.bundleKnoten(antwortJid(jid)))
    return antwort(users)
  }
  const logger = { debug () {}, warn () {}, info () {}, trace () {}, error () {} }
  // eslint-disable-next-line no-new-func
  const assertSessions = new Function('WABinary_1', 'authState', 'signalRepository', 'query', 'Utils_1', 'logger',
    rumpf + '\nreturn assertSessions')(WABinary_1, { creds: ab.creds, keys: ab.keys }, signalRepository, query, Utils_1, logger)
  const baseKey = async (adresse) => {
    const roh = (await ab.keys.get('session', [adresse]))[adresse]
    const offen = roh ? libsignal.SessionRecord.deserialize(roh).getOpenSession() : null
    return offen ? Buffer.from(offen.indexInfo.baseKey).toString('hex') : null
  }
  return { assertSessions, anfragen, signalRepository, em, baseKey }
}

const LID_D = `${LID}:5@lid`
const PN_D = `${NUMMER}:5@s.whatsapp.net`

test('WhatsApp nimmt Nummer und LID an: eine Abfrage wie bisher', async () => {
  const t = await aufbau({ ablehnen: 'nie' })
  assert.strictEqual(await t.assertSessions([LID_D, PN_D], true), true)
  assert.strictEqual(t.anfragen.length, 1)
})

test('bad-request: LID-Adresse direkt, Nummer über die LID — zwei unabhängige Sessions (eigener baseKey)', async () => {
  const t = await aufbau()
  assert.strictEqual(await t.assertSessions([LID_D, PN_D], true), true)
  assert.strictEqual(t.anfragen.length, 3)
  assert.deepStrictEqual(t.anfragen.slice(1), [[LID_D], [LID_D]])
  const a = await t.baseKey(`${LID}.5`)
  const b = await t.baseKey(`${NUMMER}.5`)
  assert.ok(a && b, 'beide Adressen haben eine offene Session')
  assert.notStrictEqual(a, b, 'keine geteilte Kette')
})

test('echte Zustellung: abwechselnd über LID und Nummer an dasselbe Gerät — der Empfänger entschlüsselt alles', async () => {
  const t = await aufbau()
  await t.assertSessions([LID_D, PN_D], true)
  const absenderJid = `${ABSENDER}:0@s.whatsapp.net`
  for (const [ziel, text] of [[LID_D, 'über LID'], [PN_D, 'über Nummer'], [LID_D, 'nochmal LID'], [PN_D, 'nochmal Nummer']]) {
    const { type, ciphertext } = await t.signalRepository.encryptMessage({ jid: ziel, data: Buffer.from(text) })
    const klar = await t.em.repo.decryptMessage({ jid: absenderJid, type, ciphertext })
    assert.strictEqual(Buffer.from(klar).toString(), text)
  }
})

test('Retry mit Schlüsselbündel: Session unter der LID bleibt, nur die Nummer wird über die LID geholt', async () => {
  const t = await aufbau()
  // sendMessagesAgain spielt das Bündel aus der Retry-Anfrage unter der LID ein und fragt nur die Nummer an
  await Utils_1.parseAndInjectE2ESessions(antwort([await t.em.bundleKnoten(LID_D)]), t.signalRepository)
  const vorher = await t.baseKey(`${LID}.5`)
  assert.ok(vorher)
  assert.strictEqual(await t.assertSessions([PN_D], true), true)
  assert.deepStrictEqual(t.anfragen.slice(1), [[LID_D]])
  assert.strictEqual(await t.baseKey(`${LID}.5`), vorher, 'Bündel-Session unter der LID unangetastet')
  const pn = await t.baseKey(`${NUMMER}.5`)
  assert.ok(pn && pn !== vorher)
})

test('Hauptgerät ohne Geräteteil: Rückfall fragt die LID von Gerät 0 ab und spielt unter Nummer.0 ein', async () => {
  const t = await aufbau()
  assert.strictEqual(await t.assertSessions([`${LID}@lid`, `${NUMMER}@s.whatsapp.net`], true), true)
  assert.deepStrictEqual(t.anfragen.slice(1), [[`${LID}@lid`], [`${LID}@lid`]])
  const pn = await t.baseKey(`${NUMMER}.0`)
  assert.ok(pn)
  assert.notStrictEqual(pn, await t.baseKey(`${LID}.0`))
})

test('gemischt: Nummer ohne LID bleibt direkt, Nummer mit LID geht über die LID; fehlende LID-Session kommt mit', async () => {
  const t = await aufbau()
  const fremd = `${FREMD}:3@s.whatsapp.net`
  assert.strictEqual(await t.assertSessions([PN_D, fremd], true), true)
  assert.deepStrictEqual(t.anfragen.slice(1), [[fremd, LID_D], [LID_D]])
  assert.ok(await t.baseKey(`${FREMD}.3`))
  const pn = await t.baseKey(`${NUMMER}.5`)
  const lid = await t.baseKey(`${LID}.5`)
  assert.ok(pn && lid, 'Nummer und LID haben je eine Session')
  assert.notStrictEqual(pn, lid, 'eigene Sessions, keine Kopie')
})

test('erste Nachricht über die Nummer, Antwort kommt über die LID (migrateSession): weiter abwechselnd zustellbar', async () => {
  const t = await aufbau()
  const pnJid = `${NUMMER}@s.whatsapp.net`
  const lidJid = `${LID}@lid`
  assert.strictEqual(await t.assertSessions([pnJid], true), true)
  // messages-recv ruft bei jeder Nachricht über die LID mit sender_pn migrateSession(PN → LID) auf; das darf die
  // eigene LID-Session nicht durch eine Kopie der Nummer-Session ersetzen
  await t.signalRepository.migrateSession(pnJid, lidJid)
  assert.notStrictEqual(await t.baseKey(`${NUMMER}.0`), await t.baseKey(`${LID}.0`))
  const absenderJid = `${ABSENDER}:0@s.whatsapp.net`
  for (const [ziel, text] of [[pnJid, 'eins'], [lidJid, 'zwei'], [pnJid, 'drei'], [lidJid, 'vier']]) {
    const { type, ciphertext } = await t.signalRepository.encryptMessage({ jid: ziel, data: Buffer.from(text) })
    const klar = await t.em.repo.decryptMessage({ jid: absenderJid, type, ciphertext })
    assert.strictEqual(Buffer.from(klar).toString(), text)
  }
})

test('Antwort passt nicht zur Anfrage: ursprünglicher Fehler, unter der Nummer wird nichts angelegt', async () => {
  const t = await aufbau({ antwortJid: (j) => j.replace('@lid', '@hosted.lid') })
  await assert.rejects(t.assertSessions([PN_D], true), /bad-request/)
  assert.strictEqual(await t.baseKey(`${NUMMER}.5`), null)
})

test('Nummer ohne bekannte LID: kein Rückfall, der Fehler bleibt sichtbar', async () => {
  const t = await aufbau({ ablehnen: 'jede-nummer' })
  await assert.rejects(t.assertSessions([`${FREMD}:3@s.whatsapp.net`], true), /bad-request/)
  assert.strictEqual(t.anfragen.length, 1)
})

test('zweite Abfrage scheitert auch: Fehler geht weiter, unter der Nummer wird nichts geschrieben', async () => {
  const t = await aufbau({ zweiteScheitert: true })
  await assert.rejects(t.assertSessions([PN_D], true), /bad-request/)
  assert.strictEqual(await t.baseKey(`${NUMMER}.5`), null)
})

test('direkte Abfrage entfällt (LID aus dem Bündel), LID-Abfrage scheitert: Fehler geht weiter, nichts unter der Nummer', async () => {
  const t = await aufbau({ zweiteScheitert: true })
  await Utils_1.parseAndInjectE2ESessions(antwort([await t.em.bundleKnoten(LID_D)]), t.signalRepository)
  const vorher = await t.baseKey(`${LID}.5`)
  await assert.rejects(t.assertSessions([PN_D], true), /bad-request/)
  assert.deepStrictEqual(t.anfragen.slice(1), [[LID_D]])
  assert.strictEqual(await t.baseKey(`${NUMMER}.5`), null)
  assert.strictEqual(await t.baseKey(`${LID}.5`), vorher)
})

test('anderer Fehler wird unverändert weitergereicht, kein zweiter Versuch', async () => {
  const t = await aufbau({ fehlerText: 'item-not-found', fehlerCode: 404 })
  await assert.rejects(t.assertSessions([LID_D, PN_D], true), /item-not-found/)
  assert.strictEqual(t.anfragen.length, 1)
})

test('ohne force: vorhandene Sessions bleiben, keine neue Abfrage', async () => {
  const t = await aufbau()
  await t.assertSessions([LID_D, PN_D], true)
  const a = await t.baseKey(`${LID}.5`)
  const b = await t.baseKey(`${NUMMER}.5`)
  const zahl = t.anfragen.length
  assert.strictEqual(await t.assertSessions([LID_D, PN_D], false), false)
  assert.strictEqual(t.anfragen.length, zahl)
  assert.strictEqual(await t.baseKey(`${LID}.5`), a)
  assert.strictEqual(await t.baseKey(`${NUMMER}.5`), b)
})
