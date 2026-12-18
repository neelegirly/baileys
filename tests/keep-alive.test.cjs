'use strict'
/**
 * Keep-alive nach Upstream 7.2.3 (#3146): Ein unbeantworteter Ping beendet die Verbindung mit 408 (connectionLost),
 * auch wenn andere Frames weiter ankommen. Eine Fehlerantwort zählt als Antwort. Nach dem Ende kommt kein zweites
 * Schließen. Echter Socket gegen die WhatsApp-Attrappe (127.0.0.1), keine echten Nummern oder Schlüssel.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, start, warte, sleep, fehler, aufraeumen, nachAussen } = require('./hilfe/wa-attrappe.cjs')

test.after(aufraeumen)

const istPing = (n) => n.tag === 'iq' && n.attrs.xmlns === 'w:p'
const schliessungen = (t) => t.updates.filter((u) => u.connection === 'close')

test('Ping bleibt unbeantwortet, andere Frames laufen weiter: Ende mit 408; Fehlerantwort hält die Verbindung offen', async () => {
	const intervall = 150
	// A: Pings verschwinden; B: Pings bekommen eine Fehlerantwort (zählt als Antwort)
	const a = await start({ config: { keepAliveIntervalMs: intervall }, antworte: (n) => (istPing(n) ? null : undefined) })
	const b = await start({ config: { keepAliveIntervalMs: intervall }, antworte: (n) => (istPing(n) ? fehler(n, 500, 'internal-server-error') : undefined) })
	// beide bekommen laufend andere Frames, lastDateRecv bleibt also frisch
	let i = 0
	const puls = setInterval(() => {
		for (const t of [a, b]) {
			try { t.server.sende({ tag: 'iq', attrs: { id: `fremd-${i++}`, type: 'result', from: 's.whatsapp.net' } }) } catch { }
		}
	}, 50)
	try {
		const zu = await warte(() => schliessungen(a)[0], 'A wird wegen des fehlenden Pings beendet', 9000)
		assert.equal(zu.lastDisconnect.error.output.statusCode, lib.DisconnectReason.connectionLost)
		assert.equal(zu.lastDisconnect.error.output.statusCode, 408)
		assert.ok(a.server.nodes.filter(istPing).length >= 2, 'es wurden Pings gesendet')
		assert.equal(schliessungen(b).length, 0, 'B (Fehlerantwort) bleibt offen')
		assert.ok(b.server.nodes.filter(istPing).length >= 2)
	} finally {
		clearInterval(puls)
	}
	await sleep(intervall * 2)
	assert.equal(schliessungen(a).length, 1, 'genau ein Schließen')
	const pingsNachEnde = a.server.nodes.filter(istPing).length
	await sleep(intervall * 3)
	assert.equal(a.server.nodes.filter(istPing).length, pingsNachEnde, 'nach dem Ende keine Pings mehr')
	await a.stop()
	await b.stop()
	assert.deepEqual(nachAussen, [])
})

test('Absichtliches Ende während eines laufenden Pings: kein spätes zweites Schließen mit 408', async () => {
	const intervall = 100
	const t = await start({ config: { keepAliveIntervalMs: intervall }, antworte: (n) => (istPing(n) ? null : undefined) })
	await warte(() => t.server.nodes.some(istPing), 'erster Ping')
	t.sock.end(undefined)
	await sleep(50)
	const zu = schliessungen(t)
	assert.equal(zu.length, 1)
	assert.equal(zu[0].lastDisconnect.error, undefined)
	await t.stop()
})
