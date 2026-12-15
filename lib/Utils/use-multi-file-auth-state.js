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
  useMultiFileAuthState,
  useMultiFileAuthStateV2
}
