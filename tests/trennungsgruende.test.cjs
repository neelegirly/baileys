'use strict'
/**
 * 2.8.0: Strukturierte Trennungsgründe (classifyDisconnect, lastDisconnect.info), ergänzte DisconnectReason-Werte und das
 * Ereignis sendRestriction bei 463/475. statusCode und error.data bleiben unverändert (wa-api liest 401/403 und data.expire).
 * Echter Socket gegen die WhatsApp-Attrappe (127.0.0.1), alle Nummern erfunden.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { Boom } = require('@hapi/boom')
const { lib, start, warte, sleep, aufraeumen, nachAussen } = require('./hilfe/wa-attrappe.cjs')

test.after(aufraeumen)
const { classifyDisconnect, DisconnectReason, DISCONNECT_CODES, TEMP_BAN_REASONS, markDisconnectSource } = lib
const JETZT = 1_800_000_000_000
const fehler = (statusCode, data, quelle) => {
	const e = new Boom('Test', { statusCode, data })
	return quelle ? markDisconnectSource(e, quelle) : e
}

// ── Tabelle ─────────────────────────────────────────────────────────────────
const ERWARTET = {
	400: ['badRequest', 'stop', false, true],
	401: ['loggedOut', 'stop', true, true],
	402: ['tempBanned', 'wait', false, true],
	403: ['forbidden', 'stop', true, true],
	405: ['clientOutdated', 'update', false, true],
	406: ['banned', 'stop', true, true],
	408: ['connectionLost', 'reconnect', false, true],
	409: ['badUserAgent', 'update', false, true],
	411: ['multideviceMismatch', 'stop', true, true],
	413: ['catExpired', 'reconnect', false, false],
	414: ['catInvalid', 'reconnect', false, false],
	415: ['notFound', 'stop', false, false],
	418: ['clientUnknown', 'stop', false, false],
	428: ['connectionClosed', 'reconnect', false, true],
	429: ['rateLimited', 'wait', false, true],
	440: ['connectionReplaced', 'stop', false, true],
	500: ['badSession', 'reconnect', false, true],
	501: ['experimental', 'reconnect', false, false],
	503: ['unavailableService', 'reconnect', false, true],
	515: ['restartRequired', 'restart', false, true]
}

test('Trennungsgründe: jeder Code der Tabelle wird wie vorgesehen eingeordnet', () => {
	assert.deepEqual(Object.keys(DISCONNECT_CODES).map(Number).sort(), Object.keys(ERWARTET).map(Number).sort(), 'Tabelle vollständig geprüft')
	for (const [code, [name, action, permanent, verified]] of Object.entries(ERWARTET)) {
		const info = classifyDisconnect(fehler(Number(code)), { now: JETZT })
		assert.equal(info.statusCode, Number(code))
		assert.equal(info.name, name, `${code} name`)
		assert.equal(info.action, action, `${code} action`)
		assert.equal(info.permanent, permanent, `${code} permanent`)
		assert.equal(info.reconnect, action === 'reconnect' || action === 'restart', `${code} reconnect`)
		assert.equal(info.verified, verified, `${code} verified`)
	}
	// nie automatisch weiter bei Abmeldung, Sperre, Bann, Ersetzung, Rate-Limit
	for (const code of [401, 402, 403, 406, 411, 429, 440]) assert.equal(classifyDisconnect(fehler(code)).reconnect, false, String(code))
})

test('Trennungsgründe: 403 aus <failure> heißt locked, sonst forbidden; unbekannte Codes; absichtliches Ende; kaputte Eingaben', () => {
	assert.equal(classifyDisconnect(fehler(403, { reason: '403' }, 'failure')).name, 'locked')
	assert.equal(classifyDisconnect(fehler(403, undefined, 'stream:error')).name, 'forbidden')
	assert.equal(classifyDisconnect(fehler(403)).name, 'forbidden')
	const unbekannt = classifyDisconnect(fehler(499))
	assert.deepEqual([unbekannt.name, unbekannt.action, unbekannt.verified], ['unknown', 'reconnect', false])
	assert.deepEqual(classifyDisconnect(undefined), { statusCode: undefined, name: 'intentional', action: 'stop', permanent: false, reconnect: false, verified: true })
	assert.equal(classifyDisconnect(new Error('ohne Code')).name, 'unknown')
	for (const kaputt of [{}, 'text', 42, { output: null }, fehler(402, Buffer.from('x')), fehler(402, null), fehler(402, { tag: 'x', attrs: null })]) {
		assert.doesNotThrow(() => classifyDisconnect(kaputt))
	}
	// Herkunft ändert weder statusCode noch data und ist nicht aufzählbar
	const e = fehler(403, { reason: '403' }, 'failure')
	assert.equal(e.output.statusCode, 403)
	assert.deepEqual(e.data, { reason: '403' })
	assert.ok(!Object.keys(e).includes('disconnectSource'))
})

test('Trennungsgründe: 402 mit Ablauf (relativ und absolut) und Grund 101–104/106, sonst „unbekannt“', () => {
	const rel = classifyDisconnect(fehler(402, { reason: '402', code: '101', expire: '3600' }, 'failure'), { now: JETZT })
	assert.equal(rel.expireSeconds, 3600)
	assert.equal(rel.until, JETZT + 3600 * 1000)
	assert.deepEqual(rel.banReason, { code: 101, text: TEMP_BAN_REASONS[101] })
	const abs = classifyDisconnect(fehler(402, { code: '106', expire: String(JETZT / 1000 + 600) }), { now: JETZT })
	assert.equal(abs.until, JETZT + 600 * 1000)
	assert.equal(abs.expireSeconds, 600)
	assert.equal(abs.banReason.code, 106)
	for (const code of [102, 103, 104]) assert.equal(classifyDisconnect(fehler(402, { code: String(code) })).banReason.text, TEMP_BAN_REASONS[code])
	assert.deepEqual(classifyDisconnect(fehler(402, { code: '105' })).banReason, { code: 105, text: 'unbekannt' }, '105 gibt es nicht')
	const ohne = classifyDisconnect(fehler(402, {}))
	assert.deepEqual(ohne.banReason, { code: undefined, text: 'unbekannt' })
	assert.equal(ohne.until, undefined)
	assert.equal(classifyDisconnect(fehler(402, { expire: '-5' })).until, undefined)
	assert.equal(classifyDisconnect(fehler(402, { expire: 'morgen' })).until, undefined)
	const text = classifyDisconnect(fehler(406, { text: 'x'.repeat(500) }))
	assert.equal(text.serverMessage.length, 200)
})

test('DisconnectReason: nur ergänzt, bisherige Werte unverändert', () => {
	assert.equal(DisconnectReason.tempBanned, 402)
	assert.equal(DisconnectReason.locked, 403)
	assert.equal(DisconnectReason.clientOutdated, 405)
	assert.equal(DisconnectReason.banned, 406)
	assert.equal(DisconnectReason.badUserAgent, 409)
	assert.deepEqual(
		[DisconnectReason.connectionClosed, DisconnectReason.connectionLost, DisconnectReason.connectionReplaced, DisconnectReason.timedOut, DisconnectReason.loggedOut, DisconnectReason.badSession, DisconnectReason.restartRequired, DisconnectReason.multideviceMismatch, DisconnectReason.forbidden, DisconnectReason.unavailableService],
		[428, 408, 440, 408, 401, 500, 515, 411, 403, 503]
	)
})

// ── durch den Socket ────────────────────────────────────────────────────────
const schliessen = async (knoten) => {
	const t = await start()
	t.server.sende(knoten)
	const zu = await warte(() => t.updates.find((u) => u.connection === 'close'), 'Verbindung beendet')
	await t.stop()
	return zu.lastDisconnect
}

test('Socket: <failure reason=402> — statusCode und data unverändert, info mit Ablauf und Grund', async () => {
	const vorher = Date.now()
	const ld = await schliessen({ tag: 'failure', attrs: { reason: '402', code: '103', expire: '7200' } })
	assert.equal(ld.error.output.statusCode, 402)
	assert.deepEqual(ld.error.data, { reason: '402', code: '103', expire: '7200' }, 'wa-api liest data.expire')
	assert.equal(ld.info.name, 'tempBanned')
	assert.equal(ld.info.action, 'wait')
	assert.equal(ld.info.expireSeconds, 7200)
	assert.ok(ld.info.until >= vorher + 7200 * 1000)
	assert.equal(ld.info.banReason.code, 103)
})

test('Socket: <failure reason=403> = locked (stop, dauerhaft), 406 = banned, 405 = update', async () => {
	const locked = await schliessen({ tag: 'failure', attrs: { reason: '403' } })
	assert.equal(locked.error.output.statusCode, 403, 'wa-api liest 403 als gesperrt')
	assert.deepEqual([locked.info.name, locked.info.action, locked.info.permanent], ['locked', 'stop', true])
	const banned = await schliessen({ tag: 'failure', attrs: { reason: '406' } })
	assert.deepEqual([banned.info.name, banned.info.permanent], ['banned', true])
	const alt = await schliessen({ tag: 'failure', attrs: { reason: '405' } })
	assert.equal(alt.info.action, 'update')
})

test('Socket: stream:error 515 = restart, Konflikt = 440 stop, absichtliches Ende = intentional', async () => {
	const neu = await schliessen({ tag: 'stream:error', attrs: { code: '515' } })
	assert.deepEqual([neu.error.output.statusCode, neu.info.action, neu.info.reconnect], [515, 'restart', true])
	const ersetzt = await schliessen({ tag: 'stream:error', attrs: {}, content: [{ tag: 'conflict', attrs: { type: 'replaced' } }] })
	assert.deepEqual([ersetzt.error.output.statusCode, ersetzt.info.name, ersetzt.info.action], [440, 'connectionReplaced', 'stop'])
	const t = await start()
	t.sock.end(undefined)
	const zu = await warte(() => t.updates.find((u) => u.connection === 'close'), 'beendet')
	assert.equal(zu.lastDisconnect.info.name, 'intentional')
	await t.stop()
})

test('sendRestriction: 463 und 475 je einmal pro Verbindung; messages.update bleibt wie bisher', async () => {
	const t = await start()
	const updates = []
	t.sock.ev.on('messages.update', (u) => updates.push(...u))
	const ack = (id, error) => ({ tag: 'ack', attrs: { id, class: 'message', from: '15550100001@s.whatsapp.net', error } })
	t.server.sende(ack('M1', '463'))
	t.server.sende(ack('M2', '463'))
	t.server.sende(ack('M3', '475'))
	t.server.sende(ack('M4', '479'))
	await warte(() => updates.length === 4, 'alle Fehler gemeldet')
	await sleep(50)
	const schranken = t.updates.filter((u) => u.sendRestriction).map((u) => u.sendRestriction)
	assert.deepEqual(schranken.map((s) => s.code), [463, 475])
	assert.match(schranken[0].hint, /Kontobeschränkung ODER fehlendes Privatsphäre-Token \(tctoken\)/)
	assert.match(schranken[1].hint, /ungeprüft/)
	assert.ok(schranken.every((s) => typeof s.at === 'number'))
	assert.deepEqual(updates.find((u) => u.key.id === 'M1').update.messageStubParameters, ['463', lib.ACCOUNT_RESTRICTED_TEXT])
	assert.deepEqual(updates.find((u) => u.key.id === 'M3').update.messageStubParameters, ['475'])
	assert.equal(t.updates.filter((u) => u.connection === 'close').length, 0, 'Verbindung bleibt offen, kein Neukoppeln')
	await t.stop()
	assert.deepEqual(nachAussen, [])
})
