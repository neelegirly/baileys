"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const crypto_1 = require("crypto")
const url_1 = require("url")
const util_1 = require("util")
const WAProto_1 = require("../../WAProto")
const Defaults_1 = require("../Defaults")
const Types_1 = require("../Types")
const Utils_1 = require("../Utils")
const WABinary_1 = require("../WABinary")
const BinaryInfo_1 = require("../WAM/BinaryInfo")
const USyncQuery_1 = require("../WAUSync/USyncQuery")
const USyncUser_1 = require("../WAUSync/USyncUser")
const Client_1 = require("./Client")
const mex_1 = require("./mex")

/** laengster Abstand zwischen zwei Versuchen, nachdem eine offline_batch-Anfrage nicht gesendet werden konnte */
const OFFLINE_BATCH_RETRY_MAX_MS = 30000

/**
 * Connects to WA servers and performs:
 * - simple queries (no retry mechanism, wait for connection establishment)
 * - listen to messages and emit events
 * - query phone connection
 */
const makeSocket = (config) => {
    const { waWebSocketUrl, connectTimeoutMs, logger, keepAliveIntervalMs, browser, auth: authState, printQRInTerminal, defaultQueryTimeoutMs, transactionOpts, qrTimeout, makeSignalRepository } = config
    
    const url = typeof waWebSocketUrl === 'string' ? new url_1.URL(waWebSocketUrl) : waWebSocketUrl
    
    if (config.mobile || url.protocol === 'tcp:') {
        throw new boom_1.Boom('Mobile API is not supported anymore', { statusCode: Types_1.DisconnectReason.loggedOut })
    }
    
    if (url.protocol === 'wss' && authState?.creds?.routingInfo) {
        url.searchParams.append('ED', authState.creds.routingInfo.toString('base64url'))
    }
    
    const ws = new Client_1.WebSocketClient(url, config)
    
    ws.connect()
    const ev = Utils_1.makeEventBuffer(logger)
    const publicWAMBuffer = new BinaryInfo_1.BinaryInfo()
    
    /** ephemeral key pair used to encrypt/decrypt communication. Unique for each connection */
    const ephemeralKeyPair = Utils_1.Curve.generateKeyPair()
    
    /** WA noise protocol wrapper */
    const noise = Utils_1.makeNoiseHandler({
        keyPair: ephemeralKeyPair,
        NOISE_HEADER: Defaults_1.NOISE_WA_HEADER,
        logger,
        routingInfo: authState?.creds?.routingInfo,
        certificateRoot: config.noiseCertificateRoot
    })
    
    const { creds } = authState
    
    // add transaction capability
    const keys = Utils_1.addTransactionCapability(authState.keys, logger, transactionOpts)
    // pnFromLIDUSync wird spÃ¤ter definiert, daher temporÃ¤r undefined
    let signalRepository
    const initSignalRepository = () => {
        signalRepository = makeSignalRepository({ creds, keys }, logger, pnFromLIDUSync)
    }
    
    let lastDateRecv
    let epoch = 1
    let keepAliveReq
    /** zählt hoch bei jedem Start/Ende des Keep-alive; ein später Fehler eines alten Pings beendet so keine neue Verbindung */
    let keepAliveGeneration = 0
    let qrTimer
    let closed = false
    /** zeichnet den aktuellen Kopplungs-QR neu (gesetzt, solange auf dieser Verbindung einer angezeigt wird) */
    let refreshPairingQR
    /** true zwischen offline_preview und der Ende-Meldung <offline> */
    let offlineCatchUpActive = false
    /** nachgelieferte Stanzas seit der letzten offline_batch-Anfrage */
    let offlineStanzasSinceRequest = 0
    let offlineBatchTimer
    /** gescheiterte offline_batch-Anfragen in Folge; bestimmt den Abstand bis zum naechsten Versuch */
    let offlineBatchFailures = 0
    
    const uqTagId = Utils_1.generateMdTagPrefix()
    const generateMessageTag = () => `${uqTagId}${epoch++}`
    const sendPromise = util_1.promisify(ws.send)

    /**
     * Wartende Abfragen (query/awaitNextMessage/waitForSocketOpen). end() entfernt
     * die 'close'-Listener des Sockets; ohne diese Liste wuerden solche Abfragen
     * erst nach ihrem Timeout (bis 60 s) aufgeben und so lange Timer festhalten.
     */
    const pendingWaiters = new Set()
    const rejectPendingWaiters = () => {
        if (!pendingWaiters.size) {
            return
        }
        const waiters = [...pendingWaiters]
        pendingWaiters.clear()
        for (const reject of waiters) {
            reject(new boom_1.Boom('Connection Closed', { statusCode: Types_1.DisconnectReason.connectionClosed }))
        }
    }
    
    /** send a raw buffer */
    const sendRawMessage = async (data) => {
        if (!ws.isOpen) {
            throw new boom_1.Boom('Connection Closed', { statusCode: Types_1.DisconnectReason.connectionClosed })
        }
        
        const bytes = noise.encodeFrame(data)
        await Utils_1.promiseTimeout(connectTimeoutMs, async (resolve, reject) => {
            try {
                await sendPromise.call(ws, bytes)
                resolve()
            }
            catch (error) {
                reject(error)
            }
        })
    }
    
    /** send a binary node */
    const sendNode = (frame) => {
        if (logger.level === 'trace') {
            logger.trace({ xml: WABinary_1.binaryNodeToString(frame), msg: 'xml send' })
        }
        
        const buff = WABinary_1.encodeBinaryNode(frame)
        
        return sendRawMessage(buff)
    }
    
    /** log & process any unexpected errors */
    const onUnexpectedError = (err, msg) => {
        logger.error({ err }, `unexpected error in '${msg}'`)
    }
    
    /** await the next incoming message */
    const awaitNextMessage = async (sendMsg) => {
        if (!ws.isOpen) {
            throw new boom_1.Boom('Connection Closed', {
                statusCode: Types_1.DisconnectReason.connectionClosed
            })
        }
        
        let onOpen
        let onClose
        let onEnd

        const result = Utils_1.promiseTimeout(connectTimeoutMs, (resolve, reject) => {
            onOpen = resolve
            onClose = mapWebSocketError(reject)
            onEnd = reject
            pendingWaiters.add(onEnd)
            ws.on('frame', onOpen)
            ws.on('close', onClose)
            ws.on('error', onClose)
        }).finally(() => {
            pendingWaiters.delete(onEnd)
            ws.off('frame', onOpen)
            ws.off('close', onClose)
            ws.off('error', onClose)
        })
        
        if (sendMsg) {
            sendRawMessage(sendMsg).catch(onClose)
        }
        
        return result
    }
    
    /**
     * Wait for a message with a certain tag to be received
     * @param msgId the message tag to await
     * @param timeoutMs timeout after which the promise will reject
     */
    const waitForMessage = async (msgId, timeoutMs = defaultQueryTimeoutMs) => {
        let onRecv
        let onErr
        let onEnd
        try {
            const result = await Utils_1.promiseTimeout(timeoutMs, (resolve, reject) => {
                onRecv = data => {
                    resolve(data)
                }
                onErr = err => {
                    reject(err ||
                        new boom_1.Boom('Connection Closed', {
                            statusCode: Types_1.DisconnectReason.connectionClosed
                        }))
                }
                onEnd = reject
                pendingWaiters.add(onEnd)
                ws.on(`TAG:${msgId}`, onRecv)
                ws.on('close', onErr)
                ws.on('error', onErr)
                return () => reject(new boom_1.Boom('Query Cancelled'))
            })
            return result
        }
        catch (error) {
            // Catch timeout and return undefined instead of throwing
            if (error instanceof boom_1.Boom && error.output?.statusCode === Types_1.DisconnectReason.timedOut) {
                logger?.warn?.({ msgId }, 'timed out waiting for message')
                return undefined
            }
            throw error
        }
        finally {
            pendingWaiters.delete(onEnd)
            if (onRecv)
                ws.off(`TAG:${msgId}`, onRecv)
            if (onErr) {
                ws.off('close', onErr)
                ws.off('error', onErr)
            }
        }
    }
    
    /** send a query, and wait for its response. auto-generates message ID if not provided */
    const query = async (node, timeoutMs) => {
        if (!node.attrs.id) {
            node.attrs.id = generateMessageTag()
        }
        const msgId = node.attrs.id
        const result = await Utils_1.promiseTimeout(timeoutMs, async (resolve, reject) => {
            const result = waitForMessage(msgId, timeoutMs).catch(reject)
            sendNode(node)
                .then(async () => resolve(await result))
                .catch(reject)
        })
        if (result && 'tag' in result) {
            WABinary_1.assertNodeErrorFree(result)
        }
        return result
    }
    // Validate current key-bundle on server; on failure, trigger pre-key upload and rethrow
    const digestKeyBundle = async () => {
        const res = await query({
            tag: 'iq',
            attrs: { to: WABinary_1.S_WHATSAPP_NET, type: 'get', xmlns: 'encrypt' },
            content: [{ tag: 'digest', attrs: {} }]
        })
        const digestNode = WABinary_1.getBinaryNodeChild(res, 'digest')
        if (!digestNode) {
            await uploadPreKeys()
            throw new Error('encrypt/get digest returned no digest node')
        }
    }
    // Rotate our signed pre-key on server; on failure, run digest as fallback and rethrow
    const rotateSignedPreKey = async () => {
        const newId = (creds.signedPreKey.keyId || 0) + 1
        const skey = await Utils_1.signedKeyPair(creds.signedIdentityKey, newId)
        await query({
            tag: 'iq',
            attrs: { to: WABinary_1.S_WHATSAPP_NET, type: 'set', xmlns: 'encrypt' },
            content: [
                {
                    tag: 'rotate',
                    attrs: {},
                    content: [Utils_1.xmppSignedPreKey(skey)]
                }
            ]
        })
        // Persist new signed pre-key in creds
        ev.emit('creds.update', { signedPreKey: skey })
    }
    const executeUSyncQuery = async (usyncQuery) => {
        if (usyncQuery.protocols.length === 0) {
            throw new boom_1.Boom('USyncQuery must have at least one protocol')
        }
        // todo: validate users, throw WARNING on no valid users
        // variable below has only validated users
        const validUsers = usyncQuery.users
        const userNodes = validUsers.map(user => {
            return {
                tag: 'user',
                attrs: {
                    jid: !user.phone ? user.id : undefined
                },
                content: usyncQuery.protocols.map(a => a.getUserElement(user)).filter(a => a !== null)
            }
        })
        const listNode = {
            tag: 'list',
            attrs: {},
            content: userNodes
        }
        const queryNode = {
            tag: 'query',
            attrs: {},
            content: usyncQuery.protocols.map(a => a.getQueryElement())
        }
        const iq = {
            tag: 'iq',
            attrs: {
                to: WABinary_1.S_WHATSAPP_NET,
                type: 'get',
                xmlns: 'usync'
            },
            content: [
                {
                    tag: 'usync',
                    attrs: {
                        context: usyncQuery.context,
                        mode: usyncQuery.mode,
                        sid: generateMessageTag(),
                        last: 'true',
                        index: '0'
                    },
                    content: [queryNode, listNode]
                }
            ]
        }
        const result = await query(iq)
        return usyncQuery.parseUSyncQueryResult(result)
    }
    const onWhatsApp = async (...phoneNumber) => {
        let usyncQuery = new USyncQuery_1.USyncQuery()
        let contactEnabled = false
        for (const jid of phoneNumber) {
            if (WABinary_1.isLidUser(jid)) {
                logger?.warn('LIDs are not supported with onWhatsApp')
                continue
            }
            else {
                if (!contactEnabled) {
                    contactEnabled = true
                    usyncQuery = usyncQuery.withContactProtocol()
                }
                const phone = `+${jid.replace('+', '').split('@')[0]?.split(':')[0]}`
                usyncQuery.withUser(new USyncUser_1.USyncUser().withPhone(phone))
            }
        }
        if (usyncQuery.users.length === 0) {
            return [] // return early without forcing an empty query
        }
        const results = await executeUSyncQuery(usyncQuery)
        if (results) {
            return results.list.filter(a => !!a.contact).map(({ contact, id }) => ({ jid: id, exists: contact }))
        }
    }
    const pnFromLIDUSync = async (jids) => {
        const usyncQuery = new USyncQuery_1.USyncQuery().withLIDProtocol().withContext('background')
        for (const jid of jids) {
            if (WABinary_1.isLidUser(jid)) {
                logger?.warn('LID user found in LID fetch call')
                continue
            }
            else {
                usyncQuery.withUser(new USyncUser_1.USyncUser().withId(jid))
            }
        }
        if (usyncQuery.users.length === 0) {
            return [] // return early without forcing an empty query
        }
        const results = await executeUSyncQuery(usyncQuery)
        if (results) {
            return results.list.filter(a => !!a.lid).map(({ lid, id }) => ({ pn: id, lid: lid }))
        }
        return []
    }
    // Initialize signalRepository after pnFromLIDUSync is defined
    initSignalRepository()
    // Rest einer früheren, nie bestätigten Kopplung per Pairing-Code; die Daten bleiben unverändert liegen
    const unconfirmedAtStart = Utils_1.isUnconfirmedPairing(creds)
    /** auf dieser Verbindung wurde ein Code angefordert */
    let pairingCodeRequested = false
    /** Kennung (link_code_pairing_ref) der letzten Code-Anfrage auf dieser Verbindung, falls WhatsApp eine nannte */
    let pairingRef
    /** eine eigene Code-Anfrage dieser Verbindung wartet auf die Eingabe am Handy (für refresh_code) */
    let pairingCodeActive = false
    /** Passkey-Forderung auf dieser Verbindung schon gemeldet */
    let passkeyReported = false
    /** connection handshake */
    const validateConnection = async () => {
        let helloMsg = {
            clientHello: { ephemeral: ephemeralKeyPair.public }
        }
        
        helloMsg = WAProto_1.proto.HandshakeMessage.fromObject(helloMsg)
        logger.info({ browser, helloMsg }, 'connected to WA')
        
        const init = WAProto_1.proto.HandshakeMessage.encode(helloMsg).finish()
        const result = await awaitNextMessage(init)
        const handshake = WAProto_1.proto.HandshakeMessage.decode(result)
        
        logger.trace({ handshake }, 'handshake recv from WA')
        
        const keyEnc = await noise.processHandshake(handshake, creds.noiseKey)
        let node
        
        // ohne bestätigte Kopplung als neues Gerät: eine Anmeldung nur mit der Telefonnummer kann nicht gelingen
        if (!creds.me || unconfirmedAtStart) {
            node = Utils_1.generateRegistrationNode(creds, config)
            logger.info({ node }, 'not logged in, attempting registration...')
        }
        
        else {
            node = Utils_1.generateLoginNode(creds.me.id, config)
            logger.info({ node }, 'logging in...')
        }
        const payloadEnc = noise.encrypt(WAProto_1.proto.ClientPayload.encode(node).finish())
        
        await sendRawMessage(WAProto_1.proto.HandshakeMessage.encode({
            clientFinish: {
                static: keyEnc,
                payload: payloadEnc,
            },
        }).finish())
        noise.finishInit()
        startKeepAliveRequest()
    }
    
    const getAvailablePreKeysOnServer = async () => {
        const result = await query({
            tag: 'iq',
            attrs: {
                id: generateMessageTag(),
                xmlns: 'encrypt',
                type: 'get',
                to: WABinary_1.S_WHATSAPP_NET
            },
            content: [
                { tag: 'count', attrs: {} }
            ]
        })
        
        const countChild = WABinary_1.getBinaryNodeChild(result, 'count')
        
        return +countChild.attrs.value
    }
    
    /** generates and uploads a set of pre-keys to the server */
    const uploadPreKeys = async (count = Defaults_1.INITIAL_PREKEY_COUNT) => {
        await keys.transaction(async () => {
            logger.info({ count }, 'uploading pre-keys')
            const { update, node } = await Utils_1.getNextPreKeysNode({ creds, keys }, count)
            await query(node)
            ev.emit('creds.update', update)
            logger.info({ count }, 'uploaded pre-keys')
        }, 'pre-key') // nie zwei zugleich: beide vergäben dieselben Nummern an verschiedene Schlüssel
    }
    
    const uploadPreKeysToServerIfRequired = async () => {
        const preKeyCount = await getAvailablePreKeysOnServer()
        logger.info(`${preKeyCount} pre-keys found on server`)
        
        if (preKeyCount <= Defaults_1.MIN_PREKEY_COUNT) {
            await uploadPreKeys()
        }
    }
    
    const isNoiseDecryptAuthError = (error) => {
        const combined = `${error?.message || ''}\n${error?.stack || ''}`.toLowerCase()
        return /unsupported state or unable to authenticate data|aesdecryptgcm|noise-handler|decipheriv\.final/.test(combined)
    }

    const logListenerError = (err, event) => {
        logger.error({ err, event: String(event) }, 'error in handling received frame')
    }
    ws.onListenerError = logListenerError
    /** Ein Ereignis für einen Frame; ein werfender Listener wird geloggt und hält die anderen nicht auf */
    const emitFrameEvent = (event, frame) => {
        try {
            return ws.emit(event, frame)
        }
        catch (err) {
            logListenerError(err, event)
            return true
        }
    }
    const handleFrame = (frame) => {
        // reset ping timeout
        lastDateRecv = new Date()
        let anyTriggered = false
        anyTriggered = emitFrameEvent('frame', frame)
        // if it's a binary node
        if (!(frame instanceof Uint8Array)) {
            const msgId = frame.attrs?.id
            noteOfflineStanza(frame)
            if (logger.level === 'trace') {
                logger.trace({ xml: WABinary_1.binaryNodeToString(frame), msg: 'recv xml' })
            }
            /* Check if this is a response to a message we sent */
            anyTriggered = emitFrameEvent(`${Defaults_1.DEF_TAG_PREFIX}${msgId}`, frame) || anyTriggered
            /* Check if this is a response to a message we are expecting */
            const l0 = frame.tag
            const l1 = frame.attrs || {}
            const l2 = Array.isArray(frame.content) ? frame.content[0]?.tag : ''
            for (const key of Object.keys(l1)) {
                anyTriggered = emitFrameEvent(`${Defaults_1.DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]},${l2}`, frame) || anyTriggered
                anyTriggered = emitFrameEvent(`${Defaults_1.DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]}`, frame) || anyTriggered
                anyTriggered = emitFrameEvent(`${Defaults_1.DEF_CALLBACK_PREFIX}${l0},${key}`, frame) || anyTriggered
            }
            anyTriggered = emitFrameEvent(`${Defaults_1.DEF_CALLBACK_PREFIX}${l0},,${l2}`, frame) || anyTriggered
            anyTriggered = emitFrameEvent(`${Defaults_1.DEF_CALLBACK_PREFIX}${l0}`, frame) || anyTriggered
            if (!anyTriggered && logger.level === 'debug') {
                logger.debug({ unhandled: true, msgId, fromMe: false, frame }, 'communication recv')
            }
        }
    }
    const onMessageReceived = async (data) => {
        try {
            await noise.decodeFrame(data, frame => {
                // ein Listener, der bei einer kaputten Stanza wirft, darf weder die Verbindung beenden noch
                // die übrigen Frames dieses Blocks verwerfen (Upstream 7.0.2, GHSA-mpch-h3qj-2v56)
                try {
                    handleFrame(frame)
                }
                catch (err) {
                    logger.error({ err, tag: frame instanceof Uint8Array ? undefined : frame?.tag }, 'error in handling received frame')
                }
            })
        } catch (error) {
            const isNoiseDecryptError = isNoiseDecryptAuthError(error)
            logger.warn(
                { trace: error?.stack, msg: error?.message },
                isNoiseDecryptError
                    ? 'noise decrypt failed, closing socket for retry'
                    : 'incoming frame decode failed, closing socket'
            )
            end(
                error instanceof boom_1.Boom
                    ? error
                    : new boom_1.Boom(
                        isNoiseDecryptError ? 'Noise decrypt failed' : 'Failed to decode incoming frame',
                        {
                            statusCode: Types_1.DisconnectReason.connectionClosed,
                            data: { cause: error?.message || String(error || '') }
                        }
                    )
            )
        }
    }
    
    const end = (error) => {
        if (closed) {
            logger.trace({ trace: error?.stack }, 'connection already closed')
            return
        }
        
        closed = true
        
        logger.info({ trace: error?.stack }, error ? 'connection errored' : 'connection closed')
        let info
        try {
            info = Utils_1.classifyDisconnect(error)
        }
        catch (_b) { }
        keepAliveGeneration += 1
        clearInterval(keepAliveReq)
        clearTimeout(qrTimer)
        refreshPairingQR = undefined
        stopOfflineCatchUp()
        rejectPendingWaiters()
        ws.removeAllListeners('close')
        ws.removeAllListeners('open')
        ws.removeAllListeners('message')
        
        if (!ws.isClosed && !ws.isClosing) {
            try {
                ws.close()
            }
            catch (_a) { }
        }
        
        // Ein fehlerhafter Listener einer Sitzung darf weder das Aufraeumen
        // abbrechen noch (als ungefangener Fehler im WebSocket-Handler) den
        // ganzen Prozess samt allen anderen Sitzungen beenden.
        try {
            ev.emit('connection.update', {
                connection: 'close',
                lastDisconnect: {
                    error,
                    date: new Date(),
                    info
                }
            })
        }
        catch (listenerError) {
            logger.error({ err: listenerError }, 'error in connection.update listener while closing')
        }
        finally {
            ev.removeAllListeners('connection.update')
        }
    }
    
    const waitForSocketOpen = async () => {
        if (ws.isOpen) {
            return
        }
        
        if (ws.isClosed || ws.isClosing) {
            throw new boom_1.Boom('Connection Closed', { statusCode: Types_1.DisconnectReason.connectionClosed })
        }
        
        let onOpen
        let onClose
        let onEnd

        await new Promise((resolve, reject) => {
            onOpen = () => resolve(undefined)
            onClose = mapWebSocketError(reject)
            onEnd = reject
            pendingWaiters.add(onEnd)
            ws.on('open', onOpen)
            ws.on('close', onClose)
            ws.on('error', onClose)
        }).finally(() => {
            pendingWaiters.delete(onEnd)
            ws.off('open', onOpen)
            ws.off('close', onClose)
            ws.off('error', onClose)
        })
    }
    
    /**
     * Keep-alive (Upstream 7.2.3, #3146, von Hand nach CJS): Der Ping hat eine eigene Frist (keepAliveIntervalMs + 5 s).
     * Bleibt die Antwort aus oder scheitert der Versand, endet die Verbindung mit 408 (connectionLost) — vorher wurde
     * das nur geloggt, und eine halbtote Verbindung blieb offen, solange andere Frames kamen. Jede Antwort zählt,
     * auch eine Fehlerantwort, deshalb nicht über query(). Der Generationszähler verhindert, dass ein später Fehler
     * einer alten Verbindung bzw. eines alten Intervalls eine neue beendet.
     */
    const startKeepAliveRequest = () => {
        clearInterval(keepAliveReq)
        const generation = ++keepAliveGeneration
        keepAliveReq = setInterval(() => {
            if (!lastDateRecv) {
                lastDateRecv = new Date()
            }
            
            const diff = Date.now() - lastDateRecv.getTime()
            
            /*
                check if it's been a suspicious amount of time since the server responded with our last seen
                it could be that the network is down
            */
            if (diff > keepAliveIntervalMs + 5000) {
                end(new boom_1.Boom('Connection was lost', { statusCode: Types_1.DisconnectReason.connectionLost }))
            }
            
            else if (ws.isOpen) {
                // if its all good, send a keep alive request
                const id = generateMessageTag()
                const ping = {
                    tag: 'iq',
                    attrs: { id, to: WABinary_1.S_WHATSAPP_NET, type: 'get', xmlns: 'w:p' },
                    content: [{ tag: 'ping', attrs: {} }]
                }
                const lost = (err) => {
                    logger.error({ trace: err?.stack }, 'error in sending keep alive')
                    if (generation === keepAliveGeneration && !closed) {
                        end(new boom_1.Boom('Connection was lost', { statusCode: Types_1.DisconnectReason.connectionLost }))
                    }
                }
                // waitForMessage liefert in diesem Fork bei Fristablauf undefined statt zu werfen
                Promise.all([waitForMessage(id, keepAliveIntervalMs + 5000), sendNode(ping)])
                    .then(([reply]) => {
                        if (!reply) {
                            lost(new boom_1.Boom('Keep alive timed out', { statusCode: Types_1.DisconnectReason.timedOut }))
                        }
                    })
                    .catch(lost)
            }
            
            else {
                logger.warn('keep alive called when WS not open')
            }
        }, keepAliveIntervalMs)
        return keepAliveReq
    }
    
    /** i have no idea why this exists. pls enlighten me */
    const sendPassiveIq = (tag) => (query({
        tag: 'iq',
        attrs: {
            to: WABinary_1.S_WHATSAPP_NET,
            xmlns: 'passive',
            type: 'set',
        },
        content: [
            { tag, attrs: {} }
        ]
    }))
    
    /** logout & invalidate connection */
    const logout = async (msg) => {
        const jid = authState.creds.me?.id
        
        if (jid) {
            await sendNode({
                tag: 'iq',
                attrs: {
                    to: WABinary_1.S_WHATSAPP_NET,
                    type: 'set',
                    id: generateMessageTag(),
                    xmlns: 'md'
                },
                content: [
                    {
                        tag: 'remove-companion-device',
                        attrs: {
                            jid,
                            reason: 'user_initiated'
                        }
                    }
                ]
            })
        }
        
        end(new boom_1.Boom(msg || 'Intentional Logout', { statusCode: Types_1.DisconnectReason.loggedOut }))
    }
    
    /** Pause nach 429: mindestens 40 min, die Option kann sie nur verlängern */
    const pairingCodeCooldownMs = Math.max(Defaults_1.PAIRING_CODE_MIN_COOLDOWN_MS, Number(config.pairingCodeCooldownMs) || 0)
    /** hat WhatsApp die Code-Anfrage wegen zu vieler Versuche abgelehnt? (error.data trägt den Code der Antwort) */
    const isPairingRateLimit = (error) => error?.data === 429 || error?.output?.statusCode === 429 || /rate-overlimit/i.test(String(error?.message || ''))
    /**
     * Am Handy wurde ein falscher Code eingegeben (link_code_companion_reg stage=refresh_code). Nur melden, wenn eine eigene Anfrage
     * läuft, die Sitzung nicht verknüpft ist und eine mitgelieferte Kennung zur Anfrage passt. Kein neuer Code von selbst:
     * den fordert die Anwendung auf Klick an. Logik nach whatsmeow #1405 (nur gelesen). Code und Kennung werden nie geloggt.
     * @returns true, wenn das Ereignis ausgegeben wurde
     */
    const handlePairingCodeRefresh = (refBase64) => {
        if (!pairingCodeActive || Utils_1.isLinkedDevice(authState.creds)) {
            logger.debug('refresh_code without a pending pairing code request on this connection, ignoring')
            return false
        }
        if (refBase64 && pairingRef && refBase64 !== pairingRef) {
            logger.warn('ignoring refresh_code with a foreign pairing ref')
            return false
        }
        pairingCodeActive = false
        pairingRef = undefined
        logger.info('pairing code was rejected on the phone; a new code has to be requested')
        ev.emit('connection.update', { pairingCodeRefresh: { at: Date.now() } })
        return true
    }
    
 const requestPairingCode = async (phoneNumber, pairKey) => {
         // Ein verknüpftes Gerät braucht keinen Code; die Anfrage überschriebe Gerätenummer und LID in creds.me.
         if (Utils_1.isLinkedDevice(authState.creds)) {
             throw new boom_1.Boom('Already linked: no pairing code for a linked session', { statusCode: 409 })
         }
         // Bremse nach 429 (übersteht Neustarts über creds): ohne Netz ablehnen, verträglich mit isRateLimitError in wa-api
         const blockedUntil = Number(authState.creds.pairingCodeBlockedUntil) || 0
         if (blockedUntil > Date.now()) {
             const retryAfterMs = blockedUntil - Date.now()
             throw new boom_1.Boom('Pairing code requests are paused after a rate limit', {
                 statusCode: 429,
                 data: { reason: 'pairing-code-cooldown', until: blockedUntil, retryAfterMs, retryAfter: Math.ceil(retryAfterMs / 1000) }
             })
         }
         // ohne Wunschcode zufällig (wie WhiskeySockets); bis 2.5.1 war es immer derselbe, öffentlich bekannte
         const forcedCode = pairKey ? String(pairKey).toUpperCase() : Utils_1.bytesToCrockford(crypto_1.randomBytes(5))
         if (forcedCode.length !== 8) {
             throw new Error('Custom pairing code must be exactly 8 chars')
         }
         pairingCodeRequested = true
         const previous = { me: authState.creds.me, pairingCode: authState.creds.pairingCode }
         const me = {
             id: (0, WABinary_1.jidEncode)(phoneNumber, 's.whatsapp.net'),
             name: '~'
         };
         authState.creds.pairingCode = forcedCode
         authState.creds.me = me
         ev.emit('creds.update', authState.creds);
         // Auf die Antwort warten: lehnt WhatsApp ab (bad-request, rate-overlimit, ...), kaeme sonst ein Code
         // zurueck, der nie koppeln kann (Upstream 7.2.0, #3016). error.data traegt den Code (z. B. 429) —
         // dann NICHT automatisch erneut anfragen.
         try {
             const reply = await sendCompanionHello(me.id, forcedCode)
             if (!reply) {
                 throw new boom_1.Boom('No reply to the pairing code request', { statusCode: Types_1.DisconnectReason.timedOut })
             }
             // Kennung dieser Anfrage: primary_hello mit einer anderen Kennung gehört nicht zu diesem Code und wird ignoriert
             const ref = WABinary_1.getBinaryNodeChildBuffer(WABinary_1.getBinaryNodeChild(reply, 'link_code_companion_reg'), 'link_code_pairing_ref')
             pairingRef = ref ? Buffer.from(ref).toString('base64') : undefined
             pairingCodeActive = true
         }
         catch (error) {
             // sonst meldete sich die naechste Verbindung mit einem Konto an, das nie registriert wurde (401).
             // Nur zuruecknehmen, wenn kein spaeterer Aufruf die Daten schon ersetzt hat.
             if (authState.creds.pairingCode === forcedCode && authState.creds.me === me) {
                 authState.creds.pairingCode = previous.pairingCode
                 authState.creds.me = previous.me
                 ev.emit('creds.update', authState.creds)
             }
             // 429/rate-overlimit: nach dem Zurücknehmen die Bremse setzen und speichern lassen (übersteht einen Neustart)
             if (isPairingRateLimit(error)) {
                 const until = Date.now() + pairingCodeCooldownMs
                 if (!(Number(authState.creds.pairingCodeBlockedUntil) > until)) {
                     authState.creds.pairingCodeBlockedUntil = until
                 }
                 logger.warn({ until: authState.creds.pairingCodeBlockedUntil }, 'pairing code request rate limited, pausing requests')
                 ev.emit('creds.update', { pairingCodeBlockedUntil: authState.creds.pairingCodeBlockedUntil })
             }
             throw error
         }
         return forcedCode;
     };

     const sendCompanionHello = async (jid, pairingCode) => {
         const platform = Utils_1.getPairingCodePlatform(browser)
         return query({
             tag: 'iq',
             attrs: {
                 to: WABinary_1.S_WHATSAPP_NET,
                 type: 'set',
                 id: generateMessageTag(),
                 xmlns: 'md'
             },
             content: [
                 {
                     tag: 'link_code_companion_reg',
                     attrs: {
                         jid,
                         stage: 'companion_hello',
                         // eslint-disable-next-line camelcase
                         should_show_push_notification: 'true'
                     },
                     content: [
                         {
                             tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
                             attrs: {},
                             content: await generatePairingKey(pairingCode)
                         },
                         {
                             tag: 'companion_server_auth_key_pub',
                             attrs: {},
                             content: authState.creds.noiseKey.public
                         },
                         {
                             tag: 'companion_platform_id',
                             attrs: {},
                             content: platform.id
                         },
                         {
                             tag: 'companion_platform_display',
                             attrs: {},
                             content: platform.display
                         },
                         {
                             tag: 'link_code_pairing_nonce',
                             attrs: {},
                             content: '0'
                         }
                     ]
                 }
             ]
         });
     };
    
    async function generatePairingKey(pairingCode) {
        const salt = crypto_1.randomBytes(32)
        const randomIv = crypto_1.randomBytes(16)
        const key = await Utils_1.derivePairingCodeKey(pairingCode, salt)
        const ciphered = Utils_1.aesEncryptCTR(authState.creds.pairingEphemeralKeyPair.public, key, randomIv)
        
        return Buffer.concat([salt, randomIv, ciphered])
    }
    
    const sendWAMBuffer = (wamBuffer) => {
        return query({
            tag: 'iq',
            attrs: {
                to: WABinary_1.S_WHATSAPP_NET,
                id: generateMessageTag(),
                xmlns: 'w:stats'
            },
            content: [
                {
                    tag: 'add',
                    attrs: { t: Math.round(Date.now() / 1000) + '' },
                    content: wamBuffer
                }
            ]
        })
    }

    const fetchAccountReachoutTimelock = async () => {
        const queryResult = await mex_1.executeWMexQuery(
            {},
            Types_1.QueryIds.REACHOUT_TIMELOCK,
            Types_1.XWAPaths.REACHOUT_TIMELOCK,
            query,
            generateMessageTag
        )
        const result = {
            isActive: !!queryResult?.is_active,
            timeEnforcementEnds: queryResult?.time_enforcement_ends && queryResult.time_enforcement_ends !== '0'
                ? new Date(parseInt(queryResult.time_enforcement_ends, 10) * 1000)
                : undefined,
            enforcementType: queryResult?.enforcement_type || Types_1.ReachoutTimelockEnforcementType.DEFAULT
        }
        ev.emit('connection.update', { reachoutTimeLock: result })
        return result
    }

    const fetchNewChatMessageCap = async () => {
        return mex_1.executeWMexQuery(
            { input: { type: 'INDIVIDUAL_NEW_CHAT_MSG' } },
            Types_1.QueryIds.MESSAGE_CAPPING_INFO,
            Types_1.XWAPaths.MESSAGE_CAPPING_INFO,
            query,
            generateMessageTag
        )
    }
    
    ws.on('message', onMessageReceived)
    
    ws.on('open', async () => {
        try {
            await validateConnection()
        }
        catch (err) {
            logger.error({ err }, 'error in validating connection')
            end(err)
        }
    })
    
    ws.on('error', mapWebSocketError(end))
    
    ws.on('close', () => end(new boom_1.Boom('Connection Terminated', { statusCode: Types_1.DisconnectReason.connectionClosed })))
    
    // the server terminated the connection
    ws.on('CB:xmlstreamend', () => end(new boom_1.Boom('Connection Terminated by Server', { statusCode: Types_1.DisconnectReason.connectionClosed })))
    
    // QR gen
    ws.on('CB:iq,type:set,pair-device', async (stanza) => {
        const iq = {
            tag: 'iq',
            attrs: {
                to: WABinary_1.S_WHATSAPP_NET,
                type: 'result',
                id: stanza.attrs.id,
            }
        }
        
        await sendNode(iq)
        
        const pairDeviceNode = WABinary_1.getBinaryNodeChild(stanza, 'pair-device')
        const refNodes = WABinary_1.getBinaryNodeChildren(pairDeviceNode, 'ref')
        const noiseKeyB64 = Buffer.from(creds.noiseKey.public).toString('base64')
        const identityKeyB64 = Buffer.from(creds.signedIdentityKey.public).toString('base64')

        let currentRef
        const renderQR = (ref) => {
            // advSecretKey immer frisch lesen: companion_reg_refresh erneuert ihn
            const qr = [ref, noiseKeyB64, identityKeyB64, creds.advSecretKey].join(',')
            ev.emit('connection.update', { qr })
        }
        refreshPairingQR = () => {
            if (currentRef && ws.isOpen) {
                renderQR(currentRef)
            }
        }
        
        let qrMs = qrTimeout || 60000 // time to let a QR live

        const genPairQR = () => {
            if (!ws.isOpen) {
                return
            }
            
            const refNode = refNodes.shift()
            
            if (!refNode) {
                end(new boom_1.Boom('QR refs attempts ended', { statusCode: Types_1.DisconnectReason.timedOut }))
                return
            }
            
            currentRef = refNode.content.toString('utf-8')
            renderQR(currentRef)
            qrTimer = setTimeout(genPairQR, qrMs)
            qrMs = qrTimeout || 20000 // shorter subsequent qrs
        }
        
        genPairQR()
    })
    
    // Der Server zieht das Kopplungs-Material zurueck, bevor gekoppelt wurde: neues adv-Geheimnis, QR neu zeichnen.
    // Vorher schlug ein Scan des alten QR fehl (Upstream 7.2.0, #3020).
    // Passkey-Forderung (Baustein 4): WhatsApp bietet einem nicht verknüpften Gerät die Anmeldung per Passkey an. Dieses Paket kann die
    // Unterschrift nicht leisten; es meldet die Forderung genau einmal je Verbindung, fordert keinen neuen Code an und ändert keine Zugangsdaten.
    // Name der Meldung: Idee aus whalibmob (lib/Client.js), eigener Code; gegen das echte WhatsApp ungeprüft.
    ws.on('CB:notification,type:passkey_prologue_request', (node) => {
        const from = node.attrs.from
        if (from && from !== WABinary_1.S_WHATSAPP_NET && from !== 's.whatsapp.net') {
            logger.warn('ignoring passkey request from a non-server sender')
            return
        }
        if (Utils_1.isLinkedDevice(authState.creds) || passkeyReported) {
            return
        }
        passkeyReported = true
        logger.warn('WhatsApp asks for a passkey to link this device; this library cannot sign it')
        ev.emit('connection.update', { passkeyRequired: { at: Date.now() } })
    })
    ws.on('CB:notification,type:companion_reg_refresh', () => {
        // mit creds.me laeuft bereits eine Kopplung (auch per Pairing-Code) gegen das aktuelle Geheimnis
        if (creds.me && !(unconfirmedAtStart && !pairingCodeRequested && Utils_1.isUnconfirmedPairing(creds))) {
            logger.debug('ignoring companion_reg_refresh: pairing already completed or in progress')
            return
        }
        creds.advSecretKey = crypto_1.randomBytes(32).toString('base64')
        ev.emit('creds.update', { advSecretKey: creds.advSecretKey })
        logger.info('rotated adv secret on companion_reg_refresh')
        refreshPairingQR?.()
    })
    
    // device paired for the first time
    // if device pairs successfully, the server asks to restart the connection
    ws.on('CB:iq,,pair-success', async (stanza) => {
        logger.debug('pair success recv')
        try {
            // Option expectedPhoneNumber: ein anderes Konto wird nicht verknüpft; Zugangsdaten bleiben unverändert.
            // Abbruch mit 400 (Anfrage abgelehnt), nicht 403: 403 heißt für Bots „Nummer gesperrt“ und sperrt dort jeden Neuversuch.
            const deviceJid = WABinary_1.getBinaryNodeChild(WABinary_1.getBinaryNodeChild(stanza, 'pair-success'), 'device')?.attrs?.jid
            if (!Utils_1.pairingNumberMatches(config.expectedPhoneNumber, deviceJid)) {
                logger.warn('pair-success for another account than expectedPhoneNumber, rejecting')
                throw Utils_1.pairingRejected('Pairing rejected: the account is not expectedPhoneNumber', 'internal-error', { statusCode: 400, data: { reason: 'expected-phone-number' } })
            }
            const { reply, creds: updatedCreds } = Utils_1.configureSuccessfulPairing(stanza, creds)
            logger.info({ me: updatedCreds.me, platform: updatedCreds.platform }, 'pairing configured successfully, expect to restart the connection...')
            
            ev.emit('creds.update', updatedCreds)
            ev.emit('connection.update', { isNewLogin: true, qr: undefined })
            
            await sendNode(reply)
        }
        
        catch (error) {
            logger.info({ trace: error.stack }, 'error in pairing')
            if (error.pairRejectReason && stanza.attrs.id) {
                // WhatsApp erfährt die Absage, statt dass das Telefon auf eine Zeitüberschreitung wartet (ungeprüft gegen das echte WhatsApp)
                await sendNode(Utils_1.pairRejectionNode(stanza.attrs.id, error.pairRejectReason)).catch(() => { })
            }
            end(error)
        }
    })
    
    // login complete
    ws.on('CB:success', async (node) => {
        try {
            await uploadPreKeysToServerIfRequired()
            await sendPassiveIq('active')
            // After successful login, validate our key-bundle against server
            try {
                await digestKeyBundle()
            }
            catch (e) {
                logger.warn({ e }, 'failed to run digest after login')
            }
        }
        catch (err) {
            logger.warn({ err }, 'failed to send initial passive iq')
        }
        logger.info('opened connection to WA')
        clearTimeout(qrTimer) // will never happen in all likelyhood -- but just in case WA sends success on first try
        // eine bekannte eigene LID nicht mit undefined überschreiben (sonst gälten LID-Nachrichten des eigenen Handys als fremd)
        ev.emit('creds.update', { me: { ...authState.creds.me, ...(node.attrs.lid ? { lid: node.attrs.lid } : {}) } })
        ev.emit('connection.update', { connection: 'open' })
        if (node.attrs.lid && authState.creds.me?.id) {
            const myLID = node.attrs.lid
            process.nextTick(async () => {
                try {
                    const myPN = authState.creds.me.id
                    // Store our own LID-PN mapping
                    await signalRepository.lidMapping.storeLIDPNMappings([{ lid: myLID, pn: myPN }])
                    // Create device list for our own user (needed for bulk migration)
                    const { user, device } = WABinary_1.jidDecode(myPN)
                    await authState.keys.set({
                        'device-list': {
                            [user]: [device?.toString() || '0']
                        }
                    })
                    // migrate our own session
                    await signalRepository.migrateSession(myPN, myLID)
                    logger.info({ myPN, myLID }, 'Own LID session created successfully')
                }
                catch (error) {
                    logger.error({ error, lid: myLID }, 'Failed to create own LID session')
                }
            })
        }
    })
    
    ws.on('CB:stream:error', (node) => {
        const [reasonNode] = WABinary_1.getAllBinaryNodeChildren(node)
        logger.error({ reasonNode, fullErrorNode: node }, 'stream errored out')
        const { reason, statusCode } = Utils_1.getErrorCodeFromStreamError(node)
        end(Utils_1.markDisconnectSource(new boom_1.Boom(`Stream Errored (${reason})`, { statusCode, data: reasonNode || node }), 'stream:error'))
    })
    
    // stream fail, possible logout
    ws.on('CB:failure', (node) => {
        const reason = +(node.attrs.reason || 500)
        // statusCode und data (node.attrs, u. a. expire/code bei 402) unverändert; die Einordnung steht in lastDisconnect.info
        end(Utils_1.markDisconnectSource(new boom_1.Boom('Connection Failure', { statusCode: reason, data: node.attrs }), 'failure'))
    })
    
    ws.on('CB:ib,,downgrade_webclient', () => {
        end(new boom_1.Boom('Multi-device beta not joined', { statusCode: Types_1.DisconnectReason.multideviceMismatch }))
    })
    
    /**
     * Der Server liefert Verpasstes in Paketen, eines je offline_batch-Anfrage, und haelt alles Weitere zurueck —
     * auch neue Nachrichten. Frueher wurde nur EIN Paket (100) angefragt: wer laenger weg war, bekam danach bis zur
     * naechsten Verbindung nichts mehr. Wie WhatsApp Web (WAWebOfflineHandler) weiter anfragen, bis die
     * Ende-Meldung kommt (Upstream 7.2.0, #3014).
     */
    const requestOfflineBatch = async () => {
        offlineStanzasSinceRequest = 0
        try {
            await sendNode({
                tag: 'ib',
                attrs: {},
                content: [{ tag: 'offline_batch', attrs: { count: Defaults_1.OFFLINE_BATCH_SIZE.toString() } }]
            })
            offlineBatchFailures = 0
        }
        catch (error) {
            // ohne Anfrage bliebe die Nachlieferung bei offener Verbindung stehen. Der Abstand verdoppelt sich bis 30 s.
            const retryInMs = Math.min(OFFLINE_BATCH_RETRY_MAX_MS, Defaults_1.OFFLINE_BATCH_DEBOUNCE_MS * 2 ** Math.min(offlineBatchFailures, 20))
            logger.warn({ error, retryInMs }, 'failed to request offline batch')
            if (offlineCatchUpActive && !closed && ws.isOpen) {
                offlineBatchFailures += 1
                clearTimeout(offlineBatchTimer)
                offlineBatchTimer = setTimeout(() => {
                    if (offlineCatchUpActive && !closed) {
                        void requestOfflineBatch()
                    }
                }, retryInMs)
            }
        }
    }
    
    function stopOfflineCatchUp() {
        offlineCatchUpActive = false
        offlineStanzasSinceRequest = 0
        offlineBatchFailures = 0
        clearTimeout(offlineBatchTimer)
        offlineBatchTimer = undefined
    }
    
    /** zaehlt nachgelieferte Stanzas und fragt das naechste Paket an, sobald das laufende angekommen ist */
    function noteOfflineStanza(frame) {
        if (!offlineCatchUpActive || frame.attrs?.offline === undefined) {
            return
        }
        offlineStanzasSinceRequest += 1
        if (offlineBatchFailures) {
            // der naechste Versuch ist schon mit wachsendem Abstand geplant, neue Stanzas ziehen ihn nicht vor
            return
        }
        clearTimeout(offlineBatchTimer)
        offlineBatchTimer = setTimeout(() => {
            if (closed || !offlineCatchUpActive || !offlineStanzasSinceRequest) {
                return
            }
            logger.debug({ received: offlineStanzasSinceRequest }, 'requesting next offline batch')
            void requestOfflineBatch()
        }, Defaults_1.OFFLINE_BATCH_DEBOUNCE_MS)
    }
    
    ws.on('CB:ib,,offline_preview', async (node) => {
        logger.info({ attrs: WABinary_1.getBinaryNodeChild(node, 'offline_preview')?.attrs }, 'offline preview received')
        stopOfflineCatchUp()
        offlineCatchUpActive = true
        await requestOfflineBatch()
    })
    
    ws.on('CB:ib,,edge_routing', (node) => {
        const edgeRoutingNode = WABinary_1.getBinaryNodeChild(node, 'edge_routing')
        const routingInfo = WABinary_1.getBinaryNodeChild(edgeRoutingNode, 'routing_info')
        
        if (routingInfo?.content) {
            authState.creds.routingInfo = Buffer.from(routingInfo?.content)
            ev.emit('creds.update', authState.creds)
        }
    })
    
    let didStartBuffer = false
    
    process.nextTick(() => {
        if (creds.me?.id && !unconfirmedAtStart) {
            // start buffering important events
            // if we're logged in
            ev.buffer()
            didStartBuffer = true
        }
        
        ev.emit('connection.update', { connection: 'connecting', receivedPendingNotifications: false, qr: undefined })
    })
    
    // called when all offline notifs are handled
    ws.on('CB:ib,,offline', (node) => {
        stopOfflineCatchUp()
        const child = WABinary_1.getBinaryNodeChild(node, 'offline')
        const offlineNotifs = +(child?.attrs.count || 0)
        
        logger.info(`handled ${offlineNotifs} offline messages/notifications`)
        
        if (didStartBuffer) {
            ev.flush()
            logger.trace('flushed events for initial buffer')
        }
        
        ev.emit('connection.update', { receivedPendingNotifications: true })
    })
    
    // update credentials when required
    ev.on('creds.update', update => {
        const name = update.me?.name
        
        // nur bei einem NEUEN Namen: die meisten Updates haben kein `me`, und eine Praesenz ohne Namen gilt dem
        // Server als „online“ — das Handy bekam dann keine Benachrichtigungen mehr (Upstream 7.2.1, #3088)
        if (name && creds.me?.name !== name) {
            logger.debug({ name }, 'updated pushName')
            
            sendNode({
                tag: 'presence',
                attrs: { name }
            }).catch(err => {
                logger.warn({ trace: err.stack }, 'error in sending presence update on name change')
            })
        }
        
        Object.assign(creds, update)
    })
    
    if (printQRInTerminal) {
        Utils_1.printQRIfNecessaryListener(ev, logger)
    }
    
    return {
        type: 'md',
        ws,
        ev,
        authState: { creds, keys },
        signalRepository,
        // Ohne bestätigte Kopplung ist niemand angemeldet, auch wenn von einem früheren Code noch me dasteht. Programme, die „verbunden“ an
        // user erkennen, hielten die wartende Verbindung sonst für angemeldet.
        get user() {
            return Utils_1.isUnconfirmedPairing(authState.creds) ? undefined : authState.creds.me
        },
        generateMessageTag,
        query,
        waitForMessage,
        waitForSocketOpen,
        sendRawMessage,
        sendNode,
        logout,
        end,
        onUnexpectedError,
        uploadPreKeys,
        uploadPreKeysToServerIfRequired,
        digestKeyBundle,
        rotateSignedPreKey,
        requestPairingCode,
        /** Kennung der laufenden Code-Anfrage (base64) oder undefined; nur für die Prüfung von primary_hello */
        getPendingPairingRef: () => pairingRef,
        handlePairingCodeRefresh,
        wamBuffer: publicWAMBuffer,
        /** Waits for the connection to WA to reach a state */
        waitForConnectionUpdate: Utils_1.bindWaitForConnectionUpdate(ev),
        sendWAMBuffer,
        fetchAccountReachoutTimelock,
        fetchNewChatMessageCap,
        executeUSyncQuery,
        onWhatsApp
    }
}

/**
 * map the websocket error to the right type
 * so it can be retried by the caller
 * */
function mapWebSocketError(handler) {
    return (error) => {
        handler(new boom_1.Boom(`WebSocket Error (${error?.message})`, { statusCode: Utils_1.getCodeFromWSError(error), data: error }))
    }
}

module.exports = {
  makeSocket
}
