'use strict'
/**
 * 2.8.0, Empfang nach Upstream 7.2.2/7.2.3: Nachricht geht nicht verloren, wenn die Quittung scheitert (#3143), Absender-Quittung
 * für LID/hosted (#3140), Schranken der Platzhalter-Nachforderung (#3142/#3127), Retry-Grund (#3113).
 * Echter Socket gegen die WhatsApp-Attrappe (127.0.0.1); alle Nummern erfunden (555-01xx), keine echten Schlüssel.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, proto, ICH, start, warte, sleep, aufraeumen, nachAussen, getBinaryNodeChild } = require('./hilfe/wa-attrappe.cjs')

const S = 's.whatsapp.net'
const PEER = { pn: '15550100001', lid: '95300000000001' }
test.after(aufraeumen)

const jetzt = () => Math.floor(Date.now() / 1000)
const text = (attrs, inhalt = 'hallo') => ({
	tag: 'message',
	attrs: { t: String(jetzt()), type: 'text', ...attrs },
	content: [{ tag: 'plaintext', attrs: {}, content: proto.Message.encode({ conversation: inhalt }).finish() }]
})
const platzhalter = (attrs, unavailable = {}) => ({
	tag: 'message',
	attrs: { t: String(jetzt()), type: 'text', ...attrs },
	content: [{ tag: 'unavailable', attrs: unavailable }]
})
const acks = (t, id) => t.server.nodes.filter((n) => n.tag === 'ack' && n.attrs.id === id)
const quittungen = (t, id) => t.server.nodes.filter((n) => n.tag === 'receipt' && n.attrs.id === id)
const empfang = (t) => { const liste = []; t.sock.ev.on('messages.upsert', ({ messages }) => liste.push(...messages)); return liste }
/** Platzhalter-Cache von außen (wie in Bots, die ihn über Verbindungen hinweg behalten) */
const cache = () => { const m = new Map(); return { m, get: (k) => m.get(k), set: (k, v) => { m.set(k, v) }, del: (k) => { m.delete(k) } } }
/** Platzhalter-Anfragen ans Handy laufen als Nachricht an die eigene Nummer (category=peer) */
const anfragenAnsHandy = (t) => t.server.nodes.filter((n) => n.tag === 'message' && n.attrs.category === 'peer')

// ── #3143 ───────────────────────────────────────────────────────────────────
test('#3143: Quittung scheitert (Verbindung weg), die entschlüsselte Nachricht kommt trotzdem in messages.upsert', async () => {
	const t = await start()
	const liste = empfang(t)
	// ab jetzt scheitert jeder Versand des Clients, die Verbindung gilt aber noch als offen
	t.sock.ws.socket.send = (_daten, cb) => cb?.(new Error('Verbindung weg (Test)'))
	t.server.sende(text({ id: 'Q1', from: `${PEER.pn}@${S}` }, 'nicht verlieren'))
	const m = await warte(() => liste.find((x) => x.key.id === 'Q1'), 'Nachricht trotz gescheiterter Quittung zugestellt')
	assert.equal(m.message.conversation, 'nicht verlieren')
	assert.ok(t.warnungen.some((w) => String(w).startsWith('failed to send delivery receipt')), 'Fehler wird geloggt')
	await t.stop()
})

test('#3143: normaler Weg unverändert — Quittung, ack, dann messages.upsert', async () => {
	const t = await start()
	const liste = empfang(t)
	t.server.sende(text({ id: 'Q2', from: `${PEER.pn}@${S}` }))
	await warte(() => liste.find((x) => x.key.id === 'Q2'), 'zugestellt')
	await warte(() => acks(t, 'Q2').length === 1, 'ack')
	assert.equal(quittungen(t, 'Q2').length, 1)
	assert.equal(quittungen(t, 'Q2')[0].attrs.to, `${PEER.pn}@${S}`)
	await t.stop()
})

// ── #3140 ───────────────────────────────────────────────────────────────────
test('#3140: Absender-Quittung eigener 1:1-Nachrichten geht an das sendende Gerät, Chat als recipient (PN, LID, hosted, Notiz an sich)', async () => {
	const t = await start()
	const geraet = `${ICH.pn}:2@${S}`
	const faelle = {
		PN: `${PEER.pn}@${S}`,
		LID: `${PEER.lid}@lid`,
		hosted: `${PEER.pn}@hosted`,
		'hosted.lid': `${PEER.lid}@hosted.lid`,
		'Notiz an sich': `${ICH.pn}@${S}`
	}
	let i = 0
	for (const [art, chat] of Object.entries(faelle)) {
		const id = `S${++i}`
		t.server.sende(text({ id, from: geraet, recipient: chat }))
		const q = await warte(() => quittungen(t, id)[0], `Quittung ${art}`)
		assert.equal(q.attrs.type, 'sender', art)
		assert.equal(q.attrs.to, geraet, `${art}: an das sendende Gerät`)
		assert.equal(q.attrs.recipient, chat, `${art}: Chat als recipient`)
		assert.equal(q.attrs.participant, undefined, art)
	}
	await t.stop()
})

test('#3140: sendReceipt type=sender ohne Gerät bleibt bei der alten Form (to = Chat)', async () => {
	const t = await start()
	await t.sock.sendReceipt(`${PEER.lid}@lid`, undefined, ['S9'], 'sender')
	const q = await warte(() => quittungen(t, 'S9')[0], 'Quittung')
	assert.equal(q.attrs.to, `${PEER.lid}@lid`)
	assert.equal(q.attrs.recipient, undefined)
	await t.sock.sendReceipt(`${PEER.lid}:3@lid`, `${ICH.pn}:2@${S}`, ['S10'], 'sender')
	const r = await warte(() => quittungen(t, 'S10')[0], 'Quittung')
	assert.equal(r.attrs.recipient, `${PEER.lid}@lid`, 'recipient ohne Gerät')
	await t.stop()
})

// ── #3142 / #3127 ───────────────────────────────────────────────────────────
for (const [art, unavailable, attrs, grund] of [
	['eingeschränkter Chat (sender_drop)', { type: 'sender_drop' }, {}, 'sender_drop'],
	['hosted=true', { hosted: 'true' }, {}, 'hosted'],
	['view_once', { type: 'view_once' }, {}, 'view_once'],
	['älter als 14 Tage', {}, { t: String(jetzt() - 15 * 24 * 3600) }, 'too_old']
]) {
	test(`Platzhalter ${art}: Handy wird nicht gefragt, der Platzhalter kommt sofort mit Grund`, async () => {
		const c = cache()
		const t = await start({ config: { placeholderResendCache: c } })
		const liste = empfang(t)
		const vorher = Date.now()
		t.server.sende(platzhalter({ id: 'P1', from: `${PEER.pn}@${S}`, ...attrs }, unavailable))
		const m = await warte(() => liste.find((x) => x.key.id === 'P1'), 'Platzhalter zugestellt', 3000)
		assert.ok(Date.now() - vorher < 3000, 'ohne die 5 s Wartezeit der Nachforderung')
		assert.equal(m.messageStubType, proto.WebMessageInfo.StubType.CIPHERTEXT)
		assert.deepEqual(m.messageStubParameters, [lib.NO_MESSAGE_FOUND_ERROR_TEXT, grund])
		assert.equal(c.m.size, 0, 'keine Nachforderung vermerkt')
		assert.equal(anfragenAnsHandy(t).length, 0, 'keine Anfrage ans Handy')
		assert.equal(t.server.nodes.filter((n) => n.tag === 'receipt' && n.attrs.type === 'retry').length, 0, 'keine Retry-Quittung')
		await t.stop()
	})
}

test('Platzhalter: Beim Beenden des Sockets werden offene Nachforderungen abgebrochen, der Cache-Eintrag verschwindet', async () => {
	const c = cache()
	const t = await start({ config: { placeholderResendCache: c } })
	t.server.sende(platzhalter({ id: 'P5', from: `${PEER.pn}@${S}` }))
	await warte(() => c.m.has('P5'), 'Nachforderung läuft')
	t.sock.end(undefined)
	assert.equal(c.m.has('P5'), false, 'Eintrag sofort entfernt, die nächste Verbindung darf wieder fragen')
	await t.stop()
})

test('Platzhalter: Kommt die echte Nachricht während der Wartezeit, wird die Nachforderung abgebrochen', async () => {
	const c = cache()
	const t = await start({ config: { placeholderResendCache: c } })
	const liste = empfang(t)
	t.server.sende(platzhalter({ id: 'P6', from: `${PEER.pn}@${S}` }))
	await warte(() => c.m.has('P6'), 'Nachforderung läuft')
	t.server.sende(text({ id: 'P6', from: `${PEER.pn}@${S}` }, 'echt'))
	await warte(() => !c.m.has('P6'), 'Nachforderung sofort abgebrochen', 1000)
	// Ereignisse dieses Socket-Laufs werden gepuffert, bis auch die wartende Nachforderung fertig ist (5 s)
	await warte(() => liste.find((x) => x.key.id === 'P6'), 'echte Nachricht', 9000)
	await sleep(300)
	const p6 = liste.filter((x) => x.key.id === 'P6')
	assert.equal(p6.length, 1, 'kein zusätzlicher Platzhalter')
	assert.equal(p6[0].message.conversation, 'echt')
	assert.equal(anfragenAnsHandy(t).length, 0, 'keine Anfrage ans Handy')
	await t.stop()
})

// ── #3113 ───────────────────────────────────────────────────────────────────
test('Retry-Grund: fehlende Sitzung → error="1" an <retry>; gescheiterte Anfrage ans Handy hält die Quittung nicht auf', async () => {
	const t = await start()
	// frische Nachricht: erst Anfrage ans Handy (5 s, scheitert hier mangels Sitzung zum eigenen Gerät), dann die Quittung
	t.server.sende({ tag: 'message', attrs: { id: 'R1', from: `${PEER.pn}@${S}`, t: String(jetzt()), type: 'text' }, content: [{ tag: 'enc', attrs: { v: '2', type: 'msg' }, content: Buffer.from('kaputt-kaputt') }] })
	const r = await warte(() => t.server.nodes.find((n) => n.tag === 'receipt' && n.attrs.type === 'retry' && n.attrs.id === 'R1'), 'Retry-Quittung', 9000)
	assert.equal(getBinaryNodeChild(r, 'retry').attrs.error, '1')
	assert.ok(t.warnungen.some((w) => String(w) === 'failed to request placeholder resend from phone'))
	// alte Nachricht (Zeitstempel 2023): ohne Anfrage ans Handy sofort
	t.server.sende({ tag: 'message', attrs: { id: 'R2', from: `${PEER.pn}@${S}`, t: '1700000000', type: 'text' }, content: [{ tag: 'enc', attrs: { v: '2', type: 'msg' }, content: Buffer.from('kaputt-kaputt') }] })
	const r2 = await warte(() => t.server.nodes.find((n) => n.tag === 'receipt' && n.attrs.type === 'retry' && n.attrs.id === 'R2'), 'Retry-Quittung', 2000)
	assert.equal(getBinaryNodeChild(r2, 'retry').attrs.error, '1')
	await t.stop()
	const { retryReasonFromError: grund } = lib
	assert.equal(grund(new Error('No session record')), 1)
	assert.equal(grund(new Error('No SenderKeyRecord found for decryption')), 1)
	assert.equal(grund(new Error('Bad MAC')), 7)
	assert.equal(grund(new Error('No matching sessions found for message')), undefined, 'Sammelfehler ohne Grund')
	assert.equal(grund(new Error('Key used already or never filled')), undefined)
	assert.equal(grund(undefined), undefined)
	assert.deepEqual(nachAussen, [])
})
