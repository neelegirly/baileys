'use strict'
/**
 * Pairing-Code und bestehende Sitzungen: Ein verknüpftes Gerät fordert nie einen Code an und behält seine Zugangsdaten; der Rest einer nie
 * bestätigten Kopplung meldet sich als neues Gerät an. Echter Socket gegen die WhatsApp-Attrappe, alle Zugangsdaten sind künstlich.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, ICH, start, warte, sleep, ergebnis, aufraeumen, getBinaryNodeChild, telefon } = require('./hilfe/wa-attrappe.cjs')

const S = 's.whatsapp.net'
test.after(aufraeumen)

const konto = () => ({ details: Buffer.alloc(4), accountSignatureKey: Buffer.alloc(32, 1), accountSignature: Buffer.alloc(64), deviceSignature: Buffer.alloc(64) })
const GERAET = `${ICH.pn}:${ICH.geraet}@${S}`
const LID = `${ICH.lid}:${ICH.geraet}@lid`
const UNBESTAETIGT = { registered: false, account: undefined, me: { id: `${ICH.pn}@${S}`, name: '~' } }
const bild = (creds) => JSON.stringify(creds, lib.BufferJSON.replacer)
const codeAnfragen = (t) => t.server.nodes.filter((n) => getBinaryNodeChild(n, 'link_code_companion_reg'))
const stufe = (t, name) => codeAnfragen(t).filter((n) => getBinaryNodeChild(n, 'link_code_companion_reg').attrs.stage === name)
const speichern = (t) => JSON.parse(bild(t.creds), lib.BufferJSON.reviver)
const zusage = (n) => getBinaryNodeChild(n, 'link_code_companion_reg')?.attrs.stage === 'companion_hello' ? ergebnis(n, []) : undefined

/** alle Arten verknüpfter Sitzungen, so wie pair-success (seit dem ersten Stand dieses Pakets) sie hinterlässt */
const ARTEN = {
	'per QR verknüpft (registered bleibt bis 2.5.1 false)': { registered: false, account: konto(), me: { id: GERAET, lid: LID, name: 'Bot' } },
	'per Pairing-Code verknüpft': { registered: true, account: konto(), me: { id: GERAET, lid: LID, name: 'Bot' }, pairingCode: 'ONIMAIII' },
	'Geschäftskonto': { registered: false, account: konto(), me: { id: GERAET, lid: LID, name: 'Laden' }, platform: 'smba' },
	'alte Sitzung ohne LID und Namen': { registered: false, account: konto(), me: { id: GERAET } },
	'Zweifelsfall: Gerätenummer, aber kein Konto': { registered: false, account: undefined, me: { id: GERAET, name: 'Bot' } },
	'Zweifelsfall: Konto, aber keine Gerätenummer': { registered: true, account: konto(), me: { id: `${ICH.pn}@${S}`, name: '~' } }
}
for (const [art, zugang] of Object.entries(ARTEN)) {
	test(`Anmeldung wie bisher: ${art}`, async () => {
		const t = await start({ zugang })
		assert.equal(Number(t.server.anmeldung.username), Number(ICH.pn))
		assert.equal(t.sock.user.id, zugang.me.id)
		assert.equal(t.server.anmeldung.devicePairingData, null, 'keine Neuregistrierung')
		await warte(() => t.creds.me.lid, 'LID nach dem Anmelden')
		const vorher = bild(t.creds)
		await assert.rejects(t.sock.requestPairingCode(ICH.pn, 'TESTCODE'), (e) => e.output.statusCode === 409 && e.data == null)
		await assert.rejects(t.sock.requestPairingCode('15550100001'), (e) => e.output.statusCode === 409)
		await sleep(30)
		assert.equal(codeAnfragen(t).length, 0, 'keine Code-Anfrage gesendet')
		assert.equal(bild(t.creds), vorher, 'Zugangsdaten unverändert')
		await t.stop()
	})
}

test('Code angefordert, aber nie eingegeben: nächste Verbindung meldet sich als neues Gerät an, ohne die Daten zu ändern', async () => {
	const t = await start({ angemeldet: false, zugang: UNBESTAETIGT, antworte: zusage })
	assert.ok(t.server.anmeldung.devicePairingData, 'Neuregistrierung')
	assert.equal(Number(t.server.anmeldung.username || 0), 0)
	assert.equal(codeAnfragen(t).length, 0, 'von selbst kein neuer Code')
	assert.deepEqual(t.creds.me, UNBESTAETIGT.me)
	assert.equal(t.sock.user, undefined, 'niemand angemeldet')
	// ein ausdrücklich angeforderter neuer Code geht
	assert.equal(await t.sock.requestPairingCode(ICH.pn, 'wunschcd'), 'WUNSCHCD')
	assert.equal(codeAnfragen(t).length, 1)
	await t.stop()
})

test('QR nach einem ungenutzten Code: companion_reg_refresh erneuert das Geheimnis; mit laufender Code-Anfrage nicht', async () => {
	const t = await start({ angemeldet: false, zugang: UNBESTAETIGT, antworte: zusage })
	const auffrischen = (id) => t.server.sende({ tag: 'notification', attrs: { id, from: S, type: 'companion_reg_refresh', t: '1' } })
	const alt = t.creds.advSecretKey
	auffrischen('R1')
	await warte(() => t.creds.advSecretKey !== alt, 'neues Geheimnis')
	await t.sock.requestPairingCode(ICH.pn)
	const neu = t.creds.advSecretKey
	auffrischen('R2')
	await warte(() => t.server.nodes.some((n) => n.tag === 'ack' && n.attrs.id === 'R2'), 'quittiert')
	await sleep(20)
	assert.equal(t.creds.advSecretKey, neu)
	await t.stop()
})

test('Pairing-Code ohne Vorgabe ist zufällig, nie der frühere feste Wert', async () => {
	const t = await start({ angemeldet: false, antworte: zusage })
	const codes = new Set()
	for (let i = 0; i < 12; i++) codes.add(await t.sock.requestPairingCode(ICH.pn, i % 2 ? '' : undefined))
	assert.equal(codes.size, 12)
	for (const c of codes) assert.match(c, /^[1-9A-HJ-NP-TV-Z]{8}$/) // ohne I, O, U und 0, also nie ONIMAIII
	assert.equal(await t.sock.requestPairingCode(ICH.pn, 'onimaiii'), 'ONIMAIII', 'ausdrücklicher Wunschcode geht weiter')
	await t.stop()
	const viele = new Set(Array.from({ length: 1000 }, () => lib.bytesToCrockford(require('node:crypto').randomBytes(5))))
	assert.equal(viele.size, 1000)
})

for (const [weg, zugang] of [['QR', undefined], ['einem zuvor ungenutzten Code', UNBESTAETIGT]]) {
	test(`Kopplung nach ${weg}: pair-success speichert Konto, Gerätenummer und registered zusammen, nach 515 normale Anmeldung`, async () => {
		const t = await start({ angemeldet: false, zugang })
		const updates = []
		t.sock.ev.on('creds.update', (u) => updates.push(u))
		t.server.sende(telefon().pairSuccess(t.creds))
		await warte(() => t.creds.account, 'gekoppelt')
		const u = updates.find((x) => x.account)
		assert.deepEqual([u.me.id, u.registered], [GERAET, true])
		assert.equal(lib.isUnconfirmedPairing(t.creds), false)
		t.server.sende({ tag: 'stream:error', attrs: { code: '515' } })
		await warte(() => t.updates.some((x) => x.connection === 'close'), 'Neustart verlangt')
		assert.equal(t.updates.find((x) => x.connection === 'close').lastDisconnect.error.output.statusCode, 515)
		const gespeichert = speichern(t)
		await t.stop()
		const n = await start({ zugang: gespeichert })
		assert.equal(Number(n.server.anmeldung.device), ICH.geraet)
		assert.equal(n.server.anmeldung.devicePairingData, null)
		await assert.rejects(n.sock.requestPairingCode(ICH.pn), (e) => e.output.statusCode === 409)
		await n.stop()
	})
}

/** Code anfordern und am künstlichen Telefon eintippen; endet, sobald WhatsApp companion_finish angenommen hat. `pair-success` fehlt noch. */
const bisZurBestaetigung = async (t, updates = []) => {
	const handy = telefon()
	t.sock.ev.on('creds.update', (u) => updates.push({ ...u }))
	const code = await t.sock.requestPairingCode(ICH.pn)
	t.server.sende(await handy.hello(stufe(t, 'companion_hello').at(-1), code))
	await warte(() => stufe(t, 'companion_finish').length, 'companion_finish')
	const geheimnis = await handy.finish(stufe(t, 'companion_finish').at(-1))
	await warte(() => updates.at(-1)?.advSecretKey === geheimnis, 'gemeinsames Geheimnis gespeichert')
	return handy
}
const verknuepft = async (t, handy) => {
	t.server.sende(handy.pairSuccess(t.creds))
	await warte(() => t.creds.account, 'gekoppelt')
	assert.deepEqual([t.creds.registered, t.creds.me.id, lib.isLinkedDevice(t.creds)], [true, GERAET, true])
}

test('Kopplung bricht nach dem Eintippen des Codes ab, vor pair-success: nicht verknüpft, ein neuer Code geht und koppelt', async () => {
	const t = await start({ angemeldet: false })
	await bisZurBestaetigung(t)
	assert.deepEqual([t.creds.registered, t.creds.account, t.creds.me.id], [false, undefined, UNBESTAETIGT.me.id])
	assert.equal(lib.isUnconfirmedPairing(t.creds), true)
	t.server.sende({ tag: 'stream:error', attrs: { code: '503' } })
	await warte(() => t.updates.some((x) => x.connection === 'close'), 'Abbruch')
	const rest = speichern(t)
	await t.stop()

	const n = await start({ angemeldet: false, zugang: rest })
	assert.ok(n.server.anmeldung.devicePairingData, 'meldet sich als neues Gerät an')
	assert.equal(n.sock.user, undefined)
	await sleep(50)
	assert.equal(codeAnfragen(n).length, 0, 'von selbst kein neuer Code')
	await verknuepft(n, await bisZurBestaetigung(n))
	assert.equal(stufe(n, 'companion_hello').length, 1)
	const fertig = speichern(n)
	await n.stop()

	const w = await start({ zugang: fertig })
	assert.equal(Number(w.server.anmeldung.device), ICH.geraet)
	assert.equal(w.sock.user.id, GERAET)
	await assert.rejects(w.sock.requestPairingCode(ICH.pn), (e) => e.output.statusCode === 409)
	await w.stop()
})

test('pair-success kommt erst auf der nächsten Verbindung: koppelt mit dem gespeicherten Geheimnis, ohne neuen Code', async () => {
	const t = await start({ angemeldet: false })
	const handy = await bisZurBestaetigung(t)
	const rest = speichern(t)
	await t.stop()
	const n = await start({ angemeldet: false, zugang: rest })
	await verknuepft(n, handy)
	assert.equal(codeAnfragen(n).length, 0)
	await n.stop()
})

test('halbe Sitzung aus einer früheren Fassung (registered true, ohne Konto und Gerätenummer): neues Gerät, Code und QR gehen wieder', async () => {
	const zugang = { ...UNBESTAETIGT, registered: true }
	const t = await start({ angemeldet: false, zugang })
	assert.ok(t.server.anmeldung.devicePairingData)
	const alt = t.creds.advSecretKey
	t.server.sende({ tag: 'notification', attrs: { id: 'R1', from: S, type: 'companion_reg_refresh', t: '1' } })
	await warte(() => t.creds.advSecretKey !== alt, 'neues Geheimnis für den QR')
	assert.equal(codeAnfragen(t).length, 0)
	await verknuepft(t, await bisZurBestaetigung(t))
	await t.stop()
})

test('isLinkedDevice und isUnconfirmedPairing: Konto oder Gerätenummer entscheidet, registered nicht', () => {
	for (const [creds, linked, rest] of [
		[undefined, false, false], [{}, false, false], [{ registered: true }, false, false], [{ me: UNBESTAETIGT.me }, false, true],
		[{ registered: true, me: UNBESTAETIGT.me }, false, true], [{ me: { id: GERAET } }, true, false], [{ me: { id: `${ICH.pn}:0@${S}` } }, true, false],
		[{ account: konto() }, true, false], [{ account: konto(), me: UNBESTAETIGT.me }, true, false]
	]) assert.deepEqual([lib.isLinkedDevice(creds), lib.isUnconfirmedPairing(creds)], [linked, rest], JSON.stringify(creds))
})
