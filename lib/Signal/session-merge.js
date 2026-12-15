"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const { isDeepStrictEqual } = require("util")

/** offene Sitzung eines gespeicherten Datensatzes (Form von SessionRecord.serialize) */
const openSession = (record) => Object.values(record?._sessions || {}).find(({ indexInfo }) => indexInfo?.closed === -1)

/** Zwei Datensätze mit derselben offenen Sitzung sind Kopien: gleicher Grundschlüssel, gleiche Gegenstelle */
const shareOpenSession = (a, b) => {
    const left = openSession(a)?.indexInfo
    const right = openSession(b)?.indexInfo
    return !!left && !!right && left.baseKey === right.baseKey && left.remoteIdentityKey === right.remoteIdentityKey
}

const sendingChain = (session) => session._chains?.[session.currentRatchet?.ephemeralKeyPair?.pubKey]

/**
 * Wählt von zwei Ständen derselben Sitzung den weiter fortgeschrittenen. Nur einer passt noch zur Gegenstelle: der, mit dem
 * zuletzt entschlüsselt wurde. Haben beide mit derselben Kette gesendet, gilt der höhere Zähler, sonst ginge ein
 * Nachrichtenschlüssel zweimal hinaus.
 */
const pickCurrent = (a, b) => {
    const [current, older] = (b.indexInfo.used || 0) > (a.indexInfo.used || 0) ? [b, a] : [a, b]
    const chain = sendingChain(current)
    const olderChain = older._chains?.[current.currentRatchet?.ephemeralKeyPair?.pubKey]
    if (chain && olderChain && olderChain.chainKey.counter > chain.chainKey.counter) {
        chain.chainKey = olderChain.chainKey
    }
    return [current, older]
}

/**
 * Führt zwei Kopien zusammen, ohne einen Stand wegzuwerfen: Der ältere bleibt als geschlossene Sitzung unter einem eigenen Namen
 * und kann Nachrichten, die noch zu ihm gehören, weiter entschlüsseln. Das Format bleibt das von libsignal 1.0.37.
 */
const mergeSessionRecords = (a, b) => {
    const result = structuredClone(a)
    for (const [key, theirs] of Object.entries(structuredClone(b._sessions))) {
        const ours = result._sessions[key]
        if (!ours || isDeepStrictEqual(ours, theirs)) {
            result._sessions[key] = theirs
            continue
        }
        const [current, older] = pickCurrent(ours, theirs)
        result._sessions[key] = current
        if (older.indexInfo.closed === -1) {
            older.indexInfo.closed = Date.now()
        }
        let name = `${key}#`
        while (result._sessions[name]) {
            name += '#'
        }
        result._sessions[name] = older
    }
    return result
}

module.exports = {
  shareOpenSession,
  mergeSessionRecords
}
