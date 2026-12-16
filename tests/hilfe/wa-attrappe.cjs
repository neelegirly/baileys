'use strict'
/**
 * WhatsApp-Attrappe für Tests: WebSocket-Server auf 127.0.0.1 mit echtem Noise-Handshake (eigene Zertifikatswurzel
 * über `noiseCertificateRoot`). Damit laufen Anmeldung, Empfang und Versand durch den echten Socket dieses Pakets —
 * ohne Verbindung nach außen, ohne echte Nummern, Schlüssel oder Sitzungen.
 * Alle Nummern sind erfunden (Vorwahl 555, Amt 010 gibt es nicht).
 */
const net = require('node:net')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const { WebSocketServer } = require('ws')
const lib = require('../../lib')
const { proto } = require('../../WAProto')
const { Curve, signedKeyPair, sha256, hkdf, hmacSign, aesEncryptGCM, aesDecryptGCM, aesEncryptCTR, aesDecryptCTR, derivePairingCodeKey } = require('../../lib/Utils/crypto')
const { makeLibSignalRepository } = require('../../lib/Signal/libsignal')
const { encodeBinaryNode, decodeBinaryNode, getBinaryNodeChild, getBinaryNodeChildren } = require('../../lib/WABinary')
const { NOISE_WA_HEADER, NOISE_MODE } = lib

// nur Loopback-Verbindungen; alles andere wird verhindert und gemeldet
const nachAussen = []
const originalConnect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
	const o = Array.isArray(args[0]) ? args[0][0] : args[0]
	const host = o && typeof o === 'object' && !o.path ? o.host || 'localhost' : 'localhost'
	if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
		nachAussen.push(host)
		throw new Error(`Test wollte nach aussen verbinden: ${host}`)
	}
	return originalConnect.apply(this, args)
}

const wurzel = Curve.generateKeyPair()
const iv = (n) => { const b = Buffer.alloc(12); b.writeUInt32BE(n, 8); return b }

const zertifikat = (statisch) => {
	const zwischen = Curve.generateKeyPair()
	const sig = (priv, d) => {
		const details = proto.CertChain.NoiseCertificate.Details.encode({ ...d, issuer: 'test', subject: 'test' }).finish()
		return { details, signature: Buffer.from(Curve.sign(priv, details)) }
	}
	return proto.CertChain.encode({
		intermediate: sig(wurzel.private, { serial: 7, issuerSerial: 0, key: zwischen.public }),
		leaf: sig(zwischen.private, { serial: 9, issuerSerial: 7, key: statisch })
	}).finish()
}

/** Server-Seite einer Verbindung: Handshake, danach Knoten empfangen (onNode) und senden (sende) */
const verbindung = (ws, onNode) => {
	const statisch = Curve.generateKeyPair()
	const fluechtig = Curve.generateKeyPair()
	let hash = Buffer.from(NOISE_MODE)
	let salt = hash
	let enc, dec
	let zaehler = 0, lese = 0, schreibe = 0
	let stufe = 0
	let kopf = false
	let puffer = Buffer.alloc(0)
	const misch = (d) => { hash = sha256(Buffer.concat([hash, d])) }
	const ableiten = async (d) => {
		const k = await hkdf(Buffer.from(d), 64, { salt, info: '' })
		return [k.slice(0, 32), k.slice(32)]
	}
	const schluessel = async (d) => { const [w, r] = await ableiten(d); salt = w; enc = r; zaehler = 0 }
	const ver = (d) => { const r = aesEncryptGCM(d, enc, iv(zaehler++), hash); misch(r); return r }
	const ent = (d) => { const r = aesDecryptGCM(d, enc, iv(zaehler++), hash); misch(d); return r }
	const rahmen = (d) => { const h = Buffer.alloc(3); h.writeUIntBE(d.length, 0, 3); ws.send(Buffer.concat([h, d])) }
	misch(NOISE_WA_HEADER)
	const self = {
		anmeldung: undefined,
		nodes: [],
		sende: (node) => { rahmen(aesEncryptGCM(encodeBinaryNode(node), enc, iv(schreibe++), Buffer.alloc(0))) }
	}
	let client
	const verarbeite = async (f) => {
		if (stufe === 0) {
			stufe = 1
			client = Buffer.from(proto.HandshakeMessage.decode(f).clientHello.ephemeral)
			misch(client)
			misch(fluechtig.public)
			await schluessel(Curve.sharedKey(fluechtig.private, client))
			const s = ver(statisch.public)
			await schluessel(Curve.sharedKey(statisch.private, client))
			const payload = ver(zertifikat(statisch.public))
			rahmen(Buffer.from(proto.HandshakeMessage.encode({ serverHello: { ephemeral: fluechtig.public, static: s, payload } }).finish()))
		} else if (stufe === 1) {
			stufe = 2
			const { clientFinish } = proto.HandshakeMessage.decode(f)
			const noiseKey = ent(Buffer.from(clientFinish.static))
			await schluessel(Curve.sharedKey(fluechtig.private, noiseKey))
			self.anmeldung = proto.ClientPayload.decode(ent(Buffer.from(clientFinish.payload)))
			const [w, r] = await ableiten(Buffer.alloc(0))
			dec = w
			enc = r
			onNode({ tag: 'angemeldet', attrs: {} }, self)
		} else {
			const node = await decodeBinaryNode(aesDecryptGCM(f, dec, iv(lese++), Buffer.alloc(0)))
			self.nodes.push(node)
			onNode(node, self)
		}
	}
	let kette = Promise.resolve()
	ws.on('message', (d) => {
		kette = kette.then(async () => {
			puffer = Buffer.concat([puffer, d])
			if (!kopf) { puffer = puffer.subarray(4); kopf = true }
			while (puffer.length >= 3 && puffer.length >= puffer.readUIntBE(0, 3) + 3) {
				const n = puffer.readUIntBE(0, 3)
				const f = puffer.subarray(3, n + 3)
				puffer = puffer.subarray(n + 3)
				await verarbeite(f)
			}
		})
	})
	return self
}

const speicher = () => {
	const daten = {}
	return {
		daten,
		get: async (typ, ids) => Object.fromEntries(ids.filter((id) => daten[`${typ}/${id}`] != null).map((id) => [id, daten[`${typ}/${id}`]])),
		set: async (o) => {
			for (const typ in o) {
				for (const id in o[typ]) {
					if (o[typ][id] == null) delete daten[`${typ}/${id}`]
					else daten[`${typ}/${id}`] = o[typ][id]
				}
			}
		}
	}
}

const ICH = { pn: '15550100009', lid: '95300000000009', geraet: 3 }
const ergebnis = (node, content) => ({ tag: 'iq', attrs: { id: node.attrs.id, type: 'result', from: 's.whatsapp.net' }, content })
const fehler = (node, code, text) => ({ tag: 'iq', attrs: { id: node.attrs.id, type: 'error', from: 's.whatsapp.net' }, content: [{ tag: 'error', attrs: { code: String(code), text } }] })

/** Antworten auf alles, was der Socket beim Anmelden fragt */
const standard = (node) => {
	if (node.tag !== 'iq' || (node.attrs.type !== 'get' && node.attrs.type !== 'set')) return undefined
	const kind = Array.isArray(node.content) ? node.content[0] : undefined
	if (kind?.tag === 'count') return ergebnis(node, [{ tag: 'count', attrs: { value: '500' } }])
	if (kind?.tag === 'digest') return ergebnis(node, [{ tag: 'digest', attrs: {} }])
	return ergebnis(node)
}

const offene = new Set()
/**
 * Startet Attrappe und Socket. `antworte(node, verbindung)` liefert einen Antwortknoten, `null` (keine Antwort) oder
 * `undefined` (Standardantwort). Mit `zwischenspeicher: true` liegt wie in echten Bots ein Zwischenspeicher vor den Schlüsseln. Mit `angemeldet: true` sind Konto und LID gesetzt und die Verbindung ist offen.
 * `zugang` überschreibt einzelne Zugangsdaten.
 */
const start = async ({ angemeldet = true, antworte, config = {}, vorbelegt, nachlieferungFertig = true, zwischenspeicher = false, zugang } = {}) => {
	const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
	await once(wss, 'listening')
	let server
	wss.on('connection', (ws) => {
		server = verbindung(ws, (node, v) => {
			if (node.tag === 'angemeldet') {
				// nicht sofort: Der Client schaltet erst nach dem Absenden auf die Sitzungsschlüssel um; echte Netze sind langsamer
				if (angemeldet) setTimeout(() => v.sende({ tag: 'success', attrs: { t: '1', lid: `${ICH.lid}:${ICH.geraet}@lid` } }), 50)
				return
			}
			const a = antworte?.(node, v)
			const antwort = a === undefined ? standard(node) : a
			if (antwort) v.sende(antwort)
		})
	})
	const keys = speicher()
	if (vorbelegt) await keys.set(vorbelegt)
	const creds = lib.initAuthCreds()
	if (angemeldet) {
		creds.me = { id: `${ICH.pn}:${ICH.geraet}@s.whatsapp.net`, lid: `${ICH.lid}:${ICH.geraet}@lid`, name: 'Bot' }
		creds.registered = true
		creds.account = { details: Buffer.alloc(4), accountSignatureKey: Buffer.alloc(32, 1), accountSignature: Buffer.alloc(64), deviceSignature: Buffer.alloc(64) }
	}
	if (zugang) Object.assign(creds, zugang, zugang.me && { me: { ...zugang.me } })
	const warnungen = []
	const logger = { level: 'silent', child: () => logger, trace () {}, debug () {}, info () {}, warn: (o, m) => warnungen.push(m || o), error: (o, m) => warnungen.push(`${m}: ${o?.err?.stack || o?.error?.stack || ''}`) }
	const sock = lib.default({
		auth: { creds, keys: zwischenspeicher ? lib.makeCacheableSignalKeyStore(keys, logger) : keys },
		waWebSocketUrl: `ws://127.0.0.1:${wss.address().port}/ws/chat`,
		noiseCertificateRoot: { publicKey: wurzel.public, serial: 0 },
		logger,
		browser: lib.Browsers.ubuntu('Chrome'),
		markOnlineOnConnect: false,
		fireInitQueries: false,
		printQRInTerminal: false,
		retryRequestDelayMs: 1,
		...config
	})
	const updates = []
	sock.ev.on('connection.update', (u) => updates.push(u))
	const t = {
		sock, keys, creds, updates, warnungen,
		get server () { return server },
		stop: async () => {
			offene.delete(t)
			sock.end(undefined)
			for (const c of wss.clients) c.terminate()
			await new Promise((r) => wss.close(r))
		}
	}
	offene.add(t)
	await warte(() => server?.anmeldung, 'Handshake fertig')
	if (angemeldet) {
		await warte(() => updates.some((u) => u.connection === 'open'), 'Verbindung offen')
		if (nachlieferungFertig) { // erst danach gibt der Socket gepufferte Ereignisse weiter
			server.sende({ tag: 'ib', attrs: { from: 's.whatsapp.net' }, content: [{ tag: 'offline', attrs: { count: '0' } }] })
			await warte(() => updates.some((u) => u.receivedPendingNotifications), 'Nachlieferung fertig')
		}
	} else {
		await sleep(30) // der Client schaltet nach dem Absenden auf die Sitzungsschlüssel um; echte Netze sind langsamer
	}
	return t
}

const warte = async (pruefe, was, ms = 4000) => {
	const bis = Date.now() + ms
	for (;;) {
		const r = pruefe()
		if (r) return r
		if (Date.now() > bis) throw new Error(`Zeitüberschreitung: ${was}`)
		await sleep(5)
	}
}

/**
 * Künstliches Telefon für die Kopplung per Pairing-Code: rechnet das echte Protokoll von der anderen Seite.
 * `hello` beantwortet companion_hello so, als wäre `code` eingetippt worden; `finish` prüft companion_finish und leitet dasselbe
 * adv-Geheimnis ab; `pairSuccess` ist die gültig unterschriebene Bestätigung.
 */
const telefon = () => {
	const S = 's.whatsapp.net'
	const identitaet = Curve.generateKeyPair()
	const fluechtig = Curve.generateKeyPair()
	let geraet, geheimnis
	const teil = (n, tag) => Buffer.from(getBinaryNodeChild(getBinaryNodeChild(n, 'link_code_companion_reg'), tag).content)
	return {
		hello: async (node, code) => {
			const w = teil(node, 'link_code_pairing_wrapped_companion_ephemeral_pub')
			geraet = aesDecryptCTR(w.subarray(48), await derivePairingCodeKey(code, w.subarray(0, 32)), w.subarray(32, 48))
			const salt = Buffer.alloc(32, 5), vektor = Buffer.alloc(16, 6)
			return { tag: 'notification', attrs: { id: 'H1', from: S, type: 'link_code_companion_reg', t: '1' }, content: [{ tag: 'link_code_companion_reg', attrs: { stage: 'primary_hello' }, content: [
				{ tag: 'link_code_pairing_ref', attrs: {}, content: Buffer.from('ref') },
				{ tag: 'primary_identity_pub', attrs: {}, content: Buffer.from(identitaet.public) },
				{ tag: 'link_code_pairing_wrapped_primary_ephemeral_pub', attrs: {}, content: Buffer.concat([salt, vektor, aesEncryptCTR(fluechtig.public, await derivePairingCodeKey(code, salt), vektor)]) }
			] }] }
		},
		finish: async (node) => {
			const w = teil(node, 'link_code_pairing_wrapped_key_bundle')
			const gemeinsam = Curve.sharedKey(fluechtig.private, geraet)
			const klar = aesDecryptGCM(w.subarray(44), await hkdf(gemeinsam, 32, { salt: w.subarray(0, 32), info: 'link_code_pairing_key_bundle_encryption_key' }), w.subarray(32, 44), Buffer.alloc(0))
			if (!klar.subarray(32, 64).equals(Buffer.from(identitaet.public))) throw new Error('companion_finish nennt einen anderen Telefonschlüssel')
			geheimnis = await hkdf(Buffer.concat([gemeinsam, Curve.sharedKey(identitaet.private, klar.subarray(0, 32)), klar.subarray(64)]), 32, { info: 'adv_secret' })
			return geheimnis.toString('base64')
		},
		/** ohne `finish` (QR) gilt das Geheimnis aus den Zugangsdaten */
		pairSuccess: (creds, jid = `${ICH.pn}:${ICH.geraet}@${S}`, lid = `${ICH.lid}:${ICH.geraet}@lid`) => {
			const details = proto.ADVDeviceIdentity.encode({ rawId: 1, timestamp: 1, keyIndex: 1 }).finish()
			const accountSignature = Curve.sign(identitaet.private, Buffer.concat([Buffer.from([6, 0]), details, creds.signedIdentityKey.public]))
			const konto = proto.ADVSignedDeviceIdentity.encode({ details, accountSignatureKey: identitaet.public, accountSignature }).finish()
			const hmac = hmacSign(konto, geheimnis || Buffer.from(creds.advSecretKey, 'base64'))
			return { tag: 'iq', attrs: { id: 'P1', from: S, type: 'set', xmlns: 'md' }, content: [{ tag: 'pair-success', attrs: {}, content: [
				{ tag: 'device-identity', attrs: {}, content: proto.ADVSignedDeviceIdentityHMAC.encode({ details: konto, hmac }).finish() },
				{ tag: 'device', attrs: { jid, lid } },
				{ tag: 'platform', attrs: { name: 'android' } }
			] }] }
		}
	}
}

const zahl = (n, len) => { const b = Buffer.alloc(len); b.writeUIntBE(n, 0, len); return b }
/** Gegenstelle mit eigenem Signal-Speicher; `bundle(jid)` liefert wie der Server je Abfrage einen neuen Einmal-Prekey */
const gegenstelle = () => {
	const identitaet = Curve.generateKeyPair()
	const creds = { signedIdentityKey: identitaet, signedPreKey: signedKeyPair(identitaet, 1), registrationId: 4711 }
	const keys = speicher()
	const repo = makeLibSignalRepository({ creds, keys })
	let naechster = 10
	return {
		repo,
		bundle: async (jid) => {
			const id = naechster++
			const pk = Curve.generateKeyPair()
			await keys.set({ 'pre-key': { [id]: pk } })
			return {
				tag: 'user', attrs: { jid }, content: [
					{ tag: 'registration', attrs: {}, content: zahl(creds.registrationId, 4) },
					{ tag: 'identity', attrs: {}, content: identitaet.public },
					{ tag: 'skey', attrs: {}, content: [
						{ tag: 'id', attrs: {}, content: zahl(creds.signedPreKey.keyId, 3) },
						{ tag: 'value', attrs: {}, content: creds.signedPreKey.keyPair.public },
						{ tag: 'signature', attrs: {}, content: creds.signedPreKey.signature }
					] },
					{ tag: 'key', attrs: {}, content: [
						{ tag: 'id', attrs: {}, content: zahl(id, 3) },
						{ tag: 'value', attrs: {}, content: pk.public }
					] }
				]
			}
		},
		lies: async (von, knoten) => {
			const enc = getBinaryNodeChild(knoten, 'enc')
			const roh = await repo.decryptMessage({ jid: von, type: enc.attrs.type, ciphertext: enc.content })
			return proto.Message.decode(lib.unpadRandomMax16(roh))
		}
	}
}

const aufraeumen = async () => {
	for (const t of [...offene]) await t.stop()
	net.Socket.prototype.connect = originalConnect
}

module.exports = { telefon, lib, proto, ICH, start, warte, sleep, ergebnis, fehler, gegenstelle, speicher, nachAussen, aufraeumen, getBinaryNodeChild, getBinaryNodeChildren }
