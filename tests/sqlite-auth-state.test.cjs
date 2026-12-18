'use strict'
/**
 * 2.8.0: useSqliteAuthState (node:sqlite, ohne neue Abhängigkeit), migrateAuthState mit der Typliste dieses Pakets (inklusive pn-mapping),
 * list/listIds für useMultiFileAuthState und das Durchreichen durch Zwischenspeicher und Transaktionen. Bisherige Exporte unverändert.
 * Künstliche Sitzungen in Temp-Ordnern, die danach gelöscht werden. Zugangsdaten und Schlüssel werden nie ausgegeben:
 * Vergleiche nur als ja/nein (assert.ok), nie als deepEqual auf Schlüsselmaterial.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const { lib, aufraeumen } = require('./hilfe/wa-attrappe.cjs')
const { fuelle, abbild, PEER, GRUPPE, S } = require('./hilfe/kuenstliche-sitzung.cjs')

test.after(aufraeumen)
const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sqlite-'))
test.after(() => fs.rmSync(wurzel, { recursive: true, force: true }))
let n = 0
const neu = (name) => path.join(wurzel, `${++n}-${name}`)
const still = { level: 'silent', child: () => still, trace () {}, debug () {}, info () {}, warn () {}, error () {} }
const gleich = (a, b) => Buffer.from(JSON.stringify(a, lib.BufferJSON.replacer)).equals(Buffer.from(JSON.stringify(b, lib.BufferJSON.replacer)))
const sammle = async (iter) => { const out = []; for await (const x of iter) out.push(x); return out }
/** node:sqlite fehlt (Node 20): diese Tests entfallen, dafür läuft der echte Fehlerfall */
const OHNE_SQLITE = (() => { try { require('node:sqlite'); return false } catch { return 'kein node:sqlite in ' + process.version } })()
const geheim = (creds) => [creds.noiseKey.private, creds.signedIdentityKey.private, creds.signedPreKey.keyPair.private].map((b) => Buffer.from(b).toString('base64'))

// ── Kompatibilität ──────────────────────────────────────────────────────────
test('Bisherige Exporte unverändert vorhanden; node:sqlite wird erst beim Aufruf geladen', () => {
	for (const name of ['useMultiFileAuthState', 'useMultiFileAuthStateV2', 'useSingleFileAuthState', 'useMongoFileAuthState', 'makeCacheableSignalKeyStore', 'addTransactionCapability', 'initAuthCreds', 'AuthFileCorruptError', 'BufferJSON', 'makeInMemoryStore', 'makeWASocket']) {
		assert.ok(name in lib, `${name} fehlt`)
	}
	for (const name of ['useSqliteAuthState', 'migrateAuthState', 'AUTH_STATE_KEY_TYPES', 'AuthStoreLockedError']) assert.equal(typeof lib[name] === 'function' || Array.isArray(lib[name]), true, name)
	assert.deepEqual([...lib.AUTH_STATE_KEY_TYPES], ['pre-key', 'session', 'sender-key', 'sender-key-memory', 'app-state-sync-key', 'app-state-sync-version', 'lid-mapping', 'pn-mapping', 'device-list', 'tctoken'])
	// ein frischer Prozess, der nur das Paket lädt, lädt node:sqlite nicht (keine ExperimentalWarning für Nutzer ohne SQLite)
	const r = spawnSync(process.execPath, ['-e', "require('./'); process.stdout.write(String(process.moduleLoadList.some((m) => m.includes('sqlite'))))"], { cwd: path.join(__dirname, '..'), encoding: 'utf8' })
	assert.equal(r.stdout, 'false')
	assert.ok(!/ExperimentalWarning/.test(r.stderr))
})

test('useMultiFileAuthState: list/listIds mit zurückübersetzten Kennungen, sender-key ohne sender-key-memory, .tmp übersprungen', async () => {
	const dir = neu('ordner')
	const { state, saveCreds } = await lib.useMultiFileAuthState(dir)
	const { keyId } = await fuelle(state)
	await saveCreds()
	fs.writeFileSync(path.join(dir, 'session-halb.json.123.456.tmp'), '{')
	const senderKeys = await sammle(state.keys.listIds('sender-key'))
	assert.equal(senderKeys.length, 1)
	assert.ok(senderKeys[0].startsWith(`${GRUPPE}::`), 'Kennung mit :: zurückübersetzt')
	assert.deepEqual(await sammle(state.keys.listIds('sender-key-memory')), [GRUPPE])
	assert.deepEqual(await sammle(state.keys.listIds('app-state-sync-key')), [keyId], 'Kennung mit / zurückübersetzt')
	const [[, appKey]] = await sammle(state.keys.list('app-state-sync-key'))
	assert.ok(appKey instanceof lib.proto.Message.AppStateSyncKeyData, 'wieder als WAProto aufgebaut')
	assert.equal((await sammle(state.keys.listIds('session'))).length, 3)
	assert.deepEqual((await sammle(state.keys.listIds('pn-mapping'))).sort(), [`15550100001@${S}`, `15550100009@${S}`])
	// get mit zurückübersetzter Kennung findet denselben Eintrag
	const [id] = senderKeys
	assert.ok((await state.keys.get('sender-key', [id]))[id])
	// Zwischenspeicher und Transaktion reichen list/listIds durch, nur wenn vorhanden
	const cache = lib.makeCacheableSignalKeyStore(state.keys, still)
	const tx = lib.addTransactionCapability(cache, still, { maxCommitRetries: 1, delayBetweenTriesMs: 1 })
	assert.deepEqual(await sammle(tx.listIds('device-list')), [PEER.pn, '15550100009'].sort())
	assert.deepEqual(await tx.listStoredTypes(), [...lib.AUTH_STATE_KEY_TYPES].sort())
	const ohne = lib.addTransactionCapability({ get: async () => ({}), set: async () => {} }, still, { maxCommitRetries: 1, delayBetweenTriesMs: 1 })
	assert.equal(ohne.list, undefined)
	assert.equal(lib.makeCacheableSignalKeyStore({ get: async () => ({}), set: async () => {} }).listIds, undefined)
})

// ── SQLite ──────────────────────────────────────────────────────────────────
test('SQLite: speichern, schließen, wieder öffnen; WAL, Rechte 0600 für Datei, -wal und -shm; set() ist eine Transaktion', { skip: OHNE_SQLITE }, async () => {
	const db = neu('sitzung.db')
	const a = await lib.useSqliteAuthState({ dbPath: db })
	await fuelle(a.state)
	await a.saveCreds()
	for (const f of [db, `${db}-wal`, `${db}-shm`]) {
		assert.equal(fs.statSync(f).mode & 0o777, 0o600, `${path.basename(f)} 0600`)
	}
	// ein set() mit einem nicht speicherbaren Wert nimmt den ganzen Aufruf zurück
	const kreis = {}; kreis.selbst = kreis
	await assert.rejects(a.state.keys.set({ 'device-list': { neu1: ['1'] }, session: { kaputt: kreis } }))
	assert.deepEqual(await a.state.keys.get('device-list', ['neu1']), {}, 'nichts halb gespeichert')
	const vorher = { creds: a.state.creds, sessions: await sammle(a.state.keys.list('session')) }
	a.close()
	const b = await lib.useSqliteAuthState(db)
	assert.ok(gleich(b.state.creds, vorher.creds), 'Zugangsdaten gleich')
	assert.ok(gleich(await sammle(b.state.keys.list('session')), vorher.sessions), 'Sitzungen gleich')
	const [[, appKey]] = await sammle(b.state.keys.list('app-state-sync-key'))
	assert.ok(appKey instanceof lib.proto.Message.AppStateSyncKeyData)
	// Löschen mit null
	await b.state.keys.set({ 'device-list': { [PEER.pn]: null } })
	assert.deepEqual(await b.state.keys.get('device-list', [PEER.pn]), {})
	b.close()
	b.close() // zweimal schließen schadet nicht
})

test('SQLite: kaputte oder unbrauchbare creds-Zeile → AuthFileCorruptError ohne Inhalt in der Meldung, Datei bleibt unverändert', { skip: OHNE_SQLITE }, async () => {
	const { DatabaseSync } = require('node:sqlite')
	for (const [art, wert] of [['kein JSON', '{"noiseKey": geheim-123'], ['unbrauchbar', JSON.stringify({ geheimFeld: 'geheim-123' })]]) {
		const db = neu('kaputt.db')
		const a = await lib.useSqliteAuthState(db)
		await a.saveCreds()
		a.close()
		const roh = new DatabaseSync(db)
		roh.prepare('UPDATE creds SET value = ? WHERE key = ?').run(wert, '__creds__')
		roh.close()
		await assert.rejects(lib.useSqliteAuthState(db), (e) => {
			assert.ok(e instanceof lib.AuthFileCorruptError, art)
			assert.ok(!String(e.message).includes('geheim-123') && !String(e.cause?.message).includes('geheim-123'), 'kein Inhalt in der Meldung')
			return true
		})
		const nachher = new DatabaseSync(db)
		assert.equal(nachher.prepare('SELECT value FROM creds WHERE key = ?').get('__creds__').value, wert, `${art}: nicht überschrieben`)
		nachher.close()
	}
})

test('SQLite: ohne node:sqlite (wie unter Node 20) ein klarer Fehler', async () => {
	const alt = lib.sqliteLoader.load
	lib.sqliteLoader.load = () => { throw Object.assign(new Error("No such built-in module: node:sqlite"), { code: 'ERR_UNKNOWN_BUILTIN_MODULE' }) }
	try {
		await assert.rejects(lib.useSqliteAuthState({ dbPath: neu('nie.db') }), (e) => e.code === 'SQLITE_UNAVAILABLE' && /Node 22\.13/.test(e.message) && /useMultiFileAuthState/.test(e.message))
	} finally {
		lib.sqliteLoader.load = alt
	}
	await assert.rejects(lib.useSqliteAuthState({}), /dbPath is required/)
})

test('SQLite: unter Node ohne node:sqlite (echt) ein klarer Fehler', { skip: !OHNE_SQLITE && 'node:sqlite vorhanden' }, async () => {
	await assert.rejects(lib.useSqliteAuthState({ dbPath: neu('nie-echt.db') }), (e) => e.code === 'SQLITE_UNAVAILABLE' && /Node 22\.13/.test(e.message))
})

test('SQLite-Besitzerschloss: ein zweiter lebender Prozess wird abgelehnt; nach close() oder bei totem Besitzer geht es', { skip: OHNE_SQLITE }, async () => {
	const db = neu('schloss.db')
	const zweiter = () => spawnSync(process.execPath, ['-e', `require('./').useSqliteAuthState({ dbPath: ${JSON.stringify(db)}, lock: true }).then((s) => { s.close(); process.stdout.write('frei') }, (e) => process.stdout.write(e.code || e.message))`], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }).stdout
	const a = await lib.useSqliteAuthState({ dbPath: db, lock: true })
	assert.equal(zweiter(), 'AUTH_STORE_LOCKED')
	await assert.rejects(lib.useSqliteAuthState({ dbPath: db, lock: true }), (e) => e instanceof lib.AuthStoreLockedError && e.owner.pid === process.pid)
	// ohne lock bleibt das Öffnen wie bisher möglich (z. B. für Sicherungen)
	const lesend = await lib.useSqliteAuthState({ dbPath: db })
	lesend.close()
	a.close()
	assert.equal(zweiter(), 'frei')
	// toter Besitzer mit frischem Herzschlag (abgestürzter Prozess): wird übernommen
	const tot = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout
	const { DatabaseSync } = require('node:sqlite')
	const roh = new DatabaseSync(db)
	roh.prepare('INSERT INTO onimai_owner (slot, token, pid, host, heartbeat) VALUES (1, ?, ?, ?, ?) ON CONFLICT(slot) DO UPDATE SET token = excluded.token, pid = excluded.pid, host = excluded.host, heartbeat = excluded.heartbeat').run('alt', Number(tot), os.hostname(), Date.now())
	roh.close()
	const c = await lib.useSqliteAuthState({ dbPath: db, lock: true })
	c.close()
})

// ── Umzug ───────────────────────────────────────────────────────────────────
test('Umzug Ordner → SQLite → Ordner: Byte für Byte gleich, Quelle unverändert, pn-mapping dabei, nichts Geheimes im Protokoll', { skip: OHNE_SQLITE }, async () => {
	const quelle = neu('quelle')
	const q = await lib.useMultiFileAuthState(quelle)
	await fuelle(q.state)
	await q.saveCreds()
	const vorher = abbild(quelle)
	const protokoll = []
	const logger = { level: 'info', child: () => logger, trace () {}, debug () {}, info: (o, m) => protokoll.push(JSON.stringify([o, m], lib.BufferJSON.replacer)), warn: (o, m) => protokoll.push(JSON.stringify([o, m])), error () {} }

	const db = neu('ziel.db')
	const s = await lib.useSqliteAuthState({ dbPath: db })
	const hin = await lib.migrateAuthState({ from: q.state, to: s.state, saveCreds: s.saveCreds, logger, batchSize: 2 })
	assert.equal(hin.verified, true, hin.warnings.join('; '))
	assert.deepEqual(hin.warnings, [])
	assert.equal(hin.creds.saved, true)
	assert.equal(hin.counts['pn-mapping'], 2, 'Rückrichtung der LID-Zuordnung kommt mit')
	assert.equal(hin.counts.session, 3)
	assert.equal(hin.counts['sender-key'], 1)
	assert.equal(hin.counts['app-state-sync-key'], 1)
	assert.ok(Object.values(hin.counts).every((c) => c > 0), 'jede Art hat Einträge')
	s.close()

	const s2 = await lib.useSqliteAuthState({ dbPath: db })
	const zurueck = neu('zurueck')
	const z = await lib.useMultiFileAuthState(zurueck)
	const rueck = await lib.migrateAuthState({ from: s2.state, to: z.state, saveCreds: z.saveCreds })
	assert.equal(rueck.verified, true, rueck.warnings.join('; '))
	s2.close()

	const nachher = abbild(zurueck)
	assert.deepEqual(Object.keys(nachher), Object.keys(vorher), 'gleiche Dateien')
	for (const name of Object.keys(vorher)) assert.ok(vorher[name].equals(nachher[name]), `${name} Byte für Byte gleich`)
	const quelleDanach = abbild(quelle)
	for (const name of Object.keys(vorher)) assert.ok(vorher[name].equals(quelleDanach[name]), `Quelle ${name} unverändert`)
	assert.deepEqual(Object.keys(quelleDanach), Object.keys(vorher))
	// der umgezogene Socket-Speicher findet seine Sitzungen wieder
	const z2 = await lib.useMultiFileAuthState(zurueck)
	const { makeLibSignalRepository } = require('../lib/Signal/libsignal')
	const repo = makeLibSignalRepository({ creds: z2.state.creds, keys: z2.state.keys })
	assert.equal((await repo.validateSession(`${PEER.lid}@lid`)).exists, true)
	const alles = protokoll.join('\n')
	for (const g of geheim(q.state.creds)) assert.ok(!alles.includes(g), 'kein Schlüssel im Protokoll')
})

test('Umzug: Abbruch zwischen zwei Paketen — Zugangsdaten nicht gespeichert, Wiederholung vollendet, Quelle unverändert', { skip: OHNE_SQLITE }, async () => {
	const quelle = neu('quelle-abbruch')
	const q = await lib.useMultiFileAuthState(quelle)
	await fuelle(q.state)
	await q.saveCreds()
	const vorher = abbild(quelle)
	const db = neu('abbruch.db')
	const s = await lib.useSqliteAuthState({ dbPath: db })
	let pakete = 0
	const echt = s.state.keys.set
	s.state.keys.set = async (d) => { if (++pakete === 4) throw new Error('Strom weg (Test)'); return echt(d) }
	await assert.rejects(lib.migrateAuthState({ from: q.state, to: s.state, saveCreds: s.saveCreds, batchSize: 1 }), /Strom weg/)
	s.close()
	const halb = await lib.useSqliteAuthState({ dbPath: db })
	assert.equal(halb.state.creds.me, undefined, 'abgebrochenes Ziel sieht nicht fertig aus')
	assert.ok((await sammle(halb.state.keys.listIds('pre-key'))).length > 0, 'die ersten Pakete liegen schon da')
	const zweiter = await lib.migrateAuthState({ from: q.state, to: halb.state, saveCreds: halb.saveCreds, batchSize: 1 })
	assert.equal(zweiter.verified, true, zweiter.warnings.join('; '))
	halb.close()
	const fertig = await lib.useSqliteAuthState({ dbPath: db })
	assert.ok(gleich(fertig.state.creds, q.state.creds))
	fertig.close()
	const danach = abbild(quelle)
	for (const name of Object.keys(vorher)) assert.ok(vorher[name].equals(danach[name]), `Quelle ${name} unverändert`)
})

test('Umzug: unbekannte Arten werden gemeldet und nur auf Wunsch mitgenommen; kaputte Quell-creds halten an', { skip: OHNE_SQLITE }, async () => {
	const quelle = neu('quelle-fremd')
	const q = await lib.useMultiFileAuthState(quelle)
	await fuelle(q.state)
	await q.saveCreds()
	fs.writeFileSync(path.join(quelle, 'identity-key-15550100001.0.json'), JSON.stringify({ type: 'Buffer', data: Buffer.alloc(33, 1).toString('base64') }))
	fs.writeFileSync(path.join(quelle, 'zukunft-abc.json'), '{"x":1}')
	const ohne = await lib.useSqliteAuthState({ dbPath: neu('fremd1.db') })
	const r1 = await lib.migrateAuthState({ from: q.state, to: ohne.state })
	assert.deepEqual(r1.unknownTypes, ['identity-key', 'zukunft'])
	assert.equal(r1.warnings.filter((w) => w.startsWith('unknown key type in source')).length, 2)
	assert.deepEqual(await ohne.state.keys.listStoredTypes(), [...lib.AUTH_STATE_KEY_TYPES].sort())
	ohne.close()
	const mit = await lib.useSqliteAuthState({ dbPath: neu('fremd2.db') })
	const r2 = await lib.migrateAuthState({ from: q.state, to: mit.state, includeUnknownTypes: true })
	assert.equal(r2.verified, true, r2.warnings.join('; '))
	assert.equal(r2.counts['identity-key'], 1)
	assert.deepEqual(await sammle(mit.state.keys.listIds('identity-key')), ['15550100001.0'])
	mit.close()
	// kaputte creds.json in der Quelle: wie bisher AuthFileCorruptError, nichts wird umgezogen
	const kaputt = neu('quelle-kaputt')
	fs.mkdirSync(kaputt)
	fs.writeFileSync(path.join(kaputt, 'creds.json'), '{"noiseKey":')
	await assert.rejects(lib.useMultiFileAuthState(kaputt), lib.AuthFileCorruptError)
	assert.equal(fs.readFileSync(path.join(kaputt, 'creds.json'), 'utf8'), '{"noiseKey":')
	// Quelle ohne list(): klarer Fehler
	await assert.rejects(lib.migrateAuthState({ from: { creds: {}, keys: { get: async () => ({}), set: async () => {} } }, to: q.state }), /does not implement `list/)
	await assert.rejects(lib.migrateAuthState({ from: q.state, to: q.state }), /same store/)
})
