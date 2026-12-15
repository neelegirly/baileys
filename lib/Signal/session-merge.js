"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const { isDeepStrictEqual } = require("util")
const ChainType = require("@neelegirly/libsignal/src/chain_type")

/** offene Sitzung eines gespeicherten Datensatzes (Form von SessionRecord.serialize) */
const openSession = (record) => Object.values(record?._sessions || {}).find(({ indexInfo }) => indexInfo?.closed === -1)

/** Zwei Datensätze mit derselben offenen Sitzung sind Kopien: gleicher Grundschlüssel, gleiche Gegenstelle */
const shareOpenSession = (a, b) => {
    const left = openSession(a)?.indexInfo
    const right = openSession(b)?.indexInfo
    return !!left && !!right && left.baseKey === right.baseKey && left.remoteIdentityKey === right.remoteIdentityKey
}

const ownRatchetKey = (session) => session.currentRatchet?.ephemeralKeyPair?.pubKey
const remoteRatchetKey = (session) => session.currentRatchet?.lastRemoteEphemeralKey
/** Nummer der letzten Nachricht mit dem aktuellen eigenen Schlüssel, -1 ohne */
const lastSent = (session) => session._chains?.[ownRatchetKey(session)]?.chainKey.counter ?? -1
/**
 * Wie `lastSent`, aber ohne das, was die Gegenstelle sicher abgelehnt hat: Eine Kopie, die vor der Antwort nichts gesendet hatte,
 * nennt als Anzahl davor -1. Übertragen wird daraus 2^32-1, und so weit springt kein Empfänger.
 */
const lastAccepted = (session) => session.currentRatchet?.previousCounter === -1 ? -1 : lastSent(session)

/**
 * `a` hat einen neueren Schlüssel der Gegenstelle als `b`, beide stammen vom selben Stand ab. Die Gegenstelle erneuert ihren
 * Schlüssel nur als Antwort, also folgt sie `a`. Die Zeit der letzten Entschlüsselung sagt das nicht: Auch ein überholter
 * Stand liest noch verspätete Nachrichten.
 */
const isAhead = (a, b) => !!a._chains?.[remoteRatchetKey(b)] && !b._chains?.[remoteRatchetKey(a)]

/**
 * Welcher von zwei Ständen derselben Sitzung passt noch zur Gegenstelle? Haben beide auf denselben Schlüssel der Gegenstelle einen
 * eigenen neuen gebildet, folgt sie dem, den sie zuerst gesehen hat. Ein nie benutzter ist es nicht. Haben beide gesendet, ist
 * das hier nicht sicher zu erkennen; stellt sich die Wahl als falsch heraus, wechselt `reopenFollowed` mit der nächsten Antwort.
 */
const isCurrent = (a, b) => {
    if (isAhead(a, b) || isAhead(b, a)) {
        return isAhead(a, b)
    }
    const used = (a.indexInfo.used || 0) - (b.indexInfo.used || 0)
    if (remoteRatchetKey(a) !== remoteRatchetKey(b) || ownRatchetKey(a) === ownRatchetKey(b)) {
        return used >= 0
    }
    const sent = lastAccepted(a) - lastAccepted(b)
    // gleich viel gesendet: wer zuerst entschlüsselt hat, hat meist auch zuerst geantwortet
    return sent ? sent > 0 : lastAccepted(a) === -1 ? used >= 0 : used <= 0
}

/** Schlüssel der Gegenstelle vor `key`, undefined ohne; Ketten stehen in der Reihenfolge, in der sie entstanden sind */
const remoteKeyBefore = (session, key) => {
    const keys = Object.keys(session._chains || {}).filter((id) => session._chains[id].chainType === ChainType.RECEIVING)
    return keys[keys.indexOf(key) - 1]
}

/**
 * Was der andere Stand schon gesendet hat, gehört auch in den aktuellen. Bei derselben Kette gilt der höhere Zähler, sonst ginge ein
 * Nachrichtenschlüssel zweimal hinaus. Für die Kette davor nennt der nächste neue Schlüssel die Anzahl; auch sie darf nicht zu klein
 * sein, vor allem nicht -1 (siehe `lastAccepted`).
 */
const pickCurrent = (a, b) => {
    const [current, older] = isCurrent(a, b) ? [a, b] : [b, a]
    const chain = current._chains?.[ownRatchetKey(current)]
    const olderChain = older._chains?.[ownRatchetKey(current)]
    if (chain && olderChain && olderChain.chainKey.counter > chain.chainKey.counter) {
        chain.chainKey = olderChain.chainKey
    }
    const ratchet = current.currentRatchet
    const remoteKey = remoteRatchetKey(current)
    if (remoteKey && remoteKey === remoteRatchetKey(older)) {
        ratchet.previousCounter = Math.max(ratchet.previousCounter, older.currentRatchet.previousCounter)
    }
    else if (current._chains?.[remoteKey]) {
        const olderKey = older._chains?.[remoteRatchetKey(older)] && remoteRatchetKey(older) // ohne Kette: noch keine Antwort gelesen
        if (remoteKeyBefore(current, remoteKey) === olderKey) {
            ratchet.previousCounter = Math.max(ratchet.previousCounter, lastSent(older))
        }
    }
    return [current, older]
}

/** Namen beim Zusammenführen geschlossener Stände: Grundschlüssel und `#` (kommt in Base64 nicht vor) */
const baseName = (name) => name.replace(/#+$/, '')

/**
 * Hat ein beim Zusammenführen geschlossener Stand inzwischen eine Antwort gelesen, die der offene nicht kennt, folgt die Gegenstelle
 * ihm. Dann wird er wieder der offene, sonst bliebe alles Gesendete unlesbar. Andere geschlossene Sitzungen bleiben geschlossen.
 */
const reopenFollowed = (record) => {
    const sessions = record?._sessions || {}
    const names = Object.keys(sessions)
    const name = names.find((key) => sessions[key].indexInfo?.closed === -1)
    if (!name || !names.some((key) => key.endsWith('#'))) {
        return record
    }
    const followed = names.filter((key) => baseName(key) === baseName(name)).reduce((best, key) => isAhead(sessions[key], sessions[best]) ? key : best, name)
    if (followed === name) {
        return record
    }
    const withClosed = (session, closed) => ({ ...session, indexInfo: { ...session.indexInfo, closed } })
    return { ...record, _sessions: { ...sessions, [name]: withClosed(sessions[followed], -1), [followed]: withClosed(sessions[name], Date.now()) } }
}

/**
 * Führt zwei Kopien zusammen, ohne einen Stand wegzuwerfen: Der andere bleibt als geschlossene Sitzung unter einem eigenen Namen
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
    return reopenFollowed(result)
}

module.exports = {
  shareOpenSession,
  mergeSessionRecords,
  reopenFollowed
}
