'use strict'
/**
 * Phone OS 2.7.0, Medien und Ablage: Upload-Token bei 401/403 genau einmal erneuern, Originaldatei bleibt erhalten, Prüfsumme beim Download
 * (Baustein 14); Verlauf direkt in der Meldung mit Größengrenze (Baustein 11); Einmalansicht und selbstlöschende Nachrichten in der Ablage.
 * Medienserver ist ein lokaler HTTPS-Server mit Wegwerf-Zertifikat; gegen WhatsApps Medienserver ungeprüft.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const crypto = require('node:crypto')
const { EventEmitter } = require('node:events')
const { lib, proto, start, warte, ergebnis, aufraeumen, getBinaryNodeChild, getBinaryNodeChildren, ICH } = require('./hilfe/wa-attrappe.cjs')
const { S, PEER, versandServer, stellenVon, medienServer } = require('./hilfe/phone-os-hilfe.cjs')

test.after(aufraeumen)
const ZIEL = `${PEER.pn}@${S}`
const sha = (b) => crypto.createHash('sha256').update(b).digest()

/** Medienserver: Upload legt die Datei ab, Abruf liefert sie; `token` ist das gültige Upload-Token */
const medien = async () => {
	const ablage = new Map()
	const zustand = { token: 'TOKEN2', abgelehnt: 0 }
	const srv = await medienServer((req, body, res) => {
		const url = new URL(req.url, 'https://x')
		if (req.method === 'POST') {
			if (url.searchParams.get('auth') !== zustand.token) {
				zustand.abgelehnt++
				res.writeHead(401, { 'content-type': 'application/json' })
				return res.end('{"error":"expired"}')
			}
			const directPath = `/v/t62/${ablage.size + 1}`
			ablage.set(directPath, body)
			res.writeHead(200, { 'content-type': 'application/json' })
			return res.end(JSON.stringify({ url: `https://${srv.host}${directPath}`, direct_path: directPath }))
		}
		const daten = ablage.get(url.pathname)
		if (!daten) { res.writeHead(404); return res.end() }
		const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
		if (range) { // Teil-Download wie ein Medienserver (Ende einschließlich)
			const von = Number(range[1]), bis = range[2] ? Math.min(Number(range[2]), daten.length - 1) : daten.length - 1
			res.writeHead(206)
			return res.end(daten.subarray(von, bis + 1))
		}
		res.writeHead(200)
		res.end(daten)
	})
	return { srv, ablage, zustand }
}

test('Upload: abgelaufenes Token (401) wird genau einmal erneuert; Originaldatei bleibt; Gegenstelle lädt und prüft', async () => {
	const { srv, zustand, ablage } = await medien()
	let mediaConn = 0
	const stellen = stellenVon()
	const versand = versandServer({ geraete: { [PEER.pn]: [0], [ICH.pn]: [0] }, stellen, extra: (n) => getBinaryNodeChild(n, 'media_conn')
		? ergebnis(n, [{ tag: 'media_conn', attrs: { auth: ++mediaConn === 1 ? 'TOKEN1' : 'TOKEN2', ttl: '300' }, content: [{ tag: 'host', attrs: { hostname: srv.host } }] }])
		: undefined })
	const t = await start({ antworte: versand.antworte, config: { fetchAgent: srv.agent } })
	const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-os-original-'))
	const original = path.join(ordner, 'bericht.pdf')
	const inhalt = crypto.randomBytes(70000)
	fs.writeFileSync(original, inhalt)
	try {
		const gesendet = await t.sock.sendMessage(ZIEL, { document: { url: original }, mimetype: 'application/pdf', fileName: 'bericht.pdf' })
		assert.equal(zustand.abgelehnt, 1, 'genau eine Ablehnung')
		assert.equal(mediaConn, 2, 'Token genau einmal erneuert')
		assert.equal(ablage.size, 1)
		assert.ok(fs.existsSync(original), 'Originaldatei noch da')
		assert.ok(fs.readFileSync(original).equals(inhalt), 'Originaldatei unverändert')

		const n = await warte(() => t.server.nodes.find((x) => x.tag === 'message' && x.attrs.id === gesendet.key.id), 'gesendet')
		const an = getBinaryNodeChildren(getBinaryNodeChild(n, 'participants'), 'to').find((x) => x.attrs.jid === ZIEL)
		const doc = (await stellen(ZIEL).lies(`${ICH.pn}:${ICH.geraet}@${S}`, an)).documentMessage
		assert.ok(Buffer.from(doc.fileSha256).equals(sha(inhalt)))
		const laden = async (media, opts = {}) => {
			const stream = await lib.downloadContentFromMessage(media, 'document', { host: srv.host, options: { httpsAgent: srv.agent }, ...opts })
			const teile = []
			for await (const c of stream) teile.push(c)
			return Buffer.concat(teile)
		}
		assert.ok((await laden(doc)).equals(inhalt), 'Gegenstelle lädt dieselben Bytes')
		// vertauschte Prüfsummen: Fehler am Ende des Downloads
		await assert.rejects(laden({ ...doc, fileSha256: sha(Buffer.from('anders')) }), /checksum mismatch \(fileSha256\)/)
		await assert.rejects(laden({ ...doc, fileEncSha256: sha(Buffer.from('anders')) }), /checksum mismatch \(fileEncSha256\)/)
		// abschaltbar; Teil-Downloads prüfen keine Prüfsumme
		assert.ok((await laden({ ...doc, fileSha256: sha(Buffer.from('anders')) }, { verifyChecksum: false })).equals(inhalt))
		const teil = await laden({ ...doc, fileSha256: sha(Buffer.from('anders')) }, { startByte: 100, endByte: 300 })
		assert.ok(teil.equals(inhalt.subarray(100, 300)))
		// ohne Prüfsummen in der Nachricht (ältere Absender) wie bisher
		assert.ok((await laden({ ...doc, fileSha256: undefined, fileEncSha256: undefined })).equals(inhalt))
		// App-State (wie Verlauf, Vorschaubilder): von selbst keine Prüfung wie bis 2.6.0, nur mit ausdrücklichem checksums
		const blob = crypto.randomBytes(5000)
		const enc = await lib.encryptedStream(blob, 'md-app-state')
		try {
			ablage.set('/v/t62/app', fs.readFileSync(enc.encFilePath))
		} finally {
			for (const f of enc.tmpFiles) fs.rmSync(f, { force: true })
		}
		const appState = async (opts = {}) => {
			const stream = await lib.downloadContentFromMessage({ directPath: '/v/t62/app', mediaKey: enc.mediaKey, fileSha256: sha(Buffer.from('anders')) }, 'md-app-state', { host: srv.host, options: { httpsAgent: srv.agent }, ...opts })
			const teile = []
			for await (const c of stream) teile.push(c)
			return Buffer.concat(teile)
		}
		assert.ok((await appState()).equals(blob))
		await assert.rejects(appState({ checksums: { fileSha256: sha(Buffer.from('anders')) } }), /checksum mismatch \(fileSha256\)/)
		assert.ok((await appState({ checksums: { fileSha256: enc.fileSha256, fileEncSha256: enc.fileEncSha256 } })).equals(blob))
	} finally {
		fs.rmSync(ordner, { recursive: true, force: true })
		await t.stop()
		await srv.stop()
	}
})

test('Upload: zweite Ablehnung nach erneuertem Token führt zum Fehler, ohne weitere Erneuerung', async () => {
	const { srv, zustand } = await medien()
	zustand.token = 'NIE'
	let mediaConn = 0
	const versand = versandServer({ stellen: stellenVon(), extra: (n) => getBinaryNodeChild(n, 'media_conn')
		? ergebnis(n, [{ tag: 'media_conn', attrs: { auth: `T${++mediaConn}`, ttl: '300' }, content: [{ tag: 'host', attrs: { hostname: srv.host } }] }])
		: undefined })
	const t = await start({ antworte: versand.antworte, config: { fetchAgent: srv.agent } })
	const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'phone-os-original-')), 'a.bin')
	fs.writeFileSync(datei, crypto.randomBytes(1000))
	try {
		await assert.rejects(t.sock.sendMessage(ZIEL, { document: { url: datei }, mimetype: 'application/octet-stream' }), /Media upload failed on all hosts/)
		assert.equal(mediaConn, 2, 'nur eine Erneuerung')
		assert.equal(zustand.abgelehnt, 2)
		assert.ok(fs.existsSync(datei), 'Originaldatei bleibt auch nach einem Fehler')
	} finally {
		fs.rmSync(path.dirname(datei), { recursive: true, force: true })
		await t.stop()
		await srv.stop()
	}
})

// ── Verlauf direkt in der Meldung ───────────────────────────────────────────
const verlauf = () => proto.HistorySync.encode({ syncType: proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP, conversations: [{ id: ZIEL, name: 'Test' }] }).finish()
test('Verlauf direkt in der Meldung wird ohne Download entpackt; übergroß oder beschädigt ergibt klaren Fehler', async () => {
	const h = await lib.downloadHistory({ initialHistBootstrapInlinePayload: zlib.deflateSync(verlauf()) }, {})
	assert.equal(h.conversations[0].id, ZIEL)
	const verarbeitet = await lib.downloadAndProcessHistorySyncNotification({ initialHistBootstrapInlinePayload: zlib.deflateSync(verlauf()) }, {})
	assert.equal(verarbeitet.chats[0].id, ZIEL)
	const gross = zlib.deflateSync(Buffer.alloc(4096, 0))
	await assert.rejects(lib.downloadHistory({ initialHistBootstrapInlinePayload: gross }, {}, { maxBytes: 1024 }), /size limit/)
	await assert.rejects(lib.downloadHistory({ initialHistBootstrapInlinePayload: Buffer.from('kein zlib') }, {}), /damaged/)
})

// ── Ablage: Einmalansicht und selbstlöschend ────────────────────────────────
const ablage = () => {
	const ev = new EventEmitter()
	const store = lib.makeInMemoryStore({ logger: { level: 'silent', child: () => ({}), trace () {}, debug () {}, info () {}, warn () {}, error () {} } })
	store.bind(ev)
	return { ev, store }
}
const jetzt = () => Math.floor(Date.now() / 1000)
const bildEinmal = { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', viewOnce: true, mediaKey: Buffer.alloc(32, 1), directPath: '/v/t62/x', caption: 'geheim' } } } }

test('Ablage: empfangene Einmalansicht ohne Inhalt, auch nicht als Zitat; eigene und Knöpfe in viewOnce-Hülle bleiben', async () => {
	const { ev, store } = ablage()
	const zitat = { extendedTextMessage: { text: 'schau', contextInfo: { stanzaId: 'E1', quotedMessage: bildEinmal } } }
	const knopf = { viewOnceMessage: { message: { interactiveMessage: { body: { text: 'Menü' } } } } }
	ev.emit('messages.upsert', { type: 'notify', messages: [
		{ key: { remoteJid: ZIEL, fromMe: false, id: 'E1' }, messageTimestamp: jetzt(), message: bildEinmal },
		{ key: { remoteJid: ZIEL, fromMe: false, id: 'E2' }, messageTimestamp: jetzt(), message: zitat },
		{ key: { remoteJid: ZIEL, fromMe: true, id: 'E3' }, messageTimestamp: jetzt(), message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', viewOnce: true, caption: 'eigen' } } } } },
		{ key: { remoteJid: ZIEL, fromMe: false, id: 'E4' }, messageTimestamp: jetzt(), message: knopf },
		{ key: { remoteJid: ZIEL, fromMe: false, id: 'E5' }, messageTimestamp: jetzt(), message: { imageMessage: { viewOnce: true, mimetype: 'image/jpeg' } } }
	] })
	const lies = (id) => store.loadMessage(ZIEL, id)
	assert.equal((await lies('E1')).message, undefined, 'Einmalansicht ohne Inhalt')
	assert.equal((await lies('E1')).key.id, 'E1', 'nur der Rahmen bleibt')
	assert.equal((await lies('E2')).message.extendedTextMessage.contextInfo.quotedMessage, undefined, 'Zitat entfernt')
	assert.equal((await lies('E2')).message.extendedTextMessage.contextInfo.stanzaId, 'E1')
	assert.ok(zitat.extendedTextMessage.contextInfo.quotedMessage, 'Ereignisobjekt anderer Zuhörer unverändert')
	assert.ok((await lies('E3')).message.viewOnceMessageV2, 'eigene Nachricht bleibt')
	assert.ok((await lies('E4')).message.viewOnceMessage.message.interactiveMessage, 'Knöpfe sind keine Einmalansicht')
	assert.equal((await lies('E5')).message, undefined)
	// auch über toJSON/fromJSON und den Verlauf kommt nichts zurück
	const json = JSON.parse(JSON.stringify(store.toJSON()))
	assert.ok(!JSON.stringify(json).includes('geheim'))
	const b = ablage()
	b.ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [{ key: { remoteJid: ZIEL, fromMe: false, id: 'H1' }, messageTimestamp: jetzt(), message: bildEinmal }], isLatest: false })
	assert.equal((await b.store.loadMessage(ZIEL, 'H1')).message, undefined)
	store.stopExpirySweep(); b.store.stopExpirySweep()
})

test('Ablage: selbstlöschende Nachrichten verschwinden nach Ablauf (laden, aufräumen, speichern)', async () => {
	const { ev, store } = ablage()
	const mit = (id, ts, sekunden) => ({ key: { remoteJid: ZIEL, fromMe: false, id }, messageTimestamp: ts, message: { extendedTextMessage: { text: id, contextInfo: { expiration: sekunden } } } })
	ev.emit('messages.upsert', { type: 'notify', messages: [mit('A1', jetzt() - 100, 60), mit('A2', jetzt(), 86400), { key: { remoteJid: ZIEL, fromMe: false, id: 'A3' }, messageTimestamp: jetzt() - 10 ** 6, message: { conversation: 'bleibt' } }] })
	assert.equal(await store.loadMessage(ZIEL, 'A1'), undefined, 'abgelaufen: nicht mehr lesbar')
	assert.ok(await store.loadMessage(ZIEL, 'A2'))
	assert.ok(await store.loadMessage(ZIEL, 'A3'), 'ohne Ablauf bleibt alles')
	assert.equal(store.sweepExpiredMessages(), 1)
	assert.deepEqual(store.messages[ZIEL].array.map((m) => m.key.id), ['A2', 'A3'])
	assert.equal(store.sweepExpiredMessages(jetzt() + 86401), 1, 'später läuft auch A2 ab')
	assert.ok(!JSON.stringify(store.toJSON()).includes('"A2"'))
	assert.equal(lib.getMessageExpiry(mit('X', 1000, 60)), 1060)
	assert.equal(lib.getMessageExpiry({ message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'x', contextInfo: { expiration: 7 } } } } }, messageTimestamp: 10 }), 17)
	store.stopExpirySweep()
})
