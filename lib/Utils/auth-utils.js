"use strict"

var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod }
}

Object.defineProperty(exports, "__esModule", { value: true })

const async_hooks_1 = require("async_hooks")
const crypto_1 = require("crypto")
const node_cache_1 = __importDefault(require("@cacheable/node-cache"))
const boom_1 = require("@hapi/boom")
const Defaults_1 = require("../Defaults")
const crypto_2 = require("./crypto")
const generics_1 = require("./generics")
const make_mutex_1 = require("./make-mutex")

/**
 * Adds caching capability to a SignalKeyStore
 * @param store the store to add caching to
 * @param logger to log trace events
 * @param _cache cache store to use
 */
function makeCacheableSignalKeyStore(store, logger, _cache) {
    const cache = _cache || new node_cache_1.default({
        stdTTL: Defaults_1.DEFAULT_CACHE_TTLS.SIGNAL_STORE,
        useClones: false,
        deleteOnExpire: true,
    })
    function getUniqueId(type, id) {
        return `${type}.${id}`
    }
    /** letzter Schreiber je Schlüssel; der nächste wartet auf ihn, sonst stünde am Ende der ältere Wert im Zwischenspeicher */
    const writers = new Map()
    return {
        async get(type, ids) {
            const data = {}
            const idsToFetch = []
            for (const id of ids) {
                const item = cache.get(getUniqueId(type, id))
                if (typeof item !== 'undefined') {
                    data[id] = item
                }
                else {
                    idsToFetch.push(id)
                }
            }
            if (idsToFetch.length) {
                logger?.trace({ items: idsToFetch.length }, 'loading from store')
                const fetched = await store.get(type, idsToFetch)
                for (const id of idsToFetch) {
                    // inzwischen gespeichert? Dann gilt das, nicht der vorher gelesene Stand
                    const stored = cache.get(getUniqueId(type, id))
                    if (typeof stored !== 'undefined') {
                        data[id] = stored
                        continue
                    }
                    const item = fetched[id]
                    if (item) {
                        data[id] = item
                        cache.set(getUniqueId(type, id), item)
                    }
                }
            }
            return data
        },
        async set(data) {
            const names = Object.keys(data).flatMap((type) => Object.keys(data[type] || {}).map((id) => getUniqueId(type, id)))
            const earlier = names.map((name) => writers.get(name)).filter(Boolean)
            const write = async () => {
                if (earlier.length) {
                    await Promise.allSettled(earlier)
                }
                // erst dauerhaft speichern: scheitert das, darf der Zwischenspeicher keinen Stand zeigen, den es nicht gibt
                await store.set(data)
                for (const type in data) {
                    for (const id in data[type]) {
                        cache.set(getUniqueId(type, id), data[type][id])
                    }
                }
                logger?.trace({ keys: names.length }, 'updated cache')
            }
            const writing = write()
            for (const name of names) {
                writers.set(name, writing)
            }
            try {
                await writing
            }
            finally {
                for (const name of names) {
                    if (writers.get(name) === writing) {
                        writers.delete(name)
                    }
                }
            }
        },
        async clear() {
            cache.flushAll()
            await store.clear?.call(store)
        },
        // Aufzählen geht am Zwischenspeicher vorbei an den dauerhaften Speicher (2.8.0, wie Upstream 7.2.4); nur, wenn der es kann
        ...listCapabilities(store)
    }
}

/** list/listIds/listStoredTypes des darunterliegenden Speichers durchreichen, falls vorhanden (2.8.0, für migrateAuthState) */
const listCapabilities = (store) => {
    const out = {}
    for (const name of ['list', 'listIds', 'listStoredTypes']) {
        if (typeof store?.[name] === 'function') {
            out[name] = (...args) => store[name](...args)
        }
    }
    return out
}

/**
 * Diese Arten beschreiben, was Gegenstelle und Server schon haben. Sie gelten erst, wenn die ganze Transaktion gelungen ist.
 * Alles andere (Sitzungen, Gruppen- und Vorabschlüssel, Zuordnungen) wird auch in einer Transaktion sofort gespeichert:
 * Ein zurückgenommener Nachrichtenschlüssel würde zweimal benutzt, und ein erst später gespeicherter Stand überschriebe,
 * was eine gleichzeitig eingehende Nachricht an derselben Sitzung geändert hat.
 */
const ROLLBACK_TYPES = new Set(['sender-key-memory', 'app-state-sync-version'])

/**
 * Ein einziger Speicher für alle Verbindungen: ältere Node-Fassungen zahlen sonst für jede je geöffnete Verbindung
 * weiter (so auch Upstream 7.2.2).
 */
const transactionContext = new async_hooks_1.AsyncLocalStorage()

/**
 * Adds transaction capability to the SignalKeyStore. Every transaction has its own buffer, so a failing one never discards what
 * other messages stored in the meantime (idea and context handling: Baileys 7.2.2, MIT, Rajeh Taher/WhiskeySockets).
 * @param state the key store to apply this capability to
 * @param logger logger to log events
 * @returns SignalKeyStore with transaction capability
 */
const addTransactionCapability = (state, logger, { maxCommitRetries, delayBetweenTriesMs }) => {
    const owner = {}
    const locks = make_mutex_1.makeKeyedMutex()
    /** laufende Transaktion dieses Aufrufs; was nach ihrem Ende noch weiterläuft, gehört nicht mehr dazu */
    const current = () => {
        const context = transactionContext.getStore()?.get(owner)
        return context?.done ? undefined : context
    }
    const save = async (data) => {
        for (let triesLeft = Math.max(maxCommitRetries, 1) - 1; ; triesLeft--) {
            try {
                return await state.set(data)
            }
            catch (error) {
                logger.warn({ error }, `failed to store ${Object.keys(data).join(', ')}, tries left=${triesLeft}`)
                if (triesLeft <= 0) {
                    throw error
                }
                await generics_1.delay(delayBetweenTriesMs)
            }
        }
    }
    const run = async (work, lockKey) => {
        const context = { mutations: {}, lockKeys: new Set([lockKey]), done: false }
        const contexts = new Map(transactionContext.getStore())
        contexts.set(owner, context)
        try {
            const result = await transactionContext.run(contexts, work)
            context.done = true
            if (Object.keys(context.mutations).length) {
                await save(context.mutations)
            }
            return result
        }
        finally {
            context.done = true
        }
    }
    return {
        get: async (type, ids) => {
            const pending = current()?.mutations[type]
            if (!pending) {
                return state.get(type, ids)
            }
            const missing = ids.filter(id => !(id in pending))
            const result = missing.length ? { ...await state.get(type, missing) } : {}
            for (const id of ids) {
                if (pending[id]) {
                    result[id] = pending[id]
                }
            }
            return result
        },
        set: async (data) => {
            const context = current()
            if (!context) {
                return state.set(data)
            }
            const now = {}
            for (const type in data) {
                if (ROLLBACK_TYPES.has(type)) {
                    context.mutations[type] = { ...context.mutations[type], ...data[type] }
                }
                else {
                    now[type] = data[type]
                }
            }
            if (Object.keys(now).length) {
                await save(now)
            }
        },
        isInTransaction: () => !!current(),
        // nur der gespeicherte Stand: noch nicht übernommene Änderungen einer laufenden Transaktion fehlen (2.8.0)
        ...listCapabilities(state),
        /**
         * @param work what to run; nested calls belong to the outer transaction
         * @param lockKey optional: transactions with the same name run one after the other
         */
        transaction: async (work, lockKey) => {
            const outer = current()
            if (lockKey === undefined || outer?.lockKeys.has(lockKey)) {
                return outer ? work() : run(work)
            }
            return locks.mutex(lockKey, async () => {
                if (!outer) {
                    return run(work, lockKey)
                }
                outer.lockKeys.add(lockKey)
                try {
                    return await work()
                }
                finally {
                    outer.lockKeys.delete(lockKey)
                }
            })
        }
    }
}

const assertMeId = (creds) => {
    const id = creds.me?.id
    if (!id) {
        throw new boom_1.Boom('Cannot proceed: socket is not authenticated yet (creds.me.id is missing)', { statusCode: 401 })
    }

    return id
}

const initAuthCreds = () => {
    const identityKey = crypto_2.Curve.generateKeyPair()
    return {
        noiseKey: crypto_2.Curve.generateKeyPair(),
        pairingEphemeralKeyPair: crypto_2.Curve.generateKeyPair(),
        signedIdentityKey: identityKey,
        signedPreKey: crypto_2.signedKeyPair(identityKey, 1),
        registrationId: generics_1.generateRegistrationId(),
        advSecretKey: crypto_1.randomBytes(32).toString('base64'),
        processedHistoryMessages: [],
        nextPreKeyId: 1,
        firstUnuploadedPreKeyId: 1,
        accountSyncCounter: 0,
        accountSettings: {
            unarchiveChats: false
        },
        registered: false,
        pairingCode: undefined,
        lastPropHash: undefined,
        routingInfo: undefined
    }
}

module.exports = {
  makeCacheableSignalKeyStore, 
  addTransactionCapability, 
  assertMeId,
  initAuthCreds
}
