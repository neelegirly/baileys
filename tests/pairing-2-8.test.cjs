'use strict'
/**
 * 2.8.0, Kopplung per Pairing-Code: Ereignis pairingCodeRefresh bei refresh_code (falscher Code am Handy) — nur bei laufender eigener
 * Anfrage, passender Kennung, nie ein automatisch neuer Code; Bremse nach 429/rate-overlimit (mindestens 40 min, übersteht Neustarts,
 * ohne Netz). Echter Socket gegen die WhatsApp-Attrappe; alle Codes, Kennungen und Nummern sind künstlich und werden nie ausgegeben.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, ICH, start, warte, sleep, ergebnis, fehler, aufraeumen, nachAussen, getBinaryNodeChild } = require('./hilfe/wa-attrappe.cjs')

const S = 's.whatsapp.net'
test.after(aufraeumen)

const CODE = 'TSTCODE8'
const REF_A = Buffer.from('kennung-a')
const REF_B = Buffer.from('kennung-b')
const codeAnfragen = (t) => t.server.nodes.filter((n) => getBinaryNodeChild(n, 'link_code_companion_reg')?.attrs.stage === 'companion_hello')
const antwortMit = (ref) => (n) => getBinaryNodeChild(n, 'link_code_companion_reg')?.attrs.stage === 'companion_hello'
	? ergebnis(n, ref ? [{ tag: 'link_code_companion_reg', attrs: {}, content: [{ tag: 'link_code_pairing_ref', attrs: {}, content: ref }] }] : [])
	: undefined
const refresh = (id, ref) => ({ tag: 'notification', attrs: { id, from: S, type: 'link_code_companion_reg', t: '1' }, content: [{ tag: 'link_code_companion_reg', attrs: { stage: 'refresh_code' }, content: ref ? [{ tag: 'link_code_pairing_ref', attrs: {}, content: ref }] : [] }] })
const acks = (t, id) => t.server.nodes.filter((n) => n.tag === 'ack' && n.attrs.id === id)
const meldungen = (t) => t.updates.filter((u) => u.pairingCodeRefresh)
/** Logger, der alles bis debug mitschreibt — darin dürfen weder Code noch Kennung auftauchen */
const mitschrift = () => {
	const zeilen = []
	const schreibe = (o, m) => zeilen.push(JSON.stringify([o, m], (_k, v) => (v && v.type === 'Buffer' ? Buffer.from(v.data).toString('base64') : v)) + String(m || ''))
	const logger = { level: 'debug', child: () => logger, trace () {}, debug: schreibe, info: schreibe, warn: schreibe, error: schreibe }
	return { logger, zeilen }
}
const pruefeOhneGeheimnis = (zeilen) => {
	const alles = zeilen.join('\n')
	for (const geheim of [CODE, REF_A.toString('base64'), REF_B.toString('base64'), REF_A.toString('hex'), 'kennung-a', 'kennung-b']) {
		assert.ok(!alles.includes(geheim), 'Code/Kennung im Protokoll')
	}
}

// ── refresh_code ────────────────────────────────────────────────────────────
test('refresh_code nach eigener Anfrage (ohne Kennung): genau einmal pairingCodeRefresh, kein neuer Code, nichts im Protokoll', async () => {
	const { logger, zeilen } = mitschrift()
	const t = await start({ angemeldet: false, antworte: antwortMit(), config: { logger } })
	assert.equal(await t.sock.requestPairingCode(ICH.pn, CODE), CODE)
	const vorher = Date.now()
	t.server.sende(refresh('F1'))
	await warte(() => acks(t, 'F1').length, 'quittiert')
	await warte(() => meldungen(t).length === 1, 'Ereignis')
	assert.ok(meldungen(t)[0].pairingCodeRefresh.at >= vorher)
	assert.deepEqual(Object.keys(meldungen(t)[0]), ['pairingCodeRefresh'], 'weder Code noch Kennung im Ereignis')
	t.server.sende(refresh('F2'))
	await warte(() => acks(t, 'F2').length, 'quittiert')
	await sleep(50)
	assert.equal(meldungen(t).length, 1, 'nur einmal je Anfrage')
	assert.equal(codeAnfragen(t).length, 1, 'kein automatisch neuer Code')
	assert.equal(t.updates.filter((u) => u.connection === 'close').length, 0, 'Verbindung bleibt')
	// auf Klick ein neuer Code: danach darf ein neues refresh_code wieder gemeldet werden
	await t.sock.requestPairingCode(ICH.pn, 'NEUCODE8')
	t.server.sende(refresh('F3'))
	await warte(() => meldungen(t).length === 2, 'zweites Ereignis nach neuer Anfrage')
	pruefeOhneGeheimnis(zeilen)
	assert.ok(!zeilen.join('\n').includes('NEUCODE8'))
	await t.stop()
})

test('refresh_code mit Kennung: fremde Kennung wird ignoriert, passende gemeldet, danach ist die wartende Kennung verworfen', async () => {
	const { logger, zeilen } = mitschrift()
	const t = await start({ angemeldet: false, antworte: antwortMit(REF_A), config: { logger } })
	await t.sock.requestPairingCode(ICH.pn, CODE)
	assert.equal(t.sock.getPendingPairingRef(), REF_A.toString('base64'))
	t.server.sende(refresh('G1', REF_B))
	await warte(() => acks(t, 'G1').length, 'quittiert')
	await sleep(30)
	assert.equal(meldungen(t).length, 0, 'fremde Kennung')
	t.server.sende(refresh('G2', REF_A))
	await warte(() => meldungen(t).length === 1, 'passende Kennung')
	assert.equal(t.sock.getPendingPairingRef(), undefined)
	assert.equal(codeAnfragen(t).length, 1)
	pruefeOhneGeheimnis(zeilen)
	await t.stop()
})

test('refresh_code ohne eigene Anfrage oder bei verknüpfter Sitzung: kein Ereignis', async () => {
	const ohne = await start({ angemeldet: false, antworte: antwortMit() })
	ohne.server.sende(refresh('H1'))
	await warte(() => acks(ohne, 'H1').length, 'quittiert')
	await sleep(30)
	assert.equal(meldungen(ohne).length, 0)
	await ohne.stop()
	const verknuepft = await start()
	verknuepft.server.sende(refresh('H2', REF_A))
	await warte(() => acks(verknuepft, 'H2').length, 'quittiert')
	await sleep(30)
	assert.equal(meldungen(verknuepft).length, 0)
	assert.equal(codeAnfragen(verknuepft).length, 0)
	await verknuepft.stop()
})

// ── Bremse nach 429 ─────────────────────────────────────────────────────────
const abgelehnt = (code, text) => (n) => getBinaryNodeChild(n, 'link_code_companion_reg')?.attrs.stage === 'companion_hello' ? fehler(n, code, text) : undefined
/** wie wa-api 1.11 dist/nextgen/codes.js isRateLimitError / readPairingRejection */
const istRateLimit = (e) => e.data === 429 || e.output?.statusCode === 429 || /rate-overlimit/i.test(String(e.message || ''))

test('429 beim Pairing-Code: Bremse mindestens 40 min in creds (mit creds.update), weitere Aufrufe ohne Netz mit Boom 429', async () => {
	const t = await start({ angemeldet: false, antworte: abgelehnt(429, 'rate-overlimit'), config: { pairingCodeCooldownMs: 60 * 1000 } })
	const credsUpdates = []
	t.sock.ev.on('creds.update', (u) => credsUpdates.push(u))
	const vorher = Date.now()
	const meVorher = t.creds.me
	await assert.rejects(t.sock.requestPairingCode(ICH.pn, CODE), (e) => e.data === 429 && istRateLimit(e))
	assert.equal(t.creds.me, meVorher, 'Rücknahme wie bisher')
	assert.equal(t.creds.pairingCode, undefined)
	const bis = t.creds.pairingCodeBlockedUntil
	assert.ok(bis >= vorher + 40 * 60 * 1000 && bis <= Date.now() + 40 * 60 * 1000, 'kleinere Option gilt als 40 min')
	assert.ok(credsUpdates.some((u) => u.pairingCodeBlockedUntil === bis), 'gespeichert über creds.update')
	const anfragen = codeAnfragen(t).length
	for (const nummer of [ICH.pn, '15550100001']) {
		await assert.rejects(t.sock.requestPairingCode(nummer), (e) => {
			assert.equal(e.output.statusCode, 429)
			assert.ok(istRateLimit(e), 'wa-api erkennt die Bremse als Rate-Limit')
			assert.equal(e.data.reason, 'pairing-code-cooldown')
			assert.equal(e.data.until, bis)
			assert.ok(e.data.retryAfterMs > 0 && e.data.retryAfterMs <= 40 * 60 * 1000)
			assert.equal(e.data.retryAfter, Math.ceil(e.data.retryAfterMs / 1000))
			assert.ok(!String(e.message).includes(CODE))
			return true
		})
	}
	await sleep(30)
	assert.equal(codeAnfragen(t).length, anfragen, 'ohne Netz')
	await t.stop()
})

test('429: längere Option verlängert die Bremse; Bremse übersteht einen Neustart; abgelaufene Bremse sperrt nicht', async () => {
	const lang = await start({ angemeldet: false, antworte: abgelehnt(429, 'rate-overlimit'), config: { pairingCodeCooldownMs: 2 * 3600 * 1000 } })
	const vorher = Date.now()
	await assert.rejects(lang.sock.requestPairingCode(ICH.pn, CODE))
	assert.ok(lang.creds.pairingCodeBlockedUntil >= vorher + 2 * 3600 * 1000)
	await lang.stop()
	// Neustart mit gespeicherten Zugangsdaten
	const neu = await start({ angemeldet: false, antworte: antwortMit(), zugang: { pairingCodeBlockedUntil: Date.now() + 60 * 1000 } })
	await assert.rejects(neu.sock.requestPairingCode(ICH.pn, CODE), (e) => e.output.statusCode === 429 && e.data.reason === 'pairing-code-cooldown')
	assert.equal(codeAnfragen(neu).length, 0)
	await neu.stop()
	const abgelaufen = await start({ angemeldet: false, antworte: antwortMit(), zugang: { pairingCodeBlockedUntil: Date.now() - 1 } })
	assert.equal(await abgelaufen.sock.requestPairingCode(ICH.pn, CODE), CODE)
	assert.equal(codeAnfragen(abgelaufen).length, 1)
	await abgelaufen.stop()
})

test('Andere Ablehnungen (400) setzen keine Bremse; verknüpfte Sitzung bleibt bei 409', async () => {
	const t = await start({ angemeldet: false, antworte: abgelehnt(400, 'bad-request') })
	await assert.rejects(t.sock.requestPairingCode(ICH.pn, CODE), (e) => e.data === 400)
	assert.equal(t.creds.pairingCodeBlockedUntil, undefined)
	await t.stop()
	const v = await start({ zugang: { pairingCodeBlockedUntil: Date.now() + 60000 } })
	await assert.rejects(v.sock.requestPairingCode(ICH.pn), (e) => e.output.statusCode === 409)
	await v.stop()
	assert.deepEqual(nachAussen, [])
})
