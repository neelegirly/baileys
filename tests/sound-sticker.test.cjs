'use strict'
// Sound-Sticker (WhatsApp Web 2.3000.1056665813): Message.audioStickerMessage = 134 (FutureProofMessage) →
// message.stickerMessage mit audioMessage = 26 (oneof audio). Feste, von Hand gebaute Testvektoren — keine echten
// Medienschlüssel, kein Netz, kein Download.
const test = require('node:test')
const assert = require('node:assert/strict')
const {
	proto, normalizeMessageContent, getContentType, extractMessageContent, extractStickerAudio, getFutureProofMessage,
	assertMediaContent, isRealMessage, cleanMessage
} = require('../lib')

const varint = (n) => { const out = []; while (n > 127) { out.push((n & 127) | 128); n >>>= 7 } out.push(n); return out }
const tag = (feld, wire) => varint((feld << 3) | wire)
const ld = (feld, inhalt) => Buffer.concat([Buffer.from([...tag(feld, 2), ...varint(inhalt.length)]), Buffer.from(inhalt)])
const vi = (feld, wert) => Buffer.from([...tag(feld, 0), ...varint(wert)])
const text = (feld, s) => ld(feld, Buffer.from(s, 'utf8'))

const WAVEFORM = Buffer.from(Array.from({ length: 64 }, (_, i) => i))
// AudioMessage: mimetype = 2, seconds = 5, ptt = 6, waveform = 19
const AUDIO = Buffer.concat([text(2, 'audio/ogg; codecs=opus'), vi(5, 3), vi(6, 0), ld(19, WAVEFORM)])
// StickerMessage: mimetype = 5, emojis = 25, audioMessage = 26
const STICKER = Buffer.concat([text(5, 'image/webp'), text(25, '🔊'), ld(26, AUDIO)])
// Message.stickerMessage = 26 → FutureProofMessage.message = 1 → Message.audioStickerMessage = 134
const SOUND_STICKER = ld(134, ld(1, ld(26, STICKER)))

const ALS_OBJEKT = {
	audioStickerMessage: {
		message: {
			stickerMessage: {
				mimetype: 'image/webp', emojis: '🔊',
				audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 3, ptt: false, waveform: WAVEFORM }
			}
		}
	}
}

test('Testvektor: Kodieren ergibt genau die von Hand gebauten Bytes (Feld 134 → 1 → 26 → 26)', () => {
	assert.equal(SOUND_STICKER.length, 125)
	assert.equal(SOUND_STICKER.subarray(0, 9).toString('hex'), 'b2087a0a78d20175' + '2a')
	assert.deepEqual(Buffer.from(proto.Message.encode(ALS_OBJEKT).finish()), SOUND_STICKER)
})

test('Empfang: Dekodieren, normalizeMessageContent und getContentType sehen einen Sticker mit Ton', () => {
	const msg = proto.Message.decode(SOUND_STICKER)
	assert.equal(getContentType(msg), 'audioStickerMessage', 'roh: die Hülle')
	assert.equal(getFutureProofMessage(msg), msg.audioStickerMessage)
	const inhalt = normalizeMessageContent(msg)
	assert.equal(getContentType(inhalt), 'stickerMessage', 'normalisiert: der Sticker')
	assert.equal(inhalt.stickerMessage.mimetype, 'image/webp')
	assert.equal(inhalt.stickerMessage.audio, 'audioMessage', 'oneof audio gesetzt')
	assert.equal(inhalt.stickerMessage.audioMessage.mimetype, 'audio/ogg; codecs=opus')
	assert.equal(extractMessageContent(msg).stickerMessage, inhalt.stickerMessage)
	// Herunterladen nimmt wie bei jedem Sticker das Bild (kein „not a media message“)
	assert.equal(assertMediaContent(msg), inhalt.stickerMessage)
})

test('extractStickerAudio liefert Sticker- und Audio-Teil ohne Download, auch verpackt und aus einer WAMessage', () => {
	const msg = proto.Message.decode(SOUND_STICKER)
	const teile = extractStickerAudio(msg)
	assert.equal(teile.isAudioSticker, true)
	assert.equal(teile.sticker.mimetype, 'image/webp')
	assert.equal(teile.sticker.emojis, '🔊')
	assert.equal(teile.audio.mimetype, 'audio/ogg; codecs=opus')
	assert.equal(teile.audio.seconds, 3)
	assert.equal(teile.audio.ptt, false)
	assert.deepEqual(Buffer.from(teile.audio.waveform), WAVEFORM)
	// in einem Chat mit selbstlöschenden Nachrichten (ephemeralMessage) und als ganze WAMessage
	const eph = proto.WebMessageInfo.decode(proto.WebMessageInfo.encode({
		key: { remoteJid: '491700000001@s.whatsapp.net', fromMe: false, id: 'SND1' },
		message: { ephemeralMessage: { message: ALS_OBJEKT } }
	}).finish())
	const t2 = extractStickerAudio(eph)
	assert.equal(t2.isAudioSticker, true)
	assert.equal(t2.audio.seconds, 3)
	// normaler Sticker ohne Ton, und kein Sticker
	const normal = extractStickerAudio({ stickerMessage: { mimetype: 'image/webp' } })
	assert.deepEqual([normal.isAudioSticker, normal.audio, normal.sticker.mimetype], [false, undefined, 'image/webp'])
	assert.equal(extractStickerAudio({ conversation: 'hi' }), undefined)
	assert.equal(extractStickerAudio(undefined), undefined)
	assert.equal(extractStickerAudio({ audioStickerMessage: {} }), undefined)
})

test('Empfangsverarbeitung: Sound-Sticker zählt als echte Nachricht, cleanMessage bricht nicht ab', () => {
	const wm = {
		key: { remoteJid: '491700000001@s.whatsapp.net', fromMe: false, id: 'SND2' },
		message: proto.Message.decode(SOUND_STICKER)
	}
	assert.equal(isRealMessage(wm, '491700000002@s.whatsapp.net'), true)
	assert.doesNotThrow(() => cleanMessage(wm, '491700000002@s.whatsapp.net', undefined))
	assert.equal(extractStickerAudio(wm).audio.seconds, 3)
})

test('Unbekannte künftige Felder (alle Wire-Typen, auf jeder Ebene) brechen nichts ab', () => {
	const fremd = Buffer.concat([
		vi(9001, 7), // varint
		ld(9002, Buffer.from('zukunft')), // Länge
		Buffer.from([...tag(9003, 5), 1, 2, 3, 4]), // fixed32
		Buffer.from([...tag(9004, 1), 1, 2, 3, 4, 5, 6, 7, 8]) // fixed64
	])
	const audio = Buffer.concat([AUDIO, fremd])
	const sticker = Buffer.concat([text(5, 'image/webp'), fremd, ld(26, audio)])
	const innen = Buffer.concat([fremd, ld(26, sticker), fremd])
	const fp = Buffer.concat([ld(1, innen), fremd])
	const bytes = Buffer.concat([fremd, ld(134, fp), fremd])
	const msg = proto.Message.decode(bytes)
	const teile = extractStickerAudio(msg)
	assert.equal(teile.sticker.mimetype, 'image/webp')
	assert.equal(teile.audio.seconds, 3)
	assert.equal(getContentType(normalizeMessageContent(msg)), 'stickerMessage')
	// Hülle, deren Inhalt nur aus unbekannten Feldern besteht: kein Fehler, kein Sticker
	const leer = proto.Message.decode(ld(134, ld(1, fremd)))
	assert.doesNotThrow(() => normalizeMessageContent(leer))
	assert.equal(extractStickerAudio(leer), undefined)
	assert.equal(getContentType(leer), 'audioStickerMessage')
})

test('Ausweichform: audioMessage neben dem Sticker in der Hülle wird ebenfalls erkannt', () => {
	// noch nicht an einer echten Nachricht belegt — darum nur als Rückfall, die Schema-Form hat Vorrang
	const t = extractStickerAudio({ audioStickerMessage: { message: { stickerMessage: { mimetype: 'image/webp' }, audioMessage: { seconds: 2 } } } })
	assert.equal(t.audio.seconds, 2)
	assert.equal(t.isAudioSticker, true)
	const beide = extractStickerAudio({ audioStickerMessage: { message: { stickerMessage: { audioMessage: { seconds: 5 } }, audioMessage: { seconds: 2 } } } })
	assert.equal(beide.audio.seconds, 5)
})
