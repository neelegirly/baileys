'use strict'
/**
 * Regressionstests zu 2.6.0: Schlüssel und Zugangsdaten gehen nicht verloren (Transaktionen, creds.json, Gruppenschlüssel,
 * Nummer und LID desselben Geräts, Nachlieferung, App-State). Alle Konten und Sitzungen sind künstlich.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { lib, proto, start, ergebnis, speicher, aufraeumen, nachAussen, getBinaryNodeChild } = require('./hilfe/wa-attrappe.cjs')
const { makeLibSignalRepository } = require('../lib/Signal/libsignal')
test.after(aufraeumen)

const still = { level: 'silent', child: () => still, trace () {}, debug () {}, info () {}, warn () {}, error () {} }
const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sitzung-'))
test.after(() => fs.rmSync(ordner, { recursive: true, force: true }))
const S = 's.whatsapp.net'
const text = (b) => Buffer.from(b).toString()

// ── (a) Transaktionen ───────────────────────────────────────────────────────
const mitTransaktion = (keys) => lib.addTransactionCapability(keys, still, { maxCommitRetries: 2, delayBetweenTriesMs: 1 })

test('Transaktion: ein gescheiterter Versand verwirft keine Schlüssel, die gleichzeitig eingegangen sind', async () => {
	const platte = speicher()
	const keys = mitTransaktion(platte)
	let weiter
	const pause = new Promise((resolve) => { weiter = resolve })
	const versand = keys.transaction(async () => {
		await keys.set({ 'sender-key-memory': { gruppe: { geraet: true } } })
		await pause
		throw new Error('Versand gescheitert')
	})
	const empfang = keys.transaction(async () => keys.set({ session: { fremd: { stand: 7 } } }))
	await empfang
	await keys.set({ 'sender-key': { ohneTransaktion: { stand: 3 } } })
	weiter()
	await assert.rejects(versand, /Versand gescheitert/)
	assert.deepEqual(platte.daten['session/fremd'], { stand: 7 })
	assert.deepEqual(platte.daten['sender-key/ohneTransaktion'], { stand: 3 })
	assert.equal(platte.daten['sender-key-memory/gruppe'], undefined, 'nicht zugestellte Gruppenschlüssel gelten nicht als zugestellt')
})

test('Transaktion: ein verbrauchter Nachrichtenschlüssel bleibt verbraucht, auch wenn der Versand danach scheitert', async () => {
	const platte = speicher()
	const keys = mitTransaktion(platte)
	await assert.rejects(keys.transaction(async () => {
		await keys.set({ session: { a: { zaehler: 1 } } })
		throw new Error('Netz weg')
	}), /Netz weg/)
	assert.deepEqual(platte.daten['session/a'], { zaehler: 1 })
})

test('Transaktion: endgültig gescheitertes Speichern ist ein Fehler, ein vorübergehendes wird wiederholt', async () => {
	for (const typ of ['session', 'app-state-sync-version']) {
		const platte = speicher()
		let versuche = 0
		let ausfaelle = Infinity
		const keys = mitTransaktion({ get: platte.get, set: async (d) => { if (++versuche <= ausfaelle) throw new Error('Platte voll'); return platte.set(d) } })
		await assert.rejects(keys.transaction(() => keys.set({ [typ]: { a: { n: 1 } } })), /Platte voll/, typ)
		assert.equal(versuche, 2, typ)
		versuche = 0
		ausfaelle = 1
		await keys.transaction(() => keys.set({ [typ]: { a: { n: 2 } } }))
		assert.deepEqual(platte.daten[`${typ}/a`], { n: 2 })
	}
})

test('Transaktion: gleicher Name läuft nacheinander, verschachtelte Aufrufe blockieren sich nicht', async () => {
	const platte = speicher()
	const keys = mitTransaktion(platte)
	const hoch = () => keys.transaction(async () => {
		const { z } = await keys.get('session', ['z'])
		await new Promise((resolve) => setImmediate(resolve))
		await keys.transaction(() => keys.set({ session: { z: { n: (z?.n || 0) + 1 } } }), 'name')
	}, 'name')
	await Promise.all(Array.from({ length: 10 }, hoch))
	assert.equal(platte.daten['session/z'].n, 10)
})

test('Zwischenspeicher: scheitert das Speichern, zeigt er den alten Stand', async () => {
	const platte = speicher()
	let voll = false
	const keys = lib.makeCacheableSignalKeyStore({ get: platte.get, set: async (d) => { if (voll) throw new Error('Platte voll'); return platte.set(d) } }, still)
	await keys.set({ session: { a: { n: 1 } } })
	voll = true
	await assert.rejects(keys.set({ session: { a: { n: 2 } } }), /Platte voll/)
	assert.deepEqual((await keys.get('session', ['a'])).a, { n: 1 })
})

test('Zwischenspeicher: schreiben zwei gleichzeitig denselben Schlüssel, gilt überall der zuletzt begonnene', async () => {
	const platte = speicher()
	const langsam = { get: platte.get, set: async (d) => { if (d.session?.langsam) await new Promise((resolve) => setTimeout(resolve, 20)); if (d.session?.kaputt) throw new Error('Platte voll'); return platte.set(d) } }
	const stand = async (keys) => [(await keys.get('session', ['a'])).a, platte.daten['session/a']]
	const keys = lib.makeCacheableSignalKeyStore(langsam, still)
	await Promise.all([keys.set({ session: { a: { n: 1 }, langsam: { n: 1 } } }), keys.set({ session: { a: { n: 2 } } })])
	assert.deepEqual(await stand(keys), [{ n: 2 }, { n: 2 }])
	// scheitert einer der beiden, gilt der andere
	for (const reihe of [[{ a: { n: 3 }, langsam: { n: 1 }, kaputt: { n: 1 } }, { a: { n: 4 } }], [{ a: { n: 4 }, langsam: { n: 1 } }, { a: { n: 3 }, kaputt: { n: 1 } }]]) {
		const ergebnisse = await Promise.allSettled(reihe.map((session) => keys.set({ session })))
		assert.equal(ergebnisse.filter(({ status }) => status === 'rejected').length, 1)
		assert.deepEqual(await stand(keys), [{ n: 4 }, { n: 4 }])
	}
})

// ── (b) creds.json ──────────────────────────────────────────────────────────
const neuerOrdner = () => fs.mkdtempSync(path.join(ordner, 'k-'))

for (const fassung of ['useMultiFileAuthState', 'useMultiFileAuthStateV2']) {
	test(`${fassung}: unbrauchbare creds.json hält an und wird nie überschrieben`, async () => {
		const gut = JSON.stringify(lib.initAuthCreds(), lib.BufferJSON.replacer)
		for (const [was, inhalt] of [['leer', ''], ['abgeschnitten', gut.slice(0, 300)], ['null', 'null'], ['leeres Objekt', '{}'], ['nur Nullbytes', '\0'.repeat(500)], ['ohne Identität', JSON.stringify({ me: { id: 'x' } })]]) {
			const ziel = neuerOrdner()
			const pfad = path.join(ziel, 'creds.json')
			fs.writeFileSync(pfad, inhalt)
			await assert.rejects(lib[fassung](ziel), (fehler) => {
				assert.equal(fehler.name, 'AuthFileCorruptError', was)
				assert.equal(fehler.path, pfad)
				assert.ok(!fehler.message.includes('"me"'), 'kein Inhalt in der Meldung')
				return true
			}, was)
			assert.equal(fs.readFileSync(pfad, 'utf8'), inhalt, was)
		}
		// unlesbar, unabhängig von den Rechten des Testnutzers: ein Verzeichnis an dieser Stelle (EISDIR)
		const ziel = neuerOrdner()
		fs.mkdirSync(path.join(ziel, 'creds.json'))
		await assert.rejects(lib[fassung](ziel), { name: 'AuthFileCorruptError' })
	})

	test(`${fassung}: ohne creds.json neue Anmeldung, gespeicherte Daten kommen unverändert wieder`, async () => {
		const ziel = path.join(neuerOrdner(), 'neu')
		const { state, saveCreds } = await lib[fassung](ziel)
		assert.equal(state.creds.registered, false)
		await saveCreds()
		await state.keys.set({ session: { '1.0': { a: Buffer.from('x') } } })
		const wieder = await lib[fassung](ziel)
		assert.deepEqual(wieder.state.creds.noiseKey, state.creds.noiseKey)
		assert.deepEqual((await wieder.state.keys.get('session', ['1.0', 'fehlt'])), { '1.0': { a: Buffer.from('x') }, fehlt: null })
		fs.writeFileSync(path.join(ziel, 'session-1.0.json'), '{"a')
		assert.equal((await wieder.state.keys.get('session', ['1.0']))['1.0'], null, 'ein zerstörter einzelner Schlüssel heilt sich wie bisher')
	})
}

// ── (c) Gruppenschlüssel ────────────────────────────────────────────────────
/** Speicher, der wie die Sitzungsdateien alles durch JSON schickt */
const plattenSpeicher = () => {
	const s = speicher()
	const json = (x) => JSON.parse(JSON.stringify(x, lib.BufferJSON.replacer), lib.BufferJSON.reviver)
	return { daten: s.daten, get: async (t, i) => json(await s.get(t, i)), set: async (d) => s.set(json(d)) }
}
const konto = (keys = plattenSpeicher()) => {
	const creds = lib.initAuthCreds()
	return { creds, keys, repo: makeLibSignalRepository({ creds, keys }, still) }
}
const GRUPPE = '120363000000000009@g.us'
const ANNA = `15550100011@${S}`
const gruppe = async () => {
	const a = konto()
	const b = konto()
	const sende = async (t) => a.repo.encryptGroupMessage({ group: GRUPPE, meId: ANNA, data: Buffer.from(t) })
	const lies = async (n) => text(await b.repo.decryptGroupMessage({ group: GRUPPE, authorJid: ANNA, msg: n.ciphertext }))
	const verteile = (n) => b.repo.processSenderKeyDistributionMessage({ authorJid: ANNA, item: { groupId: GRUPPE, axolotlSenderKeyDistributionMessage: n.senderKeyDistributionMessage } })
	return { a, b, sende, lies, verteile }
}

test('Gruppe: verspätete Nachrichten bleiben lesbar, auch nach Speichern und Laden', async () => {
	const { b, sende, lies, verteile } = await gruppe()
	const n = []
	for (let i = 0; i < 6; i++) n.push(await sende(`n${i}`))
	await verteile(n[0])
	assert.equal(await lies(n[5]), 'n5')
	const [stand] = Object.entries(b.keys.daten).find(([name]) => name.startsWith('sender-key/'))[1]
	assert.equal(stand.senderMessageKeys.length, 5)
	assert.ok(stand.senderMessageKeys.every(({ seed }) => Buffer.from(seed).length === 32), 'Schlüssel wirklich gespeichert')
	for (const i of [2, 0, 4, 1, 3]) assert.equal(await lies(n[i]), `n${i}`)
	await assert.rejects(lies(n[2]), 'zweimal geht nicht')
})

test('Gruppe: Versand benutzt jeden Schlüssel, keiner wird übersprungen', async () => {
	const { b, sende, lies, verteile } = await gruppe()
	const SenderKeyMessage = require('../lib/Signal/WASignalGroup/sender_key_message')
	const nummern = []
	for (let i = 0; i < 5; i++) {
		const n = await sende(`n${i}`)
		if (i === 0) await verteile(n)
		nummern.push(new SenderKeyMessage(null, null, null, null, n.ciphertext).getIteration())
		assert.equal(await lies(n), `n${i}`)
	}
	assert.deepEqual(nummern, [0, 1, 2, 3, 4])
	const [stand] = Object.entries(b.keys.daten).find(([name]) => name.startsWith('sender-key/'))[1]
	assert.equal(stand.senderMessageKeys.length, 0, 'beim Empfänger bleibt nichts übrig')
})

test('Gruppe: leere Einträge aus 2.5.1 stören nicht und verschwinden', async () => {
	const { b, sende, lies, verteile } = await gruppe()
	await verteile(await sende('erste'))
	const name = Object.keys(b.keys.daten).find((x) => x.startsWith('sender-key/'))
	b.keys.daten[name][0].senderMessageKeys = [{}, {}, {}]
	assert.equal(await lies(await sende('zweite')), 'zweite')
	assert.ok(b.keys.daten[name][0].senderMessageKeys.every(({ seed }) => seed), 'nur noch echte Schlüssel')
})

test('Gruppe: gleichzeitige erste Nachrichten benutzen denselben Schlüssel, alle sind lesbar', async () => {
	const { a, sende, lies, verteile } = await gruppe()
	const n = await Promise.all(['a', 'b', 'c', 'd'].map(sende))
	assert.equal(Object.values(a.keys.daten).flat().length, 1, 'ein Schlüssel')
	await verteile(n[0])
	const gelesen = []
	for (const x of n) gelesen.push(await lies(x))
	assert.deepEqual(gelesen.sort(), ['a', 'b', 'c', 'd'])
})

// ── (d) Nummer und LID desselben Geräts ─────────────────────────────────────
const PN = `15550100021@${S}`
const LID = '95300000000021@lid'
const ICH = `15550100029@${S}`
const paar = async () => {
	const a = konto()
	const b = konto()
	const vorab = lib.Curve.generateKeyPair()
	await b.keys.set({ 'pre-key': { 5: vorab } })
	await a.repo.injectE2ESession({ jid: PN, session: {
		registrationId: b.creds.registrationId,
		identityKey: lib.generateSignalPubKey(b.creds.signedIdentityKey.public),
		signedPreKey: { keyId: 1, publicKey: lib.generateSignalPubKey(b.creds.signedPreKey.keyPair.public), signature: b.creds.signedPreKey.signature },
		preKey: { keyId: 5, publicKey: lib.generateSignalPubKey(vorab.public) }
	} })
	const hin = async (jid, t) => text(await b.repo.decryptMessage({ jid: ICH, ...await a.repo.encryptMessage({ jid, data: Buffer.from(t) }) }))
	const zurueck = async (jid, t) => text(await a.repo.decryptMessage({ jid, ...await b.repo.encryptMessage({ jid: ICH, data: Buffer.from(t) }) }))
	assert.equal(await hin(PN, 'eins'), 'eins')
	assert.equal(await zurueck(PN, 'antwort'), 'antwort')
	return { a, b, hin, zurueck }
}
const sitzungen = (k) => Object.keys(k.keys.daten).filter((n) => n.startsWith('session/')).sort()

test('Nummer und LID: eine Sitzung für beide Adressen, abwechselnd und in beide Richtungen', async () => {
	const { a, hin, zurueck } = await paar()
	assert.equal(await a.repo.migrateSession(PN, LID), true)
	assert.deepEqual(sitzungen(a), ['session/15550100021.0'], 'keine Kopie')
	for (let i = 0; i < 6; i++) {
		const jid = i % 2 ? PN : LID
		assert.equal(await hin(jid, `h${i}`), `h${i}`)
		assert.equal(await zurueck(i % 3 ? jid : PN, `z${i}`), `z${i}`)
	}
	assert.deepEqual(sitzungen(a), ['session/15550100021.0'])
	assert.deepEqual(await a.repo.findSessions([PN, LID, '95300000000099@lid']), { '15550100021.0': true, '95300000000021.0': true, '95300000000099.0': false })
	assert.deepEqual(await a.repo.validateSession(LID), { exists: true })
})

test('Nummer und LID: eine alte, auseinandergelaufene Kopie wird zusammengeführt, beide Stände bleiben lesbar', async () => {
	const { a, hin, zurueck, b } = await paar()
	await a.repo.lidMapping.storeLIDPNMappings([{ lid: LID, pn: PN }])
	// so hinterließ es migrateSession bis 2.5.1: eine Kopie unter der LID, und nur eine von beiden läuft weiter
	const kopie = structuredClone(a.keys.daten['session/15550100021.0'])
	const spaet = await b.repo.encryptMessage({ jid: ICH, data: Buffer.from('spät') })
	assert.equal(await hin(PN, 'zwei'), 'zwei')
	assert.equal(await zurueck(PN, 'drei'), 'drei')
	a.keys.daten['session/95300000000021.0'] = kopie
	assert.equal(await hin(LID, 'über LID'), 'über LID')
	assert.deepEqual(sitzungen(a), ['session/15550100021.0'], 'wieder ein Datensatz')
	assert.equal(await zurueck(LID, 'zurück'), 'zurück')
	assert.equal(await hin(PN, 'über Nummer'), 'über Nummer')
	assert.equal(text(await a.repo.decryptMessage({ jid: LID, ...spaet })), 'spät', 'verspätete Nachricht von vorher')
})

/**
 * Wie bis 2.5.1: zwei Kopien derselben Sitzung, jede unter ihrer Adresse für sich benutzt. `zusammen` legt beide in den Speicher des
 * Kontos. Mit `zweiUeber` geht die letzte gelesene Nachricht erst nach dem Kopieren hinaus, die andere Kopie weiß dann nichts davon.
 * Die Uhr geht bei jeder Abfrage eine Millisekunde weiter, damit die Reihenfolge der Entschlüsselungen eindeutig ist.
 */
const gabel = async (t, zweiUeber) => {
	const { a, b, hin, zurueck } = await paar()
	if (!zweiUeber) await hin(PN, 'zwei')
	let jetzt = Date.now()
	t.mock.method(Date, 'now', () => ++jetzt)
	const name = (jid) => `session/${jid.split('@')[0]}.0`
	const kopie = Object.fromEntries([PN, LID].map((jid) => {
		const keys = plattenSpeicher()
		keys.daten[name(jid)] = structuredClone(a.keys.daten[name(PN)])
		return [jid, { keys, repo: makeLibSignalRepository({ creds: a.creds, keys }, still) }]
	}))
	const vonB = (inhalt) => b.repo.encryptMessage({ jid: ICH, data: Buffer.from(inhalt) })
	const anB = async (n) => text(await b.repo.decryptMessage({ jid: ICH, ...n }))
	const lies = async (jid, n) => text(await kopie[jid].repo.decryptMessage({ jid, ...n }))
	const sende = (jid, inhalt) => kopie[jid].repo.encryptMessage({ jid, data: Buffer.from(inhalt) })
	// die nächste Nachricht der Gegenstelle trägt einen neuen Schlüssel: Ab hier laufen die Kopien auseinander
	if (zweiUeber) assert.equal(await anB(await sende(zweiUeber, 'zwei')), 'zwei')
	const zusammen = async () => {
		for (const jid of [PN, LID]) a.keys.daten[name(jid)] = kopie[jid].keys.daten[name(jid)]
		await a.repo.lidMapping.storeLIDPNMappings([{ lid: LID, pn: PN }])
	}
	const offene = () => Object.entries(a.keys.daten[name(PN)]._sessions).filter(([, s]) => s.indexInfo.closed === -1)
	const schluessel = (s) => s.currentRatchet.ephemeralKeyPair.pubKey
	const eigener = (jid) => schluessel(Object.values(kopie[jid].keys.daten[name(jid)]._sessions)[0])
	return { a, hin, zurueck, vonB, anB, lies, sende, zusammen, offene, schluessel, eigener }
}

for (const [antwortet, anderer] of [[LID, PN], [PN, LID]]) {
	const wer = antwortet === LID ? 'LID' : 'Nummer'
	test(`Nummer und LID: offen bleibt der Stand, mit dem geantwortet wurde (${wer}), nicht der zuletzt gelesene`, async (t) => {
		const { hin, zurueck, vonB, anB, lies, sende, zusammen, offene } = await gabel(t)
		const [m1, m2] = [await vonB('m1'), await vonB('m2')]
		assert.equal(await lies(antwortet, m1), 'm1')
		assert.equal(await anB(await sende(antwortet, 'r1')), 'r1')
		assert.equal(await lies(anderer, m2), 'm2')
		await zusammen()
		for (const i of [2, 3, 4]) {
			assert.equal(await hin(i % 2 ? PN : LID, `r${i}`), `r${i}`)
			assert.equal(await zurueck(i % 2 ? LID : PN, `m${i}`), `m${i}`)
		}
		assert.equal(offene().length, 1)
	})

	test(`Nummer und LID: ein überholter Stand, der zuletzt noch Verspätetes las, wird nicht der offene (aktuell: ${wer})`, async (t) => {
		const { hin, vonB, anB, lies, sende, zusammen } = await gabel(t)
		const [m1, m2] = [await vonB('m1'), await vonB('m2')]
		assert.equal(await lies(antwortet, m1), 'm1')
		assert.equal(await anB(await sende(antwortet, 'r1')), 'r1')
		assert.equal(await lies(antwortet, await vonB('m3')), 'm3')
		assert.equal(await lies(anderer, m2), 'm2')
		await zusammen()
		assert.equal(await hin(LID, 'r2'), 'r2')
	})

	test(`Nummer und LID: haben beide geantwortet, gilt spätestens nach der nächsten Nachricht der richtige Stand (${wer})`, async (t) => {
		const { a, hin, zurueck, vonB, anB, lies, sende, zusammen, offene, schluessel, eigener } = await gabel(t)
		const [m1, m2, m3] = [await vonB('m1'), await vonB('m2'), await vonB('m3')]
		await lies(antwortet, m1)
		await lies(anderer, m2)
		assert.equal(await anB(await sende(antwortet, 'r1')), 'r1')
		// der andere hat mehr gesendet, aber später: Die Gegenstelle kann es nicht lesen. Das ist den Dateien nicht anzusehen.
		for (const x of ['x1', 'x2']) await assert.rejects(sende(anderer, x).then(anB))
		await zusammen()
		await assert.rejects(hin(LID, 'r2'))
		const [[name, offen]] = offene()
		assert.equal(schluessel(offen), eigener(anderer))
		// eine verspätete Nachricht, die beide lesen können, sagt nichts aus
		assert.equal(text(await a.repo.decryptMessage({ jid: LID, ...m3 })), 'm3')
		assert.equal(schluessel(offene()[0][1]), eigener(anderer))
		assert.equal(await zurueck(PN, 'm4'), 'm4')
		assert.deepEqual(offene().map(([n]) => n), [name], 'genau einer offen, unter dem Namen, unter dem ihn auch libsignal sucht')
		for (const i of [3, 4]) {
			assert.equal(await hin(i % 2 ? PN : LID, `r${i}`), `r${i}`)
			assert.equal(await zurueck(LID, `m${i + 2}`), `m${i + 2}`)
		}
		assert.deepEqual(offene().map(([n]) => n), [name])
	})
}

for (const [sendet, anderer] of [[LID, PN], [PN, LID]]) {
	const wer = sendet === LID ? 'LID' : 'Nummer'
	for (const beide of [false, true]) {
		test(`Nummer und LID: eine Kopie kennt die letzte eigene Nachricht nicht (gesendet über ${wer}, gelesen ${beide ? 'über beide' : 'nur über die andere'})`, async (t) => {
			const { hin, zurueck, vonB, anB, lies, sende, zusammen } = await gabel(t, sendet)
			const [m1, m2] = [await vonB('m1'), await vonB('m2')]
			assert.equal(await lies(anderer, m1), 'm1')
			await assert.rejects(sende(anderer, 'x').then(anB), 'so ging es bis 2.5.1 hinaus: falsche Anzahl davor')
			if (beide) assert.equal(await lies(sendet, m2), 'm2')
			await zusammen()
			for (const i of [2, 3]) {
				assert.equal(await hin(i % 2 ? PN : LID, `r${i}`), `r${i}`)
				assert.equal(await zurueck(i % 2 ? LID : PN, `m${i + 1}`), `m${i + 1}`)
			}
		})
	}
}

test('Nummer und LID: gleichzeitiger Versand an beide Adressen benutzt keinen Schlüssel zweimal', async () => {
	const { a, b } = await paar()
	await a.repo.migrateSession(PN, LID)
	const alle = await Promise.all(Array.from({ length: 10 }, (_, i) => a.repo.encryptMessage({ jid: i % 2 ? PN : LID, data: Buffer.from(`g${i}`) })))
	const gelesen = []
	for (const n of alle) gelesen.push(text(await b.repo.decryptMessage({ jid: ICH, ...n })))
	assert.deepEqual(gelesen.sort(), Array.from({ length: 10 }, (_, i) => `g${i}`))
})

test('Nummer und LID: widersprüchliche Zuordnung verbindet keine fremden Sitzungen', async () => {
	const { a } = await paar()
	await a.keys.set({ 'pn-mapping': { [PN]: { pn: PN, lid: LID } }, 'lid-mapping': { [LID]: { lid: LID, pn: `15550100088@${S}` } } })
	assert.deepEqual(await a.repo.findSessions([LID]), { '95300000000021.0': false })
	await assert.rejects(a.repo.encryptMessage({ jid: LID, data: Buffer.from('x') }))
})

test('Zweitgerät: seine alte Sitzung unter Gerät 0 wird gefunden, mit einer einzigen Abfrage', async () => {
	const { a, b, hin, zurueck } = await paar()
	assert.equal(await hin(PN, 'zwei'), 'zwei')
	await a.repo.lidMapping.storeLIDPNMappings([{ lid: LID, pn: PN }])
	const nachricht = await b.repo.encryptMessage({ jid: ICH, data: Buffer.from('vom Zweitgerät') })
	const abfragen = []
	const { get } = a.keys
	a.keys.get = (typ, ids) => { if (typ === 'session') abfragen.push([...ids].sort()); return get(typ, ids) }
	assert.equal(text(await a.repo.decryptMessage({ jid: `15550100021:5@${S}`, ...nachricht })), 'vom Zweitgerät')
	assert.deepEqual(abfragen.filter((ids) => ids.length > 1), [['15550100021.0', '15550100021.5', '95300000000021.0', '95300000000021.5']])
	assert.equal(await zurueck(PN, 'weiter'), 'weiter')
})

// ── (e) Nachlieferung ───────────────────────────────────────────────────────
test('Nachlieferung: ein werfender Verarbeiter hält die übrigen Nachrichten nicht auf', async () => {
	const quelle = fs.readFileSync(path.join(__dirname, '..', 'lib', 'Socket', 'messages-recv.js'), 'utf8')
	const von = quelle.indexOf('const makeOfflineNodeProcessor = () => {')
	const bis = quelle.indexOf('const offlineNodeProcessor', von)
	assert.ok(von > 0 && bis > von)
	const gesehen = []
	const gemeldet = []
	const handleMessage = async (n) => { if (n === 3) throw new Error('kaputt'); gesehen.push(n) }
	// eslint-disable-next-line no-new-func
	const verarbeiter = new Function('handleMessage', 'handleCall', 'handleReceipt', 'handleNotification', 'ws', 'onUnexpectedError', quelle.slice(von, bis) + '\nreturn makeOfflineNodeProcessor()')(
		handleMessage, handleMessage, handleMessage, handleMessage, { isOpen: true }, (e) => gemeldet.push(e.message))
	for (let i = 1; i <= 30; i++) verarbeiter.enqueue('message', i)
	await new Promise((resolve) => setTimeout(resolve, 50))
	verarbeiter.enqueue('message', 31)
	await new Promise((resolve) => setTimeout(resolve, 20))
	assert.deepEqual(gesehen, Array.from({ length: 31 }, (_, i) => i + 1).filter((n) => n !== 3))
	assert.deepEqual(gemeldet, ['kaputt'])
})

// ── (f) App-State ───────────────────────────────────────────────────────────
const chat = require('../lib/Utils/chat-utils')
const { SET, REMOVE } = proto.SyncdMutation.SyncdOperation
const APP_KEY = Buffer.from('schluessel').toString('base64')
const appSchluessel = { keyData: Buffer.alloc(32, 7) }
const holeSchluessel = async (id) => id === APP_KEY ? appSchluessel : null
const SAMMLUNG = 'critical_unblock_low'
const aenderung = (nummer, operation, fullName) => ({ type: SAMMLUNG, index: ['contact', `${nummer}@${S}`], syncAction: { contactAction: operation === REMOVE ? {} : { fullName } }, apiVersion: 2, operation })
const patchReihe = async (liste) => {
	let stand = chat.newLTHashState()
	const patches = []
	for (const a of liste) {
		const r = await chat.encodeSyncdPatch(aenderung(...a), APP_KEY, stand, holeSchluessel)
		stand = r.state
		patches.push(proto.SyncdPatch.encode({ ...r.patch, version: { version: stand.version } }).finish())
	}
	return { stand, patches, lesbar: () => patches.map((p) => proto.SyncdPatch.decode(p)) }
}

test('App-State: nach dem Entfernen passt die Prüfsumme zur Liste, und derselbe Eintrag kann wiederkommen', async () => {
	const { stand, lesbar } = await patchReihe([['1', SET, 'A'], ['2', SET, 'B'], ['1', REMOVE], ['1', SET, 'C'], ['2', REMOVE]])
	assert.equal(Object.keys(stand.indexValueMap).length, 1)
	assert.equal(await chat.isConsistentLTHashState(stand), true)
	const gelesen = await chat.decodePatches(SAMMLUNG, lesbar(), chat.newLTHashState(), holeSchluessel, {}, undefined, still)
	assert.equal(gelesen.state.version, 5)
	assert.ok(Buffer.from(gelesen.state.hash).equals(Buffer.from(stand.hash)), 'Gegenseite kommt auf denselben Stand')
	stand.indexValueMap.geist = { valueMac: Buffer.alloc(32, 1) } // so sah der Stand bis 2.5.1 aus
	assert.equal(await chat.isConsistentLTHashState(stand), false)
})

test('App-State: passt ein Patch nicht, ist das ein Fehler und kein neuer Stand', async () => {
	const { lesbar } = await patchReihe([['1', SET, 'A'], ['2', SET, 'B'], ['3', SET, 'C']])
	const luecke = lesbar()
	luecke.splice(1, 1)
	await assert.rejects(chat.decodePatches(SAMMLUNG, luecke, chat.newLTHashState(), holeSchluessel, {}, undefined, still), (e) => {
		assert.equal(e.data.isAppStateMismatch, true)
		assert.ok(Object.keys(e.data.mutationMap).length, 'bereits gelesene Änderungen gehen mit')
		return true
	})
	const kaputt = lesbar()
	kaputt[1].mutations[0].record.value.blob = Buffer.alloc(80)
	await assert.rejects(chat.decodePatches(SAMMLUNG, kaputt, chat.newLTHashState(), holeSchluessel, {}, undefined, still), (e) => e.data.isAppStateMismatch)
})

test('App-State im Socket: ein kaputter Patch wird nicht gespeichert, der Gesamtstand heilt ihn', async () => {
	const { patches } = await patchReihe([['1', SET, 'A'], ['2', SET, 'B']])
	const kaputt = proto.SyncdPatch.decode(patches[1])
	kaputt.mutations[0].record.value.blob = Buffer.alloc(80)
	const anfragen = []
	const t = await start({
		vorbelegt: { 'app-state-sync-key': { [APP_KEY]: appSchluessel } },
		config: { appStateMacVerification: { patch: true, snapshot: true } },
		antworte: (node) => {
			const sync = node.attrs.xmlns === 'w:sync:app:state' && getBinaryNodeChild(node, 'sync')
			if (!sync) return undefined
			const { attrs } = sync.content[0]
			anfragen.push(attrs)
			const inhalt = attrs.return_snapshot === 'true' && anfragen.length > 1 ? patches : [patches[0], proto.SyncdPatch.encode(kaputt).finish()]
			return ergebnis(node, [{ tag: 'sync', attrs: {}, content: [{ tag: 'collection', attrs: { name: SAMMLUNG, version: attrs.version }, content: [{ tag: 'patches', attrs: {}, content: inhalt.map((p) => ({ tag: 'patch', attrs: {}, content: p })) }] }] }])
		}
	})
	const kontakte = []
	t.sock.ev.on('contacts.upsert', (c) => kontakte.push(...c))
	await t.sock.resyncAppState([SAMMLUNG], false)
	assert.equal(anfragen.length, 2)
	const stand = t.keys.daten[`app-state-sync-version/${SAMMLUNG}`]
	assert.equal(stand.version, 2)
	assert.equal(await chat.isConsistentLTHashState(stand), true)
	assert.deepEqual(kontakte.map((k) => k.name).sort(), ['A', 'B'])
	await t.stop()
})

test('App-State im Socket: bleibt der Patch kaputt, wird aufgegeben, aber kein falscher Stand gespeichert', async () => {
	const { patches } = await patchReihe([['1', SET, 'A'], ['2', SET, 'B']])
	const kaputt = proto.SyncdPatch.decode(patches[1])
	kaputt.mutations[0].record.value.blob = Buffer.alloc(80)
	const t = await start({
		vorbelegt: { 'app-state-sync-key': { [APP_KEY]: appSchluessel } },
		config: { appStateMacVerification: { patch: true, snapshot: true } },
		antworte: (node) => node.attrs.xmlns === 'w:sync:app:state' ? ergebnis(node, [{ tag: 'sync', attrs: {}, content: [{ tag: 'collection', attrs: { name: SAMMLUNG }, content: [{ tag: 'patches', attrs: {}, content: [patches[0], proto.SyncdPatch.encode(kaputt).finish()].map((p) => ({ tag: 'patch', attrs: {}, content: p })) }] }] }]) : undefined
	})
	const kontakte = []
	t.sock.ev.on('contacts.upsert', (c) => kontakte.push(...c))
	await t.sock.resyncAppState([SAMMLUNG], false)
	assert.equal(t.keys.daten[`app-state-sync-version/${SAMMLUNG}`], undefined)
	assert.deepEqual(kontakte.map((k) => k.name), ['A'], 'lesbare Änderungen kommen trotzdem an')
	await t.stop()
})

test('App-State im Socket: ein Geisterstand aus 2.5.1 wird vor der ersten eigenen Änderung neu geholt', async () => {
	const { stand, patches } = await patchReihe([['1', SET, 'A'], ['2', SET, 'B'], ['1', REMOVE]])
	const alt = structuredClone(stand)
	alt.indexValueMap.geist = { valueMac: Buffer.alloc(32, 1) }
	let gesendet
	const t = await start({
		vorbelegt: { 'app-state-sync-key': { [APP_KEY]: appSchluessel }, 'app-state-sync-version': { [SAMMLUNG]: alt } },
		antworte: (node) => {
			const sync = node.attrs.xmlns === 'w:sync:app:state' && getBinaryNodeChild(node, 'sync')
			if (!sync) return undefined
			const [sammlung] = sync.content
			const eigene = getBinaryNodeChild(sammlung, 'patch')
			if (eigene) { gesendet = proto.SyncdPatch.decode(eigene.content); return ergebnis(node) }
			const inhalt = sammlung.attrs.version === '0' ? patches : []
			return ergebnis(node, [{ tag: 'sync', attrs: {}, content: [{ tag: 'collection', attrs: { name: SAMMLUNG }, content: [{ tag: 'patches', attrs: {}, content: inhalt.map((p) => ({ tag: 'patch', attrs: {}, content: p })) }] }] }])
		}
	})
	t.creds.myAppStateKeyId = APP_KEY
	await t.sock.appPatch(aenderung('3', SET, 'D'))
	const neu = t.keys.daten[`app-state-sync-version/${SAMMLUNG}`]
	assert.equal(neu.version, 4)
	assert.equal(await chat.isConsistentLTHashState(neu), true)
	const pruefe = await chat.decodePatches(SAMMLUNG, [{ ...gesendet, version: { version: 4 } }], stand, holeSchluessel, {}, undefined, still)
	assert.equal(pruefe.state.version, 4, 'andere Geräte nehmen die Änderung an')
	await t.stop()
})

test('keine Verbindung nach aussen in diesen Tests', () => {
	assert.deepEqual(nachAussen, [])
})
