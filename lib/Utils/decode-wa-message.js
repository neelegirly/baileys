"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const WAProto_1 = require("../../WAProto")
const WABinary_1 = require("../WABinary")
const generics_1 = require("./generics")
const messages_1 = require("./messages") 

const NO_MESSAGE_FOUND_ERROR_TEXT = 'Message absent from node'

const MISSING_KEYS_ERROR_TEXT = 'Key used already or never filled'

const ACCOUNT_RESTRICTED_TEXT = 'Your account has been restricted'

const NACK_REASONS = {
    SenderReachoutTimelocked: 463,
    ParsingError: 487,
    UnrecognizedStanza: 488,
    UnrecognizedStanzaClass: 489,
    UnrecognizedStanzaType: 490,
    InvalidProtobuf: 491,
    InvalidHostedCompanionStanza: 493,
    MissingMessageSecret: 495,
    SignalErrorOldCounter: 496,
    MessageDeletedOnPeer: 499,
    UnhandledError: 500,
    UnsupportedAdminRevoke: 550,
    UnsupportedLIDGroup: 551,
    DBOperationFailed: 552
}

/**
 * Decode the received node as a message.
 * @note this will only parse the message, not decrypt it
 */
function decodeMessageNode(stanza, meId, meLid) {
    let msgType
    let chatId
    let author
    const msgId = stanza.attrs.id
    const from = stanza.attrs.from
    let participant = stanza.attrs.participant 
     if (participant && participant.endsWith('@lid') && stanza.attrs.participant_pn) {
        participant = stanza.attrs.participant_pn;
    }
    const recipient = stanza.attrs.recipient
    if (!msgId) {
        throw new boom_1.Boom('Invalid message stanza: missing id attribute', { data: stanza })
    }

    if (!from) {
        throw new boom_1.Boom('Invalid message stanza: missing from attribute', { data: stanza })
    }

    const isMe = (jid) => WABinary_1.areJidsSameUser(jid, meId)
    const isMeLid = (jid) => WABinary_1.areJidsSameUser(jid, meLid)
    if (WABinary_1.isJidUser(from)) {
        if (recipient) {
            if (!isMe(from)) {
                throw new boom_1.Boom('receipient present, but msg not from me', { data: stanza })
            }
            chatId = recipient
        }
        else {
            chatId = from
        }
        msgType = 'chat'
        author = from
    }
    else if (WABinary_1.isLidUser(from)) {
        if (recipient) {
            if (!isMeLid(from)) {
                throw new boom_1.Boom('receipient present, but msg not from me', { data: stanza })
            }
            chatId = recipient
        }
        else {
            chatId = from
        }
        msgType = 'chat'
        author = from
    }
    else if (WABinary_1.isJidGroup(from)) {
        if (!participant) {
            throw new boom_1.Boom('No participant in group message')
        }
        msgType = 'group'
        author = participant
        chatId = from
    }
    else if (WABinary_1.isJidBroadcast(from)) {
        if (!participant) {
            throw new boom_1.Boom('No participant in group message')
        }
        const isParticipantMe = isMe(participant)
        if (WABinary_1.isJidStatusBroadcast(from)) {
            msgType = isParticipantMe ? 'direct_peer_status' : 'other_status'
        }
        else {
            msgType = isParticipantMe ? 'peer_broadcast' : 'other_broadcast'
        }
        chatId = from
        author = participant
    }
    else if (WABinary_1.isJidNewsletter(from)) {
        msgType = 'newsletter'
        chatId = from
        author = from
    }
    else {
        throw new boom_1.Boom('Unknown message type', { data: stanza })
    }
     const senderJid = stanza.attrs.participant || stanza.attrs.from;

const fromMe = WABinary_1.isJidNewsletter(stanza.attrs.from)
    ? !!stanza.attrs?.is_sender
    : WABinary_1.isLidUser(senderJid)
        ? (0, WABinary_1.areJidsSameUser)(senderJid, meLid)
        : (0, WABinary_1.areJidsSameUser)(senderJid, meId);

    const pushname = stanza?.attrs?.notify
    const key = {
        remoteJid: chatId,
        remoteJidUsername: !WABinary_1.isJidGroup(chatId)
            ? stanza.attrs.peer_recipient_username || stanza.attrs.recipient_username
            : undefined,
        fromMe,
        id: msgId,
        ...(participant !== undefined && { participant: fromMe ? meId : participant }),
        ...(stanza.attrs.participant !== undefined && { participantUsername: stanza.attrs.participant_username }),
        ...(stanza.attrs.participant_pn !== undefined && { participant_pn: fromMe ? meId : stanza.attrs.participant_pn }),
        ...(stanza.attrs.participant_lid !== undefined && { participant_lid: fromMe ? meLid : stanza.attrs.participant_lid }),
    }
    const fullMessage = {
        key,
        messageTimestamp: +stanza.attrs.t,
        pushName: pushname,
        broadcast: WABinary_1.isJidBroadcast(from), 
        newsletter: WABinary_1.isJidNewsletter(from),
        additionalAttributes: stanza.attrs
    }
    if (msgType === 'newsletter') {
        fullMessage.newsletter_server_id  = +stanza.attrs?.server_id
    }
    if (key.fromMe) {
        fullMessage.status = WAProto_1.proto.WebMessageInfo.Status.SERVER_ACK
    }
    if (!key.fromMe) {
        fullMessage.platform = messages_1.getDevice(key.id) 
    }
    return {
        fullMessage,
        author,
        sender: msgType === 'chat' ? author : chatId
    }
}

/**
 * Grund für die Retry-Quittung (Attribut `error` an <retry>), wie WhatsApp Web (WAWebSendRetryReceiptJob):
 * 1 = keine Sitzung bzw. kein Sender-Key, 7 = Bad MAC, sonst undefined (kein Attribut). Nach Upstream 7.2.2 (#3113),
 * angepasst an die Fehlertexte von @neelegirly/libsignal und der Gruppen-Chiffre dieses Pakets.
 * "No matching sessions found for message" fasst mehrere Ursachen zusammen und bekommt deshalb keinen Grund.
 */
const RETRY_REASON = { SignalErrorNoSession: 1, SignalErrorBadMac: 7 }
const retryReasonFromError = (error) => {
    const message = String(error?.message || '')
    if (/^(No session record|No sessions|No open session|No sessions available|No SenderKeyRecord found for decryption)$/.test(message)) {
        return RETRY_REASON.SignalErrorNoSession
    }
    if (/^Bad MAC$/.test(message)) {
        return RETRY_REASON.SignalErrorBadMac
    }
    return undefined
}
const decryptMessageNode = (stanza, meId, meLid, repository, logger) => {
    const { fullMessage, author, sender } = decodeMessageNode(stanza, meId, meLid)
    /** erster Entschlüsselungsfehler dieser Nachricht (für den Retry-Grund) */
    let firstFailure
    return {
        fullMessage,
        category: stanza.attrs.category,
        author,
        getRetryReason: () => firstFailure?.reason,
        async decrypt() {
            // ONIMAI(retry-lid): Geraet des Absenders. Die Signal-Adresse ist (Nummer, GERAET).
            // Frueher strich jidNormalizedUser das Geraet weg: ein pkmsg von WhatsApp Web
            // (z. B. Geraet 5) baute seine Session im Datensatz von Geraet 0 (Handy) auf und
            // wurde dort die offene Session. Der Bot verschluesselte ans Handy danach mit dem
            // Schluessel des anderen Geraets -> "Warte auf diese Nachricht" auf dem Handy.
            // participant_pn traegt das Geraet nicht immer, darum aus der Original-Adresse.
            const senderDevice = (() => {
                const decoded = WABinary_1.jidDecode(String(stanza.attrs.participant || stanza.attrs.from || '').trim())
                return typeof decoded?.device === 'number' ? decoded.device : undefined
            })()
            const normalizeDecryptJid = (jid = '') => {
                const value = String(jid || '').trim()
                if (!value || !value.includes('@')) {
                    return ''
                }
                const decoded = WABinary_1.jidDecode(value)
                if (!decoded?.user) {
                    return ''
                }
                const server = decoded.server === 'c.us' ? 's.whatsapp.net' : decoded.server
                const device = typeof decoded.device === 'number' ? decoded.device : senderDevice
                return WABinary_1.jidEncode(decoded.user, server, device)
            }
            let decryptables = 0
            if (Array.isArray(stanza.content)) {
                for (const { tag, attrs, content } of stanza.content) {
                    if (tag === 'verified_name' && content instanceof Uint8Array) {
                        const cert = WAProto_1.proto.VerifiedNameCertificate.decode(content)
                        const details = WAProto_1.proto.VerifiedNameCertificate.Details.decode(cert.details)
                        fullMessage.verifiedBizName = details.verifiedName
                    }
                    if (tag === 'multicast' && content instanceof Uint8Array) {
                    	fullMessage.multicast = true
                    }
                    if (tag === 'meta' && content instanceof Uint8Array) {
                        fullMessage.metaInfo = {
                            targetID: attrs.target_id
                        }
                        if (attrs.target_sender_jid) {
                            fullMessage.metaInfo.targetSender = WABinary_1.jidNormalizedUser(attrs.target_sender_jid)
                        }
                    }
                    if (tag === 'bot' && content instanceof Uint8Array) {
                    	if (attrs.edit) {
                    	    fullMessage.botInfo = {
                    	        editType: attrs.edit, 
                                editTargetID: attrs.edit_target_id, 
                                editSenderTimestampMS: attrs.sender_timestamp_ms
                            }
                        }
                    }
                    if (tag !== 'enc' && tag !== 'plaintext') {
                        continue
                    }
                    if (!(content instanceof Uint8Array)) {
                        continue
                    }
                    decryptables += 1
                    let msgBuffer
                    try {
                        const e2eType = tag === 'plaintext' ? 'plaintext' : attrs.type
                        switch (e2eType) {
                            case 'skmsg':
                                msgBuffer = await repository.decryptGroupMessage({
                                    group: sender,
                                    authorJid: author,
                                    msg: content
                                })
                                break
                            case 'pkmsg':
                            case 'msg':
                                {
                                    const primaryUser = WABinary_1.isJidUser(sender) ? sender : author
                                    const pnCandidate = normalizeDecryptJid(
                                        stanza.attrs.sender_pn ||
                                        // bei Nachrichten eigener Geraete (recipient) ist das die Nummer des Empfaengers
                                        (stanza.attrs.recipient ? '' : stanza.attrs.peer_recipient_pn) ||
                                        stanza.attrs.participant_pn ||
                                        fullMessage.key?.participant_pn ||
                                        ''
                                    )
                                    const decryptCandidates = Array.from(new Set([
                                        normalizeDecryptJid(primaryUser),
                                        pnCandidate
                                    ].filter(Boolean)))
                                    let lastDecryptError = null

                                    for (const candidate of decryptCandidates) {
                                        try {
                                            msgBuffer = await repository.decryptMessage({
                                                jid: candidate,
                                                type: e2eType,
                                                ciphertext: content
                                            })
                                            lastDecryptError = null
                                            break
                                        }
                                        catch (error) {
                                            lastDecryptError = error
                                        }
                                    }

                                    if (lastDecryptError) {
                                        throw lastDecryptError
                                    }
                                }
                                break
                            case 'plaintext':
                                msgBuffer = content
                                break
                            default:
                                throw new Error(`Unknown e2e type: ${e2eType}`)
                        }
                        let msg = WAProto_1.proto.Message.decode(e2eType !== 'plaintext' ? generics_1.unpadRandomMax16(msgBuffer) : msgBuffer)
                        msg = msg.deviceSentMessage?.message || msg
                        if (msg.senderKeyDistributionMessage) {
                            //eslint-disable-next-line max-depth
                            try {
                                await repository.processSenderKeyDistributionMessage({
                                    authorJid: author,
                                    item: msg.senderKeyDistributionMessage
                                })
                            }
                            catch (err) {
                                logger.error({ key: fullMessage.key, err }, 'failed to decrypt message')
                            }
                        }
                        if (fullMessage.message) {
                            Object.assign(fullMessage.message, msg)
                        }
                        else {
                            fullMessage.message = msg
                        }
                    }
                    catch (err) {
                        logger.error({ key: fullMessage.key, err }, 'failed to decrypt message')
                        if (err?.message !== MISSING_KEYS_ERROR_TEXT && !firstFailure) {
                            firstFailure = { reason: retryReasonFromError(err) }
                        }
                        fullMessage.messageStubType = WAProto_1.proto.WebMessageInfo.StubType.CIPHERTEXT
                        fullMessage.messageStubParameters = [err.message]
                    }
                }
            }
            // if nothing was found to decrypt
            if (!decryptables) {
                fullMessage.messageStubType = WAProto_1.proto.WebMessageInfo.StubType.CIPHERTEXT
                fullMessage.messageStubParameters = [NO_MESSAGE_FOUND_ERROR_TEXT]
            }
        }
    }
}

module.exports = {
  NO_MESSAGE_FOUND_ERROR_TEXT,
  MISSING_KEYS_ERROR_TEXT,
  ACCOUNT_RESTRICTED_TEXT,
  NACK_REASONS,
  RETRY_REASON,
  retryReasonFromError,
  decodeMessageNode, 
  decryptMessageNode
}
