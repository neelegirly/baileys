'use strict'
// Schema-Tausch auf WhatsApp Web 2.3000.1056665813: Verträglichkeit der verschobenen/geänderten Felder,
// HistorySync-Verarbeitung und Umfragen V1–V6. Nur feste Testvektoren, kein Netz.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {
	proto, PROCESSABLE_HISTORY_TYPES, DEFAULT_CONNECTION_CONFIG, generateWAMessageContent, normalizeMessageContent,
	getContentType, getPollCreationMessage, getAggregateVotesInPollMessage, processHistoryMessage, getHistoryMsg
} = require('../lib')
const { ALIASE } = require('../scripts/onimai-proto-generate.cjs')

const round = (type, value) => type.decode(type.encode(value).finish())
const varint = (n) => { const out = []; while (n > 127) { out.push((n & 127) | 128); n >>>= 7 } out.push(n); return out }
const tag = (feld, wire) => varint((feld << 3) | wire)
const pfad = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), proto)

test('Schema-Kopf: WhatsApp-Version steht im Kopf, nicht älter als das bisherige Schema', () => {
	const kopf = fs.readFileSync(path.join(__dirname, '..', 'WAProto', 'WAProto.proto'), 'utf8').match(/^\/\/\/ WhatsApp Version: 2\.3000\.(\d+)$/m)
	assert.ok(kopf, 'Kopf „/// WhatsApp Version: 2.3000.N“ fehlt')
	assert.ok(Number(kopf[1]) >= 1056665813, `Schema ${kopf[1]} älter als 2.3000.1056665813`)
	const generiert = fs.readFileSync(path.join(__dirname, '..', 'WAProto', 'index.js'), 'utf8')
	assert.match(generiert, /Onimai-Kompatibilität/, 'index.js ohne Kompatibilitätsblock erzeugt (scripts/onimai-proto-generate.cjs)')
})

test('Kein Dekoder wirft bei fehlenden Feldern (REQUIRED → optional) oder nur unbekannten Feldern', () => {
	const unbekannt = Buffer.from([...tag(9999, 0), 0x01, ...tag(9998, 2), 0x02, 0x41, 0x42])
	let anzahl = 0
	const besuche = (ns, name, gesehen) => {
		if (!ns || gesehen.has(ns)) return
		gesehen.add(ns)
		if (typeof ns === 'function' && typeof ns.decode === 'function') {
			assert.doesNotThrow(() => ns.decode(Buffer.alloc(0)), `${name}.decode(leer)`)
			assert.doesNotThrow(() => ns.decode(unbekannt), `${name}.decode(unbekannt)`)
			anzahl++
		}
		for (const k of Object.keys(ns)) {
			if (/^[A-Z]/.test(k) && (typeof ns[k] === 'function' || (typeof ns[k] === 'object' && ns[k] !== null))) besuche(ns[k], `${name}.${k}`, gesehen)
		}
	}
	besuche(proto, 'proto', new Set())
	assert.ok(anzahl > 600, `nur ${anzahl} Nachrichtentypen gefunden`) // 2.3000.1056665813: 633 Nachrichten (+ Enums = 857 Typen)
})

test('Verschobene Enums: alte Pfade bleiben als Alias, Werte gleich, nicht aufzählbar', () => {
	for (const [eltern, name, ziel] of ALIASE) {
		assert.equal(pfad(`${eltern}.${name}`), pfad(ziel), `${eltern}.${name} → ${ziel}`)
		assert.equal(Object.keys(pfad(eltern)).includes(name), false, `${eltern}.${name} soll nicht aufzählbar sein`)
	}
	// HistorySyncType: bekannte Werte unverändert (aus 2.3000.1025995023), neue nur angehängt
	const alt = { INITIAL_BOOTSTRAP: 0, INITIAL_STATUS_V3: 1, FULL: 2, RECENT: 3, PUSH_NAME: 4, NON_BLOCKING_DATA: 5, ON_DEMAND: 6, NO_HISTORY: 7 }
	for (const [k, v] of Object.entries(alt)) {
		assert.equal(proto.Message.HistorySyncType[k], v, `Message.HistorySyncType.${k}`)
		if (k !== 'NO_HISTORY') assert.equal(proto.HistorySync.HistorySyncType[k], v, `HistorySync.HistorySyncType.${k}`)
	}
	assert.deepEqual({ ...proto.Message.PollType }, { POLL: 0, QUIZ: 1 })
	assert.equal(proto.BotFeedbackMessage.BotFeedbackKind.BOT_FEEDBACK_NEGATIVE, 14)
	// Karussell: Werte haben eine neue Bedeutung (alt DEFAULT=0, ALBUM=1) — darum bewusst KEIN Alias; lib/ setzt das Feld nicht
	assert.deepEqual(Object.keys(proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType).filter(k => isNaN(k)), ['UNKNOWN', 'HSCROLL_CARDS', 'ALBUM_IMAGE'])
	// MediaKeyDomain ist ersatzlos entfallen
	assert.equal(proto.Message.MediaKeyDomain, undefined)
})

test('HistorySync: Benachrichtigung rund, verarbeitbare Typen unverändert, neue Typen brechen nichts', () => {
	assert.deepEqual(PROCESSABLE_HISTORY_TYPES, [0, 4, 3, 2, 6, 1, 5])
	assert.equal(DEFAULT_CONNECTION_CONFIG.shouldSyncHistoryMessage({ syncType: proto.HistorySync.HistorySyncType.FULL }), false)
	assert.equal(DEFAULT_CONNECTION_CONFIG.shouldSyncHistoryMessage({ syncType: proto.HistorySync.HistorySyncType.RECENT }), true)
	const notif = { syncType: proto.Message.HistorySyncType.RECENT, chunkOrder: 2, progress: 40, fileLength: 1234, directPath: '/v/t62/x', mediaKey: Buffer.alloc(32, 1) }
	const msg = round(proto.Message, { protocolMessage: { type: proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION, historySyncNotification: notif } })
	const hist = getHistoryMsg(msg)
	assert.equal(hist.syncType, 3)
	assert.equal(hist.chunkOrder, 2)
	assert.equal(PROCESSABLE_HISTORY_TYPES.includes(hist.syncType), true)
	// neue Werte (MESSAGE_ACCESS_STATUS = 8, RECENT_CONVERSATIONS_ON_DEMAND = 9) kommen durch, werden aber nicht verarbeitet
	for (const t of [7, 8, 9]) {
		const n = round(proto.Message.HistorySyncNotification, { syncType: t })
		assert.equal(n.syncType, t)
		assert.equal(PROCESSABLE_HISTORY_TYPES.includes(n.syncType), false)
	}
})

test('HistorySync: Verarbeitung von RECENT, PUSH_NAME und unbekanntem Typ', () => {
	const jid = '491700000001@s.whatsapp.net'
	const sync = proto.HistorySync.decode(proto.HistorySync.encode({
		syncType: proto.HistorySync.HistorySyncType.RECENT,
		progress: 50,
		conversations: [{
			id: jid, name: 'Neele', messages: [
				{ message: { key: { remoteJid: jid, fromMe: false, id: 'B' }, messageTimestamp: 1764590000, message: { conversation: 'neu' } } },
				{ message: { key: { remoteJid: jid, fromMe: true, id: 'A' }, messageTimestamp: 1764580000, message: { conversation: 'alt' } } }
			]
		}]
	}).finish())
	const r = processHistoryMessage(sync)
	assert.equal(r.syncType, 3)
	assert.equal(r.progress, 50)
	assert.deepEqual(r.messages.map(m => m.message.conversation), ['neu', 'alt'])
	assert.equal(r.chats.length, 1)
	assert.equal(r.chats[0].lastMessageRecvTimestamp, 1764590000)
	assert.deepEqual(r.contacts.map(c => [c.id, c.name, c.jid]), [[jid, 'Neele', jid]])
	const pn = processHistoryMessage(round(proto.HistorySync, { syncType: proto.HistorySync.HistorySyncType.PUSH_NAME, pushnames: [{ id: jid, pushname: 'N' }] }))
	assert.deepEqual(pn.contacts.map(c => c.id), [jid])
	const neu = processHistoryMessage(round(proto.HistorySync, { syncType: 9, conversations: [{ id: jid }] }))
	assert.deepEqual([neu.chats, neu.contacts, neu.messages, neu.syncType], [[], [], [], 9])
})

test('Umfrage V1/V3: senden (Inhalt bauen) und empfangen (Optionen zählen)', async () => {
	const v1 = round(proto.Message, await generateWAMessageContent({ poll: { name: 'Pizza?', values: ['Ja', 'Nein'], selectableCount: 0 } }, {}))
	const v3 = round(proto.Message, await generateWAMessageContent({ poll: { name: 'Belag', values: ['A', 'B', 'C'], selectableCount: 2 } }, {}))
	assert.equal(getContentType(v1), 'pollCreationMessage')
	assert.equal(getContentType(v3), 'pollCreationMessageV3')
	assert.equal(getPollCreationMessage(v3).selectableOptionsCount, 2)
	assert.deepEqual(getAggregateVotesInPollMessage({ message: v3, pollUpdates: [] }).map(o => o.name), ['A', 'B', 'C'])
	assert.deepEqual(getAggregateVotesInPollMessage({ message: v1, pollUpdates: [] }).map(o => o.name), ['Ja', 'Nein'])
})

test('Umfrage V5 (Feld 111) und V6 (Feld 119): direkt PollCreationMessage, geht beim Normalisieren nicht verloren', () => {
	for (const [feld, nummer] of [['pollCreationMessageV5', 111], ['pollCreationMessageV6', 119]]) {
		const inhalt = { [feld]: { name: 'Quiz', options: [{ optionName: 'Rot' }, { optionName: 'Blau' }], selectableOptionsCount: 1, pollType: proto.Message.PollType.QUIZ, correctAnswer: { optionName: 'Blau' } } }
		const bytes = proto.Message.encode(inhalt).finish()
		assert.deepEqual([...bytes.subarray(0, 2)], tag(nummer, 2), `${feld} = ${nummer}`)
		const back = proto.Message.decode(bytes)
		const norm = normalizeMessageContent(back)
		assert.ok(norm, `${feld}: normalizeMessageContent darf nicht undefined liefern`)
		assert.equal(getContentType(norm), feld)
		assert.equal(getPollCreationMessage(back).name, 'Quiz')
		assert.equal(getPollCreationMessage(back).pollType, proto.Message.PollType.QUIZ)
		assert.equal(getPollCreationMessage(back).correctAnswer.optionName, 'Blau')
		assert.deepEqual(getAggregateVotesInPollMessage({ message: back, pollUpdates: [] }).map(o => o.name), ['Rot', 'Blau'])
	}
	// auch in ephemeral verpackt
	const eph = round(proto.Message, { ephemeralMessage: { message: { pollCreationMessageV5: { name: 'E', options: [{ optionName: 'x' }] } } } })
	assert.equal(getPollCreationMessage(eph).name, 'E')
})

test('Umfrage V4 (Hülle, Feld 93) wird ausgepackt; altes V5-Format (Feld 94) wird übersprungen statt zu werfen', () => {
	const v4 = round(proto.Message, { pollCreationMessageV4: { message: { pollCreationMessage: { name: 'V4', options: [{ optionName: 'a' }] } } } })
	assert.equal(getPollCreationMessage(v4).name, 'V4')
	// 2.3000.1025995023 schickte V5 als FutureProofMessage auf Feld 94 — im neuen Schema unbekannt
	const inner = proto.Message.encode({ pollCreationMessage: { name: 'alt' } }).finish()
	const fp = Buffer.from([0x0a, ...varint(inner.length), ...inner])
	const altesV5 = Buffer.concat([Buffer.from([...tag(94, 2), ...varint(fp.length)]), fp, Buffer.from([0x0a, 0x01, 0x78])])
	const back = proto.Message.decode(altesV5)
	assert.equal(back.conversation, 'x')
	assert.equal(getPollCreationMessage(back), undefined)
})

test('Rundreise der Felder mit verschobenem Typverweis (gleiche Feldnummer)', () => {
	const fb = round(proto.Message, { protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE, botFeedbackMessage: { kind: proto.BotFeedbackMessage.BotFeedbackKind.BOT_FEEDBACK_NEGATIVE_SAFE, text: 'x', kindNegative: 16 } } })
	assert.ok(fb.protocolMessage.botFeedbackMessage instanceof proto.BotFeedbackMessage)
	assert.equal(fb.protocolMessage.botFeedbackMessage.kind, 5)
	assert.equal(Number(fb.protocolMessage.botFeedbackMessage.kindNegative), 16)
	assert.ok(fb.protocolMessage.botFeedbackMessage instanceof proto.Message.BotFeedbackMessage, 'Alias zeigt auf dieselbe Klasse')
	const quiz = round(proto.Message.PollCreationMessage, { name: 'q', pollType: proto.Message.PollCreationMessage.PollType.QUIZ })
	assert.equal(quiz.pollType, 1)
})

test('Entfallenes mediaKeyDomain (alte Bytes) wird übersprungen, Rest bleibt', () => {
	const mime = Buffer.from('audio/ogg; codecs=opus')
	// AudioMessage: mimetype = 2, mediaKeyDomain (alt) = 23
	const audio = Buffer.from([0x12, mime.length, ...mime, ...tag(23, 0), 0x01])
	const back = proto.Message.AudioMessage.decode(audio)
	assert.equal(back.mimetype, 'audio/ogg; codecs=opus')
	assert.equal(back.mediaKeyDomain, undefined)
	// StickerMessage: mediaKeyDomain (alt) = 23
	const sticker = proto.Message.StickerMessage.decode(Buffer.from([...tag(23, 0), 0x02, ...tag(5, 2), 0x0a, ...Buffer.from('image/webp')]))
	assert.equal(sticker.mimetype, 'image/webp')
})
