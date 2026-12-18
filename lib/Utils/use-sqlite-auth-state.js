"use strict"
/**
 * Zugangsdaten und Schlüssel in einer SQLite-Datei (2.8.0, nur Opt-in; useMultiFileAuthState bleibt Standard).
 *
 * Nach Baileys 7.2.4, PR #3179, packages/baileys/src/Utils/use-sqlite-auth-state.ts (MIT, Rajeh Taher/WhiskeySockets),
 * nur der Zweig mit Nodes eingebautem `node:sqlite`, von Hand nach CommonJS. Gleiches Schema (creds, signal_keys).
 * Anders als Upstream:
 * - kein better-sqlite3 (keine neue, native Abhängigkeit); `node:sqlite` wird erst beim Aufruf geladen, unter Node 20 kommt ein klarer Fehler;
 * - eine kaputte oder unbrauchbare creds-Zeile wirft AuthFileCorruptError (wie useMultiFileAuthState) statt still neue Zugangsdaten anzulegen,
 *   die die angemeldete Sitzung beim nächsten Speichern überschrieben;
 * - Datei sowie -wal und -shm mit Rechten 0600;
 * - optionales Besitzerschloss (`lock: true`): ein zweiter lebender Prozess auf derselben Datei (= derselben Nummer) wird abgelehnt.
 */
Object.defineProperty(exports, "__esModule", { value: true })

const fs = require("fs")
const os = require("os")
const crypto = require("crypto")
const WAProto_1 = require("../../WAProto")
const auth_utils_1 = require("./auth-utils")
const generics_1 = require("./generics")
const use_multi_file_auth_state_1 = require("./use-multi-file-auth-state")

const CREDS_ROW_KEY = '__creds__'
const SAVEPOINT = 'baileys_auth_state'
const CREATE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS creds (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS signal_keys (
  type TEXT NOT NULL,
  id TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (type, id)
);
CREATE INDEX IF NOT EXISTS signal_keys_type_idx ON signal_keys(type);
`
/** eigene Tabelle für das Besitzerschloss; Upstream kennt sie nicht und stört sich nicht an ihr */
const CREATE_OWNER_SQL = `
CREATE TABLE IF NOT EXISTS onimai_owner (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  token TEXT NOT NULL,
  pid INTEGER NOT NULL,
  host TEXT NOT NULL,
  heartbeat INTEGER NOT NULL
);
`

/** Ein zweiter lebender Prozess hält die Datei (Besitzerschloss) */
class AuthStoreLockedError extends Error {
    constructor(path, owner) {
        super(`Auth store is in use by another process (pid ${owner.pid} on ${owner.host}): ${path}. Only one connection per number.`)
        this.name = 'AuthStoreLockedError'
        this.code = 'AUTH_STORE_LOCKED'
        this.path = path
        this.owner = { pid: owner.pid, host: owner.host, heartbeat: owner.heartbeat }
    }
}

/** Lader für `node:sqlite`, in einem Objekt, damit Tests das Fehlen (Node 20) nachstellen können. @internal */
const sqliteLoader = {
    load: () => {
        // erst hier laden: wer SQLite nicht benutzt, sieht keine ExperimentalWarning
        const mod = require('node:sqlite')
        if (typeof mod?.DatabaseSync !== 'function') {
            throw new Error('`node:sqlite` does not export `DatabaseSync`')
        }
        return mod.DatabaseSync
    }
}

const loadDatabaseSync = () => {
    try {
        return sqliteLoader.load()
    }
    catch (error) {
        throw Object.assign(new Error(`useSqliteAuthState needs Node's built-in \`node:sqlite\` (Node 22.13 or newer, no flag needed); it is not available in Node ${process.version}. Keep using useMultiFileAuthState on this Node version.`), { cause: error, code: 'SQLITE_UNAVAILABLE' })
    }
}

/** startet BEGIN IMMEDIATE; false, wenn auf der Verbindung schon eine Transaktion offen ist */
const beginImmediate = (db) => {
    if (db.isTransaction === true) {
        return false
    }
    try {
        db.exec('BEGIN IMMEDIATE')
        return true
    }
    catch (err) {
        if (db.isTransaction === undefined && /within a transaction/i.test(err?.message || '')) {
            return false
        }
        throw err
    }
}

/** `fn` in einer eigenen Transaktion (Schreibsperre sofort) bzw. als Savepoint einer offenen; ein Fehler nimmt alles zurück */
const immediateTransaction = (db, fn) => (arg) => {
    if (!beginImmediate(db)) {
        db.exec(`SAVEPOINT ${SAVEPOINT}`)
        try {
            const result = fn(arg)
            db.exec(`RELEASE ${SAVEPOINT}`)
            return result
        }
        catch (err) {
            try {
                db.exec(`ROLLBACK TO ${SAVEPOINT}`)
                db.exec(`RELEASE ${SAVEPOINT}`)
            }
            catch { }
            throw err
        }
    }
    try {
        const result = fn(arg)
        db.exec('COMMIT')
        return result
    }
    catch (err) {
        try {
            db.exec('ROLLBACK')
        }
        catch { }
        throw err
    }
}

const iterateStatement = function* (stmt, ...params) {
    if (typeof stmt.iterate === 'function') {
        yield* stmt.iterate(...params)
    }
    else {
        yield* stmt.all(...params)
    }
}

const isMemory = (dbPath) => dbPath === ':memory:' || String(dbPath).startsWith('file::memory:')

/** Rechte 0600 für die Datei und ihre WAL-Begleiter; fehlende Begleiter sind kein Fehler */
const restrictPermissions = (dbPath) => {
    for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
        try {
            fs.chmodSync(file, 0o600)
        }
        catch (error) {
            if (error?.code !== 'ENOENT') {
                throw error
            }
        }
    }
}

const isProcessAlive = (pid) => {
    try {
        process.kill(pid, 0)
        return true
    }
    catch (error) {
        return error?.code === 'EPERM'
    }
}

const isUsableCreds = (creds) => !!creds?.noiseKey?.private && !!creds.signedIdentityKey?.private

/**
 * SQLite-Speicher für Zugangsdaten und Schlüssel.
 * @param {object} options
 * @param {string} options.dbPath Pfad zur Datei (wird angelegt); ':memory:' für Tests
 * @param {boolean} [options.lock] Besitzerschloss: ein zweiter lebender Prozess auf derselben Datei wird mit AuthStoreLockedError abgelehnt
 * @param {number} [options.lockStaleMs] ohne Herzschlag so lange gilt ein Besitzer als tot (Vorgabe 30 s)
 */
async function useSqliteAuthState(options) {
    const opts = typeof options === 'string' ? { dbPath: options } : (options || {})
    const { dbPath, lock = false } = opts
    if (!dbPath || typeof dbPath !== 'string') {
        throw new Error('useSqliteAuthState: dbPath is required')
    }
    const lockStaleMs = Math.max(3000, Number(opts.lockStaleMs) || 30000)
    const DatabaseSync = loadDatabaseSync()
    const memory = isMemory(dbPath)
    if (!memory && !fs.existsSync(dbPath)) {
        // vorher mit 0600 anlegen: kein Augenblick, in dem andere die frische Datei lesen könnten
        fs.closeSync(fs.openSync(dbPath, 'a', 0o600))
    }
    let db
    let heartbeat
    try {
        db = new DatabaseSync(dbPath)
        db.exec('PRAGMA busy_timeout = 5000')
        if (!memory) {
            db.exec('PRAGMA journal_mode = WAL')
        }
        db.exec('PRAGMA synchronous = NORMAL')
        db.exec(CREATE_SCHEMA_SQL)
        if (!memory) {
            restrictPermissions(dbPath)
        }
        const stmts = {
            credsSelect: db.prepare('SELECT value FROM creds WHERE key = ?'),
            credsUpsert: db.prepare('INSERT INTO creds (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
            keySelect: db.prepare('SELECT value FROM signal_keys WHERE type = ? AND id = ?'),
            keyUpsert: db.prepare('INSERT INTO signal_keys (type, id, value) VALUES (?, ?, ?) ON CONFLICT(type, id) DO UPDATE SET value = excluded.value'),
            keyDelete: db.prepare('DELETE FROM signal_keys WHERE type = ? AND id = ?'),
            keyListIds: db.prepare('SELECT id FROM signal_keys WHERE type = ? ORDER BY id'),
            keyList: db.prepare('SELECT id, value FROM signal_keys WHERE type = ? ORDER BY id'),
            keyTypes: db.prepare('SELECT DISTINCT type FROM signal_keys ORDER BY type'),
            clearKeys: db.prepare('DELETE FROM signal_keys')
        }
        // Besitzerschloss (Bericht 3.4: ein Schloss pro Nummer)
        const token = crypto.randomBytes(16).toString('hex')
        let release = () => { }
        if (lock) {
            db.exec(CREATE_OWNER_SQL)
            const ownerSelect = db.prepare('SELECT token, pid, host, heartbeat FROM onimai_owner WHERE slot = 1')
            const ownerUpsert = db.prepare('INSERT INTO onimai_owner (slot, token, pid, host, heartbeat) VALUES (1, ?, ?, ?, ?) ON CONFLICT(slot) DO UPDATE SET token = excluded.token, pid = excluded.pid, host = excluded.host, heartbeat = excluded.heartbeat')
            const ownerBeat = db.prepare('UPDATE onimai_owner SET heartbeat = ? WHERE slot = 1 AND token = ?')
            const ownerDelete = db.prepare('DELETE FROM onimai_owner WHERE slot = 1 AND token = ?')
            immediateTransaction(db, () => {
                const owner = ownerSelect.get()
                const host = os.hostname()
                if (owner && owner.token !== token) {
                    const fresh = Date.now() - Number(owner.heartbeat) < lockStaleMs
                    // auf demselben Rechner zählt, ob der Prozess noch lebt; anderswo nur der Herzschlag
                    const alive = owner.host === host ? isProcessAlive(Number(owner.pid)) && fresh : fresh
                    if (alive) {
                        throw new AuthStoreLockedError(dbPath, owner)
                    }
                }
                ownerUpsert.run(token, process.pid, host, Date.now())
            })()
            heartbeat = setInterval(() => {
                try {
                    ownerBeat.run(Date.now(), token)
                }
                catch { }
            }, Math.floor(lockStaleMs / 3))
            heartbeat.unref?.()
            release = () => {
                clearInterval(heartbeat)
                try {
                    ownerDelete.run(token)
                }
                catch { }
            }
        }
        const loadCreds = () => {
            const row = stmts.credsSelect.get(CREDS_ROW_KEY)
            if (!row) {
                return auth_utils_1.initAuthCreds()
            }
            // kaputt oder unbrauchbar: anhalten, nichts überschreiben (Inhalt der Zeile nie in die Meldung)
            try {
                const creds = JSON.parse(row.value, generics_1.BufferJSON.reviver)
                if (!isUsableCreds(creds)) {
                    throw new Error('the creds row contains no usable credentials')
                }
                return creds
            }
            catch (error) {
                throw new use_multi_file_auth_state_1.AuthFileCorruptError(`${dbPath} (table creds)`, new Error(error?.message === 'the creds row contains no usable credentials' ? error.message : 'the creds row is not valid JSON'))
            }
        }
        let creds
        try {
            creds = loadCreds()
        }
        catch (error) {
            release()
            throw error
        }
        const reviveValue = (type, value) => (type === 'app-state-sync-key' && value ? WAProto_1.proto.Message.AppStateSyncKeyData.fromObject(value) : value)
        const applySet = immediateTransaction(db, (data) => {
            for (const type in data) {
                const bucket = data[type]
                if (!bucket) {
                    continue
                }
                for (const id in bucket) {
                    const value = bucket[id]
                    if (value === null || value === undefined) {
                        stmts.keyDelete.run(type, id)
                    }
                    else {
                        stmts.keyUpsert.run(type, id, JSON.stringify(value, generics_1.BufferJSON.replacer))
                    }
                }
            }
        })
        let closed = false
        const handle = db
        return {
            state: {
                creds,
                keys: {
                    get: async (type, ids) => {
                        const out = {}
                        for (const id of ids) {
                            const row = stmts.keySelect.get(type, id)
                            if (!row) {
                                continue
                            }
                            let value
                            try {
                                value = JSON.parse(row.value, generics_1.BufferJSON.reviver)
                            }
                            catch {
                                continue // ein zerstörter einzelner Schlüssel heilt sich wie im Datei-Speicher
                            }
                            out[id] = reviveValue(type, value)
                        }
                        return out
                    },
                    // je Aufruf eine Transaktion: alle Arten und Kennungen gemeinsam oder gar nicht
                    set: async (data) => {
                        applySet(data)
                    },
                    clear: async () => {
                        stmts.clearKeys.run()
                    },
                    list: async function* (type) {
                        for (const row of iterateStatement(stmts.keyList, type)) {
                            let value
                            try {
                                value = JSON.parse(row.value, generics_1.BufferJSON.reviver)
                            }
                            catch {
                                continue
                            }
                            yield [row.id, reviveValue(type, value)]
                        }
                    },
                    listIds: async function* (type) {
                        for (const row of iterateStatement(stmts.keyListIds, type)) {
                            yield row.id
                        }
                    },
                    listStoredTypes: async () => [...iterateStatement(stmts.keyTypes)].map((row) => row.type)
                }
            },
            saveCreds: async () => {
                stmts.credsUpsert.run(CREDS_ROW_KEY, JSON.stringify(creds, generics_1.BufferJSON.replacer))
            },
            close: () => {
                if (closed) {
                    return
                }
                closed = true
                release()
                handle.close()
            }
        }
    }
    catch (error) {
        clearInterval(heartbeat)
        try {
            db?.close()
        }
        catch { }
        throw error
    }
}

module.exports = {
    useSqliteAuthState,
    AuthStoreLockedError,
    sqliteLoader
}