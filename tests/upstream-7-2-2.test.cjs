'use strict'
/**
 * Regressionstests zu 2.6.0: Korrekturen aus WhiskeySockets 7.2.0–7.2.2 und eigene Funde (LID-Zuordnung).
 * Läuft durch den echten Socket gegen eine WhatsApp-Attrappe auf 127.0.0.1 (tests/hilfe/wa-attrappe.cjs).
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { lib, proto, ICH, start, warte, sleep, ergebnis, fehler, gegenstelle, speicher, nachAussen, aufraeumen, getBinaryNodeChild, getBinaryNodeChildren } = require('./hilfe/wa-attrappe.cjs')
const { makeLibSignalRepository } = require('../lib/Signal/libsignal')
const media = require('../lib/Utils/messages-media')

const PEER = { pn: '15550100001', lid: '95300000000001' }
const DRITTER = { pn: '15550100002', lid: '95300000000002' }
const S = 's.whatsapp.net'
test.after(aufraeumen)

const textKnoten = (attrs, text = 'hallo') => ({
	tag: 'message',
	attrs: { id: 'A1', t: '1700000000', type: 'text', ...attrs },
	content: [{ tag: 'plaintext', attrs: {}, content: proto.Message.encode({ conversation: text }).finish() }]
})
const acks = (t, id) => t.server.nodes.filter((n) => n.tag === 'ack' && n.attrs.id === id)

// ── LID-Zuordnung ───────────────────────────────────────────────────────────
test('LID: eigene Nachricht vom Handy ordnet peer_recipient_pn dem EMPFÄNGER zu, nie der eigenen LID', async () => {
	const t = await start()
	await warte(() => t.keys.daten[`lid-mapping/${ICH.lid}@lid`], 'eigene Zuordnung gespeichert')
	const empfangen = []
	t.sock.ev.on('messages.upsert', ({ messages }) => empfangen.push(...messages))
	t.server.sende(textKnoten({ from: `${ICH.lid}@lid`, recipient: `${PEER.lid}@lid`, peer_recipient_pn: `${PEER.pn}@${S}` }))
	await warte(() => acks(t, 'A1').length, 'Nachricht quittiert')
	assert.equal(t.keys.daten[`lid-mapping/${ICH.lid}@lid`].pn, `${ICH.pn}@${S}`, 'eigene LID zeigt weiter auf die eigene Nummer')
	assert.equal(t.keys.daten[`lid-mapping/${PEER.lid}@lid`].pn, `${PEER.pn}@${S}`)
	assert.equal(t.keys.daten[`pn-mapping/${PEER.pn}@${S}`].lid, `${PEER.lid}@lid`)
	await warte(() => empfangen.length, 'Nachricht zugestellt')
	assert.equal(empfangen[0].key.fromMe, true)
	assert.equal(empfangen[0].key.remoteJid, `${PEER.pn}@${S}`, 'Chat bleibt der Gesprächspartner')
	await t.stop()
})

test('LID: fremde Nachricht mit sender_pn wird wie bisher gelernt', async () => {
	const t = await start()
	t.server.sende(textKnoten({ from: `${PEER.lid}@lid`, sender_pn: `${PEER.pn}@${S}` }))
	await warte(() => acks(t, 'A1').length, 'quittiert')
	assert.equal(t.keys.daten[`lid-mapping/${PEER.lid}@lid`].pn, `${PEER.pn}@${S}`)
	await t.stop()
})

test('LID: ein gefälschtes Anruf-Angebot ändert keine Zuordnung (GHSA-gr39-hf76-ppfv)', async () => {
	const t = await start({ vorbelegt: { 'lid-mapping': { [`${PEER.lid}@lid`]: { lid: `${PEER.lid}@lid`, pn: `${PEER.pn}@${S}` } }, 'pn-mapping': { [`${PEER.pn}@${S}`]: { lid: `${PEER.lid}@lid`, pn: `${PEER.pn}@${S}` } } } })
	await warte(() => t.keys.daten[`lid-mapping/${ICH.lid}@lid`], 'eigene Zuordnung')
	const anrufe = []
	t.sock.ev.on('call', (c) => anrufe.push(...c))
	for (const [id, opfer] of [['C1', PEER.lid], ['C2', ICH.lid]]) {
		t.server.sende({ tag: 'call', attrs: { id, from: `${DRITTER.lid}@lid`, t: '1700000000' }, content: [{ tag: 'offer', attrs: { 'call-id': id, 'call-creator': `${opfer}@lid`, caller_pn: `${DRITTER.pn}@${S}` } }] })
		await warte(() => acks(t, id).length, 'Anruf quittiert')
	}
	assert.equal(anrufe.length, 2, 'Anruf-Ereignis kommt weiter')
	assert.equal(t.keys.daten[`lid-mapping/${PEER.lid}@lid`].pn, `${PEER.pn}@${S}`)
	assert.equal(t.keys.daten[`lid-mapping/${ICH.lid}@lid`].pn, `${ICH.pn}@${S}`)
	assert.equal(t.keys.daten[`pn-mapping/${DRITTER.pn}@${S}`], undefined)
	await t.stop()
})

test('LID: widersprüchlicher Alt-Eintrag (Nummer → eigene LID) wird nicht benutzt, sondern neu abgefragt', async () => {
	const keys = speicher()
	await keys.set({
		'pn-mapping': { [`${PEER.pn}@${S}`]: { lid: `${ICH.lid}@lid`, pn: `${PEER.pn}@${S}` }, [`${ICH.pn}@${S}`]: { lid: `${ICH.lid}@lid` } },
		'lid-mapping': { [`${ICH.lid}@lid`]: { lid: `${ICH.lid}@lid`, pn: `${ICH.pn}@${S}` } }
	})
	const anfragen = []
	const repo = makeLibSignalRepository({ creds: {}, keys }, undefined, async (pns) => { anfragen.push(...pns); return [{ pn: pns[0], lid: `${PEER.lid}@lid` }] })
	assert.equal(await repo.lidMapping.getLIDForPN(`${ICH.pn}@${S}`), `${ICH.lid}@lid`, 'stimmiger Eintrag ohne Abfrage')
	assert.deepEqual(anfragen, [])
	assert.equal(await repo.lidMapping.getLIDForPN(`${PEER.pn}:4@${S}`), `${PEER.lid}@lid`)
	assert.equal(await repo.lidMapping.getLIDForPN(`${PEER.pn}@${S}`), `${PEER.lid}@lid`)
	assert.equal(anfragen.length, 1, 'danach geheilt')
	// ohne Gegen-Eintrag gilt die Zuordnung wie bisher
	await keys.set({ 'pn-mapping': { [`${DRITTER.pn}@${S}`]: { lid: `${DRITTER.lid}@lid` } } })
	assert.equal(await repo.lidMapping.getLIDForPN(`${DRITTER.pn}@${S}`), `${DRITTER.lid}@lid`)
})

// ── Empfang ─────────────────────────────────────────────────────────────────
test('Retry-Grenze hält: nach maxMsgRetryCount keine weitere Anfrage, auch wenn die Nachricht erneut kommt', async () => {
	const immer = { get: () => true, set () {}, del () {} } // Platzhalter-Anfrage ans Handy überspringen (5 s Wartezeit)
	const t = await start({ config: { maxMsgRetryCount: 2, placeholderResendCache: immer } })
	const kaputt = { tag: 'message', attrs: { id: 'R1', from: `${PEER.pn}@${S}`, t: '1700000000', type: 'text' }, content: [{ tag: 'enc', attrs: { v: '2', type: 'msg' }, content: Buffer.from('kaputt-kaputt') }] }
	for (let i = 1; i <= 6; i++) {
		t.server.sende(kaputt)
		await warte(() => acks(t, 'R1').length >= i, `Zustellung ${i} quittiert`)
		await sleep(30)
	}
	const anfragen = t.server.nodes.filter((n) => n.tag === 'receipt' && n.attrs.type === 'retry')
	assert.deepEqual(anfragen.map((n) => getBinaryNodeChild(n, 'retry').attrs.count), ['1', '2'])
	await t.stop()
})

test('encrypt-Meldung ohne <count>: quittiert, kein Fehler, kein Hochladen', async () => {
	const t = await start()
	const vorher = t.warnungen.length
	t.server.sende({ tag: 'notification', attrs: { id: 'E1', from: S, type: 'encrypt', t: '1' }, content: [{ tag: 'digest', attrs: {} }] })
	await warte(() => acks(t, 'E1').length, 'quittiert')
	await sleep(20) // ein Fehler würde erst nach der Quittung gemeldet
	assert.deepEqual(t.warnungen.slice(vorher), [])
	await t.stop()
})

test('server_sync: alle genannten Sammlungen werden abgeglichen', async () => {
	const t = await start()
	t.server.sende({ tag: 'notification', attrs: { id: 'Y1', from: S, type: 'server_sync', t: '1' }, content: ['regular', 'critical_block', 'regular'].map((name) => ({ tag: 'collection', attrs: { name, version: '5' } })) })
	const anfrage = await warte(() => t.server.nodes.find((n) => n.attrs.xmlns === 'w:sync:app:state'), 'Abgleich angefragt')
	const namen = getBinaryNodeChildren(getBinaryNodeChild(anfrage, 'sync'), 'collection').map((c) => c.attrs.name)
	assert.deepEqual(namen, ['regular', 'critical_block'])
	await t.stop()
})

test('Nachlieferung: nach jedem Paket das nächste anfragen, bis die Ende-Meldung kommt', async () => {
	const t = await start({ nachlieferungFertig: false })
	const anfragen = () => t.server.nodes.filter((n) => n.tag === 'ib' && getBinaryNodeChild(n, 'offline_batch')).length
	t.server.sende(textKnoten({ from: `${PEER.pn}@${S}`, id: 'O0', offline: '0' }))
	await sleep(160)
	assert.equal(anfragen(), 0, 'ohne offline_preview keine Anfrage')
	t.server.sende({ tag: 'ib', attrs: { from: S }, content: [{ tag: 'offline_preview', attrs: { count: '230', message: '230' } }] })
	await warte(() => anfragen() === 1, 'erstes Paket')
	for (let i = 1; i <= 5; i++) t.server.sende(textKnoten({ from: `${PEER.pn}@${S}`, id: `O${i}`, offline: '0' }))
	await warte(() => anfragen() === 2, 'zweites Paket')
	await sleep(250)
	assert.equal(anfragen(), 2, 'ohne neue Stanzas keine weitere Anfrage (keine Schleife)')
	t.server.sende(textKnoten({ from: `${PEER.pn}@${S}`, id: 'O6', offline: '0' }))
	await warte(() => anfragen() === 3, 'drittes Paket')
	t.server.sende(textKnoten({ from: `${PEER.pn}@${S}`, id: 'O7', offline: '0' }))
	t.server.sende({ tag: 'ib', attrs: { from: S }, content: [{ tag: 'offline', attrs: { count: '7' } }] })
	await warte(() => t.updates.some((u) => u.receivedPendingNotifications), 'Ende gemeldet')
	await sleep(250)
	assert.equal(anfragen(), 3, 'nach dem Ende keine Anfrage mehr')
	await t.stop()
})

test('Nachlieferung: scheitert die Anfrage, wächst der Abstand bis 30 s; nach Erfolg und Ende beginnt er von vorn', async (tt) => {
	const t = await start({ nachlieferungFertig: false })
	const vorschau = () => t.server.sende({ tag: 'ib', attrs: { from: S }, content: [{ tag: 'offline_preview', attrs: { count: '9', message: '9' } }] })
	const anfragen = () => t.server.nodes.filter((n) => n.tag === 'ib' && getBinaryNodeChild(n, 'offline_batch')).length
	const echt = globalThis.setTimeout
	const abstaende = []
	let laeuft = true
	// nur die Wiederholungen der Nachlieferung abkürzen, ihre gewünschte Dauer mitschreiben
	globalThis.setTimeout = (f, ms, ...a) => {
		if (!/requestOfflineBatch/.test(new Error().stack)) return echt(f, ms, ...a)
		if (!/at promiseTimeout|at delayCancellable/.test(new Error().stack)) { abstaende.push(ms); ms = laeuft ? 1 : 60_000 }
		return echt(f, ms, ...a)
	}
	tt.after(() => { globalThis.setTimeout = echt })
	const roh = t.sock.ws.socket
	const senden = roh.send
	// Die Daten gehen hinaus, damit der Zähler der Verschlüsselung stimmt; gemeldet wird ein Fehler.
	const kaputt = function (d, cb) { return senden.call(roh, d, () => cb(new Error('Senden gescheitert'))) }
	roh.send = kaputt
	vorschau()
	await warte(() => abstaende.length >= 11, 'elf Wiederholungen')
	assert.deepEqual(abstaende.slice(0, 11), [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 30000, 30000])
	laeuft = false
	const vor = abstaende.length
	await warte(() => abstaende.length > vor, 'letzter Versuch wartet')
	const gesendet = anfragen()
	for (let i = 1; i <= 3; i++) t.server.sende(textKnoten({ from: `${PEER.pn}@${S}`, id: `W${i}`, offline: '0' }))
	await warte(() => t.server.nodes.filter((n) => n.attrs.id?.startsWith('W')).length >= 1, 'Nachrichten angekommen')
	await sleep(250)
	assert.equal(anfragen(), gesendet, 'neue Stanzas ziehen den nächsten Versuch nicht vor')
	// neue Vorschau: der alte Zähler ist weg, und nach einem Erfolg beginnt der Abstand wieder bei 100 ms
	abstaende.length = 0
	vorschau()
	await warte(() => abstaende.length === 1, 'neuer Anlauf')
	assert.deepEqual(abstaende, [100])
	roh.send = senden
	vorschau()
	await warte(() => anfragen() === gesendet + 2, 'Anfrage geht wieder hinaus')
	await sleep(50)
	assert.deepEqual(abstaende, [100], 'nach Erfolg keine Wiederholung')
	t.server.sende({ tag: 'ib', attrs: { from: S }, content: [{ tag: 'offline', attrs: { count: '9' } }] })
	await warte(() => t.updates.some((u) => u.receivedPendingNotifications), 'Ende gemeldet')
	assert.equal(anfragen(), gesendet + 2)
	globalThis.setTimeout = echt
	await t.stop()
})

test('Präsenz: creds.update ohne Namen sendet keine Präsenz, ein neuer Name schon', async () => {
	const t = await start()
	const praesenz = () => t.server.nodes.filter((n) => n.tag === 'presence' && n.attrs.type !== 'unavailable') // „unavailable“ kommt beim Verbinden
	t.sock.ev.emit('creds.update', { lastAccountSyncTimestamp: 5 })
	t.sock.ev.emit('creds.update', { me: { ...t.creds.me, name: 'Neuer Name' } })
	await warte(() => praesenz().length, 'Präsenz mit Namen')
	await sleep(50)
	assert.deepEqual(praesenz().map((n) => n.attrs), [{ name: 'Neuer Name' }])
	await t.stop()
})

// ── Verbindung ──────────────────────────────────────────────────────────────
test('Stream-Fehler: ohne Code 408 statt badSession, Konflikt und gelieferte Codes unverändert', () => {
	const code = (attrs, kinder) => lib.getErrorCodeFromStreamError({ tag: 'stream:error', attrs, content: kinder }).statusCode
	assert.equal(code({}, [{ tag: 'ack', attrs: {} }]), lib.DisconnectReason.connectionLost)
	assert.equal(code({}, undefined), lib.DisconnectReason.connectionLost)
	assert.equal(code({}, [{ tag: 'conflict', attrs: { type: 'replaced' } }]), lib.DisconnectReason.connectionReplaced)
	assert.equal(code({ code: '401' }, [{ tag: 'conflict', attrs: { type: 'device_removed' } }]), 401)
	assert.equal(code({ code: '500' }, []), 500)
	assert.equal(code({ code: '503' }, []), 503)
	assert.equal(code({ code: '516' }, []), 516, 'nicht auf 401 umgebogen: bei 401 löscht wa-api die Sitzung')
	assert.equal(code({ code: '515' }, []), lib.DisconnectReason.restartRequired)
})

// ── Kopplung ────────────────────────────────────────────────────────────────
const helloAntwort = (wie) => (node) => {
	const reg = getBinaryNodeChild(node, 'link_code_companion_reg')
	return reg?.attrs.stage === 'companion_hello' ? wie(node) : undefined
}

test('Pairing-Code: kommt erst nach der Zusage von WhatsApp', async () => {
	const t = await start({ angemeldet: false, antworte: helloAntwort((n) => ergebnis(n, [{ tag: 'link_code_companion_reg', attrs: {}, content: [{ tag: 'link_code_pairing_ref', attrs: {}, content: Buffer.from('ref') }] }])) })
	assert.equal(await t.sock.requestPairingCode('15550100009', 'testcode'), 'TESTCODE')
	const hello = t.server.nodes.map((n) => getBinaryNodeChild(n, 'link_code_companion_reg')).find(Boolean)
	assert.equal(hello.attrs.jid, `15550100009@${S}`)
	assert.equal(Buffer.from(getBinaryNodeChild(hello, 'companion_platform_display').content).toString(), 'Chrome (Ubuntu)')
	assert.equal(t.creds.me.id, `15550100009@${S}`)
	await assert.rejects(t.sock.requestPairingCode('15550100009', 'kurz'), /exactly 8/)
	await t.stop()
})

test('Pairing-Code: Ablehnung (429) wird gemeldet, nicht wiederholt, und hinterlässt keine halbe Anmeldung', async () => {
	let anfragen = 0
	const t = await start({ angemeldet: false, antworte: helloAntwort((n) => { anfragen++; return fehler(n, 429, 'rate-overlimit') }) })
	await assert.rejects(t.sock.requestPairingCode('15550100009', 'TESTCODE'), (e) => e.data === 429 && /rate-overlimit/.test(e.message))
	await sleep(100)
	assert.equal(anfragen, 1)
	assert.equal(t.creds.me, undefined)
	assert.equal(t.creds.pairingCode, undefined)
	await t.stop()
})

test('Pairing-Code: ohne Antwort läuft die Anfrage ab (408)', async () => {
	const t = await start({ angemeldet: false, antworte: helloAntwort(() => null), config: { defaultQueryTimeoutMs: 80 } })
	await assert.rejects(t.sock.requestPairingCode('15550100009', 'TESTCODE'), (e) => e.output.statusCode === 408)
	assert.equal(t.creds.me, undefined)
	await t.stop()
})

test('Pairing-Code: Anzeige nur mit Namen, die WhatsApp annimmt', () => {
	const p = lib.getPairingCodePlatform
	assert.equal(p(lib.Browsers.ubuntu('Chrome')).display, 'Chrome (Ubuntu)')
	assert.equal(p(lib.Browsers.ubuntu('Chrome')).id, lib.getPlatformId('Chrome'))
	assert.equal(p(['Onimai', 'Onimai Bot', '1.0']).display, 'Chrome (Mac OS)')
	assert.equal(p(['Onimai', 'Onimai Bot', '1.0']).id, '1')
	assert.equal(p(lib.Browsers.iOS('SAFARI')).display, 'Safari (Mac OS)')
	assert.equal(p(undefined).display, 'Chrome (Mac OS)')
})

test('Kopplungs-Meldung vor primary_hello: quittiert und übersprungen, kein „Invalid buffer“', async () => {
	const t = await start({ angemeldet: false })
	const vorher = t.warnungen.length
	t.server.sende({ tag: 'notification', attrs: { id: 'K1', from: S, type: 'link_code_companion_reg', t: '1' }, content: [{ tag: 'link_code_companion_reg', attrs: { stage: 'refresh_code' }, content: [{ tag: 'link_code_pairing_ref', attrs: {}, content: Buffer.from('r') }] }] })
	await warte(() => acks(t, 'K1').length, 'quittiert')
	await sleep(20)
	assert.deepEqual(t.warnungen.slice(vorher), [])
	assert.equal(t.creds.registered, false)
	await t.stop()
})

test('QR: companion_reg_refresh erneuert das Geheimnis und zeichnet denselben Verweis neu', async () => {
	const t = await start({ angemeldet: false })
	const qrs = () => t.updates.map((u) => u.qr).filter(Boolean)
	t.server.sende({ tag: 'iq', attrs: { id: 'Q1', from: S, type: 'set', xmlns: 'md' }, content: [{ tag: 'pair-device', attrs: {}, content: [{ tag: 'ref', attrs: {}, content: Buffer.from('verweis-1') }, { tag: 'ref', attrs: {}, content: Buffer.from('verweis-2') }] }] })
	await warte(() => qrs().length === 1, 'erster QR')
	const alt = t.creds.advSecretKey
	t.server.sende({ tag: 'notification', attrs: { id: 'Q2', from: S, type: 'companion_reg_refresh', t: '1' } })
	await warte(() => qrs().length === 2, 'neuer QR')
	assert.notEqual(t.creds.advSecretKey, alt)
	const [a, b] = qrs().map((q) => q.split(','))
	assert.equal(b[0], a[0])
	assert.equal(a[3], alt)
	assert.equal(b[3], t.creds.advSecretKey)
	await t.stop()
})

// ── Versand ─────────────────────────────────────────────────────────────────
/** Server mit Geräteliste und Schlüsseln; `ablehnen(jid)` liefert einen Fehlercode für ein einzelnes Gerät */
const versandServer = ({ geraete, stellen, ablehnen = () => undefined, ganz }) => {
	const abfragen = []
	const antworte = (node, v) => {
		const usync = getBinaryNodeChild(node, 'usync')
		if (usync) {
			const users = getBinaryNodeChildren(getBinaryNodeChild(usync, 'list'), 'user').map(({ attrs }) => ({
				tag: 'user', attrs: { jid: attrs.jid }, content: [{ tag: 'devices', attrs: {}, content: [{ tag: 'device-list', attrs: {}, content: (geraete[attrs.jid.split('@')[0]] || [0]).map((id) => ({ tag: 'device', attrs: { id: String(id), ...(id ? { 'key-index': '1' } : {}) } })) }] }]
			}))
			return ergebnis(node, [{ tag: 'usync', attrs: {}, content: [{ tag: 'result', attrs: {} }, { tag: 'list', attrs: {}, content: users }] }])
		}
		const key = node.attrs.xmlns === 'encrypt' && getBinaryNodeChild(node, 'key')
		if (key) {
			const jids = getBinaryNodeChildren(key, 'user').map((u) => u.attrs.jid)
			abfragen.push(jids)
			if (ganz) {
				return fehler(node, ganz, 'rate-overlimit')
			}
			Promise.all(jids.map(async (jid) => {
				const code = ablehnen(jid)
				return code ? { tag: 'user', attrs: { jid }, content: [{ tag: 'error', attrs: { code: String(code), text: 'not-acceptable' } }] } : stellen(jid).bundle(jid)
			})).then((users) => v.sende(ergebnis(node, [{ tag: 'list', attrs: {}, content: users }])))
			return null
		}
		return undefined
	}
	return { antworte, abfragen }
}
const nachricht = (t) => warte(() => t.server.nodes.find((n) => n.tag === 'message'), 'Nachricht gesendet')
const ziele = (n) => getBinaryNodeChildren(getBinaryNodeChild(n, 'participants'), 'to')
const stellenVon = () => { const m = new Map(); return (jid) => { if (!m.has(jid)) m.set(jid, gegenstelle()); return m.get(jid) } }
const vonMir = `${ICH.pn}:${ICH.geraet}@${S}`

test('Versand 1:1: ein abgelehntes Gerät verhindert die Nachricht nicht — die übrigen können sie lesen', async () => {
	const stellen = stellenVon()
	const weg = `${PEER.pn}:5@${S}`
	const srv = versandServer({ geraete: { [PEER.pn]: [0, 5, 6], [ICH.pn]: [0, ICH.geraet] }, stellen, ablehnen: (j) => (j === weg ? 406 : undefined) })
	const t = await start({ antworte: srv.antworte })
	await t.sock.relayMessage(`${PEER.pn}@${S}`, { conversation: 'an alle' }, { messageId: 'V1' })
	const to = ziele(await nachricht(t))
	assert.deepEqual(to.map((n) => n.attrs.jid).sort(), [vonMir, `${ICH.pn}@${S}`, `${PEER.pn}:6@${S}`, `${PEER.pn}@${S}`].sort()) // das eigene Gerät ist wie bisher dabei
	for (const ziel of to) {
		const m = await stellen(ziel.attrs.jid).lies(vonMir, ziel)
		assert.equal(m.conversation || m.deviceSentMessage.message.conversation, 'an alle')
	}
	assert.ok(!t.warnungen.join(' ').includes(PEER.pn), 'keine Nummer in den Warnungen')
	await t.stop()
})

test('Versand 1:1: eigenes Gerät abgelehnt → Empfänger bekommt die Nachricht trotzdem', async () => {
	const stellen = stellenVon()
	const srv = versandServer({ geraete: { [PEER.pn]: [0], [ICH.pn]: [0, ICH.geraet] }, stellen, ablehnen: (j) => (j.startsWith(ICH.pn) ? 406 : undefined) })
	const t = await start({ antworte: srv.antworte })
	await t.sock.relayMessage(`${PEER.pn}@${S}`, { conversation: 'hi' }, { messageId: 'V2' })
	assert.deepEqual(ziele(await nachricht(t)).map((n) => n.attrs.jid), [`${PEER.pn}@${S}`])
	await t.stop()
})

test('Versand 1:1: alle Empfänger-Geräte abgelehnt → Fehler, nichts gesendet', async () => {
	const srv = versandServer({ geraete: { [PEER.pn]: [0], [ICH.pn]: [0] }, stellen: stellenVon(), ablehnen: (j) => (j.startsWith(PEER.pn) ? 406 : undefined) })
	const t = await start({ antworte: srv.antworte })
	await assert.rejects(t.sock.relayMessage(`${PEER.pn}@${S}`, { conversation: 'x' }, { messageId: 'V3' }), (e) => e.data === 406)
	assert.equal(t.server.nodes.some((n) => n.tag === 'message'), false)
	await t.stop()
})

test('Versand: ganze Schlüsselabfrage abgelehnt (429) → Fehler wie bisher, keine Wiederholung, kein Teilversand', async () => {
	const srv = versandServer({ geraete: { [PEER.pn]: [0, 5], [ICH.pn]: [0] }, stellen: stellenVon(), ganz: 429 })
	const t = await start({ antworte: srv.antworte })
	await assert.rejects(t.sock.relayMessage(`${PEER.pn}@${S}`, { conversation: 'x' }, { messageId: 'V4' }), (e) => e.data === 429)
	assert.equal(srv.abfragen.length, 1)
	assert.equal(t.server.nodes.some((n) => n.tag === 'message'), false)
	await t.stop()
})

test('Versand Gruppe: abgelehntes Gerät fällt aus, wird nicht als versorgt vermerkt und beim nächsten Mal nachgeholt', async () => {
	const stellen = stellenVon()
	const gruppe = '120363000000000001@g.us'
	const weg = `${DRITTER.pn}:5@${S}`
	let sperre = true
	const srv = versandServer({ geraete: { [PEER.pn]: [0], [DRITTER.pn]: [0, 5] }, stellen, ablehnen: (j) => (sperre && j === weg ? 406 : undefined) })
	const metadata = { id: gruppe, subject: 'Test', addressingMode: 'pn', participants: [{ id: `${PEER.pn}@${S}` }, { id: `${DRITTER.pn}@${S}` }] }
	const t = await start({ antworte: srv.antworte, config: { cachedGroupMetadata: async () => metadata } })
	await t.sock.relayMessage(gruppe, { conversation: 'gruppe' }, { messageId: 'G1' })
	const g1 = await nachricht(t)
	assert.deepEqual(ziele(g1).map((n) => n.attrs.jid).sort(), [`${PEER.pn}@${S}`, `${DRITTER.pn}@${S}`].sort())
	assert.ok(getBinaryNodeChildren(g1, 'enc').some((n) => n.attrs.type === 'skmsg'))
	assert.deepEqual(Object.keys(t.keys.daten[`sender-key-memory/${gruppe}`]).sort(), [`${PEER.pn}:0@${S}`, `${DRITTER.pn}:0@${S}`, `${PEER.pn}@${S}`, `${DRITTER.pn}@${S}`].filter((j) => ziele(g1).some((n) => n.attrs.jid === j)).sort())
	sperre = false
	await t.sock.relayMessage(gruppe, { conversation: 'zwei' }, { messageId: 'G2' })
	const g2 = await warte(() => t.server.nodes.find((n) => n.tag === 'message' && n.attrs.id === 'G2'), 'zweite Nachricht')
	assert.deepEqual(ziele(g2).map((n) => n.attrs.jid), [weg], 'nur das fehlende Gerät bekommt den Sender-Key nach')
	await t.stop()
})

// ── Nachrichten und Medien ──────────────────────────────────────────────────
test('Versand Gruppe: scheitert er, bekommt ein neues Gerät den Sender-Key beim nächsten Mal (mit Zwischenspeicher)', async () => {
	const stellen = stellenVon()
	const gruppe = '120363000000000002@g.us'
	const srv = versandServer({ geraete: {}, stellen })
	const metadata = { id: gruppe, subject: 'Test', addressingMode: 'pn', participants: [{ id: `${PEER.pn}@${S}` }] }
	let kaputt = false
	const t = await start({ antworte: srv.antworte, zwischenspeicher: true, config: {
		cachedGroupMetadata: async () => metadata,
		patchMessageBeforeSending: (m) => { if (kaputt && m.senderKeyDistributionMessage) throw new Error('Versand gescheitert'); return m }
	} })
	await t.sock.relayMessage(gruppe, { conversation: 'eins' }, { messageId: 'Z1' })
	metadata.participants.push({ id: `${DRITTER.pn}@${S}` })
	kaputt = true
	await assert.rejects(t.sock.relayMessage(gruppe, { conversation: 'zwei' }, { messageId: 'Z2' }), /Versand gescheitert/)
	kaputt = false
	await t.sock.relayMessage(gruppe, { conversation: 'drei' }, { messageId: 'Z3' })
	const z3 = await warte(() => t.server.nodes.find((n) => n.tag === 'message' && n.attrs.id === 'Z3'), 'dritte Nachricht')
	assert.deepEqual(ziele(z3).map((n) => n.attrs.jid), [`${DRITTER.pn}@${S}`])
	await t.stop()
})

test('Zitat: Geräteteil in der Adresse ist kein anderer Chat, ein fremder Chat bleibt vermerkt', () => {
	const zitat = (jid, remoteJid) => lib.generateWAMessageFromContent(jid, { extendedTextMessage: { text: 'x' } }, { userJid: vonMir, quoted: { key: { id: 'Z', remoteJid, fromMe: false }, message: { conversation: 'alt' } } }).message.extendedTextMessage.contextInfo
	assert.ok(!zitat(`${PEER.pn}@${S}`, `${PEER.pn}:4@${S}`).remoteJid)
	assert.ok(!zitat(`${PEER.pn}@${S}`, `${PEER.pn}@${S}`).remoteJid)
	assert.equal(zitat(`${PEER.pn}@${S}`, '120363000000000001@g.us').remoteJid, '120363000000000001@g.us')
	assert.equal(zitat(`${PEER.pn}@${S}`, `${PEER.pn}@${S}`).quotedMessage.conversation ?? 'alt', 'alt')
})

test('Teil-Download: startByte ohne endByte liefert den Rest der Datei', async () => {
	const klar = crypto.randomBytes(1000)
	const keys = await media.getMediaKeys(crypto.randomBytes(32), 'image')
	const aes = crypto.createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv)
	const datei = Buffer.concat([aes.update(klar), aes.final()])
	const server = http.createServer((req, res) => {
		const [, von, bis] = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '') || [0, 0, '']
		const teil = datei.subarray(+von, bis ? +bis + 1 : undefined)
		res.write(teil.subarray(0, 7)) // kleiner erster Brocken: der IV-Block kommt geteilt an
		setTimeout(() => res.end(teil.subarray(7)), 20)
	})
	await new Promise((r) => server.listen(0, '127.0.0.1', r))
	const url = `http://127.0.0.1:${server.address().port}/x`
	const lade = async (opts) => { const teile = []; for await (const c of await media.downloadEncryptedContent(url, keys, opts)) teile.push(c); return Buffer.concat(teile) }
	try {
		for (const startByte of [1, 16, 40, 500, 992]) {
			assert.ok((await lade({ startByte })).equals(klar.subarray(startByte)), `ab ${startByte}`)
		}
		assert.ok((await lade({ startByte: 40, endByte: 300 })).equals(klar.subarray(40, 300)), 'mit endByte unverändert')
		assert.ok((await lade({ endByte: 300 })).equals(klar.subarray(0, 300)))
	} finally {
		server.closeAllConnections?.()
		server.close()
	}
})

test('Upload: langsam, aber stetig — mediaUploadTimeoutMs begrenzt nicht die Gesamtdauer', async () => {
	const langsam = http.createServer((req, res) => {
		req.on('data', () => { req.pause(); setTimeout(() => req.resume(), 12) })
		req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ url: 'https://mmg.whatsapp.net/x', direct_path: '/x' })) })
	})
	await new Promise((r) => langsam.listen(0, '127.0.0.1', r))
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-upload-'))
	fs.writeFileSync(path.join(dir, 'm'), crypto.randomBytes(24e6))
	const axios = require('axios').default || require('axios')
	const id = axios.interceptors.request.use((c) => ({ ...c, url: c.url.replace('https://127.0.0.1', 'http://127.0.0.1'), httpsAgent: undefined }))
	try {
		const warnungen = []
		const log = { debug () {}, info () {}, error () {}, warn: (o, m) => warnungen.push(m) }
		const hosts = [{ hostname: `127.0.0.1:${langsam.address().port}` }]
		const upload = media.getWAUploadToServer({ customUploadHosts: [], logger: log, options: {}, mediaUploadTimeoutMs: 1500 }, async () => ({ auth: 'a', hosts }))
		const beginn = Date.now()
		assert.equal((await upload(path.join(dir, 'm'), { mediaType: 'video', fileEncSha256B64: 'abc' })).directPath, '/x')
		assert.ok(Date.now() - beginn > 1500, `Upload dauerte länger als die Grenze (${Date.now() - beginn} ms)`)
		assert.deepEqual(warnungen, [])
	} finally {
		axios.interceptors.request.eject(id)
		langsam.closeAllConnections?.()
		langsam.close()
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

test('Upload: ein Host, der nie antwortet, wird nach mediaUploadTimeoutMs übersprungen', async () => {
	const stumm = http.createServer((req) => { req.resume() })
	const gut = http.createServer((req, res) => { req.resume().on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ url: 'https://mmg.whatsapp.net/x', direct_path: '/x' })) }) })
	for (const s of [stumm, gut]) await new Promise((r) => s.listen(0, '127.0.0.1', r))
	const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nb-upload-')), 'm')
	fs.writeFileSync(datei, crypto.randomBytes(2000))
	const log = { debug () {}, warn () {}, info () {}, error () {} }
	// die Adresse ist fest https; für den lokalen Test leitet ein axios-Interceptor auf http um
	const axios = require('axios').default || require('axios')
	const id = axios.interceptors.request.use((c) => ({ ...c, url: c.url.replace('https://127.0.0.1', 'http://127.0.0.1'), httpsAgent: undefined }))
	try {
		const hosts = [stumm, gut].map((s) => ({ hostname: `127.0.0.1:${s.address().port}` }))
		const upload = media.getWAUploadToServer({ customUploadHosts: [], logger: log, options: {}, mediaUploadTimeoutMs: 150 }, async () => ({ auth: 'a', hosts }))
		const beginn = Date.now()
		const r = await upload(datei, { mediaType: 'image', fileEncSha256B64: 'abc' })
		assert.equal(r.directPath, '/x')
		assert.ok(Date.now() - beginn < 3000)
	} finally {
		axios.interceptors.request.eject(id)
		for (const s of [stumm, gut]) { s.closeAllConnections?.(); s.close() }
		fs.rmSync(path.dirname(datei), { recursive: true, force: true })
	}
})

test('Audio-Dauer: WAV aus Puffer, Datei und Stream; präparierte ASF-Datei hängt nicht', async () => {
	const daten = Buffer.alloc(16000 * 2)
	const wav = Buffer.alloc(44)
	wav.write('RIFF', 0); wav.writeUInt32LE(36 + daten.length, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
	wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28)
	wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(daten.length, 40)
	const datei = Buffer.concat([wav, daten])
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-audio-'))
	try {
		fs.writeFileSync(path.join(dir, 'a.wav'), datei)
		assert.equal(await media.getAudioDuration(datei), 2)
		assert.equal(await media.getAudioDuration(path.join(dir, 'a.wav')), 2)
		assert.equal(await media.getAudioDuration(fs.createReadStream(path.join(dir, 'a.wav'))), 2)
	} finally {
		fs.rmSync(dir, { recursive: true, force: true })
	}
	// ASF-Kopf mit Unterobjekt der Größe 0 (GHSA-5v7r-6r5c-r473): in einem eigenen Prozess mit Zeitgrenze,
	// eine Endlosschleife liesse sich im selben Prozess nicht abbrechen
	const code = `
		const b = Buffer.alloc(30 + 24 * 4)
		Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex').copy(b, 0)
		b.writeBigUInt64LE(BigInt(b.length), 16); b.writeUInt32LE(4, 24); b[28] = 1; b[29] = 2
		require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'Utils', 'messages-media.js'))}).getAudioDuration(b).then(() => {}, () => {}).then(() => process.exit(0))`
	const r = require('node:child_process').spawnSync(process.execPath, ['-e', code], { timeout: 15000 })
	assert.equal(r.signal, null, 'Prozess musste abgebrochen werden: Endlosschleife')
	assert.equal(r.status, 0)
})

test('keine Verbindung nach aussen in diesen Tests', () => {
	assert.deepEqual(nachAussen, [])
})
