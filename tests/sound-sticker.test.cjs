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

// ---- Senden ---------------------------------------------------------------------------------------------------
const crypto = require('node:crypto')
const fs = require('node:fs')
const { generateWAMessageContent, buildAudioStickerMessage, isOggOpus, AUDIO_STICKER_MIMETYPE, getMediaKeys } = require('../lib')
const os = require('node:os')
const path = require('node:path')
// encryptedStream schreibt nach <cwd>/tmp — die Sendetests laufen darum in einem eigenen, danach gelöschten Ordner
const ARBEIT = fs.mkdtempSync(path.join(os.tmpdir(), 'soundsticker-'))
const VORHER = process.cwd()
process.chdir(ARBEIT)
test.after(() => { process.chdir(VORHER); fs.rmSync(ARBEIT, { recursive: true, force: true }) })

// feste Testdaten: Ogg-Seite mit OpusHead (47 B) und ein WebP-Kopf — nur Kopf-Bytes, kein echtes Medium
const OGG_OPUS = Buffer.concat([
	Buffer.from('OggS', 'latin1'), Buffer.from([0, 2]), Buffer.alloc(8), Buffer.from([1, 0, 0, 0]), Buffer.alloc(4), Buffer.alloc(4),
	Buffer.from([1, 19]), Buffer.from('OpusHead', 'latin1'), Buffer.from([1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0])
])
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([30, 0, 0, 0]), Buffer.from('WEBPVP8L', 'latin1'), Buffer.from([18, 0, 0, 0, 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])])

const entschluesseln = async (enc, mediaKey, typ) => {
	const { cipherKey, iv, macKey } = await getMediaKeys(mediaKey, typ)
	const daten = enc.subarray(0, enc.length - 10)
	const mac = crypto.createHmac('sha256', macKey).update(Buffer.concat([iv, daten])).digest().subarray(0, 10)
	assert.deepEqual(enc.subarray(enc.length - 10), mac, `${typ}: MAC stimmt`)
	const d = crypto.createDecipheriv('aes-256-cbc', cipherKey, iv)
	return Buffer.concat([d.update(daten), d.final()])
}

const ladeHoch = (log) => async (encFilePath, opts) => {
	const enc = fs.readFileSync(encFilePath)
	log.push({ mediaType: opts.mediaType, enc })
	return { mediaUrl: `https://mmg.whatsapp.net/test/${opts.mediaType}`, directPath: `/v/t62/${opts.mediaType}` }
}

test('isOggOpus erkennt Ogg/Opus und lehnt anderes ab', () => {
	assert.equal(OGG_OPUS.length, 47)
	assert.equal(isOggOpus(OGG_OPUS), true)
	assert.equal(isOggOpus(WEBP), false)
	assert.equal(isOggOpus(Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(60)])), false, 'Ogg, aber nicht Opus (z. B. Vorbis)')
	assert.equal(isOggOpus('OggS'), false)
})

test('buildAudioStickerMessage: feste Teile ergeben genau den Testvektor (Mimetype und ptt erzwungen)', () => {
	const m = buildAudioStickerMessage({
		stickerMessage: { mimetype: 'image/webp' },
		audioMessage: { mimetype: 'audio/ogg', seconds: 3, ptt: true, waveform: WAVEFORM },
		emojis: '🔊'
	})
	assert.equal(AUDIO_STICKER_MIMETYPE, 'audio/ogg; codecs=opus')
	assert.deepEqual(Buffer.from(proto.Message.encode(m).finish()), SOUND_STICKER)
	assert.throws(() => buildAudioStickerMessage({ stickerMessage: {} }), /audioMessage/)
})

test('Senden: { sticker, audio } wird EINE audioStickerMessage, beide Teile normal verschlüsselt hochgeladen', async () => {
	const log = []
	const m = await generateWAMessageContent({
		sticker: WEBP, audio: OGG_OPUS, seconds: 3, waveform: WAVEFORM, emojis: '🔊',
		mentions: ['491700000001@s.whatsapp.net']
	}, { upload: ladeHoch(log) })
	assert.deepEqual(Object.keys(m).filter(k => m[k] != null), ['audioStickerMessage'], 'keine getrennte Sprachnachricht')
	const st = m.audioStickerMessage.message.stickerMessage
	const au = st.audioMessage
	assert.deepEqual(log.map(l => l.mediaType).sort(), ['audio', 'sticker'])
	assert.equal(st.mimetype, 'image/webp')
	assert.equal(st.url, 'https://mmg.whatsapp.net/test/sticker')
	assert.equal(st.emojis, '🔊')
	assert.deepEqual(st.contextInfo.mentionedJid, ['491700000001@s.whatsapp.net'])
	assert.equal(au.mimetype, 'audio/ogg; codecs=opus')
	assert.equal(au.ptt, false)
	assert.equal(au.seconds, 3)
	assert.equal(au.waveform.length, 64)
	assert.equal(au.directPath, '/v/t62/audio')
	assert.equal(au.mediaKey.length, 32)
	assert.equal(Number(au.fileLength), OGG_OPUS.length)
	assert.deepEqual(Buffer.from(au.fileSha256), crypto.createHash('sha256').update(OGG_OPUS).digest())
	// Ton und Bild lassen sich mit den Schlüsseln aus der Nachricht wieder entschlüsseln (HKDF „Audio“ / „Image“)
	const enc = Object.fromEntries(log.map(l => [l.mediaType, l.enc]))
	assert.deepEqual(Buffer.from(au.fileEncSha256), crypto.createHash('sha256').update(enc.audio).digest())
	assert.deepEqual(await entschluesseln(enc.audio, au.mediaKey, 'audio'), OGG_OPUS)
	assert.deepEqual(await entschluesseln(enc.sticker, st.mediaKey, 'sticker'), WEBP)
	// Rundreise und Empfangsseite: normalisiert ein Sticker (Stanza mediatype 'sticker'), Ton über extractStickerAudio
	const back = proto.Message.decode(proto.Message.encode(m).finish())
	assert.deepEqual([...proto.Message.encode(m).finish().subarray(0, 2)], [0xb2, 0x08], 'Feld 134')
	assert.equal(getContentType(normalizeMessageContent(back)), 'stickerMessage')
	const teile = extractStickerAudio(back)
	assert.equal(teile.isAudioSticker, true)
	assert.equal(teile.audio.mimetype, 'audio/ogg; codecs=opus')
})

test('Senden: falsches Tonformat wird abgelehnt, fehlende Wellenform nur gewarnt, Sticker allein bleibt Sticker', async () => {
	await assert.rejects(generateWAMessageContent({ sticker: WEBP, audio: Buffer.from('ID3\x03\x00 kein ogg') }, { upload: ladeHoch([]) }), (e) => e.output.statusCode === 400 && /Ogg\/Opus/.test(e.message))
	const warnungen = []
	const logger = { warn: (...a) => warnungen.push(a.map(String).join(' ')), debug: () => {}, info: () => {}, error: () => {}, trace: () => {}, child: () => logger }
	const ohne = await generateWAMessageContent({ sticker: WEBP, audio: OGG_OPUS, seconds: 1 }, { upload: ladeHoch([]), logger })
	assert.equal(ohne.audioStickerMessage.message.stickerMessage.audioMessage.seconds, 1)
	assert.ok(warnungen.some(w => /Wellenform/.test(w)), 'Warnung ohne Wellenform')
	const log = []
	const nur = await generateWAMessageContent({ sticker: WEBP }, { upload: ladeHoch(log) })
	assert.ok(nur.stickerMessage)
	assert.equal(nur.audioStickerMessage, null)
	assert.deepEqual(log.map(l => l.mediaType), ['sticker'])
})

test('Abnahme-Skript: Protokoll zeigt die Struktur, aber keine Schlüssel, Hashes, Pfade oder vollen Nummern', () => {
	const { struktur, eintrag, stickerPfad } = require('../scripts/onimai-abnahme-soundsticker.cjs')
	const geheim = Buffer.from('6b6579206b6579206b6579206b6579206b6579206b6579206b6579206b657921', 'hex')
	const wm = {
		key: { remoteJid: '491701234567@s.whatsapp.net', fromMe: false, id: 'ABN1' },
		message: { ephemeralMessage: { message: { audioStickerMessage: { message: { stickerMessage: {
			mimetype: 'image/webp', mediaKey: geheim, fileSha256: geheim, directPath: '/v/t62.15575-24/geheim', url: 'https://mmg.whatsapp.net/geheim',
			audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds: 3, waveform: WAVEFORM, mediaKey: geheim, fileEncSha256: geheim, fileLength: 4200 },
			contextInfo: { mentionedJid: ['491709876543@s.whatsapp.net'] }
		} } } } } }
	}
	const e = eintrag('empfangen', wm, extractStickerAudio)
	const text = JSON.stringify(e)
	assert.equal(e.stickerPfad, 'ephemeralMessage.message.audioStickerMessage.message.stickerMessage')
	assert.deepEqual([e.soundSticker, e.tonImSticker, e.ton.mimetype, e.ton.ptt, e.ton.seconds, e.ton.waveformBytes, e.ton.fileLength], [true, true, 'audio/ogg; codecs=opus', false, 3, 64, 4200])
	assert.equal(e.chat, '49…67@s.whatsapp.net')
	for (const verboten of [geheim.toString('hex'), geheim.toString('base64'), 'geheim', '491701234567', '491709876543']) {
		assert.equal(text.includes(verboten), false, `Protokoll enthält ${verboten}`)
	}
	assert.equal(e.struktur.ephemeralMessage.message.audioStickerMessage.message.stickerMessage.mediaKey, '<bytes:32>')
	assert.equal(e.struktur.ephemeralMessage.message.audioStickerMessage.message.stickerMessage.url, '<gesetzt>')
	assert.equal(struktur(proto.Message.decode(SOUND_STICKER)).audioStickerMessage.message.stickerMessage.audioMessage.waveform, '<bytes:64>')
	assert.equal(stickerPfad({ conversation: 'x' }), undefined)
})
