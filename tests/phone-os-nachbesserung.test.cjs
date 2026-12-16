'use strict'
/**
 * Phone OS 2.7.0, Nachbesserung nach der Prüfung vom 16.12.: Platzhalter für die entfernte Handy-Registrierung (require bleibt lauffähig,
 * jeder Aufruf 410), communityAcceptInviteV4 ohne ReferenceError, Größengrenze des Verlaufs auch im Download-Weg.
 * Alles lokal gegen die WhatsApp-Attrappe; gegen das echte WhatsApp ungeprüft.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { Readable } = require('node:stream')
const { lib, proto, start, warte, ergebnis, aufraeumen, getBinaryNodeChild, ICH } = require('./hilfe/wa-attrappe.cjs')

test.after(aufraeumen)

test('Entfernte Handy-Registrierung: Module laden weiter (MINOR), jeder Aufruf wirft 410, kein Netz, keine App-Konstanten', () => {
	const reg = require('../lib/Socket/registration.js')
	const namen = ['makeRegistrationSocket', 'registrationParams', 'mobileRegisterCode', 'mobileRegisterExists', 'mobileRegister', 'mobileRegisterEncrypt', 'mobileRegisterFetch']
	assert.deepEqual(Object.keys(reg).filter((k) => k !== '__esModule').sort(), [...namen].sort())
	for (const name of namen) {
		assert.throws(() => reg[name]({}), (e) => e.output.statusCode === 410 && e.data.reason === 'primary-registration-unavailable' && e.message.startsWith(name))
	}
	const { MobileSocketClient } = require('../lib/Socket/Client/mobile-socket-client.js')
	assert.throws(() => new MobileSocketClient('tcp://x'), (e) => e.output.statusCode === 410)
	for (const datei of ['../lib/Socket/registration.js', '../lib/Socket/Client/mobile-socket-client.js']) {
		const quelle = fs.readFileSync(path.join(__dirname, datei), 'utf8')
		assert.doesNotMatch(quelle, /axios|require\(["']net["']\)|MOBILE_TOKEN|REGISTRATION_PUBLIC_KEY|v\.whatsapp\.net/, datei)
	}
})

test('communityAcceptInviteV4: kein ReferenceError mehr (bis 2.7.0: undefiniertes sock), Beitritt als Ereignis mit eigener Nummer', async () => {
	const COMMUNITY = '120363000000000001@g.us'
	const ADMIN = '15550100001@s.whatsapp.net'
	const t = await start({ antworte: (n) => (n.attrs.xmlns === 'w:g2' && getBinaryNodeChild(n, 'accept') ? { ...ergebnis(n, []), attrs: { ...ergebnis(n, []).attrs, from: COMMUNITY } } : undefined) })
	const neu = []
	t.sock.ev.on('messages.upsert', ({ messages }) => neu.push(...messages))
	const einladung = { groupJid: COMMUNITY, inviteCode: 'CODE1', inviteExpiration: Math.floor(Date.now() / 1000) + 3600 }
	const von = await t.sock.communityAcceptInviteV4(ADMIN, einladung)
	assert.equal(von, COMMUNITY)
	const accept = getBinaryNodeChild(t.server.nodes.find((n) => n.tag === 'iq' && getBinaryNodeChild(n, 'accept')), 'accept')
	assert.deepEqual(accept.attrs, { code: 'CODE1', expiration: String(einladung.inviteExpiration), admin: ADMIN })
	const m = await warte(() => neu.find((x) => x.messageStubType === proto.WebMessageInfo.StubType.GROUP_PARTICIPANT_ADD), 'Beitritt')
	assert.equal(m.key.remoteJid, COMMUNITY)
	assert.equal(typeof m.key.id, 'string')
	assert.ok(m.key.id.length > 8)
	assert.deepEqual(m.messageStubParameters, [t.creds.me.id])
	await t.stop()
})

test('Verlauf über den Download-Weg: Größengrenze greift beim Entpacken des Streams, normaler Verlauf geht durch', async () => {
	const media = require('../lib/Utils/messages-media.js')
	const original = media.downloadContentFromMessage
	const verlauf = proto.HistorySync.encode({ syncType: proto.HistorySync.HistorySyncType.RECENT, conversations: [{ id: `${ICH.pn}@s.whatsapp.net`, name: 'Test' }] }).finish()
	let inhalt = Buffer.alloc(0)
	const aufrufe = []
	media.downloadContentFromMessage = async (msg, type) => { aufrufe.push(type); return Readable.from([inhalt]) }
	try {
		const msg = { directPath: '/v/t62/verlauf', mediaKey: Buffer.alloc(32, 1) }
		inhalt = zlib.deflateSync(verlauf)
		const h = await lib.downloadHistory(msg, {})
		assert.equal(h.conversations[0].id, `${ICH.pn}@s.whatsapp.net`)
		inhalt = zlib.deflateSync(Buffer.alloc(64 * 1024, 7))
		await assert.rejects(lib.downloadHistory(msg, {}, { maxBytes: 1024 }), (e) => e.output?.statusCode === 400 && /History exceeds the size limit/.test(e.message))
		// genau an der Grenze geht durch, ein Byte weniger nicht
		inhalt = zlib.deflateSync(verlauf)
		await lib.downloadHistory(msg, {}, { maxBytes: verlauf.length })
		await assert.rejects(lib.downloadHistory(msg, {}, { maxBytes: verlauf.length - 1 }), /size limit/)
		assert.deepEqual([...new Set(aufrufe)], ['md-msg-hist'])
	}
	finally {
		media.downloadContentFromMessage = original
	}
})
