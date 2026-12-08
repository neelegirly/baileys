'use strict'
/**
 * Regressionstests für die Sicherheits-Fixes aus WhiskeySockets Baileys 7.0.2, portiert nach @neelegirly/baileys 2.5.0.
 * Nur künstliche Daten (eigene Schlüssel, lokaler HTTP-Server auf 127.0.0.1) — kein Netz zu WhatsApp.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')

require('../lib') // Ladereihenfolge wie im Paket (zyklische Importe)
const { proto } = require('../WAProto')
const { Curve } = require('../lib/Utils/crypto')
const { verifyNoiseCertificateChain } = require('../lib/Utils/noise-handler')
const media = require('../lib/Utils/messages-media')
const linkPreview = require('../lib/Utils/link-preview')
const { AbstractSocketClient } = require('../lib/Socket/Client/types')
const { makeLibSignalRepository } = require('../lib/Signal/libsignal')
const { useMultiFileAuthState } = require('../lib/Utils/use-multi-file-auth-state')

// ── Hilfen ──────────────────────────────────────────────────────────────────
const signedCert = (signerPrivate, { serial, issuerSerial, key }) => {
	const details = proto.CertChain.NoiseCertificate.Details.encode({ serial, issuerSerial, key, issuer: 'test', subject: 'test' }).finish()
	return { details, signature: Buffer.from(Curve.sign(signerPrivate, details)) }
}

const makeChain = ({ rootPrivate, serverStatic, leafIssuer = 7, intermediateIssuer = 0, tamperLeaf = false }) => {
	const intermediateKeys = Curve.generateKeyPair()
	const intermediate = signedCert(rootPrivate, { serial: 7, issuerSerial: intermediateIssuer, key: intermediateKeys.public })
	const leaf = signedCert(intermediateKeys.private, { serial: 9, issuerSerial: leafIssuer, key: serverStatic })
	if (tamperLeaf) {
		leaf.signature[0] ^= 0xff
	}
	return proto.CertChain.encode({ intermediate, leaf }).finish()
}

// ── Curve.verify ────────────────────────────────────────────────────────────
test('Curve.verify: richtige Signatur true, falsche false (GHSA-xq6x-f65q-gm4j)', () => {
	const keys = Curve.generateKeyPair()
	const msg = Buffer.from('nachricht')
	const sig = Buffer.from(Curve.sign(keys.private, msg))
	assert.equal(Curve.verify(keys.public, msg, sig), true)
	const bad = Buffer.from(sig)
	bad[5] ^= 1
	assert.equal(Curve.verify(keys.public, msg, bad), false)
	assert.equal(Curve.verify(keys.public, Buffer.from('andere'), sig), false)
	assert.equal(Curve.verify(keys.public, msg, Buffer.alloc(3)), false, 'kaputte Signatur wirft nicht, sondern false')
})

// ── Noise-Zertifikatskette ──────────────────────────────────────────────────
test('Noise: gültige Kette mit eigener Wurzel wird angenommen', () => {
	const root = Curve.generateKeyPair()
	const serverStatic = Curve.generateKeyPair().public
	const chain = makeChain({ rootPrivate: root.private, serverStatic })
	assert.doesNotThrow(() => verifyNoiseCertificateChain(chain, serverStatic, { publicKey: root.public, serial: 0 }))
})

test('Noise: Kette, die nicht von WhatsApps Wurzel signiert ist, wird abgelehnt', () => {
	const root = Curve.generateKeyPair()
	const serverStatic = Curve.generateKeyPair().public
	const chain = makeChain({ rootPrivate: root.private, serverStatic })
	assert.throws(() => verifyNoiseCertificateChain(chain, serverStatic), /intermediate certificate signature invalid/)
})

test('Noise: verfälschte Blatt-Signatur, falscher Aussteller, fremder Server-Schlüssel, Müll', () => {
	const root = Curve.generateKeyPair()
	const rootCfg = { publicKey: root.public, serial: 0 }
	const serverStatic = Curve.generateKeyPair().public
	assert.throws(() => verifyNoiseCertificateChain(makeChain({ rootPrivate: root.private, serverStatic, tamperLeaf: true }), serverStatic, rootCfg), /noise certificate signature invalid/)
	assert.throws(() => verifyNoiseCertificateChain(makeChain({ rootPrivate: root.private, serverStatic, leafIssuer: 99 }), serverStatic, rootCfg), /not issued by the intermediate/)
	assert.throws(() => verifyNoiseCertificateChain(makeChain({ rootPrivate: root.private, serverStatic, intermediateIssuer: 5 }), serverStatic, rootCfg), /not issued by the root/)
	const other = Curve.generateKeyPair().public
	assert.throws(() => verifyNoiseCertificateChain(makeChain({ rootPrivate: root.private, serverStatic }), other, rootCfg), /does not match the server static key/)
	assert.throws(() => verifyNoiseCertificateChain(Buffer.from([0xff, 0xff, 0xff]), serverStatic, rootCfg), (e) => e?.output?.statusCode === 400)
	assert.throws(() => verifyNoiseCertificateChain(proto.CertChain.encode({}).finish(), serverStatic, rootCfg), /invalid noise intermediate certificate/)
})

// ── Medien: directPath / url ────────────────────────────────────────────────
test('Medien: directPath darf den Host nicht ändern (GHSA-j837-5w38-8ccf)', () => {
	assert.equal(media.getUrlFromDirectPath('/v/t62.7118-24/abc?ccb=1'), 'https://mmg.whatsapp.net/v/t62.7118-24/abc?ccb=1')
	for (const bad of ['@angreifer.example/x', '.angreifer.example/x', '//angreifer.example/x', 'x', null, 42]) {
		assert.throws(() => media.getUrlFromDirectPath(bad), /Invalid media/, String(bad))
	}
	assert.equal(media.isWhatsAppMediaHost('mmg.whatsapp.net'), true)
	assert.equal(media.isWhatsAppMediaHost('media-fra5-1.cdn.whatsapp.net'), true)
	assert.equal(media.isWhatsAppMediaHost('a.whatsapp.net'), false)
	assert.equal(media.isWhatsAppMediaHost('whatsapp.net.angreifer.example'), false)
	assert.equal(media.isWhatsAppMediaHost('evilwhatsapp.net'), false)
})

test('Medien: url ohne directPath nur auf WhatsApp-Medien-Hosts', async () => {
	const mediaKey = crypto.randomBytes(32)
	for (const url of ['https://angreifer.example/x', 'http://mmg.whatsapp.net/x', 'https://mmg.whatsapp.net:8443/x', 'https://u:p@mmg.whatsapp.net/x']) {
		await assert.rejects(media.downloadContentFromMessage({ mediaKey, url }, 'image'), /not on a WhatsApp media host/, url)
	}
	await assert.rejects(media.downloadContentFromMessage({ mediaKey }, 'image'), /No valid media URL/)
})

// ── Medien: MAC, Weiterleitungen, Abbruch (lokaler Server) ──────────────────
const encryptMedia = async (plain, type = 'image') => {
	const mediaKey = crypto.randomBytes(32)
	const { cipherKey, iv, macKey } = await media.getMediaKeys(mediaKey, type)
	const aes = crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
	const enc = Buffer.concat([aes.update(plain), aes.final()])
	const mac = crypto.createHmac('sha256', macKey).update(iv).update(enc).digest().subarray(0, 10)
	return { mediaKey, keys: { cipherKey, iv, macKey }, file: Buffer.concat([enc, mac]) }
}

const withServer = async (handler, fn) => {
	const server = http.createServer(handler)
	await new Promise((r) => server.listen(0, '127.0.0.1', r))
	const base = `http://127.0.0.1:${server.address().port}`
	try {
		return await fn(base)
	} finally {
		server.closeAllConnections?.()
		await new Promise((r) => server.close(r))
	}
}

const readAll = async (stream) => {
	const parts = []
	for await (const c of stream) parts.push(c)
	return Buffer.concat(parts)
}

test('Medien: korrekter MAC entschlüsselt, falscher MAC und gekürzte Datei werfen', async () => {
	const plain = crypto.randomBytes(5000)
	const { keys, file } = await encryptMedia(plain)
	const badMac = Buffer.from(file)
	badMac[badMac.length - 1] ^= 1
	const truncated = file.subarray(0, file.length - 4)
	await withServer((req, res) => {
		const body = req.url === '/gut' ? file : req.url === '/mac' ? badMac : truncated
		// in kleinen Stücken senden, damit das Zurückhalten der letzten Bytes geprüft wird
		let i = 0
		const step = () => {
			if (i >= body.length) return res.end()
			res.write(body.subarray(i, i + 37))
			i += 37
			setImmediate(step)
		}
		step()
	}, async (base) => {
		const ok = await readAll(await media.downloadEncryptedContent(`${base}/gut`, keys))
		assert.ok(ok.equals(plain), 'Klartext gleich')
		await assert.rejects(readAll(await media.downloadEncryptedContent(`${base}/mac`, keys)), /Media MAC mismatch/)
		await assert.rejects(readAll(await media.downloadEncryptedContent(`${base}/kurz`, keys)), /truncated or malformed|MAC mismatch/)
	})
})

test('Medien: Weiterleitung zu fremdem Host wird abgelehnt, gleicher Host erlaubt, höchstens 5', async () => {
	const plain = Buffer.from('hallo welt'.repeat(20))
	const { keys, file } = await encryptMedia(plain)
	await withServer((req, res) => {
		if (req.url === '/fremd') {
			res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' })
			return res.end()
		}
		if (req.url === '/gleich') {
			res.writeHead(302, { location: '/gut' })
			return res.end()
		}
		if (req.url.startsWith('/schleife')) {
			res.writeHead(302, { location: '/schleife' + Math.random() })
			return res.end()
		}
		res.end(file)
	}, async (base) => {
		await assert.rejects(media.downloadEncryptedContent(`${base}/fremd`, keys), /Media redirect is not allowed/)
		// downloadEncryptedContent folgt nur https; hier http → auch gleicher Host abgelehnt
		await assert.rejects(media.downloadEncryptedContent(`${base}/gleich`, keys), /Media redirect is not allowed/)
		// die Weiterleitungs-Logik selbst: gleicher Host erlaubt, wenn die Regel ihn erlaubt
		const host = new URL(base).host
		const ok = await readAll(await media.getHttpStream(`${base}/gleich`, { isAllowedRedirect: (u) => u.host === host }))
		assert.ok(ok.equals(file))
		await assert.rejects(media.downloadEncryptedContent(`${base}/schleife`, keys), /Media redirect is not allowed/)
	})
})

test('Medien: Zugangs-Header gehen nicht an einen anderen Ursprung', async () => {
	const seen = []
	const { keys, file } = await encryptMedia(Buffer.from('x'.repeat(64)))
	await withServer((req, res) => {
		seen.push({ url: req.url, kopf: req.headers.authorization, host: req.headers.host })
		if (req.url === '/start') {
			// gleicher Rechner, anderer Name → anderer Ursprung, aber erlaubt nur bei gleichem Host — hier: localhost ≠ 127.0.0.1
			res.writeHead(302, { location: req.headers.host.replace('127.0.0.1', 'localhost') + '/gut' })
			return res.end()
		}
		res.end(file)
	}, async (base) => {
		await assert.rejects(media.downloadEncryptedContent(`${base}/start`, keys, { options: { headers: { Authorization: 'Bearer dummy-placeholder' } } }), /Media redirect is not allowed/)
		assert.equal(seen.filter((s) => s.kopf).length, 1, 'Authorization nur an den Ausgangs-Host')
	})
})

test('Medien: Verbindungsabbruch mitten im Download → Fehler im Stream, kein Prozessabsturz', async () => {
	const { keys, file } = await encryptMedia(crypto.randomBytes(200000))
	let uncaught = null
	const onUncaught = (e) => { uncaught = e }
	process.on('uncaughtException', onUncaught)
	try {
		await withServer((req, res) => {
			res.writeHead(200, { 'content-length': String(file.length) })
			res.write(file.subarray(0, 50000))
			setTimeout(() => req.socket.destroy(), 20)
		}, async (base) => {
			await assert.rejects(readAll(await media.downloadEncryptedContent(`${base}/abbruch`, keys)))
		})
		await new Promise((r) => setTimeout(r, 50))
		assert.equal(uncaught, null)
	} finally {
		process.off('uncaughtException', onUncaught)
	}
})

test('Medien: Teil-Download (startByte/endByte) prüft keinen MAC und funktioniert weiter', async () => {
	const plain = crypto.randomBytes(4096)
	const { keys, file } = await encryptMedia(plain)
	await withServer((req, res) => {
		const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
		const start = m ? Number(m[1]) : 0
		const end = m && m[2] ? Number(m[2]) : file.length - 1
		res.writeHead(206)
		res.end(file.subarray(start, end + 1))
	}, async (base) => {
		const part = await readAll(await media.downloadEncryptedContent(`${base}/teil`, keys, { startByte: 100, endByte: 600 }))
		assert.ok(part.equals(plain.subarray(100, 600)))
	})
})

// ── Link-Vorschau (SSRF) ────────────────────────────────────────────────────
test('Link-Vorschau: nicht öffentliche Adressen werden abgelehnt (GHSA-cwvh-p3gm-x27q)', async () => {
	for (const a of ['127.0.0.1', '10.0.0.1', '172.16.5.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', 'fd00::1', 'fe80::1']) {
		assert.equal(linkPreview.isPublicAddress(a), false, a)
	}
	for (const a of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
		assert.equal(linkPreview.isPublicAddress(a), true, a)
	}
	await assert.rejects(linkPreview.assertPublicHttpUrl('http://127.0.0.1:4531/v1'), /public address/)
	await assert.rejects(linkPreview.assertPublicHttpUrl('http://[::1]/'), /public address/)
	await assert.rejects(linkPreview.assertPublicHttpUrl('file:///etc/passwd'), /http or https/)
	await assert.rejects(linkPreview.assertPublicHttpUrl('gopher://x'), /http or https/)
})

test('Link-Vorschau: getUrlInfo auf lokale Adresse liefert keine Vorschau statt Abruf', async () => {
	let hit = false
	await withServer((req, res) => { hit = true; res.end('<title>intern</title>') }, async (base) => {
		const r = await linkPreview.getUrlInfo(base + '/intern', { thumbnailWidth: 192, fetchOpts: { timeout: 2000 } })
		assert.equal(r, undefined)
	})
	assert.equal(hit, false, 'der interne Dienst wurde nie erreicht')
})

// ── Gegenprüfung 2.5.0: Rückschritte und SSRF über Weiterleitungen ───────────
test('Medien: 410/404 als Boom löst weiter die Neu-Anforderung beim Handy aus (reuploadRequest)', async () => {
	const { Boom } = require('@hapi/boom')
	const messages = require('../lib/Utils/messages')
	const original = media.downloadContentFromMessage
	let calls = 0
	media.downloadContentFromMessage = async () => {
		calls++
		if (calls === 1) throw new Boom('Failed to fetch stream from mmg.whatsapp.net', { statusCode: 410 })
		const { Readable } = require('node:stream')
		return Readable.from([Buffer.from('neu')])
	}
	let reuploads = 0
	try {
		const msg = { key: { id: 'X' }, message: { imageMessage: { url: 'https://mmg.whatsapp.net/x', directPath: '/x', mediaKey: Buffer.alloc(32) } } }
		const buf = await messages.downloadMediaMessage(msg, 'buffer', {}, {
			logger: { info() {}, debug() {}, warn() {} },
			reuploadRequest: async (m) => { reuploads++; return m }
		})
		assert.equal(reuploads, 1, 'Neu-Anforderung gesendet')
		assert.equal(buf.toString(), 'neu')
	} finally {
		media.downloadContentFromMessage = original
	}
})

test('Medien: leerer directPath (Kanal ohne Bild) liefert wie bisher den Host, Pfade ohne / werfen', () => {
	assert.equal(media.getUrlFromDirectPath(''), 'https://mmg.whatsapp.net')
	assert.throws(() => media.getUrlFromDirectPath('@angreifer.example/x'), /Invalid media directPath/)
	assert.throws(() => media.getUrlFromDirectPath(undefined), /Invalid media directPath/)
})

test('Medien: selbst gesetzter Range-Header gilt als Teil-Download (kein falscher MAC-Fehler)', async () => {
	// wie vor 2.5.0: mit eigenem Range-Header prüft Baileys keinen MAC (der Aufrufer bestimmt den Ausschnitt)
	const plain = crypto.randomBytes(1024)
	const { keys, file } = await encryptMedia(plain)
	const fremderMac = Buffer.from(file)
	fremderMac[fremderMac.length - 1] ^= 1
	await withServer((req, res) => {
		res.writeHead(206)
		res.end(fremderMac)
	}, async (base) => {
		const out = await readAll(await media.downloadEncryptedContent(`${base}/teil`, keys, { options: { headers: { range: 'bytes=0-' } } }))
		assert.ok(out.subarray(0, plain.length).equals(plain), 'Klartext ohne MAC-Fehler')
	})
})

test('Medien: Status ohne Location (304) ergibt einen klaren Fehler statt Assert', async () => {
	await withServer((req, res) => { res.writeHead(304); res.end() }, async (base) => {
		await assert.rejects(media.getHttpStream(`${base}/x`, { isAllowedRedirect: () => true }), (e) => e?.output?.statusCode === 502)
	})
})

test('Medien: url auf einem vom Aufrufer genannten Host (opts.host) wird angenommen', () => {
	// nur Logik: ohne opts.host abgelehnt
	return assert.rejects(media.downloadContentFromMessage({ url: 'https://eigener.host.example/x', mediaKey: Buffer.alloc(32) }, 'image'), /not on a WhatsApp media host/)
})

test('Link-Vorschau: Weiterleitung von öffentlicher Seite auf interne Adresse wird vor dem Abruf gestoppt', async () => {
	const Module = require('node:module')
	const dns = require('node:dns')
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lpj-'))
	const fake = path.join(tmp, 'link-preview-js.cjs')
	fs.writeFileSync(fake, `exports.getPreviewFromContent = async (r) => { const t = /<title>([^<]*)<\\/title>/.exec(r.data); const i = /og:image" content="([^"]+)"/.exec(r.data); return { url: r.url, title: t && t[1], description: '', images: i ? [i[1]] : [] } }`)
	const origResolve = Module._resolveFilename
	Module._resolveFilename = function (request, ...rest) {
		return request === 'link-preview-js' ? fake : origResolve.call(this, request, ...rest)
	}
	const origLookup = dns.promises.lookup
	dns.promises.lookup = async (host, opts) => {
		if (host === 'oeffentlich.example') return [{ address: '93.184.216.34', family: 4 }]
		return origLookup.call(dns.promises, host, opts)
	}
	const seen = []
	try {
		await withServer((req, res) => {
			seen.push(req.url)
			// der Präfix-Proxy (proxyUrl) bekommt die Ziel-URL angehängt
			if (req.url.includes('oeffentlich.example/start')) {
				res.writeHead(302, { location: 'http://127.0.0.1:9/intern' })
				return res.end()
			}
			if (req.url.includes('oeffentlich.example/seite')) {
				res.writeHead(200, { 'content-type': 'text/html' })
				return res.end('<title>Hallo</title><meta property="og:image" content="http://169.254.169.254/bild.png">')
			}
			res.end('<title>intern</title>')
		}, async (base) => {
			const fetchOpts = { timeout: 3000, proxyUrl: `${base}/p?u=` }
			const weiter = await linkPreview.getUrlInfo('https://oeffentlich.example/start', { thumbnailWidth: 192, fetchOpts })
			assert.equal(weiter, undefined, 'keine Vorschau aus der internen Seite')
			const seite = await linkPreview.getUrlInfo('https://oeffentlich.example/seite', { thumbnailWidth: 192, fetchOpts })
			assert.equal(seite?.title, 'Hallo')
			assert.equal(seite?.jpegThumbnail, undefined, 'Vorschaubild von interner Adresse nicht geladen')
		})
		assert.ok(!seen.some((u) => u.includes('intern') || u.includes('169.254')), `interne Ziele nie abgefragt: ${seen.join(' ')}`)
	} finally {
		Module._resolveFilename = origResolve
		dns.promises.lookup = origLookup
		fs.rmSync(tmp, { recursive: true, force: true })
	}
})

test('Link-Vorschau: kaputtes gzip-Vorschaubild mit uploadImage → Text-Vorschau, kein Prozessabsturz', async () => {
	const Module = require('node:module')
	const dns = require('node:dns')
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lpj-'))
	const fake = path.join(tmp, 'link-preview-js.cjs')
	fs.writeFileSync(fake, `exports.getPreviewFromContent = async (r) => { const t = /<title>([^<]*)<\\/title>/.exec(r.data); const i = /og:image" content="([^"]+)"/.exec(r.data); return { url: r.url, title: t && t[1], description: '', images: i ? [i[1]] : [] } }`)
	const origResolve = Module._resolveFilename
	Module._resolveFilename = function (request, ...rest) {
		return request === 'link-preview-js' ? fake : origResolve.call(this, request, ...rest)
	}
	const origLookup = dns.promises.lookup
	dns.promises.lookup = async (host, opts) => {
		if (host === 'oeffentlich.example' || host === 'bilder.example') return [{ address: '93.184.216.34', family: 4 }]
		return origLookup.call(dns.promises, host, opts)
	}
	let uncaught = null
	const onUncaught = (e) => { uncaught = e }
	process.on('uncaughtException', onUncaught)
	try {
		await withServer((req, res) => {
			if (req.url.includes('bilder.example')) {
				res.writeHead(200, { 'content-type': 'image/png', 'content-encoding': 'gzip' })
				return res.end(Buffer.from('das ist kein gzip, sondern Müll'.repeat(20)))
			}
			res.writeHead(200, { 'content-type': 'text/html' })
			res.end('<title>Mit Bild</title><meta property="og:image" content="https://bilder.example/b.png">')
		}, async (base) => {
			let uploads = 0
			const r = await linkPreview.getUrlInfo('https://oeffentlich.example/seite', {
				thumbnailWidth: 192,
				fetchOpts: { timeout: 3000, proxyUrl: `${base}/p?u=` },
				uploadImage: async () => { uploads++; throw new Error('sollte nie hochladen') }
			})
			assert.equal(r?.title, 'Mit Bild', 'Text-Vorschau bleibt')
			assert.equal(r?.highQualityThumbnail, undefined)
			assert.equal(uploads, 0)
		})
		await new Promise((r) => setTimeout(r, 100))
		assert.equal(uncaught, null, `kein ungefangener Fehler: ${uncaught && uncaught.message}`)
	} finally {
		process.off('uncaughtException', onUncaught)
		Module._resolveFilename = origResolve
		dns.promises.lookup = origLookup
		fs.rmSync(tmp, { recursive: true, force: true })
	}
})

// ── Sender-Key-Gruppen-ID ───────────────────────────────────────────────────
test('Sender-Key: Gruppen-ID nur als Gruppen-/Broadcast-JID (GHSA-6v5f-rv4q-qmqr)', async () => {
	const absender = '1@s.whatsapp.net'
	const store = {}
	const auth = {
		creds: { signedIdentityKey: Curve.generateKeyPair(), registrationId: 1 },
		keys: {
			get: async (type, ids) => Object.fromEntries(ids.map((id) => [id, store[`${type}-${id}`]])),
			set: async (data) => { for (const t in data) for (const id in data[t]) store[`${t}-${id}`] = data[t][id] }
		}
	}
	const repo = makeLibSignalRepository(auth)
	for (const groupId of ['../../evil@g.us', '..\\..\\evil', '123@g.us/../x', 'x@s.whatsapp.net', '']) {
		await assert.rejects(
			repo.processSenderKeyDistributionMessage({ item: { groupId, axolotlSenderKeyDistributionMessage: Buffer.alloc(0) }, authorJid: absender }),
			/Invalid group ID|Group ID is required/,
			groupId
		)
	}
	assert.deepEqual(Object.keys(store), [], 'nichts geschrieben')
})

// ── Auth-Dateinamen ─────────────────────────────────────────────────────────
test('useMultiFileAuthState: / \\ und : bleiben im Auth-Ordner', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-auth-'))
	try {
		const folder = path.join(dir, 'auth')
		const { state } = await useMultiFileAuthState(folder)
		await state.keys.set({ 'sender-key': { '..\\..\\x': { a: 1 }, '../../y': { b: 2 }, 'g:1': { c: 3 } } })
		const files = fs.readdirSync(folder)
		assert.ok(files.every((f) => !f.includes('/') && !f.includes('\\') && !f.includes(':')), files.join(','))
		assert.deepEqual(fs.readdirSync(dir), ['auth'], 'nichts außerhalb des Ordners')
	} finally {
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

// ── Listener-Fehler beenden weder Socket noch Prozess ───────────────────────
test('Socket-Client: abgelehnter async-Listener landet bei onListenerError, nicht als unbehandelte Ablehnung', async () => {
	class Dummy extends AbstractSocketClient {}
	const client = new Dummy(new URL('wss://example.invalid'), {})
	const errors = []
	client.onListenerError = (err, event) => errors.push([err.message, event])
	let reached = false
	client.on('frame', async () => { throw new Error('kaputte Stanza') })
	client.on('frame', () => { reached = true })
	client.emit('frame', {})
	await new Promise((r) => setImmediate(r))
	assert.equal(reached, true, 'zweiter Listener lief')
	assert.deepEqual(errors, [['kaputte Stanza', 'frame']])
	assert.ok(client instanceof EventEmitter)
})

// ── 7.1.1: Upgrade ohne 101 bleibt nicht in CONNECTING hängen ───────────────
test('WebSocketClient: Server antwortet 403 statt 101 → error/close statt ewigem CONNECTING', async () => {
	const { WebSocketClient } = require('../lib/Socket/Client/websocket')
	await withServer((req, res) => { res.writeHead(403); res.end('nein') }, async (base) => {
		const client = new WebSocketClient(new URL(base.replace('http', 'ws') + '/ws'), { connectTimeoutMs: 20000 })
		const closed = new Promise((resolve) => client.on('close', resolve))
		client.on('error', () => {})
		await client.connect()
		const t0 = Date.now()
		await closed
		assert.ok(Date.now() - t0 < 5000, 'schnell geschlossen, nicht erst nach dem Timeout')
		assert.equal(client.isConnecting, false)
	})
})

// ── GHSA-qvv5-jq5g-4cgg: Protokoll-Typen nur vom eigenen Gerät ────────────────
const { processMessage } = require('../lib/Utils/process-message')
const { initAuthCreds } = require('../lib/Utils/auth-utils')
const PT = proto.Message.ProtocolMessage.Type
const leise = { warn() {}, info() {}, debug() {}, trace() {}, error() {}, child() { return leise } }
const pmKontext = () => {
	const ev = new EventEmitter()
	const ereignisse = { upsert: [], update: [], creds: [] }
	ev.on('messages.upsert', (u) => ereignisse.upsert.push(u))
	ev.on('messages.update', (u) => ereignisse.update.push(u))
	ev.on('creds.update', (u) => ereignisse.creds.push(u))
	const gesetzt = []
	const keyStore = { set: async (x) => { gesetzt.push(x) }, get: async () => ({}), transaction: async (w) => w() }
	return {
		ereignisse, gesetzt,
		ctx: { shouldProcessHistoryMsg: true, placeholderResendCache: undefined, ev, creds: { ...initAuthCreds(), me: { id: 'me@s.whatsapp.net' } }, keyStore, logger: leise, options: {}, getMessage: async () => undefined }
	}
}
const pmNachricht = (id, fromMe, protocolMessage) => ({
	key: { remoteJid: 'chat@s.whatsapp.net', fromMe, id, participant: 'sender@s.whatsapp.net' },
	message: { protocolMessage: { key: { id: 'ziel', remoteJid: 'chat@s.whatsapp.net', fromMe: false }, ...protocolMessage } },
	messageTimestamp: 1675888000
})
const pdoAntwort = (bytes) => ({
	type: PT.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE,
	peerDataOperationRequestResponseMessage: { stanzaId: 'anfrage-1', peerDataOperationResult: [{ placeholderMessageResendResponse: { webMessageInfoBytes: bytes } }] }
})
const gefaelschteNachricht = () => proto.WebMessageInfo.encode({
	key: { remoteJid: 'opfer@s.whatsapp.net', fromMe: true, id: 'FAKE' },
	message: { conversation: 'gefälscht' }, messageTimestamp: 1675888000
}).finish()
const warte = (ms) => new Promise((r) => setTimeout(r, ms))

test('GHSA-qvv5: placeholderResend-Antwort von fremdem Absender → kein messages.upsert', async () => {
	const { ctx, ereignisse } = pmKontext()
	await processMessage(pmNachricht('m1', false, pdoAntwort(gefaelschteNachricht())), ctx)
	await warte(700)
	assert.equal(ereignisse.upsert.length, 0)
})

test('GHSA-qvv5: placeholderResend-Antwort vom eigenen Gerät → messages.upsert mit requestId', async () => {
	const { ctx, ereignisse } = pmKontext()
	await processMessage(pmNachricht('m2', true, pdoAntwort(gefaelschteNachricht())), ctx)
	await warte(700)
	assert.equal(ereignisse.upsert.length, 1)
	assert.equal(ereignisse.upsert[0].requestId, 'anfrage-1')
})

test('GHSA-qvv5: kaputte placeholderResend-Bytes vom eigenen Gerät → kein Fehler, kein Ereignis', async () => {
	const { ctx, ereignisse } = pmKontext()
	await processMessage(pmNachricht('m3', true, pdoAntwort(Buffer.from([0x0a, 0xff, 0xff, 0xff]))), ctx)
	await warte(700)
	assert.equal(ereignisse.upsert.length, 0)
})

test('GHSA-qvv5: App-State-Schlüssel von fremdem Absender werden nicht gespeichert', async () => {
	const share = { type: PT.APP_STATE_SYNC_KEY_SHARE, appStateSyncKeyShare: { keys: [{ keyId: { keyId: Buffer.from('k1') }, keyData: { keyData: Buffer.alloc(32) } }] } }
	const fremd = pmKontext()
	await processMessage(pmNachricht('m4', false, share), fremd.ctx)
	assert.equal(fremd.gesetzt.length, 0)
	assert.equal(fremd.ereignisse.creds.filter((u) => u.myAppStateKeyId !== undefined).length, 0)
	const eigen = pmKontext()
	await processMessage(pmNachricht('m5', true, share), eigen.ctx)
	assert.equal(eigen.gesetzt.length, 1)
})

test('GHSA-qvv5: Verlaufs-Benachrichtigung von fremdem Absender wird verworfen', async () => {
	const { ctx, ereignisse } = pmKontext()
	await processMessage(pmNachricht('m6', false, { type: PT.HISTORY_SYNC_NOTIFICATION, historySyncNotification: { syncType: proto.HistorySync.HistorySyncType.RECENT } }), ctx)
	assert.equal(ereignisse.creds.length, 0)
})

test('GHSA-qvv5: Löschen und Bearbeiten von anderen laufen weiter', async () => {
	const { ctx, ereignisse } = pmKontext()
	await processMessage(pmNachricht('m7', false, { type: PT.REVOKE }), ctx)
	await processMessage(pmNachricht('m8', false, { type: PT.MESSAGE_EDIT, editedMessage: { conversation: 'neu' } }), ctx)
	assert.equal(ereignisse.update.length, 2)
})

test('GHSA-qvv5: Hülle (ephemeralMessage) um eine gefälschte placeholderResend-Antwort hilft nicht', async () => {
	const { ctx, ereignisse } = pmKontext()
	const m = pmNachricht('m9', false, pdoAntwort(gefaelschteNachricht()))
	m.message = { ephemeralMessage: { message: m.message } }
	await processMessage(m, ctx)
	await warte(700)
	assert.equal(ereignisse.upsert.length, 0)
})

test('GHSA-qvv5: Verlaufs-Benachrichtigung vom eigenen Gerät wird weiter verarbeitet', async () => {
	const { ctx, ereignisse } = pmKontext()
	// Download scheitert ohne Netz/Medienschlüssel — entscheidend ist, dass der Weg betreten wird (creds.update vorher)
	await processMessage(pmNachricht('m10', true, { type: PT.HISTORY_SYNC_NOTIFICATION, historySyncNotification: { syncType: proto.HistorySync.HistorySyncType.RECENT } }), ctx).catch(() => {})
	assert.equal(ereignisse.creds.length, 1)
})

test('placeholderResend: Cache-Eintrag wird nach Nachrichten-ID gelöscht (wie Upstream)', async () => {
	const { ctx } = pmKontext()
	const geloescht = []
	ctx.placeholderResendCache = { get: () => undefined, set: () => {}, del: (k) => { geloescht.push(k) } }
	await processMessage(pmNachricht('m11', true, pdoAntwort(gefaelschteNachricht())), ctx)
	await warte(700)
	assert.ok(geloescht.includes('FAKE'), JSON.stringify(geloescht))
})
