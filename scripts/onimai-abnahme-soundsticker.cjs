#!/usr/bin/env node
'use strict'
/**
 * 🎵 Onimai-Abnahme Sound-Sticker (nicht im npm-Paket, nie in Tests/CI) — Anleitung: docs/onimai-abnahme-sound-sticker.md
 *
 * Läuft mit einer VORHANDENEN, angemeldeten Testsitzung (Ordner von useMultiFileAuthState). Protokolliert empfangene
 * Sticker/Sound-Sticker nur als STRUKTUR: Medienschlüssel, Hashes, URLs, Pfade und Vorschaubilder werden durch
 * <bytes:N>/<gesetzt> ersetzt, Rufnummern gekürzt. Nichts wird heruntergeladen.
 *
 *   node scripts/onimai-abnahme-soundsticker.cjs empfangen --sitzung <ordner> [--minuten 10] [--log abnahme.jsonl]
 *   node scripts/onimai-abnahme-soundsticker.cjs senden --sitzung <ordner> --an <nummer|jid> --sticker <bild.webp> --ton <ton.ogg>
 *        [--emojis 🔊] [--log abnahme.jsonl]
 */
const fs = require('fs')
const path = require('path')

/** Felder, deren Inhalt nie ins Protokoll gehört (nur „gesetzt“ bzw. Länge). */
const GEHEIM = new Set([
	'mediaKey', 'fileEncSha256', 'fileSha256', 'url', 'directPath', 'jpegThumbnail', 'pngThumbnail', 'firstFrameSidecar',
	'streamingSidecar', 'thumbnailDirectPath', 'thumbnailSha256', 'thumbnailEncSha256', 'midQualityFileSha256',
	'midQualityFileEncSha256', 'staticUrl', 'messageSecret', 'senderKeyDistributionMessage', 'axolotlSenderKeyDistributionMessage'
])

const kuerzeJid = (s) => s.replace(/(\d{2})\d+(\d{2})@/g, '$1…$2@')

/** Struktur einer Nachricht ohne geheime Inhalte (für das Abnahme-Protokoll). */
const struktur = (wert, name = '', tiefe = 0) => {
	if (tiefe > 20) return '<zu tief>'
	if (wert == null) return wert
	if (GEHEIM.has(name)) {
		if (typeof wert === 'string') return '<gesetzt>'
		if (wert.length !== undefined) return `<bytes:${wert.length}>`
		return '<gesetzt>'
	}
	if (Buffer.isBuffer(wert) || wert instanceof Uint8Array) return `<bytes:${wert.length}>`
	if (typeof wert === 'object' && typeof wert.toNumber === 'function' && 'low' in wert) return wert.toNumber()
	if (Array.isArray(wert)) return wert.map((v) => struktur(v, '', tiefe + 1))
	if (typeof wert === 'object') {
		const aus = {}
		for (const k of Object.keys(wert)) {
			if (wert[k] == null) continue
			aus[k] = struktur(wert[k], k, tiefe + 1)
		}
		return aus
	}
	if (typeof wert === 'string') return kuerzeJid(wert)
	return wert
}

/** Pfad bis zum Sticker, z. B. "ephemeralMessage.message.audioStickerMessage.message.stickerMessage". */
const stickerPfad = (msg, pfad = [], tiefe = 0) => {
	if (!msg || typeof msg !== 'object' || tiefe > 8) return undefined
	if (msg.stickerMessage) return [...pfad, 'stickerMessage'].join('.')
	for (const k of Object.keys(msg)) {
		const inner = msg[k]
		if (inner && typeof inner === 'object' && inner.message && typeof inner.message === 'object') {
			const p = stickerPfad(inner.message, [...pfad, k, 'message'], tiefe + 1)
			if (p) return p
		}
	}
	return undefined
}

/** Ein Protokolleintrag für eine empfangene/gesendete Nachricht. */
const eintrag = (richtung, wm, extractStickerAudio) => {
	const teile = extractStickerAudio(wm.message)
	return {
		zeit: new Date().toISOString(),
		richtung,
		id: wm.key?.id,
		chat: wm.key?.remoteJid ? kuerzeJid(wm.key.remoteJid) : undefined,
		obersteFelder: Object.keys(wm.message || {}).filter((k) => wm.message[k] != null),
		stickerPfad: stickerPfad(wm.message),
		soundSticker: !!teile?.isAudioSticker,
		tonImSticker: !!teile?.sticker?.audioMessage,
		ton: teile?.audio ? { mimetype: teile.audio.mimetype, ptt: teile.audio.ptt, seconds: teile.audio.seconds, waveformBytes: teile.audio.waveform?.length, fileLength: Number(teile.audio.fileLength) || undefined } : undefined,
		struktur: struktur(wm.message)
	}
}

const argumente = (args) => {
	const o = { modus: args[0] }
	for (let i = 1; i < args.length; i += 2) o[args[i].replace(/^--/, '')] = args[i + 1]
	return o
}

const start = async (o) => {
	const baileys = require('..')
	const { default: makeWASocket, useMultiFileAuthState, extractStickerAudio, DisconnectReason } = baileys
	if (!o.sitzung || !fs.existsSync(path.join(o.sitzung, 'creds.json'))) {
		throw new Error('--sitzung <ordner> mit einer angemeldeten Testsitzung (creds.json) angeben')
	}
	const logDatei = o.log || 'abnahme-soundsticker.jsonl'
	const schreibe = (e) => {
		fs.appendFileSync(logDatei, JSON.stringify(e) + '\n')
		console.log(JSON.stringify({ richtung: e.richtung, id: e.id, obersteFelder: e.obersteFelder, stickerPfad: e.stickerPfad, soundSticker: e.soundSticker, ton: e.ton }))
	}
	const { state, saveCreds } = await useMultiFileAuthState(o.sitzung)
	const stille = { level: 'silent', child: () => stille, trace() {}, debug() {}, info() {}, warn(...a) { console.warn('[warn]', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))) }, error(...a) { console.error('[fehler]', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(struktur(x))))) } }
	const sock = makeWASocket({ auth: state, logger: stille, markOnlineOnConnect: false, syncFullHistory: false })
	sock.ev.on('creds.update', saveCreds)
	await new Promise((resolve, reject) => {
		sock.ev.on('connection.update', (u) => {
			if (u.qr) reject(new Error('Sitzung ist nicht angemeldet (QR verlangt) — bitte eine angemeldete Testsitzung nehmen'))
			if (u.connection === 'open') resolve()
			if (u.connection === 'close') reject(new Error(`Verbindung geschlossen: ${u.lastDisconnect?.error?.output?.statusCode ?? '?'} (${DisconnectReason[u.lastDisconnect?.error?.output?.statusCode] || 'unbekannt'})`))
		})
	})
	console.log(`verbunden — Protokoll: ${path.resolve(logDatei)}`)
	if (o.modus === 'senden') {
		if (!o.an || !o.sticker || !o.ton) throw new Error('senden braucht --an, --sticker und --ton')
		const jid = o.an.includes('@') ? o.an : `${o.an.replace(/\D/g, '')}@s.whatsapp.net`
		const gesendet = await sock.sendMessage(jid, { sticker: fs.readFileSync(o.sticker), audio: fs.readFileSync(o.ton), ...(o.emojis ? { emojis: o.emojis } : {}) })
		schreibe(eintrag('gesendet', gesendet, extractStickerAudio))
		await new Promise((r) => setTimeout(r, 5000))
	} else {
		const ende = Date.now() + Number(o.minuten || 10) * 60000
		sock.ev.on('messages.upsert', ({ messages, type }) => {
			for (const wm of messages) {
				if (!wm.message || wm.key?.fromMe) continue
				const p = stickerPfad(wm.message)
				const roh = Object.keys(wm.message)
				if (p || roh.some((k) => /sticker/i.test(k))) schreibe({ ...eintrag('empfangen', wm, extractStickerAudio), upsertTyp: type })
			}
		})
		console.log(`warte ${Number(o.minuten || 10)} Minuten auf Sticker/Sound-Sticker …`)
		while (Date.now() < ende) await new Promise((r) => setTimeout(r, 1000))
	}
	sock.end(undefined)
}

if (require.main === module) {
	const o = argumente(process.argv.slice(2))
	if (!['empfangen', 'senden'].includes(o.modus)) {
		console.error('Aufruf: empfangen|senden --sitzung <ordner> … (siehe Kopf dieser Datei)')
		process.exitCode = 2
	} else {
		start(o).then(() => process.exit(0), (e) => { console.error('[abnahme] Fehler:', e.message); process.exit(1) })
	}
}

module.exports = { struktur, stickerPfad, eintrag, kuerzeJid, GEHEIM }
