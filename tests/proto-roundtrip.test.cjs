'use strict'
// Nachrichten kodieren/dekodieren mit dem generierten WAProto (protobufjs):
// Inhalte aus generateWAMessageContent, WebMessageInfo, Handshake und
// ClientPayload (traegt die WhatsApp-Web-Version). Nur Fixtures, kein Netz.
const test = require('node:test')
const assert = require('node:assert/strict')
const {
	proto, generateWAMessageContent, generateWAMessageFromContent, generateLoginNode, generateRegistrationNode,
	initAuthCreds, DEFAULT_CONNECTION_CONFIG, Browsers
} = require('../lib')
const baileysVersion = require('../lib/Defaults/baileys-version.json')

const round = (type, value) => type.decode(type.encode(value).finish())
const opts = { logger: undefined }

test('Text mit Erwaehnung und Zitat-Kontext', async () => {
	const content = await generateWAMessageContent({ text: 'Hallo @12345 – äöü 💖', mentions: ['12345@s.whatsapp.net'], contextInfo: { stanzaId: 'Q', participant: '9@s.whatsapp.net' }, linkPreview: null }, opts)
	const back = round(proto.Message, content)
	assert.equal(back.extendedTextMessage.text, 'Hallo @12345 – äöü 💖')
	assert.deepEqual(back.extendedTextMessage.contextInfo.mentionedJid, ['12345@s.whatsapp.net'])
	assert.equal(back.extendedTextMessage.contextInfo.stanzaId, 'Q')
})

test('Umfrage: Einfach- und Mehrfachauswahl, Fehler bei falscher Anzahl', async () => {
	const single = round(proto.Message, await generateWAMessageContent({ poll: { name: 'Pizza?', values: ['Ja', 'Nein'], selectableCount: 0 } }, opts))
	assert.equal(single.pollCreationMessage.name, 'Pizza?')
	assert.deepEqual(single.pollCreationMessage.options.map(o => o.optionName), ['Ja', 'Nein'])
	const multi = round(proto.Message, await generateWAMessageContent({ poll: { name: 'Belag', values: ['A', 'B', 'C'], selectableCount: 2 } }, opts))
	assert.equal(multi.pollCreationMessageV3.selectableOptionsCount, 2)
	await assert.rejects(generateWAMessageContent({ poll: { name: 'x', values: ['a'], selectableCount: 3 } }, opts), (err) => err.output.statusCode === 400)
})

test('Knoepfe und Liste behalten IDs und Texte', async () => {
	const buttons = round(proto.Message, await generateWAMessageContent({
		text: 'Waehle', footer: 'Fuss', buttons: [{ buttonId: '!a', buttonText: { displayText: 'A' } }, { buttonId: '!b', buttonText: { displayText: 'B' } }]
	}, opts))
	assert.equal(buttons.buttonsMessage.contentText, 'Waehle')
	assert.equal(buttons.buttonsMessage.footerText, 'Fuss')
	assert.deepEqual(buttons.buttonsMessage.buttons.map(b => [b.buttonId, b.buttonText.displayText, b.type]), [['!a', 'A', 1], ['!b', 'B', 1]])
	const list = round(proto.Message, await generateWAMessageContent({
		text: 'Menue', title: 'Titel', buttonText: 'Oeffnen', footer: 'F',
		sections: [{ title: 'S1', rows: [{ title: 'Eins', rowId: '!1', description: 'd' }] }]
	}, opts))
	assert.equal(list.listMessage.buttonText, 'Oeffnen')
	assert.equal(list.listMessage.sections[0].rows[0].rowId, '!1')
})

test('Standort, Kontakt, Reaktion, Loeschen und Bearbeiten', async () => {
	const loc = round(proto.Message, await generateWAMessageContent({ location: { degreesLatitude: 52.52, degreesLongitude: 13.405, name: 'Berlin' } }, opts))
	assert.equal(loc.locationMessage.degreesLatitude, 52.52)
	assert.equal(loc.locationMessage.name, 'Berlin')
	const vcard = 'BEGIN:VCARD\nVERSION:3.0\nFN:Neele\nTEL;type=CELL;waid=491700000001:+49 170 0000001\nEND:VCARD'
	const contact = round(proto.Message, await generateWAMessageContent({ contacts: { displayName: 'Neele', contacts: [{ vcard }] } }, opts))
	assert.equal(contact.contactMessage.vcard, vcard)
	const key = { remoteJid: '1@s.whatsapp.net', fromMe: true, id: 'ABC' }
	const react = round(proto.Message, await generateWAMessageContent({ react: { text: '💖', key } }, opts))
	assert.equal(react.reactionMessage.text, '💖')
	assert.equal(react.reactionMessage.key.id, 'ABC')
	const del = round(proto.Message, await generateWAMessageContent({ delete: key }, opts))
	assert.equal(del.protocolMessage.type, proto.Message.ProtocolMessage.Type.REVOKE)
	assert.equal(del.protocolMessage.key.id, 'ABC')
	const edit = round(proto.Message, await generateWAMessageContent({ text: 'neu', edit: key, linkPreview: null }, opts))
	assert.equal(edit.protocolMessage.type, proto.Message.ProtocolMessage.Type.MESSAGE_EDIT)
	assert.equal(edit.protocolMessage.editedMessage.extendedTextMessage.text, 'neu')
})

test('WebMessageInfo: Schluessel, Zeitstempel und Inhalt rund', () => {
	const msg = generateWAMessageFromContent('491700000002@s.whatsapp.net', { conversation: 'Hi' }, { userJid: '491700000001@s.whatsapp.net', messageId: 'MSG1', timestamp: new Date(1700000000000) })
	const back = round(proto.WebMessageInfo, msg)
	assert.equal(back.key.id, 'MSG1')
	assert.equal(back.key.fromMe, true)
	assert.equal(back.key.remoteJid, '491700000002@s.whatsapp.net')
	assert.equal(Number(back.messageTimestamp), 1700000000)
	assert.equal(back.message.conversation, 'Hi')
	// unbekannte Felder in alten Daten stoeren das Dekodieren nicht
	const withUnknown = Buffer.concat([proto.Message.encode({ conversation: 'x' }).finish(), Buffer.from([0xf8, 0xff, 0x7f, 0x01])])
	assert.equal(proto.Message.decode(withUnknown).conversation, 'x')
})

test('Handshake: clientHello rund, Muell wirft beim Dekodieren nicht still durch', () => {
	const ephemeral = Buffer.alloc(32, 5)
	const back = round(proto.HandshakeMessage, { clientHello: { ephemeral } })
	assert.deepEqual(Buffer.from(back.clientHello.ephemeral), ephemeral)
	assert.throws(() => proto.HandshakeMessage.decode(Buffer.from([0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f])))
})

test('ClientPayload traegt die eingestellte WhatsApp-Web-Version (Login und Registrierung)', () => {
	assert.deepEqual(DEFAULT_CONNECTION_CONFIG.version, baileysVersion.version)
	// 01.12.2026: 2.3000.1043857760 lehnt WhatsApp mit 405 ab (alle Sitzungen hingen); 2.3000.1056633114 belegt
	// (Probe-Handshake + Bot-Sitzungen verbunden). Den Wert pflegt seitdem der Onimai ProtoUpdater per Pull Request,
	// darum hier keine feste Zahl, sondern: richtige Form und nie wieder die abgelaufene Version.
	assert.equal(baileysVersion.version.length, 3)
	assert.deepEqual(baileysVersion.version.slice(0, 2), [2, 3000])
	assert.ok(Number.isSafeInteger(baileysVersion.version[2]) && baileysVersion.version[2] > 1043857760, 'abgelaufene Version 1043857760 (405) nie wieder mitliefern')
	const config = { ...DEFAULT_CONNECTION_CONFIG, browser: Browsers.ubuntu('Chrome'), countryCode: 'DE' }
	const login = proto.ClientPayload.decode(proto.ClientPayload.encode(generateLoginNode('491700000001:3@s.whatsapp.net', config)).finish())
	assert.deepEqual([login.userAgent.appVersion.primary, login.userAgent.appVersion.secondary, login.userAgent.appVersion.tertiary], baileysVersion.version)
	assert.equal(Number(login.username), 491700000001)
	assert.equal(login.device, 3)
	assert.equal(login.passive, true)
	assert.equal(login.userAgent.localeCountryIso31661Alpha2, 'DE')
	const reg = proto.ClientPayload.decode(proto.ClientPayload.encode(generateRegistrationNode(initAuthCreds(), config)).finish())
	assert.equal(reg.passive, false)
	assert.equal(reg.devicePairingData.buildHash.length, 16, 'MD5 der Version')
	assert.deepEqual(Buffer.from(reg.devicePairingData.buildHash), require('node:crypto').createHash('md5').update(baileysVersion.version.join('.')).digest())
	const props = proto.DeviceProps.decode(reg.devicePairingData.deviceProps)
	assert.equal(props.os, 'Ubuntu')
})

// --- Dekodier-Härtung (protobufjs-cli 1.1.3 / protobufjs >= 7.5.6) -------------------------------------
// Zitatkette Message.extendedTextMessage(6) → ExtendedTextMessage.contextInfo(17) → ContextInfo.quotedMessage(3) →
// Message …: jede Zitat-Ebene sind drei Dekodierstufen. Die Bytes werden direkt gebaut (ohne encode), damit auch
// 20 000 Ebenen schnell und ohne Rekursion entstehen.
const varint = (n) => {
	const out = []
	while (n > 127) { out.push((n & 127) | 128); n >>>= 7 }
	out.push(n)
	return out
}
const zitatKette = (ebenen) => {
	const innen = Buffer.concat([Buffer.from([0x0a]), Buffer.from(varint(5)), Buffer.from('innen')]) // conversation = 1
	const koepfe = []
	let len = innen.length
	for (let i = 0; i < ebenen; i++) {
		const ctx = [0x1a, ...varint(len)] // ContextInfo.quotedMessage = 3
		const ctxLen = ctx.length + len
		const ext = [0x8a, 0x01, ...varint(ctxLen)] // ExtendedTextMessage.contextInfo = 17
		const extLen = ext.length + ctxLen
		const msg = [0x32, ...varint(extLen)] // Message.extendedTextMessage = 6
		koepfe.push(Buffer.from([...msg, ...ext, ...ctx]))
		len = msg.length + extLen
	}
	return Buffer.concat([...koepfe.reverse(), innen])
}
const innersteNachricht = (msg) => {
	let tiefe = 0
	while (msg.extendedTextMessage) { msg = msg.extendedTextMessage.contextInfo.quotedMessage; tiefe++ }
	return { msg, tiefe }
}

test('Dekoder: Tiefengrenze wie protoc (100 Stufen), Zitatkette 20 ok, 40 abgelehnt', () => {
	const { Reader, util } = require('protobufjs/minimal')
	assert.equal(Reader.recursionLimit, 100, 'protobufjs >= 7.5.6 nötig (Tiefengrenze)')
	assert.equal(typeof util.makeProp, 'function', 'protobufjs >= 7.5.6 nötig (__proto__-Schutz)')
	const flach = innersteNachricht(proto.Message.decode(zitatKette(20)))
	assert.equal(flach.tiefe, 20)
	assert.equal(flach.msg.conversation, 'innen')
	// Grenze: 3 Stufen je Ebene → 33 Ebenen gehen, ab der 34. wird abgelehnt
	assert.equal(innersteNachricht(proto.Message.decode(zitatKette(33))).tiefe, 33)
	assert.throws(() => proto.Message.decode(zitatKette(34)), /maximum nesting depth exceeded/)
	assert.throws(() => proto.Message.decode(zitatKette(40)), /maximum nesting depth exceeded/)
})

test('Dekoder: 20 000 Ebenen enden mit sauberem Fehler statt Stack-Überlauf', () => {
	const buf = zitatKette(20000)
	assert.throws(() => proto.Message.decode(buf), (err) => {
		assert.ok(!(err instanceof RangeError), `kein RangeError erwartet, war: ${err.message}`)
		assert.match(err.message, /maximum nesting depth exceeded/)
		return true
	})
	// Auch eine WebMessageInfo-Hülle (wie im Verlauf) bricht sauber ab
	const hülle = Buffer.concat([Buffer.from([0x12]), Buffer.from(varint(buf.length)), buf]) // WebMessageInfo.message = 2
	assert.throws(() => proto.WebMessageInfo.decode(hülle), /maximum nesting depth exceeded/)
})

test('Dekoder: Länge über das Pufferende wird abgelehnt, unbekannte Felder werden übersprungen', () => {
	// extendedTextMessage mit Länge 5, aber nur 1 Byte da
	assert.throws(() => proto.Message.decode(Buffer.from([0x32, 0x05, 0x0a])), RangeError)
	// unbekanntes Feld 9999 (varint) und unbekanntes Längenfeld 9998 vor conversation: wird übersprungen
	const unbekannt = Buffer.from([...varint((9999 << 3) | 0), 0x07, ...varint((9998 << 3) | 2), 0x02, 0x41, 0x42, 0x0a, 0x02, 0x68, 0x69])
	assert.equal(proto.Message.decode(unbekannt).conversation, 'hi')
})

test('fromObject/Konstruktor: __proto__ verändert weder Prototyp noch Object.prototype, Tiefe begrenzt', () => {
	const roh = JSON.parse('{"__proto__":{"verseucht":true},"conversation":"x"}')
	const m = new proto.Message(roh)
	assert.equal(Object.getPrototypeOf(m), proto.Message.prototype)
	assert.equal(m.verseucht, undefined)
	const f = proto.Message.fromObject(roh)
	assert.equal(Object.getPrototypeOf(f), proto.Message.prototype)
	assert.equal(f.conversation, 'x')
	assert.equal(f.verseucht, undefined)
	assert.equal({}.verseucht, undefined)
	let tief = { conversation: 'innen' }
	for (let i = 0; i < 40; i++) tief = { extendedTextMessage: { contextInfo: { quotedMessage: tief } } }
	assert.throws(() => proto.Message.fromObject(tief), /maximum nesting depth exceeded/)
	let flach = { conversation: 'innen' }
	for (let i = 0; i < 20; i++) flach = { extendedTextMessage: { contextInfo: { quotedMessage: flach } } }
	assert.equal(innersteNachricht(proto.Message.fromObject(flach)).msg.conversation, 'innen')
})
