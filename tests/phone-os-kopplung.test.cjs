'use strict'
/**
 * Phone OS 2.7.0, Kopplung: Passkey-Forderung erkennen (Baustein 4), expectedPhoneNumber, Absage an WhatsApp, fremde Kopplungs-Kennung
 * (Baustein 5). Echter Socket gegen die WhatsApp-Attrappe, alle Nummern und Schlüssel sind künstlich. Gegen das echte WhatsApp ungeprüft.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, ICH, start, warte, sleep, ergebnis, aufraeumen, getBinaryNodeChild, telefon } = require('./hilfe/wa-attrappe.cjs')

const S = 's.whatsapp.net'
test.after(aufraeumen)
const bild = (creds) => JSON.stringify(creds, lib.BufferJSON.replacer)
const stufe = (t, name) => t.server.nodes.filter((n) => getBinaryNodeChild(n, 'link_code_companion_reg')?.attrs.stage === name)
const passkey = (from = S) => ({ tag: 'notification', attrs: { id: 'PK' + Math.random(), from, type: 'passkey_prologue_request', t: '1' }, content: [{ tag: 'passkey_request_options', attrs: {}, content: Buffer.from('{}') }] })
const fehlerAntworten = (t) => t.server.nodes.filter((n) => n.tag === 'iq' && n.attrs.type === 'error')

test('Passkey-Forderung an ein nicht verknüpftes Gerät: genau ein Ereignis, kein Code, Zugangsdaten unverändert', async () => {
	const t = await start({ angemeldet: false })
	const vorher = bild(t.creds)
	t.server.sende(passkey())
	await warte(() => t.updates.some((u) => u.passkeyRequired), 'passkeyRequired')
	t.server.sende(passkey())
	t.server.sende(passkey('15550100001@s.whatsapp.net'))
	await sleep(80)
	assert.equal(t.updates.filter((u) => u.passkeyRequired).length, 1)
	assert.equal(typeof t.updates.find((u) => u.passkeyRequired).passkeyRequired.at, 'number')
	assert.equal(stufe(t, 'companion_hello').length, 0, 'kein Code angefordert')
	assert.equal(bild(t.creds), vorher, 'Zugangsdaten unverändert')
	assert.equal(t.updates.some((u) => u.connection === 'close'), false, 'Verbindung bleibt')
	await t.stop()
})

test('Passkey-Forderung von fremdem Absender oder an eine verknüpfte Sitzung: kein Ereignis', async () => {
	const a = await start({ angemeldet: false })
	a.server.sende(passkey('15550100001@s.whatsapp.net'))
	await sleep(80)
	assert.equal(a.updates.some((u) => u.passkeyRequired), false)
	await a.stop()
	const b = await start()
	b.server.sende(passkey())
	await sleep(80)
	assert.equal(b.updates.some((u) => u.passkeyRequired), false)
	await b.stop()
})

const mitKennung = (kennung) => (n) => getBinaryNodeChild(n, 'link_code_companion_reg')?.attrs.stage === 'companion_hello'
	? ergebnis(n, [{ tag: 'link_code_companion_reg', attrs: {}, content: [{ tag: 'link_code_pairing_ref', attrs: {}, content: Buffer.from(kennung) }] }])
	: undefined

test('primary_hello mit fremder Kopplungs-Kennung wird ignoriert, mit der eigenen geht die Kopplung weiter', async () => {
	const t = await start({ angemeldet: false, antworte: mitKennung('andere') })
	const handy = telefon()
	const code = await t.sock.requestPairingCode(ICH.pn)
	t.server.sende(await handy.hello(stufe(t, 'companion_hello').at(-1), code)) // Kennung 'ref'
	await sleep(120)
	assert.equal(stufe(t, 'companion_finish').length, 0, 'fremde Kennung: kein companion_finish')
	await t.stop()

	const n = await start({ angemeldet: false, antworte: mitKennung('ref') })
	const h2 = telefon()
	const c2 = await n.sock.requestPairingCode(ICH.pn)
	n.server.sende(await h2.hello(stufe(n, 'companion_hello').at(-1), c2))
	await warte(() => stufe(n, 'companion_finish').length, 'companion_finish mit eigener Kennung')
	await n.stop()
})

test('Antwort ohne Kennung (bisheriges Verhalten): primary_hello wird angenommen', async () => {
	const t = await start({ angemeldet: false, antworte: (n) => getBinaryNodeChild(n, 'link_code_companion_reg') ? ergebnis(n, []) : undefined })
	const handy = telefon()
	const code = await t.sock.requestPairingCode(ICH.pn)
	t.server.sende(await handy.hello(stufe(t, 'companion_hello').at(-1), code))
	await warte(() => stufe(t, 'companion_finish').length, 'companion_finish')
	await t.stop()
})

test('expectedPhoneNumber: anderes Konto wird abgelehnt (Absage an WhatsApp, 400 statt 403, nichts gespeichert), passendes koppelt', async () => {
	const t = await start({ angemeldet: false, config: { expectedPhoneNumber: '+1 555 010 0001' } })
	const vorher = bild(t.creds)
	t.server.sende(telefon().pairSuccess(t.creds))
	await warte(() => t.updates.some((u) => u.connection === 'close'), 'Abbruch')
	const zu = t.updates.find((u) => u.connection === 'close')
	// 400, nicht 403: wa-api 1.11.0 wertet 403 als Sperre der Nummer ohne Neuversuch; 401 löschte den Sitzungsordner
	assert.equal(zu.lastDisconnect.error.output.statusCode, 400)
	assert.equal(zu.lastDisconnect.error.data.reason, 'expected-phone-number')
	const absage = await warte(() => fehlerAntworten(t).length && fehlerAntworten(t), 'Absage gesendet')
	assert.equal(absage.length, 1)
	assert.equal(absage[0].attrs.id, 'P1')
	assert.deepEqual(getBinaryNodeChild(absage[0], 'error').attrs, { code: '500', text: 'internal-error' })
	assert.equal(t.creds.account, undefined)
	assert.equal(bild(t.creds), vorher, 'Zugangsdaten unverändert')
	await t.stop()

	const n = await start({ angemeldet: false, config: { expectedPhoneNumber: ICH.pn } })
	n.server.sende(telefon().pairSuccess(n.creds))
	await warte(() => n.creds.account, 'gekoppelt')
	assert.equal(fehlerAntworten(n).length, 0)
	await n.stop()
})

test('pairingNumberMatches: nur Ziffern zählen, ohne Vorgabe immer wahr', () => {
	const { pairingNumberMatches } = lib
	assert.equal(pairingNumberMatches(undefined, '15550100009:3@s.whatsapp.net'), true)
	assert.equal(pairingNumberMatches('', 'x'), true)
	assert.equal(pairingNumberMatches('+1 (555) 010-0009', '15550100009:3@s.whatsapp.net'), true)
	assert.equal(pairingNumberMatches('15550100009@s.whatsapp.net', '15550100009:3@s.whatsapp.net'), true)
	assert.equal(pairingNumberMatches('15550100008', '15550100009:3@s.whatsapp.net'), false)
	assert.equal(pairingNumberMatches('15550100009', undefined), false)
	assert.equal(pairingNumberMatches('abc', '15550100009:3@s.whatsapp.net'), false)
})

test('falsche Unterschrift im pair-success: Absage hmac-mismatch an WhatsApp, Abbruch wie bisher mit 500', async () => {
	const t = await start({ angemeldet: false })
	const handy = telefon()
	const knoten = handy.pairSuccess({ ...t.creds, advSecretKey: Buffer.alloc(32, 9).toString('base64') })
	t.server.sende(knoten)
	await warte(() => t.updates.some((u) => u.connection === 'close'), 'Abbruch')
	assert.equal(t.updates.find((u) => u.connection === 'close').lastDisconnect.error.output.statusCode, 500)
	await warte(() => fehlerAntworten(t).length, 'Absage gesendet')
	assert.deepEqual(getBinaryNodeChild(fehlerAntworten(t)[0], 'error').attrs, { code: '401', text: 'hmac-mismatch' })
	assert.equal(t.creds.account, undefined)
	await t.stop()
})

test('Absage-Knoten: Kurztext und Code als Protokollwerte, unbekannter Grund wird internal-error; Fehler endet nie mit 401', () => {
	const { pairRejectionNode, pairingRejected } = lib
	const k = (grund) => getBinaryNodeChild(pairRejectionNode('P9', grund), 'error').attrs
	assert.deepEqual(k('hmac-mismatch'), { text: 'hmac-mismatch', code: '401' })
	assert.deepEqual(k('signature-mismatch'), { text: 'signature-mismatch', code: '401' })
	assert.deepEqual(k('internal-error'), { text: 'internal-error', code: '500' })
	assert.deepEqual(k('toString'), { text: 'internal-error', code: '500' }, 'kein Treffer über den Prototyp')
	assert.deepEqual(k(undefined), { text: 'internal-error', code: '500' })
	assert.deepEqual(pairRejectionNode('P9').attrs, { id: 'P9', type: 'error', to: lib.S_WHATSAPP_NET })
	const e = pairingRejected('x', 'signature-mismatch')
	assert.equal(e.output.statusCode, 500)
	assert.equal(e.pairRejectReason, 'signature-mismatch')
	assert.equal(pairingRejected('x', 'gibtsnicht').pairRejectReason, 'internal-error')
})
