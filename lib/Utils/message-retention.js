"use strict"
Object.defineProperty(exports, "__esModule", { value: true })

/**
 * Einmalansicht und selbstlöschende Nachrichten respektieren (Phone OS 2.7.0): keine heimliche Speicherung.
 * Regeln (Idee: whalibmob lib/primary/MessageStore.js, eigener Code):
 * - Empfangene Einmalansicht-Medien werden nie mit Inhalt abgelegt, auch nicht als Zitat in einer anderen Nachricht.
 * - Selbstlöschende Nachrichten bekommen ein Ablaufdatum (Zeitstempel + Dauer) und werden danach entfernt.
 * Interaktive Nachrichten, die Bots nur in eine viewOnce-Hülle packen (Knöpfe, Listen), sind keine Einmalansicht und bleiben.
 */
const VIEW_ONCE_WRAPPERS = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']
const VIEW_ONCE_MEDIA = ['imageMessage', 'videoMessage', 'audioMessage']
const OUTER_WRAPPERS = ['ephemeralMessage', 'documentWithCaptionMessage', 'editedMessage', 'deviceSentMessage']

const unwrapOuter = (message) => {
    let m = message
    for (let i = 0; i < 4 && m; i++) {
        const wrapper = OUTER_WRAPPERS.find(name => m[name]?.message)
        if (!wrapper) break
        m = m[wrapper].message
    }
    return m
}

/** Ist dieser Nachrichteninhalt eine Einmalansicht (Bild, Video, Sprachnachricht zum einmaligen Ansehen)? */
const isViewOnceContent = (message) => {
    const m = unwrapOuter(message)
    if (!m || typeof m !== 'object') return false
    const wrapper = VIEW_ONCE_WRAPPERS.find(name => m[name]?.message)
    if (wrapper) {
        const inner = unwrapOuter(m[wrapper].message)
        return VIEW_ONCE_MEDIA.some(key => inner?.[key])
    }
    return VIEW_ONCE_MEDIA.some(key => m[key]?.viewOnce === true)
}

/** Hauptinhalt (erstes Feld außer messageContextInfo) samt Hülle, in der er steckt */
const mainContent = (message) => {
    const m = unwrapOuter(message)
    if (!m || typeof m !== 'object') return undefined
    const type = Object.keys(m).find(key => key !== 'messageContextInfo' && m[key] && typeof m[key] === 'object')
    return type ? { type, content: m[type] } : undefined
}

/** Ablaufzeit (Unix-Sekunden) einer selbstlöschenden Nachricht oder undefined */
const getMessageExpiry = (msg) => {
    const main = mainContent(msg?.message)
    const seconds = Number(main?.content?.contextInfo?.expiration || 0)
    if (!(seconds > 0)) return undefined
    const ts = Number(typeof msg.messageTimestamp === 'object' && msg.messageTimestamp !== null ? msg.messageTimestamp.toNumber?.() ?? msg.messageTimestamp.low : msg.messageTimestamp)
    return (ts > 0 ? ts : Math.floor(Date.now() / 1000)) + seconds
}

/** Kopie entlang des Pfads bis zum contextInfo, ohne Zitat einer Einmalansicht; sonst dieselbe Nachricht */
const withoutViewOnceQuote = (msg) => {
    const message = msg?.message
    if (!message || typeof message !== 'object') return msg
    const path = []
    let m = message
    for (let i = 0; i < 4 && m; i++) {
        const wrapper = OUTER_WRAPPERS.find(name => m[name]?.message)
        if (!wrapper) break
        path.push(wrapper)
        m = m[wrapper].message
    }
    const main = mainContent(m)
    const quoted = main?.content?.contextInfo?.quotedMessage
    if (!quoted || !isViewOnceContent(quoted)) return msg
    // eine flache Kopie je Ebene; das Ereignisobjekt anderer Zuhörer bleibt unverändert
    const rebuild = (node, depth) => {
        if (depth === path.length) {
            const contextInfo = { ...node[main.type].contextInfo }
            delete contextInfo.quotedMessage
            return { ...node, [main.type]: { ...node[main.type], contextInfo } }
        }
        const name = path[depth]
        return { ...node, [name]: { ...node[name], message: rebuild(node[name].message, depth + 1) } }
    }
    return { ...msg, message: rebuild(message, 0) }
}

/**
 * Was von einer Nachricht abgelegt werden darf. Ergebnis `{ msg, expiresAt }`; `msg` ist eine Kopie ohne Inhalt, wenn die Nachricht eine
 * empfangene Einmalansicht ist. `expiresAt` (Unix-Sekunden) bei selbstlöschenden Nachrichten.
 */
const toStorableMessage = (msg) => {
    if (!msg?.message) return { msg, expiresAt: undefined }
    const expiresAt = getMessageExpiry(msg)
    if (!msg.key?.fromMe && isViewOnceContent(msg.message)) {
        const stub = { ...msg }
        delete stub.message
        return { msg: stub, expiresAt, viewOnceRemoved: true }
    }
    return { msg: withoutViewOnceQuote(msg), expiresAt }
}

module.exports = {
  getMessageExpiry,
  isViewOnceContent,
  toStorableMessage
}
