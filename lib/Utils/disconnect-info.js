"use strict"
/**
 * Strukturierte Trennungsgründe (2.8.0, eigener Code). statusCode und error.data bleiben unverändert; zusätzlich liefert
 * classifyDisconnect(error) eine Einordnung für den Neuverbinder der Anwendung. Die Bibliothek selbst verbindet nie neu,
 * koppelt nie neu und löscht nie eine Sitzung — sie gibt nur eine Empfehlung (`action`).
 *
 * Bedeutung der Codes nach der LOGIK von whatsmeow (types/events/events.go, connectionevents.go; MPL-2.0, kein Code
 * übernommen) und baileys.wiki/production. 413, 414, 415, 418 und 501 sowie das Format von `expire` sind gegen das
 * echte WhatsApp ungeprüft (`verified: false`).
 */
Object.defineProperty(exports, "__esModule", { value: true })

/** Gründe einer vorübergehenden Sperre (402, Attribut `code`); 105 gibt es nicht */
const TEMP_BAN_REASONS = Object.freeze({
    101: 'zu viele Nachrichten an Personen, die die Nummer nicht gespeichert haben',
    102: 'von zu vielen Personen blockiert',
    103: 'zu viele Gruppen mit Personen erstellt, die die Nummer nicht gespeichert haben',
    104: 'zu oft dieselbe Nachricht an viele Personen gesendet',
    106: 'zu viele Nachrichten über Broadcast-Listen'
})

/**
 * Tabelle aller bekannten Codes. action: restart = sofort neu starten, reconnect = mit wachsender Wartezeit neu verbinden,
 * wait = bis `until` warten (ohne Zeit: nicht automatisch), stop = nicht neu verbinden, update = Version/Kennung erneuern statt Schleife.
 */
const DISCONNECT_CODES = Object.freeze({
    400: { name: 'badRequest', action: 'stop', permanent: false, verified: true },
    401: { name: 'loggedOut', action: 'stop', permanent: true, verified: true },
    402: { name: 'tempBanned', action: 'wait', permanent: false, verified: true },
    403: { name: 'forbidden', action: 'stop', permanent: true, verified: true },
    405: { name: 'clientOutdated', action: 'update', permanent: false, verified: true },
    406: { name: 'banned', action: 'stop', permanent: true, verified: true },
    408: { name: 'connectionLost', action: 'reconnect', permanent: false, verified: true },
    409: { name: 'badUserAgent', action: 'update', permanent: false, verified: true },
    411: { name: 'multideviceMismatch', action: 'stop', permanent: true, verified: true },
    413: { name: 'catExpired', action: 'reconnect', permanent: false, verified: false },
    414: { name: 'catInvalid', action: 'reconnect', permanent: false, verified: false },
    415: { name: 'notFound', action: 'stop', permanent: false, verified: false },
    418: { name: 'clientUnknown', action: 'stop', permanent: false, verified: false },
    428: { name: 'connectionClosed', action: 'reconnect', permanent: false, verified: true },
    429: { name: 'rateLimited', action: 'wait', permanent: false, verified: true },
    440: { name: 'connectionReplaced', action: 'stop', permanent: false, verified: true },
    500: { name: 'badSession', action: 'reconnect', permanent: false, verified: true },
    501: { name: 'experimental', action: 'reconnect', permanent: false, verified: false },
    503: { name: 'unavailableService', action: 'reconnect', permanent: false, verified: true },
    515: { name: 'restartRequired', action: 'restart', permanent: false, verified: true }
})

/** Herkunft eines Fehlers, die der Socket an den Boom hängt (z. B. 'failure' für <failure>, 'stream:error') */
const DISCONNECT_SOURCE = 'disconnectSource'

const toInt = (value) => {
    if (value === undefined || value === null || value === '') {
        return undefined
    }
    const n = Number(value)
    return Number.isFinite(n) ? Math.trunc(n) : undefined
}

/**
 * Ablauf einer Sperre aus `expire`. Laut whatsmeow relative Sekunden; Werte über 1e9 werden als absolute Unix-Zeit
 * (Sekunden) gelesen. Ungeprüft gegen das echte WhatsApp.
 */
const readExpire = (expire, now = Date.now()) => {
    const value = Number(expire)
    if (!Number.isFinite(value) || value <= 0) {
        return {}
    }
    if (value > 1e9) {
        const until = Math.round(value * 1000)
        return { until, expireSeconds: Math.max(0, Math.round((until - now) / 1000)) }
    }
    return { until: now + Math.round(value * 1000), expireSeconds: Math.round(value) }
}

const plainData = (data) => (data && typeof data === 'object' && !Array.isArray(data) && !(data instanceof Uint8Array) ? data : undefined)
const attrsOf = (data) => {
    const d = plainData(data)
    if (!d) {
        return {}
    }
    // stream:error hängt den Grund-Knoten an (tag/attrs), <failure> seine Attribute
    return d.attrs && typeof d.attrs === 'object' && typeof d.tag === 'string' ? d.attrs : d
}

/**
 * Ordnet einen Trennungsfehler ein. Wirft nie. Ohne Fehler (absichtliches end()) kommt name 'intentional'.
 * @param {Error|undefined} error lastDisconnect.error
 * @param {{ now?: number }} [options]
 */
const classifyDisconnect = (error, options = {}) => {
    const now = typeof options.now === 'number' ? options.now : Date.now()
    if (!error) {
        return { statusCode: undefined, name: 'intentional', action: 'stop', permanent: false, reconnect: false, verified: true }
    }
    const statusCode = toInt(error?.output?.statusCode) ?? toInt(error?.statusCode)
    const source = error?.[DISCONNECT_SOURCE]
    const known = statusCode !== undefined ? DISCONNECT_CODES[statusCode] : undefined
    const entry = known || { name: 'unknown', action: 'reconnect', permanent: false, verified: false }
    const info = {
        statusCode,
        name: entry.name,
        action: entry.action,
        permanent: entry.permanent,
        reconnect: entry.action === 'reconnect' || entry.action === 'restart',
        verified: entry.verified
    }
    const attrs = attrsOf(error?.data)
    // 403 aus <failure> heißt in WhatsApp Web LOCKED (Konto gesperrt), sonst allgemein forbidden
    if (statusCode === 403 && source === 'failure') {
        info.name = 'locked'
    }
    if (statusCode === 402) {
        Object.assign(info, readExpire(attrs.expire, now))
        const code = toInt(attrs.code)
        info.banReason = { code, text: (code !== undefined && TEMP_BAN_REASONS[code]) || 'unbekannt' }
    }
    if (statusCode === 429) {
        Object.assign(info, readExpire(attrs.expire ?? attrs.retryAfter, now))
    }
    const text = typeof attrs.text === 'string' ? attrs.text : typeof attrs.message === 'string' ? attrs.message : undefined
    if (text) {
        info.serverMessage = text.slice(0, 200)
    }
    return info
}

/** Hängt die Herkunft an einen Boom (ändert weder statusCode noch data) */
const markDisconnectSource = (error, source) => {
    if (error && typeof error === 'object') {
        try {
            Object.defineProperty(error, DISCONNECT_SOURCE, { value: source, enumerable: false, configurable: true, writable: true })
        }
        catch { }
    }
    return error
}

exports.TEMP_BAN_REASONS = TEMP_BAN_REASONS
exports.DISCONNECT_CODES = DISCONNECT_CODES
exports.classifyDisconnect = classifyDisconnect
exports.markDisconnectSource = markDisconnectSource
exports.readDisconnectExpire = readExpire