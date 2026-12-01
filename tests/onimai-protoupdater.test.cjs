'use strict'
/**
 * 🌸 Onimai-Versionswächter + ProtoUpdater (2.3.2)
 * Läuft ohne Netz: axios wird für jeden Fall ersetzt, der Extraktor arbeitet auf einem selbst gebauten Mini-Bundle.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const generics = require('../lib/Utils/generics')
const axios = require('axios')
const extrakt = require('../scripts/onimai-proto-extract.cjs')

const MITGELIEFERT = require('../lib/Defaults/baileys-version.json').version
const echtesGet = axios.default.get
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8')
const swMit = (revision) => `self.__swData=JSON.parse(/*BTDS*/"{\\"dynamic_data\\":{\\"SiteData\\":{\\"client_revision\\":${revision},\\"x\\":1}}}");`

function attrappe(swAntwort, pinAntwort) {
    const aufrufe = []
    axios.default.get = async (adresse, optionen) => {
        aufrufe.push({ adresse, optionen })
        const antwort = /sw\.js/.test(adresse) ? swAntwort : pinAntwort
        if (antwort instanceof Error) {
            throw antwort
        }
        return { data: antwort }
    }
    return aufrufe
}

test.afterEach(() => {
    axios.default.get = echtesGet
})

test('mitgelieferte Version ist eine echte WA-Web-Version (nicht die abgelaufene 1043857760)', () => {
    assert.equal(MITGELIEFERT.length, 3)
    assert.deepEqual(MITGELIEFERT.slice(0, 2), [2, 3000])
    assert.ok(MITGELIEFERT[2] > 1043857760, `mitgeliefert ${MITGELIEFERT.join('.')}`)
})

test('ohne Netz: mitgelieferte Version, isLatest false, Fehler gesetzt', async () => {
    attrappe(new Error('kein Netz'), new Error('kein Netz'))
    const r = await generics.fetchLatestBaileysVersion({ timeout: 5 })
    assert.deepEqual(r.version, MITGELIEFERT)
    assert.equal(r.isLatest, false)
    assert.equal(r.quelle, 'eingebaut')
    assert.ok(r.error)
})

test('WhatsApp Web neuer als mitgeliefert: WhatsApp Web gewinnt', async () => {
    attrappe(swMit(MITGELIEFERT[2] + 4321), { version: [2, 3000, 1043857760] })
    const r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, [2, 3000, MITGELIEFERT[2] + 4321])
    assert.equal(r.isLatest, true)
    assert.equal(r.quelle, 'whatsapp-web')
})

test('veralteter Upstream-Pin verdrängt nie eine neuere Version (Ursache des 405-Ausfalls)', async () => {
    attrappe(new Error('sw.js weg'), { version: [2, 3000, 1043857760] })
    const r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, MITGELIEFERT)
    assert.equal(r.isLatest, true, 'online erreichbar, nur älter')
    assert.equal(r.quelle, 'eingebaut')
})

test('Upstream-Pin neuer, sw.js nicht erreichbar: Pin gewinnt', async () => {
    attrappe(new Error('sw.js weg'), { version: [2, 3000, MITGELIEFERT[2] + 99] })
    const r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, [2, 3000, MITGELIEFERT[2] + 99])
    assert.equal(r.quelle, 'upstream-pin')
})

test('unplausible Werte werden verworfen (absurd groß, kaputt, falsche Form)', async () => {
    attrappe(swMit(99999999999), { version: 'kaputt' })
    let r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, MITGELIEFERT)
    attrappe('hier steht keine Revision', { version: [2, 3000] })
    r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, MITGELIEFERT)
    assert.equal(r.isLatest, false)
    attrappe(swMit(MITGELIEFERT[2]), { version: [2, 3000, -5] })
    r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, MITGELIEFERT)
    assert.equal(r.isLatest, true)
})

test('andere Versionsreihe vom Pin wird angenommen, wenn höher', async () => {
    attrappe(swMit(MITGELIEFERT[2]), { version: [2, 3001, 5] })
    const r = await generics.fetchLatestBaileysVersion({})
    assert.deepEqual(r.version, [2, 3001, 5])
})

test('sw.js-Abfrage: Browser-Kopfzeilen, Text-Antwort, Zeitgrenze und eigene Kopfzeilen bleiben erhalten', async () => {
    const aufrufe = attrappe(swMit(MITGELIEFERT[2] + 1), { version: MITGELIEFERT })
    await generics.fetchLatestBaileysVersion({ timeout: 1234, headers: { 'x-onimai': 'ja', 'user-agent': 'Eigen/1.0' } })
    const sw = aufrufe.find((a) => /sw\.js/.test(a.adresse))
    assert.ok(sw, 'sw.js wurde gefragt')
    assert.equal(sw.optionen.timeout, 1234)
    assert.equal(sw.optionen.responseType, 'text')
    assert.equal(sw.optionen.headers['sec-fetch-site'], 'same-origin')
    assert.equal(sw.optionen.headers['x-onimai'], 'ja')
    assert.equal(sw.optionen.headers['user-agent'], 'Eigen/1.0')
    const pin = aufrufe.find((a) => !/sw\.js/.test(a.adresse))
    assert.equal(pin.optionen.timeout, 1234)
})

test('Zeitgrenze ist Gesamtfrist: hängender Abruf (Signal ignoriert) endet trotzdem mit der mitgelieferten Version', async () => {
    const signale = []
    axios.default.get = (adresse, optionen) => {
        signale.push(optionen.signal)
        return new Promise(() => {})
    }
    const start = Date.now()
    const r = await generics.fetchLatestBaileysVersion({ timeout: 80 })
    const dauer = Date.now() - start
    assert.ok(dauer < 2000, `dauerte ${dauer} ms`)
    assert.deepEqual(r.version, MITGELIEFERT)
    assert.equal(r.isLatest, false)
    assert.equal(r.quelle, 'eingebaut')
    assert.equal(r.error.code, 'ETIMEDOUT')
    assert.equal(signale.length, 2, 'sw.js und Pin bekommen ein Signal')
    assert.ok(signale.every((s) => s && s.aborted), 'beide Abrufe wurden abgebrochen')
})

test('Zeitgrenze ist Gesamtfrist: echter Server, der die Antwort tröpfeln lässt (Leerlaufgrenze greift nie)', async () => {
    const http = require('http')
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' })
        const tropfen = setInterval(() => res.write('x'), 30)
        res.on('close', () => clearInterval(tropfen))
    })
    await new Promise((fertig) => server.listen(0, '127.0.0.1', fertig))
    const lokal = `http://127.0.0.1:${server.address().port}/`
    axios.default.get = (adresse, optionen) => echtesGet.call(axios.default, lokal, optionen)
    try {
        const start = Date.now()
        const r = await generics.fetchLatestBaileysVersion({ timeout: 300 })
        const dauer = Date.now() - start
        assert.ok(dauer < 3000, `dauerte ${dauer} ms`)
        assert.deepEqual(r.version, MITGELIEFERT)
        assert.equal(r.isLatest, false)
        assert.ok(r.error)
    }
    finally {
        server.closeAllConnections?.()
        await new Promise((fertig) => server.close(fertig))
    }
})

test('Signal des Aufrufers bricht weiterhin ab; ohne Zeitgrenze bleibt das Signal unverändert', async () => {
    axios.default.get = (adresse, optionen) => new Promise((_, ablehnen) => {
        const s = optionen.signal
        const weg = () => ablehnen(Object.assign(new Error('abgebrochen'), { code: 'ERR_CANCELED' }))
        if (s.aborted) {
            weg()
        }
        else {
            s.addEventListener('abort', weg)
        }
    })
    const eigen = new AbortController()
    setTimeout(() => eigen.abort(), 20)
    const start = Date.now()
    const r = await generics.fetchLatestBaileysVersion({ timeout: 60000, signal: eigen.signal })
    assert.ok(Date.now() - start < 2000)
    assert.equal(r.isLatest, false)
    assert.equal(r.error.code, 'ERR_CANCELED')

    const aufrufe = attrappe(swMit(MITGELIEFERT[2] + 1), { version: MITGELIEFERT })
    const nurEigen = new AbortController()
    await generics.fetchLatestBaileysVersion({ signal: nurEigen.signal })
    assert.ok(aufrufe.every((a) => a.optionen.signal === nurEigen.signal))
})

test('fetchLatestWaWebVersion ohne Argument wirft nicht und liest unmaskierte Revision', async () => {
    attrappe('{"client_revision": 1060000000}', null)
    const r = await generics.fetchLatestWaWebVersion()
    assert.deepEqual(r.version, [2, 3000, 1060000000])
    assert.equal(r.isLatest, true)
})

test('Extraktor: client_revision und Bundle-Adresse aus sw.js', () => {
    assert.equal(extrakt.revisionAusServiceWorker(swMit(1056633114)), 1056633114)
    assert.equal(extrakt.revisionAusServiceWorker('{"client_revision":1056633115}'), 1056633115)
    assert.throws(() => extrakt.revisionAusServiceWorker('nichts'), /client_revision/)
    const sw = '/*BTDS*/importScripts("https:\\/\\/static.whatsapp.net\\/rsrc.php\\/v4\\/yh\\/r\\/Probe.js");'
    assert.equal(extrakt.bundleAdresseAusServiceWorker(sw), 'https://static.whatsapp.net/rsrc.php/v4/yh/r/Probe.js')
    assert.throws(() => extrakt.bundleAdresseAusServiceWorker('importScripts("https://boese.example/x.js");'), /nicht erlaubt/)
    assert.throws(() => extrakt.bundleAdresseAusServiceWorker('kein import'), /importScripts/)
})

test('Extraktor: nur https://*.whatsapp.com|net', () => {
    assert.ok(extrakt.pruefeAdresse('https://web.whatsapp.com/sw.js'))
    assert.ok(extrakt.pruefeAdresse('https://static.whatsapp.net/x.js'))
    assert.throws(() => extrakt.pruefeAdresse('http://web.whatsapp.com/sw.js'), /nicht erlaubt/)
    assert.throws(() => extrakt.pruefeAdresse('https://whatsapp.com.boese.de/x.js'), /nicht erlaubt/)
    assert.throws(() => extrakt.pruefeAdresse('https://boesewhatsapp.com/x.js'), /nicht erlaubt/)
})

test('Extraktor: Baumläufer besucht Kinder vor dem Knoten (wie acorn-walk) und liefert Vorfahren', () => {
    const baum = { type: 'A', kind: { type: 'B', blatt: { type: 'C' } }, liste: [{ type: 'D' }] }
    const reihenfolge = []
    extrakt.laufeEinfach(baum, { A: () => reihenfolge.push('A'), B: () => reihenfolge.push('B'), C: () => reihenfolge.push('C'), D: () => reihenfolge.push('D') })
    assert.deepEqual(reihenfolge, ['C', 'B', 'D', 'A'])
    let vorfahren = null
    extrakt.laufeMitVorfahren(baum, { C: (_k, anc) => { vorfahren = anc.map((x) => x.type) } })
    assert.deepEqual(vorfahren, ['A', 'B', 'C'])
})

let acorn = null
try {
    acorn = require('acorn')
}
catch (_e) {
    acorn = null
}

test('Extraktor: Mini-Bundle ergibt genau das erwartete Schema (proto3, REQUIRED → optional)', { skip: acorn ? false : 'acorn fehlt (devDependency, nur mit npm ci ohne --omit=dev)' }, () => {
    const r = extrakt.protoAusBundle(fixture('onimai-protoupdater-bundle.txt'), '2.3000.1000000001', { acorn })
    assert.equal(r.proto, fixture('onimai-protoupdater-erwartet.proto'))
    assert.equal(r.module, 1)
    assert.deepEqual(r.warnungen, [])
    assert.throws(() => extrakt.protoAusBundle('var x=1', '2.3000.1000000001', { acorn }), /keine Protobuf-Module/)
    assert.throws(() => extrakt.protoAusBundle('var x=1', '2.3000.x', { acorn }), /ungültige Version/)
})

test('Schema-Prüfung: mitgeliefertes WAProto ist gültig, Mini-Schema nicht (Pflichttypen fehlen)', () => {
    const mitgeliefert = fs.readFileSync(path.join(__dirname, '..', 'WAProto', 'WAProto.proto'), 'utf8')
    const gut = extrakt.schemaPruefen(mitgeliefert, mitgeliefert)
    assert.equal(gut.ok, true, gut.fehler.join('; '))
    const schlecht = extrakt.schemaPruefen(fixture('onimai-protoupdater-erwartet.proto'), mitgeliefert)
    assert.equal(schlecht.ok, false)
    assert.ok(schlecht.fehler.some((f) => /Pflichttyp fehlt: proto\.Message/.test(f)))
    assert.ok(schlecht.fehler.some((f) => /90 %/.test(f)))
})

test('Schema-Vergleich: neue, geänderte und entfernte Felder, Enum-Werte', () => {
    const alt = fixture('onimai-protoupdater-erwartet.proto')
    const neu = alt
        .replace('/// WhatsApp Version: 2.3000.1000000001', '/// WhatsApp Version: 2.3000.1000000002')
        .replace('    optional string text = 1;', '    optional string text = 1;\n    optional bool funkelt = 8;')
        .replace('        MINT = 2;', '        MINT = 2;\n        PFIRSICH = 3;')
        .replace('    map<string, uint32> karte = 2;\n', '')
        .replace('optional int64 wert = 1;', 'optional uint64 wert = 1;')
    const v = extrakt.schemaVergleichen(alt, neu)
    assert.equal(v.altVersion, '2.3000.1000000001')
    assert.equal(v.neuVersion, '2.3000.1000000002')
    assert.deepEqual(v.neueFelder, ['proto.Probe.funkelt = 8 (optional bool)'])
    assert.deepEqual(v.entfernteFelder, ['proto.Huelle.karte = 2'])
    assert.deepEqual(v.geaenderteFelder, ['proto.Probe.Teil.wert: optional int64 = 1 → optional uint64 = 1'])
    assert.deepEqual(v.neueEnumWerte, ['proto.Probe.FarbeType.PFIRSICH = 3'])
    const text = extrakt.berichtText(v)
    assert.match(text, /Neue Felder: 1/)
    assert.match(text, /proto\.Probe\.funkelt/)
})
