"use strict"
/**
 * Zwischenspeicher für Gruppendaten (2.8.0, eigener Code, optional). Der Socket kann cachedGroupMetadata schon (Socket-Option, benutzt in
 * relayMessage und sendStatusMentions); dieser Helfer liefert die passende Funktion: LRU mit Ablaufzeit (lru-cache, schon Abhängigkeit),
 * fasst gleichzeitige Abfragen derselben Gruppe zusammen und gleicht bei Ereignissen ab. Bei JEDEM Teilnehmerereignis (add, remove,
 * promote, demote, modify …) wird der Eintrag verworfen: Eine veraltete Teilnehmerliste schlösse neue Mitglieder vom Sender-Key aus.
 *
 *   const groupCache = makeGroupMetadataCache({ ttlMs: 5 * 60_000, max: 1000 })
 *   const sock = makeWASocket({ ...config, cachedGroupMetadata: groupCache.cachedGroupMetadata })
 *   groupCache.bind(sock)
 */
Object.defineProperty(exports, "__esModule", { value: true })

const lru_cache_1 = require("lru-cache")

/** nach einem Fehler so lange nicht erneut selbst fragen (der Socket fragt dann einmal selbst und meldet den Fehler) */
const FAILURE_BACKOFF_MS = 10000

const makeGroupMetadataCache = ({ ttlMs = 5 * 60 * 1000, max = 1000, logger } = {}) => {
    const cache = new lru_cache_1.LRUCache({ max: Math.max(1, Math.floor(max)), ttl: Math.max(1, Math.floor(ttlMs)) })
    /** laufende Abfragen je Gruppe; mit Generation, damit ein verworfener Eintrag nicht von einer alten Antwort zurückkommt */
    const inflight = new Map()
    const generation = new Map()
    const failedUntil = new Map()
    let fetcher
    let unbind = () => { }
    const bump = (jid) => {
        generation.set(jid, (generation.get(jid) || 0) + 1)
    }
    const invalidate = (jid) => {
        if (!jid) {
            return
        }
        cache.delete(jid)
        inflight.delete(jid)
        bump(jid)
    }
    const set = (jid, metadata) => {
        if (jid && metadata && Array.isArray(metadata.participants)) {
            cache.set(jid, metadata)
            failedUntil.delete(jid)
        }
    }
    /** für die Socket-Option cachedGroupMetadata: Treffer, sonst (mit bind) einmal abfragen; bei Fehlern undefined */
    const cachedGroupMetadata = async (jid) => {
        const hit = cache.get(jid)
        if (hit) {
            return hit
        }
        if (!fetcher || (failedUntil.get(jid) || 0) > Date.now()) {
            return undefined
        }
        let pending = inflight.get(jid)
        if (!pending) {
            const startedAt = generation.get(jid) || 0
            pending = (async () => {
                try {
                    const metadata = await fetcher(jid)
                    if ((generation.get(jid) || 0) === startedAt) {
                        set(jid, metadata)
                    }
                    return metadata
                }
                catch (error) {
                    failedUntil.set(jid, Date.now() + FAILURE_BACKOFF_MS)
                    logger?.debug?.({ jid, error: error?.message }, 'group metadata cache: fetch failed')
                    return undefined
                }
                finally {
                    if (inflight.get(jid) === pending) {
                        inflight.delete(jid)
                    }
                }
            })()
            inflight.set(jid, pending)
        }
        return pending
    }
    const onGroupsUpsert = (groups) => {
        for (const group of groups || []) {
            set(group?.id, group)
        }
    }
    const onGroupsUpdate = (updates) => {
        for (const update of updates || []) {
            const jid = update?.id
            const old = jid && cache.get(jid)
            if (!old) {
                continue
            }
            if ('participants' in update || 'addressingMode' in update) {
                invalidate(jid)
                continue
            }
            cache.set(jid, { ...old, ...update })
        }
    }
    const onParticipants = ({ id } = {}) => invalidate(id)
    return {
        cachedGroupMetadata,
        get: (jid) => cache.get(jid),
        set,
        delete: invalidate,
        clear: () => {
            for (const jid of cache.keys()) {
                bump(jid)
            }
            cache.clear()
            inflight.clear()
            failedUntil.clear()
        },
        get size() {
            return cache.size
        },
        /** mit einem Socket verbinden: fragt bei Fehlschlag über sock.groupMetadata und hört auf Gruppenereignisse. Gibt eine Lösen-Funktion zurück. */
        bind(sock) {
            unbind()
            fetcher = (jid) => sock.groupMetadata(jid)
            sock.ev.on('groups.upsert', onGroupsUpsert)
            sock.ev.on('groups.update', onGroupsUpdate)
            sock.ev.on('group-participants.update', onParticipants)
            unbind = () => {
                sock.ev.off('groups.upsert', onGroupsUpsert)
                sock.ev.off('groups.update', onGroupsUpdate)
                sock.ev.off('group-participants.update', onParticipants)
                fetcher = undefined
                unbind = () => { }
            }
            return () => unbind()
        }
    }
}

module.exports = {
    makeGroupMetadataCache
}