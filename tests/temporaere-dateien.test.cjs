'use strict'
/**
 * Versand aus einer Datei: Die Datei des Aufrufers bleibt liegen, die eigenen temporären Dateien verschwinden, und der
 * Upload bekommt den ganzen Inhalt. Bis 2.5.1 löschte der Versand an einen Kanal die Datei des Aufrufers.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')
const { pathToFileURL } = require('node:url')
const lib = require('../lib')
const media = require('../lib/Utils/messages-media')

const start = process.cwd()
const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-dateien-'))
process.chdir(ordner) // der Versand legt seine temporären Dateien unter ./tmp ab
test.after(() => { process.chdir(start); fs.rmSync(ordner, { recursive: true, force: true }) })

const KANAL = '120363000000000001@newsletter'
const CHAT = '15550100001@s.whatsapp.net'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const wav = () => {
	const daten = Buffer.alloc(16000)
	const kopf = Buffer.alloc(44)
	kopf.write('RIFF', 0); kopf.writeUInt32LE(36 + daten.length, 4); kopf.write('WAVEfmt ', 8); kopf.writeUInt32LE(16, 16)
	kopf.writeUInt16LE(1, 20); kopf.writeUInt16LE(1, 22); kopf.writeUInt32LE(8000, 24); kopf.writeUInt32LE(16000, 28)
	kopf.writeUInt16LE(2, 32); kopf.writeUInt16LE(16, 34); kopf.write('data', 36); kopf.writeUInt32LE(daten.length, 40)
	return Buffer.concat([kopf, daten])
}
const INHALT = { image: PNG, video: crypto.randomBytes(3_000_000), audio: wav(), document: crypto.randomBytes(200_000) }
const TYP = { image: 'image/png', video: 'video/mp4', audio: 'audio/wav', document: 'application/octet-stream' }
const liegenGeblieben = () => fs.existsSync('tmp') ? fs.readdirSync('tmp') : []
const still = { level: 'silent', child: () => still, trace () {}, debug () {}, info () {}, warn () {}, error () {} }

let nummer = 0
/** legt eine Datei an und liefert die Schreibweisen, mit denen ein Aufrufer sie nennen kann */
const datei = (inhalt) => {
	const name = `eigene datei ${++nummer}.bin`
	const voll = path.join(ordner, name)
	fs.writeFileSync(voll, inhalt)
	const verweis = path.join(ordner, `verweis-${nummer}`)
	fs.symlinkSync(voll, verweis)
	return { voll, verweis, arten: { Pfad: voll, 'relativer Pfad': name, 'file-Adresse': pathToFileURL(voll).href, 'URL-Objekt': pathToFileURL(voll), Symlink: verweis } }
}
const sende = (jid, art, url, upload) => lib.generateWAMessage(jid, { [art]: { url }, mimetype: TYP[art] }, { userJid: CHAT, logger: still, upload })

for (const [ziel, jid] of [['Kanal', KANAL], ['Chat', CHAT]]) {
	for (const art of Object.keys(INHALT)) {
		test(`${ziel}, ${art}: eigene Datei bleibt, Upload vollständig, keine Reste`, async () => {
			const { voll, verweis, arten } = datei(INHALT[art])
			for (const [schreibweise, url] of Object.entries(arten)) {
				let hochgeladen
				await sende(jid, art, url, async (pfad) => {
					hochgeladen = fs.readFileSync(pfad)
					assert.notEqual(fs.realpathSync(pfad), voll, 'hochgeladen wird eine eigene Kopie')
					return { mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x', handle: jid === KANAL ? 'h' : undefined }
				})
				if (jid === KANAL) assert.ok(hochgeladen.equals(INHALT[art]), `${schreibweise}: ganzer Inhalt`)
				else assert.equal(hochgeladen.length, Math.floor(INHALT[art].length / 16) * 16 + 16 + 10, `${schreibweise}: ganz verschlüsselt`)
				assert.ok(fs.readFileSync(voll).equals(INHALT[art]), `${schreibweise}: Datei unverändert`)
				assert.ok(fs.lstatSync(verweis).isSymbolicLink(), `${schreibweise}: Symlink bleibt`)
				assert.deepEqual(liegenGeblieben(), [], schreibweise)
			}
		})

		test(`${ziel}, ${art}: scheitert der Upload, bleibt die eigene Datei auch`, async () => {
			const { voll, verweis, arten } = datei(INHALT[art])
			for (const [schreibweise, url] of Object.entries(arten)) {
				await assert.rejects(sende(jid, art, url, async () => { throw new Error('Upload gescheitert') }), /Upload gescheitert/)
				assert.ok(fs.readFileSync(voll).equals(INHALT[art]), schreibweise)
				assert.ok(fs.lstatSync(verweis).isSymbolicLink(), schreibweise)
				assert.deepEqual(liegenGeblieben(), [], schreibweise)
			}
		})
	}
}

for (const name of ['prepareStream', 'encryptedStream']) {
	test(`${name}: ist die Datei nicht lesbar, kommt der Lesefehler, und es bleibt nichts liegen`, async () => {
		await assert.rejects(media[name]({ url: path.join(ordner, 'gibt-es-nicht') }, 'image', { logger: still, saveOriginalFileIfRequired: true }), { code: 'ENOENT' })
		assert.deepEqual(liegenGeblieben(), [])
		// der Fehler kommt als Ablehnung und nie als unbehandeltes Ereignis, auch wenn viele zugleich warten
		const viele = await Promise.allSettled(Array.from({ length: 50 }, () => media[name]({ url: path.join(ordner, 'gibt-es-nicht') }, 'image', { logger: still })))
		assert.ok(viele.every(({ reason }) => reason?.code === 'ENOENT'))
		assert.deepEqual(liegenGeblieben(), [])
	})

	test(`${name}: kommt zurück, wenn die Dateien vollständig geschrieben sind`, async () => {
		const inhalt = crypto.randomBytes(5_000_000)
		for (let i = 0; i < 5; i++) {
			const r = await media[name](inhalt, 'video', { saveOriginalFileIfRequired: true })
			assert.equal(fs.statSync(r.originalFilePath).size, inhalt.length)
			assert.ok(fs.statSync(r.encFilePath).size >= inhalt.length)
			assert.deepEqual(r.tmpFiles.sort(), [r.encFilePath, r.originalFilePath].sort())
			await media.removeTmpFiles(r.tmpFiles)
		}
		assert.deepEqual(liegenGeblieben(), [])
	})
}

// `tmp` als Datei scheitert beim Anlegen auch für root (ENOTDIR); ohne Schreibrecht und ohne freie Inodes ist der Ablauf derselbe
for (const [ziel, jid] of [['Kanal', KANAL], ['Chat', CHAT]]) {
	test(`${ziel}: lässt sich die temporäre Datei nicht anlegen, wird der Versand abgelehnt statt zu hängen`, async () => {
		fs.rmSync('tmp', { recursive: true, force: true })
		fs.writeFileSync('tmp', '')
		const offen = () => fs.existsSync('/proc/self/fd') ? fs.readdirSync('/proc/self/fd').map((n) => { try { return fs.readlinkSync(`/proc/self/fd/${n}`) } catch { return '' } }).filter((p) => p.startsWith(`${ordner}/eigene`)) : []
		try {
			for (const art of Object.keys(INHALT)) {
				const { voll } = datei(INHALT[art])
				for (const [quelle, inhalt] of [['Pfad', { url: voll }], ['Buffer', INHALT[art]], ['Strom', { stream: Readable.from([INHALT[art].subarray(0, 50), INHALT[art].subarray(50)]) }]]) {
					const versand = lib.generateWAMessage(jid, { [art]: inhalt, mimetype: TYP[art] }, { userJid: CHAT, logger: still, upload: async () => assert.fail('nichts hochladen') })
					let uhr
					const frist = new Promise((resolve) => { uhr = setTimeout(resolve, 3000, 'hängt') })
					assert.equal(await Promise.race([versand.then(() => 'gesendet', (fehler) => fehler.code), frist]), 'ENOTDIR', `${art} aus ${quelle}`)
					clearTimeout(uhr)
				}
				assert.ok(fs.readFileSync(voll).equals(INHALT[art]), `${art}: eigene Datei unverändert`)
			}
			for (let i = 0; i < 100 && offen().length; i++) await new Promise((resolve) => setTimeout(resolve, 10))
			assert.deepEqual(offen(), [], 'keine Quelldatei bleibt offen')
		}
		finally {
			fs.rmSync('tmp')
		}
	})
}
