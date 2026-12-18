"use strict"

var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod }
}

Object.defineProperty(exports, "__esModule", { value: true })

const node_cache_1 = __importDefault(require("@cacheable/node-cache"))
const boom_1 = require("@hapi/boom")
const crypto_1 = require("crypto")
const WAProto_1 = require("../../WAProto")
const Defaults_1 = require("../Defaults")
const Utils_1 = require("../Utils")
const Types_1 = require("../Types")
const WABinary_1 = require("../WABinary")
const WAUSync_1 = require("../WAUSync")
const newsletter_1 = require("./newsletter")
const link_preview_1 = require("../Utils/link-preview")

const makeMessagesSocket = (config) => {
    const { logger, linkPreviewImageThumbnailWidth, generateHighQualityLinkPreview, options: axiosOptions, patchMessageBeforeSending, cachedGroupMetadata, enableRecentMessageCache, maxMsgRetryCount } = config
    const baron = newsletter_1.makeNewsletterSocket(config)
    const { ev, authState, processingMutex, signalRepository, upsertMessage, createCallLink, query, fetchPrivacySettings, sendNode, groupQuery, groupMetadata, groupToggleEphemeral, newsletterWMexQuery, executeUSyncQuery } = baron   

    const ownsUserDevicesCache = !config.userDevicesCache
    const userDevicesCache = config.userDevicesCache || new node_cache_1.default({
        stdTTL: Defaults_1.DEFAULT_CACHE_TTLS.USER_DEVICES,
        useClones: false
    })

    // Initialize message retry manager if enabled
    const messageRetryManager = enableRecentMessageCache ? new Utils_1.MessageRetryManager(logger, maxMsgRetryCount) : null

    // Beim Schliessen: geplante Retry-Timer abbrechen und selbst erzeugte Caches
    // schliessen (vom Aufrufer uebergebene Caches bleiben unberuehrt).
    ev.on('connection.update', ({ connection }) => {
        if (connection !== 'close') {
            return
        }
        messageRetryManager?.clear()
        if (ownsUserDevicesCache) {
            userDevicesCache.close?.()
        }
    })

    let mediaConn

    const refreshMediaConn = async (forceGet = false) => {
        const media = await mediaConn

        if (!media || forceGet || (new Date().getTime() - media.fetchDate.getTime()) > media.ttl * 1000) {
            mediaConn = (async () => {

                const result = await query({
                    tag: 'iq',
                    attrs: {
                        type: 'set',
                        xmlns: 'w:m',
                        to: WABinary_1.S_WHATSAPP_NET,
                    },
                    content: [{ tag: 'media_conn', attrs: {} }]
                })

                const mediaConnNode = WABinary_1.getBinaryNodeChild(result, 'media_conn')

                const node = {
                    hosts: WABinary_1.getBinaryNodeChildren(mediaConnNode, 'host').map(({ attrs }) => ({
                        hostname: attrs.hostname,
                        maxContentLengthBytes: +attrs.maxContentLengthBytes,
                    })),
                    auth: mediaConnNode.attrs.auth,
                    ttl: +mediaConnNode.attrs.ttl,
                    fetchDate: new Date()
                }

                logger.debug('fetched media conn')

                return node
            })()
        }

        return mediaConn
    }

    /**
     * generic send receipt function
     * used for receipts of phone call, read, delivery etc.
     * */
    const sendReceipt = async (jid, participant, messageIds, type) => {
        const node = {
            tag: 'receipt',
            attrs: {
                id: messageIds[0],
            },
        }

        const isReadReceipt = type === 'read' || type === 'read-self'

        if (isReadReceipt) {
            node.attrs.t = Utils_1.unixTimestampSeconds().toString()
        }

        // Absender-Quittung für eigene 1:1-Nachrichten von anderen Geräten: an das sendende Gerät, der Chat als
        // recipient — auch für LID-, @hosted- und @hosted.lid-Chats (Upstream 7.2.3, #3140). Vorher fehlte dort `to`.
        if (type === 'sender' && participant && (WABinary_1.isJidUser(jid) || WABinary_1.isLidUser(jid) || WABinary_1.isHostedPnUser(jid) || WABinary_1.isHostedLidUser(jid))) {
            node.attrs.recipient = WABinary_1.jidNormalizedUser(jid)
            node.attrs.to = participant
        }

        else {
            node.attrs.to = jid
            if (participant) {
                node.attrs.participant = participant
            }
        }

        if (type) {
            node.attrs.type = WABinary_1.isJidNewsletter(jid) ? 'read-self' : type
        }

        const remainingMessageIds = messageIds.slice(1)

        if (remainingMessageIds.length) {
            node.content = [
                {
                    tag: 'list',
                    attrs: {},
                    content: remainingMessageIds.map(id => ({
                        tag: 'item',
                        attrs: { id }
                    }))
                }
            ]
        }

        logger.debug({ attrs: node.attrs, messageIds }, 'sending receipt for messages')

        await sendNode(node)
    }

    /** Correctly bulk send receipts to multiple chats, participants */
    const sendReceipts = async (keys, type) => {
        const recps = Utils_1.aggregateMessageKeysNotFromMe(keys)

        for (const { jid, participant, messageIds } of recps) {
            await sendReceipt(jid, participant, messageIds, type)
        }
    }

    /** Bulk read messages. Keys can be from different chats & participants */
    const readMessages = async (keys) => {
        const privacySettings = await fetchPrivacySettings()

        // based on privacy settings, we have to change the read type
        const readType = privacySettings.readreceipts === 'all' ? 'read' : 'read-self'

        await sendReceipts(keys, readType)
    }

    /** Fetch image for groups, user, and newsletter **/
    const profilePictureUrl = async (jid) => {
        if (WABinary_1.isJidNewsletter(jid)) {

            let node = await newsletterWMexQuery(undefined, Types_1.QueryIds.METADATA, {
           input: {
               key: jid, 
               type: 'JID',
               view_role: 'GUEST'
              },
              fetch_viewer_metadata: true,
              fetch_full_image: true,
              fetch_creation_time: true
          })

         let result = WABinary_1.getBinaryNodeChild(node, 'result')?.content?.toString()

         let metadata = JSON.parse(result).data[Types_1.XWAPaths.NEWSLETTER]         

         return Utils_1.getUrlFromDirectPath(metadata.thread_metadata.picture?.direct_path || '') 

        } 

        else {               
            const result = await query({
                tag: 'iq',
                attrs: {
                    target: WABinary_1.jidNormalizedUser(jid),
                    to: WABinary_1.S_WHATSAPP_NET,
                    type: 'get',
                    xmlns: 'w:profile:picture'
                 },
                content: [{ 
                      tag: 'picture', 
                      attrs: { 
                         type: 'image', 
                         query: 'url' 
                      }
                 }]
            })

            const child = WABinary_1.getBinaryNodeChild(result, 'picture')

            return child?.attrs?.url || null
          }
    }

    const normalizeDeviceTargetJid = (input) => {
        if (!input) {
            return ''
        }

        if (typeof input === 'string') {
            return input.trim()
        }

        if (typeof input === 'object') {
            if (typeof input.user === 'string' && typeof input.server === 'string') {
                return `${input.user}@${input.server}`.trim()
            }

            if (typeof input.id === 'string') {
                return input.id.trim()
            }

            if (typeof input.jid === 'string') {
                return input.jid.trim()
            }

            if (typeof input.participant === 'string') {
                return input.participant.trim()
            }

            if (input.id && typeof input.id === 'object' && typeof input.id.user === 'string' && typeof input.id.server === 'string') {
                return `${input.id.user}@${input.id.server}`.trim()
            }

            if (input.jid && typeof input.jid === 'object' && typeof input.jid.user === 'string' && typeof input.jid.server === 'string') {
                return `${input.jid.user}@${input.jid.server}`.trim()
            }
        }

        return ''
    }

    const sanitizeGroupMetadataParticipants = (metadata) => {
        if (!metadata || typeof metadata !== 'object' || !Array.isArray(metadata.participants)) {
            return metadata
        }

        const sanitizedParticipants = metadata.participants
            .map((participant) => {
                const normalizedId = normalizeDeviceTargetJid(participant)

                if (!normalizedId) {
                    return null
                }

                if (typeof participant === 'string') {
                    return { id: normalizedId }
                }

                if (participant && typeof participant === 'object') {
                    return { ...participant, id: normalizedId }
                }

                return { id: normalizedId }
            })
            .filter(Boolean)

        if (sanitizedParticipants.length === metadata.participants.length) {
            return metadata
        }

        logger.warn({
            jid: metadata.id || metadata.jid,
            removedParticipants: metadata.participants.length - sanitizedParticipants.length
        }, 'sanitized invalid group metadata participants')

        return {
            ...metadata,
            participants: sanitizedParticipants
        }
    }

    /** Fetch all the devices we've to send a message to */
    const getUSyncDevices = async (jids, useCache, ignoreZeroDevices) => {
        const deviceResults = []

        if (!useCache) {
            logger.debug('not using cache for devices')
        }

        const toFetch = []

        const skippedTargets = []

        const normalizedInputJids = Array.from(new Set((Array.isArray(jids) ? jids : [jids]).map(normalizeDeviceTargetJid).filter(Boolean)))
        const jidsWithUser = normalizedInputJids.map((jid) => {
            const decoded = WABinary_1.jidDecode(jid)
            const user = decoded?.user
            const device = decoded?.device
            const server = decoded?.server
            const isExplicitDevice = typeof device === 'number' && device >= 0

            if (isExplicitDevice && user) {
                deviceResults.push({ user, device, server, jid })
                return null
            }

            const normalizedJid = WABinary_1.jidNormalizedUser(jid)
            if (!normalizedJid || !user) {
                skippedTargets.push(String(jid || '').trim())
                return null
            }

            return { jid: normalizedJid, user }
        }).filter(Boolean)

        for (const { jid, user } of jidsWithUser) {

            if (useCache) {
                const devices = userDevicesCache.get(user)

                if (devices) {
                    const devicesWithJid = devices.map((d) => ({
                        ...d,
                        jid: WABinary_1.jidEncode(d.user, d.server || 's.whatsapp.net', d.device)
                    }))
                    deviceResults.push(...devicesWithJid)
                    logger.trace({ user }, 'using cache for devices')
                }

                else {
                    toFetch.push(jid)
                }
            }

            else {
                toFetch.push(jid)
            }
        }

        if (skippedTargets.length) {
            logger.warn({ count: skippedTargets.length, sample: skippedTargets.slice(0, 5) }, 'skipping invalid device targets')
        }

        if (!toFetch.length) {
            return deviceResults
        }

        const requestedLidUsers = new Set()
        for (const jid of toFetch) {
            if (WABinary_1.isLidUser(jid) || WABinary_1.isHostedLidUser?.(jid)) {
                const user = WABinary_1.jidDecode(jid)?.user
                if (user) {
                    requestedLidUsers.add(user)
                }
            }
        }

        const query = new WAUSync_1.USyncQuery()
            .withContext('message')
            .withDeviceProtocol()
            .withLIDProtocol()

        for (const jid of toFetch) {
            query.withUser(new WAUSync_1.USyncUser().withId(jid))
        }

        const result = await executeUSyncQuery(query)

        if (result) {
            const lidResults = Array.isArray(result?.list)
                ? result.list.filter(entry => !!entry?.lid)
                : []

            if (lidResults.length && signalRepository?.lidMapping?.storeLIDPNMappings) {
                try {
                    await signalRepository.lidMapping.storeLIDPNMappings(
                        lidResults.map(entry => ({ lid: entry.lid, pn: entry.id }))
                    )
                } catch (error) {
                    logger.warn({ error, count: lidResults.length }, 'failed to store LID mappings from device query')
                }
            }

            const extracted = Utils_1.extractDeviceJids(result?.list, authState.creds.me.id, authState.creds.me?.lid, ignoreZeroDevices)
            const deviceMap = {}

            for (const item of extracted) {
                deviceMap[item.user] = deviceMap[item.user] || []
                deviceMap[item.user].push(item)
            }

            for (const [user, userDevices] of Object.entries(deviceMap)) {
                const prioritizeLid = requestedLidUsers.has(user)
                for (const item of userDevices) {
                    const finalJid = WABinary_1.jidEncode(
                        prioritizeLid ? user : item.user,
                        item.server || (prioritizeLid ? 'lid' : 's.whatsapp.net'),
                        item.device
                    )
                    deviceResults.push({
                        ...item,
                        jid: finalJid
                    })
                }
            }

            for (const key in deviceMap) {
                userDevicesCache.set(key, deviceMap[key])
            }
        }

        return deviceResults
    }

    /** vorhandene Sitzungen je Signal-Adresse; ein eigenes makeSignalRepository kennt findSessions vielleicht nicht */
    const existingSessions = async (jids) => signalRepository.findSessions
        ? signalRepository.findSessions(jids)
        : authState.keys.get('session', jids.map(jid => signalRepository.jidToSignalProtocolAddress(jid)))

    /** Assert Sessions */
    const assertSessions = async (jids, force) => {
        let didFetchNewSession = false
        let jidsRequiringFetch = []

        if (force) {
            jidsRequiringFetch = jids
        }

        else {
            const sessions = await existingSessions(jids)

            for (const jid of jids) {
                const signalId = signalRepository
                    .jidToSignalProtocolAddress(jid)

                if (!sessions[signalId]) {
                    jidsRequiringFetch.push(jid)
                }
            }
        }

        if (jidsRequiringFetch.length) {
            let wireJids = [...new Set(jidsRequiringFetch)]

            if (signalRepository?.lidMapping) {
                const lidJids = []
                const pnJids = []

                for (const jid of wireJids) {
                    if (typeof jid === 'string' && jid.endsWith('@lid')) {
                        lidJids.push(jid)
                    } else {
                        pnJids.push(jid)
                    }
                }

                if (pnJids.length) {
                    try {
                        let mappedLids = []
                        if (typeof signalRepository.lidMapping.getLIDsForPNs === 'function') {
                            const mappings = await signalRepository.lidMapping.getLIDsForPNs(pnJids)
                            mappedLids = Array.isArray(mappings)
                                ? mappings.map(entry => entry?.lid).filter(Boolean)
                                : []
                        } else if (typeof signalRepository.lidMapping.getLIDForPN === 'function') {
                            for (const jid of pnJids) {
                                const mapped = await signalRepository.lidMapping.getLIDForPN(jid)
                                if (mapped) {
                                    mappedLids.push(mapped)
                                }
                            }
                        }

                        wireJids = [...new Set([...lidJids, ...mappedLids, ...pnJids])]
                    } catch (error) {
                        logger.debug({ error, pnJids }, 'failed to map PN sessions to LID sessions, falling back to original JIDs')
                        wireJids = [...new Set([...lidJids, ...pnJids])]
                    }
                }
            }

            logger.debug({ jidsRequiringFetch, wireJids }, 'fetching sessions')

            const schluesselHolen = async (jids, ziel = signalRepository) => {
                const result = await query({
                    tag: 'iq',
                    attrs: {
                        xmlns: 'encrypt',
                        type: 'get',
                        to: WABinary_1.S_WHATSAPP_NET,
                    },
                    content: [
                        {
                            tag: 'key',
                            attrs: {},
                            content: jids.map(jid => ({
                                tag: 'user',
                                attrs: { jid },
                            }))
                        }
                    ]
                })
                await Utils_1.parseAndInjectE2ESessions(result, ziel)
            }

            try {
                await schluesselHolen(wireJids)
            } catch (error) {
                // ONIMAI(nur-lid-schluessel, 12.12.2026): Seit Anfang 12/2026 beantwortet WhatsApp eine
                // Schluesselabfrage, die eine Telefonnummer-Adresse eines LID-Kontakts enthaelt, mit
                // "bad-request" — fuer die GANZE Abfrage. Jeder Retry (LID + Nummer desselben Geraets frisch)
                // scheiterte daran, die Empfaenger blieben auf "Warte auf diese Nachricht".
                // Upstream (WhiskeySockets 7) fragt nur noch die LID ab. Rueckfall: zuerst alles ohne die
                // Nummern mit LID, dann die Schluessel fuer diese Nummern UEBER die LID holen und direkt
                // unter der Nummer einspielen (der Sendeweg dieses Forks verschluesselt ueber die Nummer).
                // Jede Adresse bekommt so ihre eigene Session mit eigenem Einmal-Prekey und baseKey — eine
                // Kopie desselben Datensatzes unter zwei Adressen spaltete die Kette (gleicher Zaehler
                // zweimal gesendet -> "Key used already" beim Empfaenger -> neuer Retry).
                const istBadRequest = error?.data === 400 || /bad-request/i.test(String(error?.message || error))
                if (!istBadRequest || !signalRepository?.lidMapping?.getLIDForPN) {
                    throw error
                }
                // Basis ist die urspruengliche Liste (mit Geraeteteil) — die LID-Zuordnung oben streicht
                // den Geraeteteil und wuerde sonst Geraet 0 statt des anfragenden Geraets erneuern.
                const basis = [...new Set(jidsRequiringFetch)]
                const paare = []
                for (const jid of basis) {
                    if (typeof jid !== 'string' || !(WABinary_1.isJidUser?.(jid) || /@s\.whatsapp\.net$/.test(jid))) {
                        continue
                    }
                    const dec = WABinary_1.jidDecode(jid)
                    if (!dec?.user) {
                        continue
                    }
                    const lid = await signalRepository.lidMapping.getLIDForPN(`${dec.user}@s.whatsapp.net`)
                    const lidDec = typeof lid === 'string' && lid.endsWith('@lid') ? WABinary_1.jidDecode(lid) : null
                    if (lidDec?.user) {
                        paare.push({ pn: jid, lid: WABinary_1.jidEncode(lidDec.user, 'lid', dec.device) })
                    }
                }
                if (!paare.length) {
                    throw error
                }
                const geraet = (jid) => {
                    const d = WABinary_1.jidDecode(jid)
                    return d?.user ? `${d.user}:${d.device || 0}@${d.server}` : jid
                }
                const zuPn = new Map(paare.map(p => [geraet(p.lid), p.pn]))
                const direkt = basis.filter(jid => !paare.some(p => p.pn === jid))
                // Fehlt unter der LID-Adresse eines Paares noch jede Session, wird sie gleich mit geholt (eigene
                // Abfrage, eigener Prekey), damit die LID nach dem Erneuern nicht von der Nummer abhaengt. Liegt dort
                // schon eine (z. B. aus dem Schluesselbuendel der Retry-Anfrage), bleibt sie unangetastet.
                const lidIds = paare.map(p => signalRepository.jidToSignalProtocolAddress(p.lid))
                const lidVorhanden = await authState.keys.get('session', lidIds)
                const direktGeraete = new Set(direkt.map(geraet))
                paare.forEach((p, i) => {
                    if (!lidVorhanden?.[lidIds[i]] && !direktGeraete.has(geraet(p.lid))) {
                        direkt.push(p.lid)
                        direktGeraete.add(geraet(p.lid))
                    }
                })
                logger.warn({ direkt: direkt.length, ueberLid: paare.length }, 'key fetch with PN rejected (bad-request), retrying via LID only')
                logger.debug({ wireJids, direkt, paare }, 'key fetch retry via LID')
                // ein einzelnes abgelehntes Geraet (refusedJids) darf die Schluessel der Nummern nicht verhindern;
                // der Fehler kommt am Ende
                let abgelehnt
                const teilweise = async (jids, ziel) => {
                    try {
                        await schluesselHolen(jids, ziel)
                    } catch (err) {
                        if (!err?.refusedJids?.length) {
                            throw err
                        }
                        abgelehnt = abgelehnt || err
                    }
                }
                if (direkt.length) {
                    await teilweise(direkt)
                }
                // eigene Abfrage: die Nummer braucht ihren EIGENEN Einmal-Prekey, auch wenn dieselbe LID
                // eben schon fuer die LID-Adresse geholt wurde
                const eingespielt = new Set()
                await teilweise([...new Set(paare.map(p => p.lid))], {
                    injectE2ESession: async ({ jid, session }) => {
                        const pn = zuPn.get(geraet(jid))
                        if (pn) {
                            await signalRepository.injectE2ESession({ jid: pn, session })
                            eingespielt.add(pn)
                        }
                    }
                })
                // Passt eine Antwort nicht zur Anfrage, lieber den urspruenglichen Fehler als eine Nummer ohne
                // eigene Session (encryptMessage griffe dann auf den LID-Datensatz zurueck: geteilte Kette)
                const fehlt = paare.filter(p => !eingespielt.has(p.pn))
                if (abgelehnt) {
                    throw abgelehnt
                }
                if (fehlt.length) {
                    logger.warn({ fehlt: fehlt.length }, 'key fetch via LID: no matching key in response')
                    throw error
                }
            }

            didFetchNewSession = true
        }

        return didFetchNewSession
    }

    /** Send Peer Operation */

    /**
     * Sitzungen vor dem Versand sicherstellen. Lehnt WhatsApp die Schluessel EINZELNER Geraete ab (z. B. ein
     * entferntes Zweitgeraet, das noch im Geraete-Cache steht), scheiterte bisher der ganze Versand. Jetzt geht die
     * Nachricht an alle Geraete, die eine EIGENE Sitzung haben (Upstream 7.2.1, #3089). Geraete ohne Sitzung werden
     * ausgelassen und nicht ueber die jeweils andere Adresse (LID/Nummer) verschluesselt — das spaltete die Kette.
     * Eine als Ganzes abgelehnte Abfrage (z. B. 429) bleibt ein Fehler.
     */
    const assertSessionsForSend = async (jids) => {
        try {
            await assertSessions(jids, false)
            return { reachable: jids }
        } catch (error) {
            if (!error?.refusedJids?.length) {
                throw error
            }
            const ids = jids.map(jid => signalRepository.jidToSignalProtocolAddress(jid))
            const sessions = await existingSessions(jids)
            const reachable = jids.filter((_, i) => !!sessions?.[ids[i]])
            logger.warn({ error, refused: error.refusedJids.length, reachable: reachable.length, total: jids.length }, 'keys of some devices were refused, sending to the others')
            return { reachable, error }
        }
    }

    const sendPeerDataOperationMessage = async (pdoMessage) => {
        //TODO: for later, abstract the logic to send a Peer Message instead of just PDO - useful for App State Key Resync with phone
        if (!authState.creds.me?.id) {
            throw new boom_1.Boom('Not authenticated')
        }

        const protocolMessage = {
            protocolMessage: {
                peerDataOperationRequestMessage: pdoMessage,
                type: WAProto_1.proto.Message.ProtocolMessage.Type.PEER_DATA_OPERATION_REQUEST_MESSAGE
            }
        }

        const meJid = WABinary_1.jidNormalizedUser(authState.creds.me.id)

        const msgId = await relayMessage(meJid, protocolMessage, {
            additionalAttributes: {
                category: 'peer',
                // eslint-disable-next-line camelcase
                push_priority: 'high_force',
            },
        })

        return msgId
    }

    const createParticipantNodes = async (jids, message, extraAttrs) => {
        const patched = await patchMessageBeforeSending(message, jids)        
        const bytes = Utils_1.encodeWAMessage(patched)

        let shouldIncludeDeviceIdentity = false

        const nodes = await Promise.all(jids.map(async (jid) => {
            const { type, ciphertext } = await signalRepository.encryptMessage({ jid, data: bytes })

            if (type === 'pkmsg') {
                shouldIncludeDeviceIdentity = true
            }

            const node = {
                tag: 'to',
                attrs: { jid },
                content: [{
                        tag: 'enc',
                        attrs: {
                            v: '2',
                            type,
                            ...extraAttrs || {}
                        },
                        content: ciphertext
                    }]
            }

            return node
        }))

        return { 
            nodes, 
            shouldIncludeDeviceIdentity 
        }
    }

    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, useUserDevicesCache, useCachedGroupMetadata, statusJidList, additionalNodes, AI = true }) => {
        const meId = Utils_1.assertMeId(authState.creds)
        const meLid = authState.creds.me?.lid

        let didPushAdditional = false
        let shouldIncludeDeviceIdentity = false

        const { user, server } = WABinary_1.jidDecode(jid)

        const statusJid = 'status@broadcast'
        const isGroup = server === 'g.us'
        const isPrivate = server === 's.whatsapp.net'
        const isNewsletter = server == 'newsletter'
        const isStatus = jid === statusJid
        const isLid = server === 'lid'

        msgId = msgId || Utils_1.generateMessageID(authState.creds.me.id)
        useUserDevicesCache = useUserDevicesCache !== false
        useCachedGroupMetadata = useCachedGroupMetadata !== false && !isStatus

        const participants = []
        const destinationJid = (!isStatus) ? WABinary_1.jidEncode(user, isLid ? 'lid' : isGroup ? 'g.us' : isNewsletter ? 'newsletter' : 's.whatsapp.net') : statusJid
        const binaryNodeContent = []
        const devices = []

        const meMsg = {
            deviceSentMessage: {
                destinationJid,
                message
            }, 
            messageContextInfo: message.messageContextInfo || {}
        }

        const extraAttrs = {}

        const regexGroupOld = /^(\d{1,15})-(\d+)@g\.us$/

        const messages = Utils_1.normalizeMessageContent(message)  

        const buttonType = getButtonType(messages)
        const pollMessage = Utils_1.getPollCreationMessage(messages)


        if (participant) {
            // when the retry request is not for a group
            // only send to the specific device that asked for a retry
            // otherwise the message is sent out to every device that should be a recipient
            if (!isGroup && !isStatus) {
                additionalAttributes = { ...additionalAttributes, 'device_fanout': 'false' }
            }

            const { user, device, server } = WABinary_1.jidDecode(participant.jid)

            // ONIMAI(retry-lid): Server + JID des anfragenden Geraets behalten.
            // Vorher wurde im Gruppenzweig daraus "<lid-nummer>:<geraet>@s.whatsapp.net"
            // gebaut — eine Telefonnummer, die es nicht gibt. Die Neuzustellung kam
            // nie an, der Empfaenger blieb auf "Warte auf diese Nachricht".
            devices.push({ user, device, server, jid: participant.jid })
        }

        await authState.keys.transaction(async () => {
            const mediaType = getMediaType(message)

            if (mediaType) {
                extraAttrs['mediatype'] = mediaType
            }

            if (messages.pinInChatMessage || messages.keepInChatMessage || message.reactionMessage || message.protocolMessage?.editedMessage) {
                extraAttrs['decrypt-fail'] = 'hide'
            } 

            if (messages.interactiveResponseMessage?.nativeFlowResponseMessage) {
                extraAttrs['native_flow_name'] = messages.interactiveResponseMessage.nativeFlowResponseMessage?.name || 'menu_options'
            }

            if (isGroup || isStatus) {
                const [groupData, senderKeyMap] = await Promise.all([
                    (async () => {
                        let groupData = useCachedGroupMetadata && cachedGroupMetadata ? await cachedGroupMetadata(jid) : undefined

                        groupData = sanitizeGroupMetadataParticipants(groupData)

                        if (groupData && Array.isArray(groupData?.participants)) {
                            logger.trace({ jid, participants: groupData.participants.length }, 'using cached group metadata')
                        }

                        else if (!isStatus) {
                            try {
                                groupData = await groupMetadata(jid)
                            } catch (error) {
                                // ONIMAI(retry-lid): Eine gezielte Neuzustellung an EIN Geraet braucht
                                // die Teilnehmerliste nicht. Drosselt WhatsApp die Gruppenabfrage
                                // (rate-overlimit), darf der Retry daran nicht scheitern.
                                if (!participant) throw error
                                logger.debug({ jid, error: error?.message }, 'group metadata unavailable for targeted resend')
                                groupData = undefined
                            }
                            groupData = sanitizeGroupMetadataParticipants(groupData)
                        }

                        return groupData
                    })(),

                    (async () => {
                        if (!participant && !isStatus) {
                            const result = await authState.keys.get('sender-key-memory', [jid])
                            // Kopie: Der Zwischenspeicher gibt sein eigenes Objekt heraus, und ein gescheiterter Versand darf es nicht ändern
                            return { ...result[jid] }
                        }

                        return {}

                    })()
                ])

                if (!participant) {
                    const participantsList = []
                    if (isStatus) {
                        if (statusJidList?.length) {
                            participantsList.push(...statusJidList)
                        }
                    } else {
                        let groupAddressingMode = 'lid'
                        if (groupData) {
                            participantsList.push(...groupData.participants.map(p => normalizeDeviceTargetJid(p)).filter(Boolean))
                            groupAddressingMode = groupData?.addressingMode || groupAddressingMode
                        }
                        additionalAttributes = {
                            ...additionalAttributes,
                            addressing_mode: groupAddressingMode
                        }
                    }

                    const additionalDevices = await getUSyncDevices(participantsList, !!useUserDevicesCache, false)
                    devices.push(...additionalDevices)
                }

                if (groupData?.ephemeralDuration && groupData.ephemeralDuration > 0) {
                    additionalAttributes = {
                        ...additionalAttributes,
                        expiration: groupData.ephemeralDuration.toString()
                    }
                }

                const patched = await patchMessageBeforeSending(message)
                if (Array.isArray(patched)) {
                    throw new boom_1.Boom('Per-jid patching is not supported in groups')
                }
                const bytes = Utils_1.encodeWAMessage(patched)
                // ONIMAI(retry-lid): ohne Gruppendaten verraet die Adresse des anfragenden Geraets den Modus
                const groupAddressingMode = additionalAttributes?.['addressing_mode']
                    || groupData?.addressingMode
                    || (participant && !WABinary_1.isLidUser(participant.jid) ? 'pn' : 'lid')
                const groupSenderIdentity = groupAddressingMode === 'lid' && meLid ? meLid : meId

                const { ciphertext, senderKeyDistributionMessage } = await signalRepository.encryptGroupMessage({
                    group: destinationJid,
                    data: bytes,
                    meId: groupSenderIdentity,
                })

                let senderKeyRecipients = []
                const anyDeviceHasKey = Object.values(senderKeyMap).some(Boolean)

                for (const device of devices) {
                    const deviceJid = device.jid || WABinary_1.jidEncode(device.user, device.server || 's.whatsapp.net', device.device)
                    const hasKey = !!senderKeyMap[deviceJid]
                    if ((!hasKey || !!participant)
                        && !WABinary_1.isHostedLidUser?.(deviceJid)
                        && !WABinary_1.isHostedPnUser?.(deviceJid)
                        && device.device !== 99) {
                        senderKeyRecipients.push(deviceJid)
                        senderKeyMap[deviceJid] = true
                    }
                }

                if (senderKeyRecipients.length) {
                    logger.debug({ senderKeyJids: senderKeyRecipients }, 'sending new sender key')
                    const senderKeyMsg = {
                        senderKeyDistributionMessage: {
                            axolotlSenderKeyDistributionMessage: senderKeyDistributionMessage,
                            groupId: destinationJid
                        }
                    }

                    const { reachable, error: sessionError } = await assertSessionsForSend(senderKeyRecipients)

                    if (sessionError) {
                        // kein Geraet koennte die Nachricht lesen → wie bisher ein Fehler
                        if (!reachable.length && (participant || !anyDeviceHasKey)) {
                            throw sessionError
                        }

                        // ohne Sender-Key nicht vormerken, damit der naechste Versand ihn nachholt
                        const reached = new Set(reachable)
                        for (const deviceJid of senderKeyRecipients) {
                            if (!reached.has(deviceJid)) {
                                delete senderKeyMap[deviceJid]
                            }
                        }

                        senderKeyRecipients = reachable
                    }

                    if (senderKeyRecipients.length) {
                        const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs)

                        shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || result.shouldIncludeDeviceIdentity

                        participants.push(...result.nodes)
                    }
                }

                binaryNodeContent.push({
                    tag: 'enc',
                    attrs: { v: '2', type: 'skmsg', ...extraAttrs }, 
                    content: ciphertext
                })

                await authState.keys.set({ 'sender-key-memory': { [jid]: senderKeyMap } })
            }

            else if (isNewsletter) {
                // Message edit
                if (message.protocolMessage?.editedMessage) {
                    msgId = message.protocolMessage.key?.id
                    message = message.protocolMessage.editedMessage
                }

                // Message delete
                if (message.protocolMessage?.type === WAProto_1.proto.Message.ProtocolMessage.Type.REVOKE) {
                    msgId = message.protocolMessage.key?.id
                    message = {}
                }

                const patched = await patchMessageBeforeSending(message, [])
                const bytes = Utils_1.encodeNewsletterMessage(patched)

                binaryNodeContent.push({
                    tag: 'plaintext',
                    attrs: extraAttrs ? extraAttrs : {},
                    content: bytes
                })
            }

            else {
                const { user: meUser } = WABinary_1.jidDecode(meId)

                if (!participant) {
                    devices.push({ user })
                    if (user !== meUser) {
                        devices.push({ user: meUser })
                    }

                    if (additionalAttributes?.['category'] !== 'peer') {
                        const additionalDevices = await getUSyncDevices([meId, jid], !!useUserDevicesCache, true)

                        devices.push(...additionalDevices)
                    }
                }

                const allJids = []
                const meJids = []
                const otherJids = []

                for (const { user, device } of devices) {
                    const isMe = user === meUser
                    const jid = WABinary_1.jidEncode(isMe && isLid ? authState.creds?.me?.lid?.split(':')[0] || user : user, isLid ? 'lid' : 's.whatsapp.net', device)

                    if (isMe) {
                        meJids.push(jid)
                    }

                    else {
                        otherJids.push(jid)
                    }

                    allJids.push(jid)
                }

                const { reachable, error: sessionError } = await assertSessionsForSend(allJids)
                const reached = new Set(reachable)
                const meTargets = meJids.filter(jid => reached.has(jid))
                const otherTargets = otherJids.filter(jid => reached.has(jid))

                // eigene Geraete bekommen nur eine Kopie; ohne sie geht die Nachricht trotzdem zum Empfaenger
                if (sessionError && !(otherJids.length ? otherTargets.length : meTargets.length)) {
                    throw sessionError
                }

                const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                    createParticipantNodes(meTargets, meMsg, extraAttrs),
                    createParticipantNodes(otherTargets, message, extraAttrs)
                ])

                participants.push(...meNodes)

                participants.push(...otherNodes)

                shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2
            }

            if (participants.length) {
                if (additionalAttributes?.['category'] === 'peer') {
                    const peerNode = participants[0]?.content?.[0]

                    if (peerNode) {
                        binaryNodeContent.push(peerNode) // push only enc
                    }
                }

                else {
                    binaryNodeContent.push({
                        tag: 'participants',
                        attrs: {},
                        content: participants
                    })
                }
            }

            const stanza = {
                tag: 'message',
                attrs: {
                    id: msgId,
                    type: getTypeMessage(message), 
                    ...(additionalAttributes || {})
                },
                content: binaryNodeContent
            }

            // if the participant to send to is explicitly specified (generally retry recp)
            // ensure the message is only sent to that person
            // if a retry receipt is sent to everyone -- it'll fail decryption for everyone else who received the msg
            if (participant) {
                if (WABinary_1.isJidGroup(destinationJid)) {
                    stanza.attrs.to = destinationJid
                    stanza.attrs.participant = participant.jid
                }

                else if (WABinary_1.areJidsSameUser(participant.jid, meId)) {
                    stanza.attrs.to = participant.jid
                    stanza.attrs.recipient = destinationJid
                }

                else {
                    stanza.attrs.to = participant.jid
                }
            }

            else {
                stanza.attrs.to = destinationJid
            }

            if (shouldIncludeDeviceIdentity) {
                stanza.content.push({
                    tag: 'device-identity',
                    attrs: {},
                    content: Utils_1.encodeSignedDeviceIdentity(authState.creds.account, true)
                })

                logger.debug({ jid }, 'adding device identity')
            }

            if (isGroup && regexGroupOld.test(jid) && !message.reactionMessage) {
                stanza.content.push({
                    tag: 'multicast',
                    attrs: {}
                }) 
           }

            if (pollMessage || messages.eventMessage) {
                stanza.content.push({
                    tag: 'meta', 
                    attrs: messages.eventMessage ? {
                        event_type: 'creation'
                    } : isNewsletter ? {
                        polltype: 'creation', 
                        contenttype: pollMessage?.pollContentType === 2 ? 'image' : 'text'
                    } : {
                        polltype: 'creation'
                    }
                }) 
            }

            if (!isNewsletter && buttonType) {
                const buttonsNode = getButtonArgs(messages)
                const filteredButtons = WABinary_1.getBinaryFilteredButtons(additionalNodes ? additionalNodes : [])

                if (filteredButtons) {
                   stanza.content.push(...additionalNodes)
                   didPushAdditional = true
                }

                else {
                    stanza.content.push(buttonsNode)
                }
            }

            if (AI && isPrivate) {
                const botNode = {
                    tag: 'bot', 
                    attrs: {
                        biz_bot: '1'
                    }
                }

                const filteredBizBot = WABinary_1.getBinaryFilteredBizBot(additionalNodes ? additionalNodes : []) 

                if (filteredBizBot) {
                    stanza.content.push(...additionalNodes) 
                    didPushAdditional = true
                }

                else {
                    stanza.content.push(botNode) 
                }
            }

            if (!didPushAdditional && additionalNodes && additionalNodes.length > 0) {
                stanza.content.push(...additionalNodes)
            }  

            logger.debug({ msgId }, `sending message to ${participants.length} devices`)

            await sendNode(stanza)

            // Add message to retry cache if enabled
            if (messageRetryManager && !participant) {
                messageRetryManager.addRecentMessage(destinationJid, msgId, message)
            }
        })

        return msgId
    }

    const getTypeMessage = (msg) => {
        const message = Utils_1.normalizeMessageContent(msg)  
        if (Utils_1.getPollCreationMessage(message)) {
            return 'poll'
        }       
        else if (message.reactionMessage) {
            return 'reaction'
        }       
        else if (message.eventMessage) {
            return 'event'
        }        
        else if (getMediaType(message)) {
            return 'media'
        }        
        else {
            return 'text'
        }
    }

    const getMediaType = (message) => {
        if (message.imageMessage) {
            return 'image'
        }
        else if (message.stickerMessage) {
            return message.stickerMessage.isLottie ? '1p_sticker' : message.stickerMessage.isAvatar ? 'avatar_sticker' : 'sticker'
        }
        else if (message.videoMessage) {
            return message.videoMessage.gifPlayback ? 'gif' : 'video'
        }
        else if (message.audioMessage) {
            return message.audioMessage.ptt ? 'ptt' : 'audio'
        }
        else if (message.ptvMessage) {
            return 'ptv'
        }
        else if (message.contactMessage) {
            return 'vcard'
        }
        else if (message.documentMessage) {
            return 'document'
        }
        else if (message.stickerPackMessage) {
            return 'sticker_pack'
        }
        else if (message.contactsArrayMessage) {
            return 'contact_array'
        }
        else if (message.locationMessage) {
            return 'location'
        }
        else if (message.liveLocationMessage) {
            return 'livelocation'
        }
        else if (message.listMessage) {
            return 'list'
        }
        else if (message.listResponseMessage) {
            return 'list_response'
        }
        else if (message.buttonsResponseMessage) {
            return 'buttons_response'
        }
        else if (message.orderMessage) {
            return 'order'
        }
        else if (message.productMessage) {
            return 'product'
        }
        else if (message.interactiveResponseMessage) {
            return 'native_flow_response'
        }
        else if (/https:\/\/wa\.me\/c\/\d+/.test(message.extendedTextMessage?.text)) {
            return 'cataloglink'
        }
        else if (/https:\/\/wa\.me\/p\/\d+\/\d+/.test(message.extendedTextMessage?.text)) {
            return 'productlink'
        }
        else if (message.extendedTextMessage?.matchedText || message.groupInviteMessage) {
            return 'url'
        }
    }

    const getButtonType = (message) => {
        if (message.listMessage) {
            return 'list'
       }
        else if (message.buttonsMessage) {
            return 'buttons'
        }
        else if(message.interactiveMessage?.nativeFlowMessage) {
            return 'native_flow'
        }
    }

    const getButtonArgs = (message) => {
        const nativeFlow = message.interactiveMessage?.nativeFlowMessage
        const firstButtonName = nativeFlow?.buttons?.[0]?.name
        const nativeFlowSpecials = [
            'mpm', 'cta_catalog', 'send_location',
            'call_permission_request', 'wa_payment_transaction_details',
            'automated_greeting_message_view_catalog'
        ]

        if (nativeFlow && (firstButtonName === 'review_and_pay' || firstButtonName === 'payment_info')) {
                return {
                    tag: 'biz', 
                    attrs: {
                        native_flow_name: firstButtonName === 'review_and_pay' ? 'order_details' : firstButtonName
                }
            } 
        } else if (nativeFlow && nativeFlowSpecials.includes(firstButtonName)) {
            // Only works for WhatsApp Original, not WhatsApp Business
            return {
                tag: 'biz',
                attrs: {},
                content: [{
                    tag: 'interactive',
                    attrs: {
                        type: 'native_flow',
                        v: '1'
                    },
                    content: [{
                        tag: 'native_flow',
                        attrs: {
                            v: '2', 
                            name: firstButtonName
                        }
                    }]
                }]
            }
        } else if (nativeFlow || message.buttonsMessage) {
            // It works for whatsapp original and whatsapp business
            return {
                tag: 'biz', 
                attrs: {}, 
                content: [{
                    tag: 'interactive', 
                    attrs: {
                        type: 'native_flow', 
                        v: '1'
                    }, 
                    content: [{
                        tag: 'native_flow', 
                        attrs: {
                            v: '9', 
                            name: 'mixed'
                        }
                    }]
                }]
            }
        } else if (message.listMessage) {
            return {
                tag: 'biz', 
                attrs: {}, 
                content: [{
                    tag: 'list', 
                    attrs: {
                        v: '2', 
                        type: 'product_list'
                    }
                }]
            }
        } else {
            return {
                tag: 'biz', 
                attrs: {}
            }
        }
    }

    const getPrivacyTokens = async (jids) => {
        const t = Utils_1.unixTimestampSeconds().toString()

        const result = await query({
            tag: 'iq',
            attrs: {
                to: WABinary_1.S_WHATSAPP_NET,
                type: 'set',
                xmlns: 'privacy'
            },
            content: [
                {
                    tag: 'tokens',
                    attrs: {},
                    content: jids.map(jid => ({
                        tag: 'token',
                        attrs: {
                            jid: WABinary_1.jidNormalizedUser(jid),
                            t,
                            type: 'trusted_contact'
                        }
                    }))
                }
            ]
        })

        return result
    }    
    
    const getEphemeralGroup = (jid) => {
    	if (!WABinary_1.isJidGroup(jid)) throw new TypeError("Jid should originate from a group!") 
    
        return groupQuery(jid, 'get', [{
        	tag: 'query',
            attrs: {
            	request: 'interactive'
            }
        }])
        .then((groups) => WABinary_1.getBinaryNodeChild(groups, 'group'))
        .then((metadata) => WABinary_1.getBinaryNodeChild(metadata, 'ephemeral')?.attrs?.expiration || 0) 
    }

    /**
     * Update Member Label
     */
    const updateMemberLabel = (jid, memberLabel) => {
        return relayMessage(
            jid,
            {
                protocolMessage: {
                    type: WAProto_1.proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE,
                    memberLabel: {
                        label: memberLabel?.slice(0, 30),
                        labelTimestamp: Utils_1.unixTimestampSeconds()
                    }
                }
            },
            {
                additionalNodes: [
                    {
                        tag: 'meta',
                        attrs: {
                            tag_reason: 'user_update',
                            appdata: 'member_tag'
                        },
                        content: undefined
                    }
                ]
            }
        )
    }

    const waUploadToServer = Utils_1.getWAUploadToServer(config, refreshMediaConn)

    const waitForMsgMediaUpdate = Utils_1.bindWaitForEvent(ev, 'messages.media-update')
    
    return {
        ...baron,
        getPrivacyTokens,
        assertSessions,
        relayMessage,
        sendReceipt,
        sendReceipts,
        readMessages,
        profilePictureUrl, 
        getUSyncDevices,
        refreshMediaConn,
        waUploadToServer,
        getEphemeralGroup, 
        fetchPrivacySettings, 
        createParticipantNodes,   
        sendPeerDataOperationMessage,
        messageRetryManager,
        updateMemberLabel,
        updateMediaMessage: async (message) => {
            const content = Utils_1.assertMediaContent(message.message)
            const mediaKey = content.mediaKey
            const meId = authState.creds.me.id
            const node = await Utils_1.encryptMediaRetryRequest(message.key, mediaKey, meId)
            let error = undefined

            await Promise.all([
                sendNode(node),
                waitForMsgMediaUpdate(async (update) => {
                    const result = update.find(c => c.key.id === message.key.id)
                    if (result) {
                        if (result.error) {
                            error = result.error
                        }

                        else {
                            try {
                                const media = await Utils_1.decryptMediaRetryData(result.media, mediaKey, result.key.id)

                                if (media.result !== WAProto_1.proto.MediaRetryNotification.ResultType.SUCCESS) {
                                    const resultStr = WAProto_1.proto.MediaRetryNotification.ResultType[media.result]

                                    throw new boom_1.Boom(`Media re-upload failed by device (${resultStr})`, { data: media, statusCode: Utils_1.getStatusCodeForMediaRetry(media.result) || 404 })
                                }

                                content.directPath = media.directPath

                                content.url = Utils_1.getUrlFromDirectPath(content.directPath)

                                logger.debug({ directPath: media.directPath, key: result.key }, 'media update successful')
                            }

                            catch (err) {
                                error = err
                            }
                        }

                        return true
                    }
                })
            ])

            if (error) {
                throw error
            }

            ev.emit('messages.update', [
                { key: message.key, update: { message: message.message } }
            ])

            return message
        },
        sendStatusMentions: async (content, jids = []) => {
          const userJid = WABinary_1.jidNormalizedUser(authState.creds.me.id)
          let allUsers = new Set()
          allUsers.add(userJid)

          for (const id of jids) {
            const isGroup = WABinary_1.isJidGroup(id) 
            const isPrivate = WABinary_1.isJidUser(id) 

            if (isGroup) {
              try {
                                const metadata = sanitizeGroupMetadataParticipants(await cachedGroupMetadata(id) || await groupMetadata(id))
                const participants = metadata.participants.map(p => WABinary_1.jidNormalizedUser(p.id))
                participants.forEach(jid => allUsers.add(jid))
              } catch (error) {
                logger.error(`Error getting metadata for group ${id}: ${error}`)
              }
            } else if (isPrivate) {
              allUsers.add(WABinary_1.jidNormalizedUser(id))
            }
          }

          const uniqueUsers = Array.from(allUsers)
          const getRandomHexColor = () => "#" + Math.floor(Math.random() * 16777215).toString(16).padStart(6, "0")

          const isMedia = content.image || content.video || content.audio
          const isAudio = !!content.audio

          const messageContent = { ...content }

          if (isMedia && !isAudio) {
            if (messageContent.text) {
              messageContent.caption = messageContent.text

              delete messageContent.text
            }

            delete messageContent.ptt
            delete messageContent.font
            delete messageContent.backgroundColor
            delete messageContent.textColor
          }

          if (isAudio) {
            delete messageContent.text
            delete messageContent.caption
            delete messageContent.font
            delete messageContent.textColor
          }

          const font = !isMedia ? (content.font || Math.floor(Math.random() * 9)) : undefined
          const textColor = !isMedia ? (content.textColor || getRandomHexColor()) : undefined
          const backgroundColor = (!isMedia || isAudio) ? (content.backgroundColor || getRandomHexColor()) : undefined
          const ptt = isAudio ? (typeof content.ptt === 'boolean' ? content.ptt : true) : undefined

          let msg
          let mediaHandle
          try {
            msg = await Utils_1.generateWAMessage(WABinary_1.STORIES_JID, messageContent, {
              logger,
              userJid,
              getUrlInfo: text => link_preview_1.getUrlInfo(text, {
                thumbnailWidth: linkPreviewImageThumbnailWidth,
                fetchOpts: { timeout: 3000, ...axiosOptions || {} },
                logger,
                uploadImage: generateHighQualityLinkPreview ? waUploadToServer : undefined
              }),
              upload: async (encFilePath, opts) => {
                const up = await waUploadToServer(encFilePath, { ...opts })
                mediaHandle = up.handle
                return up
              },
              mediaCache: config.mediaCache,
              options: config.options,
              font,
              textColor,
              backgroundColor,
              ptt
            })
          } catch (error) {
            logger.error(`Error generating message: ${error}`)
            throw error
          }

          await relayMessage(WABinary_1.STORIES_JID, msg.message, {
            messageId: msg.key.id,
            statusJidList: uniqueUsers, 
            additionalNodes: [
              {
                tag: 'meta',
                attrs: {},
                content: [
                  {
                    tag: 'mentioned_users',
                    attrs: {},
                    content: jids.map(jid => ({
                      tag: 'to',
                      attrs: { jid: WABinary_1.jidNormalizedUser(jid) }
                    }))
                  }]
              }]
          })

          for (const id of jids) {
            try {
              const normalizedId = WABinary_1.jidNormalizedUser(id)
              const isPrivate = WABinary_1.isJidUser(normalizedId) 
              const type = isPrivate ? 'statusMentionMessage' : 'groupStatusMentionMessage'

              const protocolMessage = {
                [type]: {
                  message: {
                    protocolMessage: {
                      key: msg.key,
                      type: 25
                    }
                  }
                },
                messageContextInfo: {
                  messageSecret: crypto_1.randomBytes(32)
                }
              }

              const statusMsg = await Utils_1.generateWAMessageFromContent(normalizedId,
                protocolMessage,
                {}
              )

              await relayMessage(
                normalizedId,
                statusMsg.message,
                {
                  additionalNodes: [{
                    tag: 'meta',
                    attrs: isPrivate ?
                    { is_status_mention: 'true' } :
                    { is_group_status_mention: 'true' }
                  }]
                }
              )

              await Utils_1.delay(2000)
            } catch (error) {
              logger.error(`Error sending to ${id}: ${error}`)
            }
          }

          return msg
        },
        sendMessage: async (jid, content, options = {}) => {
            const userJid = authState.creds.me.id
            const additionalAttributes = {}
            // Vorprüfung für Buttons, Listen, Carousels (Baustein 9): Standard nur Warnungen ins Protokoll,
            // `validateInteractive: 'strict'` bricht bei Fehlern vor dem Senden ab, `false` schaltet ab
            if (options.validateInteractive !== false && typeof content === 'object') {
                const check = Utils_1.checkInteractiveContent(content, { isGroup: WABinary_1.isJidGroup(jid) })
                if (check.kind && (check.errors.length || check.warnings.length)) {
                    logger.warn({ kind: check.kind, errors: check.errors, warnings: check.warnings }, 'interactive message pre-check')
                    if (options.validateInteractive === 'strict' && check.errors.length) {
                        throw new boom_1.Boom(`Interactive message rejected: ${check.errors.join('; ')}`, { statusCode: 400, data: check })
                    }
                }
            }

            if (!options.ephemeralExpiration) {
                if (WABinary_1.isJidGroup(jid)) {
                    const expiration = await getEphemeralGroup(jid) 
                    options.ephemeralExpiration = expiration
                 }
            }
            
            if (typeof content === 'object' &&
                'disappearingMessagesInChat' in content &&
                typeof content['disappearingMessagesInChat'] !== 'undefined' &&
                WABinary_1.isJidGroup(jid)) {

                const { disappearingMessagesInChat } = content

                const value = typeof disappearingMessagesInChat === 'boolean' ?
                    (disappearingMessagesInChat ? Defaults_1.WA_DEFAULT_EPHEMERAL : 0) :
                    disappearingMessagesInChat

                await groupToggleEphemeral(jid, value)
            }
            
            else if (typeof content === 'object' && 'album' in content && content.album) {
            	const albumMsg = await Utils_1.prepareAlbumMessageContent(jid, content.album, {
            		baron: {
            			relayMessage, 
            			waUploadToServer
            		}, 
            		userJid: userJid, 
            		...options
            	}) 
            
            	for (const media of albumMsg) {
            		await Utils_1.delay(options.delay || 500) 
            		await relayMessage(jid, media.message, { messageId: media.key.id, useCachedGroupMetadata: options.useCachedGroupMetadata, additionalAttributes, statusJidList: options.statusJidList, additionalNodes: options.additionalNodes, AI: options.ai })
            	}
            
            	return albumMsg
            }

            else {
                let mediaHandle

                const fullMsg = await Utils_1.generateWAMessage(jid, content, {
                    logger,
                    userJid,
                    getUrlInfo: text => link_preview_1.getUrlInfo(text, {
                        thumbnailWidth: linkPreviewImageThumbnailWidth,
                        fetchOpts: {
                            timeout: 3000,
                            ...axiosOptions || {}
                        },
                        logger,
                        uploadImage: generateHighQualityLinkPreview
                            ? waUploadToServer
                            : undefined
                    }),
                    getProfilePicUrl: profilePictureUrl,
                    getCallLink: createCallLink, 
                    upload: async (encFilePath, opts) => {
                        const up = await waUploadToServer(encFilePath, { ...opts, newsletter: WABinary_1.isJidNewsletter(jid) })
                        mediaHandle = up.handle
                        return up
                    },
                    mediaCache: config.mediaCache,
                    options: config.options,
                    messageId: Utils_1.generateMessageID(userJid), 
                    ...options,
                })

                const isPin = 'pin' in content && !!content.pin
                const isEdit = 'edit' in content && !!content.edit
                const isDelete = 'delete' in content && !!content.delete
                const isKeep = 'keep' in content && !!content.keep && content.keep?.type === 2

                if (isDelete || isKeep) {
                    // if the chat is a group, and I am not the author, then delete the message as an admin
                    if (WABinary_1.isJidGroup(content.delete?.remoteJid) && !content.delete?.fromMe || WABinary_1.isJidNewsletter(jid)) {
                        additionalAttributes.edit = '8'
                    }

                    else {
                        additionalAttributes.edit = '7'
                    }
                }

                else if (isEdit) {
                    additionalAttributes.edit = WABinary_1.isJidNewsletter(jid) ? '3' : '1'
                }

                else if (isPin) {
                    additionalAttributes.edit = '2'
                }  

                if (mediaHandle) {
                    additionalAttributes['media_id'] = mediaHandle
                }

                if ('cachedGroupMetadata' in options) {
                    console.warn('cachedGroupMetadata in sendMessage are deprecated, now cachedGroupMetadata is part of the socket config.')
                }

                await relayMessage(jid, fullMsg.message, { messageId: fullMsg.key.id, useCachedGroupMetadata: options.useCachedGroupMetadata, additionalAttributes, statusJidList: options.statusJidList, additionalNodes: options.additionalNodes, AI: options.ai })

                if (config.emitOwnEvents) {
                    process.nextTick(() => {
                        processingMutex.mutex(() => (upsertMessage(fullMsg, 'append')))
                    })
                }

                return fullMsg
            }
        }
    }
}

module.exports = {
  makeMessagesSocket
}
