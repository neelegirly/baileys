"use strict"

var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k
    var desc = Object.getOwnPropertyDescriptor(m, k)
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k] } }
    }
    Object.defineProperty(o, k2, desc)
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k
    o[k2] = m[k]
}))

var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v })
}) : function(o, v) {
    o["default"] = v
})

var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod
    var result = {}
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k)
    __setModuleDefault(result, mod)
    return result
}
Object.defineProperty(exports, "__esModule", { value: true })

const libsignal = __importStar(require("@neelegirly/libsignal"))
const { PreKeyWhisperMessage } = require("@neelegirly/libsignal/src/protobufs")
const queueJob = require("@neelegirly/libsignal/src/queue_job")

/** Gruppen- (`123-456@g.us`, `120363…@g.us`) und Broadcast-JIDs (`status@broadcast`, `123@broadcast`) */
const SENDER_KEY_GROUP_ID = /^(?:\d+(?:-\d+)?@g\.us|(?:status|\d+)@broadcast)$/
const WASignalGroup_1 = require("./WASignalGroup")
const Utils_1 = require("../Utils")
const WABinary_1 = require("../WABinary")
const session_merge_1 = require("./session-merge")

let repositoryCount = 0

function makeLibSignalRepository(auth, logger, pnFromLIDUSync) {
    const normalizeMappingJid = (jid = '') => String(jid || '').trim().replace(/:\d+(?=@)/, '')
    const getAddressUserAndDevice = (id = '') => {
        const raw = String(id || '').trim()
        if (!raw) {
            return { user: '', device: '0' }
        }
        const parts = raw.split('.')
        if (parts.length === 1) {
            return { user: parts[0], device: '0' }
        }
        const device = String(parts.pop() || '0')
        return { user: parts.join('.'), device: device || '0' }
    }
    const jidUserPart = (jid = '') => normalizeMappingJid(jid).split('@')[0] || ''
    const unique = (values = []) => Array.from(new Set(values.filter(Boolean)))
    const lidMapping = {
        async storeLIDPNMappings(mappings = []) {
            const lidUpdates = {}
            const pnUpdates = {}
            for (const entry of mappings || []) {
                const lid = normalizeMappingJid(entry?.lid)
                const pn = normalizeMappingJid(entry?.pn)
                if (!/@lid$/i.test(lid) || !/@(s\.whatsapp\.net|c\.us)$/i.test(pn)) {
                    continue
                }
                lidUpdates[lid] = { lid, pn, updatedAt: Date.now() }
                pnUpdates[pn] = { lid, pn, updatedAt: Date.now() }
            }
            if (!Object.keys(lidUpdates).length && !Object.keys(pnUpdates).length) {
                return false
            }
            await auth.keys.set({
                ...(Object.keys(lidUpdates).length ? { 'lid-mapping': lidUpdates } : {}),
                ...(Object.keys(pnUpdates).length ? { 'pn-mapping': pnUpdates } : {})
            })
            return true
        },
        async getPNForLID(lid = '') {
            const normalizedLid = normalizeMappingJid(lid)
            if (!/@lid$/i.test(normalizedLid)) {
                return null
            }
            const { [normalizedLid]: mapping } = await auth.keys.get('lid-mapping', [normalizedLid])
            return normalizeMappingJid(mapping?.pn || '') || null
        },
        async getLIDForPN(pn = '') {
            const normalizedPn = normalizeMappingJid(pn)
            if (!/@(s\.whatsapp\.net|c\.us)$/i.test(normalizedPn)) {
                return null
            }
            const { [normalizedPn]: mapping } = await auth.keys.get('pn-mapping', [normalizedPn])
            const cachedLid = normalizeMappingJid(mapping?.lid || '')
            if (cachedLid) {
                // Gegenprobe: zeigt die LID selbst auf eine ANDERE Nummer, ist der Eintrag falsch (Alt-Eintraege
                // bis 2.5.1: Nummer des Gespraechspartners -> eigene LID) oder veraltet (Nummernwechsel). Dann
                // neu abfragen statt Schluessel des falschen Kontos zu benutzen.
                const { [cachedLid]: reverse } = await auth.keys.get('lid-mapping', [cachedLid])
                const reversePn = normalizeMappingJid(reverse?.pn || '')
                if (!reversePn || jidUserPart(reversePn) === jidUserPart(normalizedPn)) {
                    return cachedLid
                }
                logger?.debug?.({ pn: normalizedPn }, 'ignoring contradictory PN->LID mapping')
            }
            if (typeof pnFromLIDUSync === 'function') {
                try {
                    const fetched = await pnFromLIDUSync([normalizedPn])
                    const resolved = normalizeMappingJid(fetched?.[0]?.lid || '')
                    if (resolved) {
                        await lidMapping.storeLIDPNMappings([{ lid: resolved, pn: normalizedPn }])
                        return resolved
                    }
                } catch (error) {
                    logger?.debug?.({ error, pn: normalizedPn }, 'failed to fetch PN->LID mapping via usync')
                }
            }
            return null
        },
        async getLIDsForPNs(pns = []) {
            const results = []
            for (const rawPn of pns || []) {
                const normalizedPn = normalizeMappingJid(rawPn)
                if (!normalizedPn) {
                    continue
                }
                const lid = await lidMapping.getLIDForPN(normalizedPn)
                if (lid) {
                    results.push({ pn: normalizedPn, lid })
                }
            }
            return results
        }
    }
    /**
     * Dasselbe Gerät hat zwei Adressen, Nummer und LID. Liefert die jeweils andere aus der gespeicherten Zuordnung, ohne den
     * Server zu fragen. Widersprechen sich die beiden Richtungen, ist die Zuordnung falsch oder veraltet und zählt nicht.
     */
    const otherAddress = async (id) => {
        const { user, device } = getAddressUserAndDevice(id)
        const read = async (type, jid) => (await auth.keys.get(type, [jid]))?.[jid]
        const pnJid = (pnUser) => `${pnUser}@s.whatsapp.net`
        const [asLid, asPn] = await Promise.all([read('lid-mapping', `${user}@lid`), read('pn-mapping', pnJid(user))])
        const pnUser = jidUserPart(asLid?.pn)
        const lidUser = jidUserPart(asPn?.lid)
        const back = pnUser
            ? jidUserPart((await read('pn-mapping', pnJid(pnUser)))?.lid)
            : lidUser && jidUserPart((await read('lid-mapping', `${lidUser}@lid`))?.pn)
        if ((!pnUser && !lidUser) || (back && back !== user)) {
            return undefined
        }
        const pn = `${pnUser || user}.${device}`
        const lid = `${pnUser ? user : lidUser}.${device}`
        return pn === lid ? undefined : { pn, lid, id: pnUser ? pn : lid }
    }
    /**
     * Bis 2.5.1 kopierte migrateSession die Sitzung der Nummer zur LID. Beide Kopien benutzten danach dieselben Schlüssel und
     * liefen auseinander. Solche Kopien kommen wieder in einen Datensatz, und zwar unter die Nummer: dort sucht sie der
     * Sendeweg, auch der von 2.5.1. Erst speichern, dann die Kopie entfernen, damit ein Abbruch dazwischen nichts verliert.
     */
    const mergeCopies = ({ pn, lid }) => queueJob(pn < lid ? pn : lid, () => queueJob(pn < lid ? lid : pn, async () => {
        const records = await auth.keys.get('session', [pn, lid])
        if (session_merge_1.shareOpenSession(records?.[pn], records?.[lid])) {
            await auth.keys.set({ 'session': { [pn]: session_merge_1.mergeSessionRecords(records[pn], records[lid]) } })
            await auth.keys.set({ 'session': { [lid]: null } })
            logger?.debug?.({ pn, lid }, 'merged copied session records')
        }
    }))
    /**
     * Unter welcher Adresse steht die Sitzung dieses Geräts? Hat nur eine der beiden einen Datensatz, gilt er für beide; kopiert
     * wird nichts. Haben beide einen eigenen, bleibt es bei der gefragten Adresse, außer nur die andere kennt `baseKey`.
     * `records` sind die schon gelesenen Datensätze; nach dem Zusammenführen stimmt der unter der LID darin wieder.
     */
    const recordIdFor = async (id, other, baseKey, records) => {
        if (!other || !records[id] || !records[other.id]) {
            return other && records[other.id] ? other.id : id
        }
        if (session_merge_1.shareOpenSession(records[id], records[other.id])) {
            await mergeCopies(other)
            records[other.lid] = (await auth.keys.get('session', [other.lid]))?.[other.lid]
            return other.pn
        }
        return baseKey && !records[id]._sessions?.[baseKey] && records[other.id]._sessions?.[baseKey] ? other.id : id
    }
    const queueName = `repository ${++repositoryCount}`
    const deviceZero = (id) => id && `${getAddressUserAndDevice(id).user}.0`
    /**
     * Führt `work(recordId, id, found)` mit der Adresse des Datensatzes aus; je Gerät nacheinander, egal unter welcher der beiden
     * Adressen. `found` sind alle Adressen mit Sitzung. Mit `orDeviceZero` (nur zum Entschlüsseln) zählen auch die Datensätze von
     * Gerät 0: dort landeten bis 10/2026 die Sitzungen ALLER Geräte (decode-wa-message strich das Gerät weg).
     */
    const withRecord = async (jid, work, { baseKey, orDeviceZero = false } = {}) => {
        const id = jidToSignalProtocolAddress(jid).toString()
        const other = await otherAddress(id)
        const ids = unique([id, other?.id, ...(orDeviceZero ? [deviceZero(id), deviceZero(other?.id)] : [])])
        return queueJob(`${queueName} ${other && other.id < id ? other.id : id}`, async () => {
            const records = ids.length > 1 ? { ...(await auth.keys.get('session', ids)) } : {}
            const recordId = await recordIdFor(id, other, baseKey, records)
            return work(recordId, id, unique([recordId, ...ids]).filter((value) => !!records[value]))
        })
    }
    const cipherFor = (id) => new libsignal.SessionCipher(storage, protocolAddress(id))
    const storage = signalStorage(auth)
    return {
        lidMapping,
        async migrateSession(fromJid, toJid) {
            const normalizedFrom = normalizeMappingJid(fromJid)
            const normalizedTo = normalizeMappingJid(toJid)
            if (!normalizedFrom || !normalizedTo || normalizedFrom === normalizedTo) {
                return false
            }
            const fromId = jidToSignalProtocolAddress(normalizedFrom).toString()
            const { [fromId]: source } = await auth.keys.get('session', [fromId])
            if (!source) {
                return false
            }
            if (/@lid$/i.test(normalizedTo) && /@(s\.whatsapp\.net|c\.us)$/i.test(normalizedFrom)) {
                await lidMapping.storeLIDPNMappings([{ lid: normalizedTo, pn: normalizedFrom }])
            } else if (/@lid$/i.test(normalizedFrom) && /@(s\.whatsapp\.net|c\.us)$/i.test(normalizedTo)) {
                await lidMapping.storeLIDPNMappings([{ lid: normalizedFrom, pn: normalizedTo }])
            }
            // mit der Zuordnung gilt die vorhandene Sitzung für beide Adressen; nur alte Kopien sind noch zusammenzuführen
            await withRecord(normalizedTo, () => { })
            return true
        },
        /**
         * Für welche Adressen gibt es eine Sitzung? Für eine LID zählt auch die unter der Nummer desselben Geräts; umgekehrt nicht,
         * denn eine Nummer ohne eigene Sitzung bekommt wie bisher eigene Schlüssel vom Server.
         */
        async findSessions(jids) {
            const ids = new Map(jids.map((jid) => [jidToSignalProtocolAddress(jid).toString(), jid]))
            const own = await auth.keys.get('session', [...ids.keys()])
            const result = {}
            await Promise.all([...ids].map(async ([id, jid]) => {
                const other = !own?.[id] && WABinary_1.isLidUser(jid) ? await otherAddress(id) : undefined
                result[id] = !!own?.[id] || (!!other && !!(await auth.keys.get('session', [other.id]))?.[other.id])
            }))
            return result
        },
        decryptGroupMessage({ group, authorJid, msg }) {
            const senderName = jidToSignalSenderKeyName(group, authorJid)
            const cipher = new WASignalGroup_1.GroupCipher(storage, senderName)
            return cipher.decrypt(msg)
        },
        async processSenderKeyDistributionMessage({ item, authorJid }) {
            const builder = new WASignalGroup_1.GroupSessionBuilder(storage)
            if (!item.groupId) {
                throw new Error('Group ID is required for sender key distribution message')
            }
            // groupId kommt vom Absender und wird Teil eines Schlüssel-Namens (Dateiname in useMultiFileAuthState),
            // deshalb nur wohlgeformte Gruppen- und Broadcast-JIDs annehmen (Upstream 7.0.2, GHSA-6v5f-rv4q-qmqr)
            if (!SENDER_KEY_GROUP_ID.test(item.groupId)) {
                throw new Error('Invalid group ID in sender key distribution message')
            }
            const senderName = jidToSignalSenderKeyName(item.groupId, authorJid)
            const senderMsg = new WASignalGroup_1.SenderKeyDistributionMessage(null, null, null, null, item.axolotlSenderKeyDistributionMessage)
            await builder.process(senderName, senderMsg)
        },
        async decryptMessage({ jid, type, ciphertext }) {
            if (type === 'pkmsg') {
                const baseKey = preKeyMessageBaseKey(ciphertext)
                return withRecord(jid, (recordId) => cipherFor(recordId).decryptPreKeyWhisperMessage(ciphertext), { baseKey })
            }
            if (type !== 'msg') {
                throw new Error('Failed to decrypt message')
            }
            if (WABinary_1.isJidUser(jid)) {
                await lidMapping.getLIDForPN(jid) // unbekannte LID beim Server erfragen, bevor die Sperre gilt
            }
            return withRecord(jid, async (_recordId, id, found) => {
                let lastError
                for (const candidate of found.length ? found : [id]) {
                    try {
                        return await cipherFor(candidate).decryptWhisperMessage(ciphertext)
                    }
                    catch (error) {
                        lastError = error
                    }
                }
                throw lastError
            }, { orDeviceZero: true })
        },
        async encryptMessage({ jid, data }) {
            const { type: sigType, body } = await withRecord(jid, (recordId) => cipherFor(recordId).encrypt(data))
            const type = sigType === 3 ? 'pkmsg' : 'msg'
            return { type, ciphertext: Buffer.from(body, 'binary') }
        },
        async encryptGroupMessage({ group, meId, data }) {
            const senderName = jidToSignalSenderKeyName(group, meId)
            const builder = new WASignalGroup_1.GroupSessionBuilder(storage)
            const senderKeyDistributionMessage = await builder.create(senderName)
            const session = new WASignalGroup_1.GroupCipher(storage, senderName)
            const ciphertext = await session.encrypt(data)
            return {
                ciphertext,
                senderKeyDistributionMessage: senderKeyDistributionMessage.serialize(),
            }
        },
        async injectE2ESession({ jid, session }) {
            // neue Schlüssel gehören genau zu dieser Adresse; withRecord führt vorher nur alte Kopien zusammen
            await withRecord(jid, (_recordId, id) => new libsignal.SessionBuilder(storage, protocolAddress(id)).initOutgoing(session))
        },
        jidToSignalProtocolAddress(jid) {
            return jidToSignalProtocolAddress(jid).toString()
        },
        async validateSession(jid) {
            try {
                const session = await withRecord(jid, (recordId) => storage.loadSession(recordId))
                if (!session) {
                    return { exists: false, reason: 'no session' }
                }
                if (typeof session.haveOpenSession === 'function' && !session.haveOpenSession()) {
                    return { exists: false, reason: 'no open session' }
                }
                return { exists: true }
            } catch (_error) {
                return { exists: false, reason: 'validation error' }
            }
        },
    }
}

const jidToSignalProtocolAddress = (jid) => {
    const { user, device } = WABinary_1.jidDecode(jid)
    return new libsignal.ProtocolAddress(user, device || 0)
}

const protocolAddress = (id) => libsignal.ProtocolAddress.from(id)

/** kennzeichnet die Sitzung, die eine PreKey-Nachricht aufbaut oder schon aufgebaut hat */
const preKeyMessageBaseKey = (ciphertext) => {
    try {
        return Buffer.from(PreKeyWhisperMessage.decode(ciphertext.slice(1)).baseKey).toString('base64')
    }
    catch {
        return undefined // unlesbar: den Fehler meldet die Entschlüsselung
    }
}

const jidToSignalSenderKeyName = (group, user) => {
    return new WASignalGroup_1.SenderKeyName(group, jidToSignalProtocolAddress(user)).toString()
}

function signalStorage({ creds, keys }) {
    return {
        loadSession: async (id) => {
            const { [id]: sess } = await keys.get('session', [id])
            if (sess) {
                return libsignal.SessionRecord.deserialize(session_merge_1.reopenFollowed(sess))
            }
        },
        storeSession: async (id, session) => {
            // ONIMAI(retry-lid): libsignal kappt alte Sessions nur beim Ver-/Entschluesseln,
            // nicht beim Aufbau (initOutgoing). Jeder erzwungene Neuaufbau haengte deshalb
            // eine Session an: 1207 Stueck / 1 MB fuer ein einziges Geraet. Hier wie in
            // libsignal auf 40 geschlossene begrenzen; die offene Session bleibt immer.
            try {
                if (typeof session?.removeOldSessions === 'function') {
                    session.removeOldSessions()
                }
            } catch (_error) {
                // "Corrupt sessions object" o. ae.: lieber unveraendert speichern als nichts
            }
            await keys.set({ 'session': { [id]: session_merge_1.reopenFollowed(session.serialize()) } })
        },
        isTrustedIdentity: () => {
            return true
        },
        loadPreKey: async (id) => {
            const keyId = id.toString()
            const { [keyId]: key } = await keys.get('pre-key', [keyId])
            if (key) {
                return {
                    privKey: Buffer.from(key.private),
                    pubKey: Buffer.from(key.public)
                }
            }
        },
        removePreKey: (id) => keys.set({ 'pre-key': { [id]: null } }),
        loadSignedPreKey: () => {
            const key = creds.signedPreKey
            return {
                privKey: Buffer.from(key.keyPair.private),
                pubKey: Buffer.from(key.keyPair.public)
            }
        },
        loadSenderKey: async (keyId) => {
            const { [keyId]: key } = await keys.get('sender-key', [keyId])
            if (key) {
                return new WASignalGroup_1.SenderKeyRecord(key)
            }
        },
        storeSenderKey: async (keyId, key) => {
            await keys.set({ 'sender-key': { [keyId]: key.serialize() } })
        },
        getOurRegistrationId: () => (creds.registrationId),
        getOurIdentity: () => {
            const { signedIdentityKey } = creds
            return {
                privKey: Buffer.from(signedIdentityKey.private),
                pubKey: Utils_1.generateSignalPubKey(signedIdentityKey.public),
            }
        }
    }
}

module.exports = {
  makeLibSignalRepository
}
