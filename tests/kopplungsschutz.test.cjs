'use strict'
/**
 * Pairing-Code und bestehende Sitzungen: Ein verknüpftes Gerät fordert nie einen Code an und behält seine Zugangsdaten; der Rest einer nie
 * bestätigten Kopplung meldet sich als neues Gerät an. Echter Socket gegen die WhatsApp-Attrappe, alle Zugangsdaten sind künstlich.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, proto, ICH, start, warte, sleep, ergebnis, aufraeumen, getBinaryNodeChild } = require('./hilfe/wa-attrappe.cjs')
const { Curve, hmacSign } = require('../lib/Utils/crypto')

const S = 's.whatsapp.net'
test.after(aufraeumen)

const konto = () => ({ details: Buffer.alloc(4), accountSignatureKey: Buffer.alloc(32, 1), accountSignature: Buffer.alloc(64), deviceSignature: Buffer.alloc(64) })
const GERAET = `${ICH.pn}:${ICH.geraet}@${S}`
const LID = `${ICH.lid}:${ICH.geraet}@lid`
const UNBESTAETIGT = { registered: false, account: undefined, me: { id: `${ICH.pn}@${S}`, name: '~' } }
const bild = (creds) => JSON.stringify(creds, lib.BufferJSON.replacer)
const codeAnfragen = (t) => t.server.nodes.filter((n) => getBinaryNodeChild(n, 'link_code_companion_reg'))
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
		assert.equal(t.server.anmeldung.devicePairingData, null, 'keine Neuregistrierung')
		if (zugang.account) {
			await warte(() => t.creds.me.lid, 'LID nach dem Anmelden')
			const vorher = bild(t.creds)
			await assert.rejects(t.sock.requestPairingCode(ICH.pn, 'TESTCODE'), (e) => e.output.statusCode === 409 && e.data == null)
			await assert.rejects(t.sock.requestPairingCode('15550100001'), (e) => e.output.statusCode === 409)
			await sleep(30)
			assert.equal(codeAnfragen(t).length, 0, 'keine Code-Anfrage gesendet')
			assert.equal(bild(t.creds), vorher, 'Zugangsdaten unverändert')
		}
		await t.stop()
	})
}

test('Code angefordert, aber nie eingegeben: nächste Verbindung meldet sich als neues Gerät an, ohne die Daten zu ändern', async () => {
	const t = await start({ angemeldet: false, zugang: UNBESTAETIGT, antworte: zusage })
	assert.ok(t.server.anmeldung.devicePairingData, 'Neuregistrierung')
	assert.equal(Number(t.server.anmeldung.username || 0), 0)
	assert.equal(codeAnfragen(t).length, 0, 'von selbst kein neuer Code')
	assert.deepEqual(t.creds.me, UNBESTAETIGT.me)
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

/** gültige pair-success-Meldung, unterschrieben vom (künstlichen) Telefon */
const pairSuccess = (creds) => {
	const telefon = Curve.generateKeyPair()
	const details = proto.ADVDeviceIdentity.encode({ rawId: 1, timestamp: 1, keyIndex: 1 }).finish()
	const accountSignature = Curve.sign(telefon.private, Buffer.concat([Buffer.from([6, 0]), details, creds.signedIdentityKey.public]))
	const identitaet = proto.ADVSignedDeviceIdentity.encode({ details, accountSignatureKey: telefon.public, accountSignature }).finish()
	const hmac = hmacSign(identitaet, Buffer.from(creds.advSecretKey, 'base64'))
	return { tag: 'iq', attrs: { id: 'P1', from: S, type: 'set', xmlns: 'md' }, content: [{ tag: 'pair-success', attrs: {}, content: [
		{ tag: 'device-identity', attrs: {}, content: proto.ADVSignedDeviceIdentityHMAC.encode({ details: identitaet, hmac }).finish() },
		{ tag: 'device', attrs: { jid: GERAET, lid: LID } },
		{ tag: 'platform', attrs: { name: 'android' } }
	] }] }
}
for (const [weg, zugang] of [['QR', undefined], ['einem zuvor ungenutzten Code', UNBESTAETIGT]]) {
	test(`Kopplung nach ${weg}: pair-success speichert Konto, Gerätenummer und registered zusammen, nach 515 normale Anmeldung`, async () => {
		const t = await start({ angemeldet: false, zugang })
		const updates = []
		t.sock.ev.on('creds.update', (u) => updates.push(u))
		t.server.sende(pairSuccess(t.creds))
		await warte(() => t.creds.account, 'gekoppelt')
		const u = updates.find((x) => x.account)
		assert.deepEqual([u.me.id, u.registered], [GERAET, true])
		assert.equal(lib.isUnconfirmedPairing(t.creds), false)
		t.server.sende({ tag: 'stream:error', attrs: { code: '515' } })
		await warte(() => t.updates.some((x) => x.connection === 'close'), 'Neustart verlangt')
		assert.equal(t.updates.find((x) => x.connection === 'close').lastDisconnect.error.output.statusCode, 515)
		const gespeichert = JSON.parse(bild(t.creds), lib.BufferJSON.reviver)
		await t.stop()
		const n = await start({ zugang: gespeichert })
		assert.equal(Number(n.server.anmeldung.device), ICH.geraet)
		assert.equal(n.server.anmeldung.devicePairingData, null)
		await assert.rejects(n.sock.requestPairingCode(ICH.pn), (e) => e.output.statusCode === 409)
		await n.stop()
	})
}
