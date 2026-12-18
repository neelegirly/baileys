"use strict"
/**
 * Umzug von Zugangsdaten und Schlüsseln zwischen zwei Speichern, z. B. Ordner (useMultiFileAuthState) → SQLite und zurück (2.8.0).
 *
 * Nach Baileys 7.2.4, packages/baileys/src/Utils/migrate-auth-state.ts (MIT, Rajeh Taher/WhiskeySockets), von Hand nach CommonJS, angepasst:
 * - Typliste dieses Pakets (AUTH_STATE_KEY_TYPES, mit pn-mapping) statt ALL_TYPES aus Upstream — sonst ginge die LID-Zuordnung verloren;
 * - unbekannte Arten in der Quelle werden als Warnung gemeldet und nur mit `includeUnknownTypes` mitgenommen;
 * - die Zugangsdaten des Ziels werden vollständig ersetzt (nicht nur überlagert) und erst NACH allen Schlüsseln mit `saveCreds`
 *   gespeichert: ein abgebrochener Umzug hinterlässt kein Ziel, das fertig aussieht.
 * Die Quelle wird nie verändert. Nur bei gestopptem Socket benutzen, vorher sichern; den alten Ordner nicht löschen.
 * Warnungen nennen nur Art und Kennung, nie Schlüssel oder Zugangsdaten.
 */
Object.defineProperty(exports, "__esModule", { value: true })

const use_multi_file_auth_state_1 = require("./use-multi-file-auth-state")

const collectIds = async (keys, type) => {
    const out = new Set()
    try {
        if (typeof keys.listIds === 'function') {
            for await (const id of keys.listIds(type)) {
                out.add(id)
            }
        }
        else if (typeof keys.list === 'function') {
            for await (const [id] of keys.list(type)) {
                out.add(id)
            }
        }
        else {
            return null
        }
        return out
    }
    catch {
        return null
    }
}

/**
 * @param {object} options
 * @param {import('../Types').AuthenticationState} options.from Quelle (braucht keys.list)
 * @param {import('../Types').AuthenticationState} options.to Ziel
 * @param {() => Promise<void>} [options.saveCreds] saveCreds des Ziels; wird nach allen Schlüsseln abgewartet
 * @param {number} [options.batchSize] Einträge je set()-Aufruf (Vorgabe 100)
 * @param {boolean} [options.skipExisting] im Ziel vorhandene Kennungen überspringen (Vorgabe true; für Wiederholung nach Abbruch)
 * @param {boolean} [options.verify] danach die Kennungsmengen beider Seiten vergleichen (Vorgabe true)
 * @param {boolean|string[]} [options.includeUnknownTypes] unbekannte Arten der Quelle mitnehmen (true = alle gemeldeten, oder Liste)
 */
async function migrateAuthState(options) {
    const { from, to, saveCreds, batchSize: rawBatchSize = 100, skipExisting = true, verify = true, includeUnknownTypes = false, logger } = options || {}
    if (!from?.keys || !to?.keys || !from.creds || !to.creds) {
        throw new Error('migrateAuthState: from and to must be auth states ({ creds, keys })')
    }
    if (from === to || from.keys === to.keys) {
        throw new Error('migrateAuthState: source and destination are the same store')
    }
    if (typeof from.keys.list !== 'function') {
        throw new Error('migrateAuthState: source store does not implement `list(type)`')
    }
    const batchSize = Math.max(1, Math.floor(Number(rawBatchSize) || 100))
    const result = { creds: { copied: false, saved: false }, counts: {}, verified: false, warnings: [], unknownTypes: [] }
    // unbekannte Arten der Quelle
    const known = new Set(use_multi_file_auth_state_1.AUTH_STATE_KEY_TYPES)
    let stored = []
    if (typeof from.keys.listStoredTypes === 'function') {
        try {
            stored = await from.keys.listStoredTypes()
        }
        catch (error) {
            result.warnings.push(`failed to list stored key types of the source: ${error?.message || error}`)
        }
    }
    result.unknownTypes = stored.filter((type) => !known.has(type))
    const extraTypes = includeUnknownTypes === true
        ? result.unknownTypes
        : Array.isArray(includeUnknownTypes) ? includeUnknownTypes.filter((type) => !known.has(type)) : []
    for (const type of result.unknownTypes) {
        if (!extraTypes.includes(type)) {
            result.warnings.push(`unknown key type in source, not migrated: ${type} (pass includeUnknownTypes to copy it)`)
        }
    }
    const types = [...use_multi_file_auth_state_1.AUTH_STATE_KEY_TYPES, ...extraTypes]
    for (const type of types) {
        let batch = {}
        let batchCount = 0
        let total = 0
        const flush = async () => {
            if (!batchCount) {
                return
            }
            // ein Fehler im Ziel bricht den Umzug ab (die Zugangsdaten werden dann nicht gespeichert)
            await to.keys.set({ [type]: batch })
            total += batchCount
            batch = {}
            batchCount = 0
        }
        let existing = null
        if (skipExisting && typeof to.keys.listIds === 'function') {
            existing = new Set()
            try {
                for await (const id of to.keys.listIds(type)) {
                    existing.add(id)
                }
            }
            catch (error) {
                result.warnings.push(`failed to enumerate existing destination ids for ${type}: ${error?.message || error}`)
                existing = null
            }
        }
        const pending = []
        try {
            for await (const [id, value] of from.keys.list(type)) {
                if (existing?.has(id)) {
                    continue
                }
                pending.push([id, value])
            }
        }
        catch (error) {
            result.warnings.push(`failed to enumerate source records for ${type}: ${error?.message || error}`)
        }
        for (const [id, value] of pending) {
            batch[id] = value
            batchCount += 1
            if (batchCount >= batchSize) {
                await flush()
            }
        }
        await flush()
        result.counts[type] = total
        logger?.info?.({ type, count: total }, 'migrateAuthState: copied type')
    }
    if (verify) {
        let ok = true
        for (const type of types) {
            const fromIds = await collectIds(from.keys, type)
            const toIds = await collectIds(to.keys, type)
            if (fromIds === null || toIds === null) {
                result.warnings.push(`verification skipped for ${type}: unable to enumerate one side`)
                ok = false
                continue
            }
            for (const id of fromIds) {
                if (!toIds.has(id)) {
                    result.warnings.push(`destination missing ${type}:${id}`)
                    ok = false
                }
            }
            for (const id of toIds) {
                if (!fromIds.has(id)) {
                    result.warnings.push(`destination has unexpected ${type}:${id}`)
                    ok = false
                }
            }
        }
        result.verified = ok
    }
    // Zugangsdaten zuletzt: vollständig ersetzen (gleiche Reihenfolge der Felder wie in der Quelle), dann speichern lassen
    for (const key of Object.keys(to.creds)) {
        delete to.creds[key]
    }
    Object.assign(to.creds, from.creds)
    result.creds.copied = true
    if (typeof saveCreds === 'function') {
        await saveCreds()
        result.creds.saved = true
    }
    logger?.info?.({ counts: result.counts, verified: result.verified, warnings: result.warnings.length }, 'migrateAuthState: done')
    return result
}

module.exports = {
    migrateAuthState
}