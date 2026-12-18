"use strict"

var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod }
}

Object.defineProperty(exports, "__esModule", { value: true })

const async_mutex_1 = __importDefault(require("async-mutex"))
const promises_1 = require("fs/promises")
const path_1 = require("path")
const WAProto_1 = require("../../WAProto")
const auth_utils_1 = require("./auth-utils")
const generics_1 = require("./generics")
// We need to lock files due to the fact that we are using async functions to read and write files
// https://github.com/neelegirly/baileys/issues/794
// https://github.com/nodejs/node/issues/26338
// Use a Map to store mutexes for each file path
const fileLocks = new Map()

const atomicWriteFile = async(filePath, data) => {
    const tempFilePath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
        await promises_1.writeFile(tempFilePath, data)
        await promises_1.rename(tempFilePath, filePath)
    } catch(error) {
        await promises_1.unlink(tempFilePath).catch(() => { })
        throw error
    }
}

// Get or create a mutex for a specific file path
const getFileLock = (path) => {
	let mutex = fileLocks.get(path)
	if (!mutex) {
		mutex = new async_mutex_1.Mutex() 
		fileLocks.set(path, mutex)
	}

	return mutex
}

/**
 * Die Zugangsdaten sind da, aber nicht benutzbar. Mit neuen Zugangsdaten weiterzumachen hieße, die angemeldete Sitzung beim
 * nächsten Speichern zu überschreiben. Deshalb hält der Start hier an, und die Datei bleibt unverändert.
 * (Idee und Name: Baileys 7.2.2, MIT, Rajeh Taher/WhiskeySockets)
 */
class AuthFileCorruptError extends Error {
    constructor(path, cause) {
        super(`Auth file is corrupt or unreadable: ${path}. It was left untouched: restore it from a backup, or remove it to log in again.`, { cause })
        this.name = 'AuthFileCorruptError'
        this.path = path
    }
}

const isUsableCreds = (creds) => !!creds?.noiseKey?.private && !!creds.signedIdentityKey?.private

const fixFileName = (file) => {
    return file?.replace(/\//g, '__')?.replace(/\\/g, '__')?.replace(/:/g, '-')
}

/**
 * Alle Schlüsselarten, die DIESES Paket speichert (2.8.0). Bewusst nicht die Liste aus Upstream: dort fehlt pn-mapping
 * (die Rückrichtung der LID-Zuordnung), dafür stehen identity-key und message-secret darin, die es hier nicht gibt.
 */
const AUTH_STATE_KEY_TYPES = Object.freeze([
    'pre-key',
    'session',
    'sender-key',
    'sender-key-memory',
    'app-state-sync-key',
    'app-state-sync-version',
    'lid-mapping',
    'pn-mapping',
    'device-list',
    'tctoken'
])
/** Arten aus Upstream 7.2.x, die dieses Paket nicht schreibt; nur zum Erkennen fremder Dateien */
const FOREIGN_KEY_TYPES = Object.freeze(['identity-key', 'message-secret'])

/**
 * Dateiname → Kennung (Umkehrung von fixFileName) nach Upstream 7.2.4 (decodeIdForType, MIT): Nur zwei Arten benutzen die
 * ersetzten Zeichen. sender-key: `--` ist das ersetzte `::` (Gruppen-IDs enthalten höchstens ein einzelnes `-`).
 * app-state-sync-key: `__` ist das ersetzte `/` (Base64 kennt kein `_`). Alle anderen Kennungen enthalten weder `:` noch `/`.
 */
const decodeIdForType = (type, encodedId) => {
    if (type === 'sender-key') {
        return encodedId.replace(/--/g, '::')
    }
    if (type === 'app-state-sync-key') {
        return encodedId.replace(/__/g, '/')
    }
    return encodedId
}

/** längste bekannte Art, zu der ein Dateiname gehört (sender-key-memory vor sender-key), sonst undefined */
const typeOfFile = (filename) => {
    let found
    for (const type of [...AUTH_STATE_KEY_TYPES, ...FOREIGN_KEY_TYPES]) {
        if (filename.startsWith(`${fixFileName(type)}-`) && (!found || type.length > found.length)) {
            found = type
        }
    }
    return found
}

/** gehört die Datei zu den Schlüsseln? creds.json, halbe Schreibvorgänge (.tmp) und anderes bleiben außen vor */
const isKeyFile = (filename) => filename.endsWith('.json') && filename !== 'creds.json'

const makeFileAuthState = async (folder, indent) => {
    const locked = async (file, work) => {
        const filePath = path_1.join(folder, fixFileName(file))
        const release = await getFileLock(filePath).acquire()
        try {
            return await work(filePath)
        }
        finally {
            release()
        }
    }
    const writeData = (data, file) => locked(file, (filePath) => atomicWriteFile(filePath, JSON.stringify(data, generics_1.BufferJSON.replacer, indent)))
    /** Inhalt oder null, wenn es die Datei nicht gibt. Jeder andere Lesefehler wird gemeldet, sonst würde Vorhandenes überschrieben. */
    const readFileIfExists = (file) => locked(file, async (filePath) => {
        try {
            return await promises_1.readFile(filePath, { encoding: 'utf-8' })
        }
        catch (error) {
            if (error.code === 'ENOENT') {
                return null
            }
            throw error
        }
    })
    const readData = async (file) => {
        const data = await readFileIfExists(file)
        try {
            return data === null ? null : JSON.parse(data, generics_1.BufferJSON.reviver)
        }
        catch {
            return null // ein zerstörter einzelner Schlüssel heilt sich: das Gerät verlangt oder liefert einen neuen
        }
    }
    const readCreds = async () => {
        try {
            const data = await readFileIfExists('creds.json')
            if (data === null) {
                return auth_utils_1.initAuthCreds()
            }
            const creds = JSON.parse(data, generics_1.BufferJSON.reviver)
            if (!isUsableCreds(creds)) {
                throw new Error('creds.json contains no usable credentials')
            }
            return creds
        }
        catch (error) {
            throw new AuthFileCorruptError(path_1.join(folder, 'creds.json'), error)
        }
    }
    const removeData = (file) => locked(file, (filePath) => promises_1.unlink(filePath)).catch(() => { })
    const folderInfo = await promises_1.stat(folder).catch(() => { })
    if (folderInfo) {
        if (!folderInfo.isDirectory()) {
            throw new Error(`found something that is not a directory at ${folder}, either delete it or specify a different location`)
        }
    }
    else {
        await promises_1.mkdir(folder, { recursive: true })
    }
    const creds = await readCreds()
    /** Dateien einer Art samt zurückübersetzter Kennung; eine längere Art mit gleichem Anfang (sender-key-memory) gehört nicht dazu */
    async function* iterateType(type) {
        const entries = await promises_1.readdir(folder)
        const prefix = `${fixFileName(type)}-`
        for (const filename of entries.sort()) {
            if (!isKeyFile(filename) || !filename.startsWith(prefix)) {
                continue
            }
            const owner = typeOfFile(filename)
            if (owner !== undefined && owner !== type) {
                continue
            }
            yield { id: decodeIdForType(type, filename.slice(prefix.length, -'.json'.length)), filename }
        }
    }
    const reviveValue = (type, value) => (type === 'app-state-sync-key' && value ? WAProto_1.proto.Message.AppStateSyncKeyData.fromObject(value) : value)
    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {}
                    await Promise.all(ids.map(async (id) => {
                        let value = await readData(`${type}-${id}.json`)
                        if (type === 'app-state-sync-key' && value) {
                            value = WAProto_1.proto.Message.AppStateSyncKeyData.fromObject(value)
                        }
                        data[id] = value
                    }))
                    return data
                },
                set: async (data) => {
                    const tasks = []
                    for (const category in data) {
                        for (const id in data[category]) {
                            const value = data[category][id]
                            const file = `${category}-${id}.json`
                            tasks.push(value ? writeData(value, file) : removeData(file))
                        }
                    }
                    await Promise.all(tasks)
                },
                /** alle Einträge einer Art (2.8.0, für migrateAuthState); liest nur, ändert nichts */
                list: async function* (type) {
                    for await (const { id, filename } of iterateType(type)) {
                        const value = reviveValue(type, await readData(filename))
                        if (value !== null && value !== undefined) {
                            yield [id, value]
                        }
                    }
                },
                /** alle Kennungen einer Art (2.8.0) */
                listIds: async function* (type) {
                    for await (const { id } of iterateType(type)) {
                        yield id
                    }
                },
                /**
                 * Arten, für die Dateien im Ordner liegen (2.8.0). Nicht zuzuordnende Dateien erscheinen unter ihrem Anfang bis zum ersten
                 * `-` — migrateAuthState meldet sie als Warnung.
                 */
                listStoredTypes: async () => {
                    const types = new Set()
                    for (const filename of await promises_1.readdir(folder)) {
                        if (isKeyFile(filename)) {
                            types.add(typeOfFile(filename) || filename.split('-')[0])
                        }
                    }
                    return [...types].sort()
                }
            }
        },
        saveCreds: async () => {
            return writeData(creds, 'creds.json')
        }
    }
}

/**
 * stores the full authentication state in a single folder.
 * Far more efficient than singlefileauthstate
 *
 * Again, I wouldn't endorse this for any production level use other than perhaps a bot.
 * Would recommend writing an auth state for use with a proper SQL or No-SQL DB
 * */
const useMultiFileAuthState = (folder) => makeFileAuthState(folder)

/** wie useMultiFileAuthState, aber mit lesbar eingerückten Dateien */
const useMultiFileAuthStateV2 = (folder) => makeFileAuthState(folder, 2)

module.exports = {
  AuthFileCorruptError,
  AUTH_STATE_KEY_TYPES,
  useMultiFileAuthState,
  useMultiFileAuthStateV2
}
