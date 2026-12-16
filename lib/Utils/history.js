"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const promises_1 = require("stream/promises")
const zlib_1 = require("zlib")
const WAProto_1 = require("../../WAProto")
const Types_1 = require("../Types")
const WABinary_1 = require("../WABinary")
const generics_1 = require("./generics")
const messages_1 = require("./messages")
const messages_media_1 = require("./messages-media")

/**
 * Obergrenze für einen entpackten Verlauf (Schutz vor Zip-Bomben), für Download und eingebetteten Verlauf. Änderbar nur über das dritte
 * Argument von downloadHistory (`{ maxBytes }`); der Socket nutzt immer diese Vorgabe.
 */
const MAX_HISTORY_BYTES = 256 * 1024 * 1024

const downloadHistory = async (msg, options, { maxBytes = MAX_HISTORY_BYTES } = {}) => {
    // Verlauf direkt in der Meldung (initialHistBootstrapInlinePayload): nichts laden, nur entpacken (Baustein 11)
    const inline = msg?.initialHistBootstrapInlinePayload
    if (inline?.length) {
        let buffer
        try {
            buffer = zlib_1.inflateSync(Buffer.from(inline), { maxOutputLength: maxBytes })
        }
        catch (error) {
            const tooBig = error?.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|too large/i.test(String(error?.message))
            throw new boom_1.Boom(tooBig ? 'Inline history exceeds the size limit' : 'Inline history is damaged', { statusCode: 400, data: { inline: true } })
        }
        return WAProto_1.proto.HistorySync.decode(buffer)
    }
    const stream = await messages_media_1.downloadContentFromMessage(msg, 'md-msg-hist', { options })
    const inflater = zlib_1.createInflate()
    const bufferArray = []
    let total = 0
    inflater.on('data', chunk => {
        total += chunk.length
        if (total > maxBytes) {
            inflater.destroy(new boom_1.Boom('History exceeds the size limit', { statusCode: 400 }))
            return
        }
        bufferArray.push(chunk)
    })
    await promises_1.pipeline(stream, inflater)
    const buffer = Buffer.concat(bufferArray)
    const syncData = WAProto_1.proto.HistorySync.decode(buffer)
    return syncData
}

const processHistoryMessage = (item) => {
    const messages = []
    const contacts = []
    const chats = []
    switch (item.syncType) {
        case WAProto_1.proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP:
        case WAProto_1.proto.HistorySync.HistorySyncType.RECENT:
        case WAProto_1.proto.HistorySync.HistorySyncType.FULL:
        case WAProto_1.proto.HistorySync.HistorySyncType.ON_DEMAND:
            for (const chat of item.conversations) {
                  contacts.push({
                    id: chat.id,
                    name: chat.displayName || chat.name || chat.username || undefined,
                    username: chat.username || undefined,
                    lid: chat.lidJid || undefined,
                    jid: (0, WABinary_1.isJidUser)(chat.id) ? chat.id : undefined
                });
                const msgs = chat.messages || []
                delete chat.messages
                delete chat.archived
                delete chat.muteEndTime
                delete chat.pinned
                for (const item of msgs) {
                    const message = item.message
                    messages.push(message)
                    if (!chat.messages?.length) {
                        // keep only the most recent message in the chat array
                        chat.messages = [{ message }]
                    }
                    if (!message.key.fromMe && !chat.lastMessageRecvTimestamp) {
                        chat.lastMessageRecvTimestamp = generics_1.toNumber(message.messageTimestamp)
                    }
                    if (message.messageStubType === Types_1.WAMessageStubType.BIZ_PRIVACY_MODE_TO_BSP
                        || message.messageStubType === Types_1.WAMessageStubType.BIZ_PRIVACY_MODE_TO_FB
                        && message.messageStubParameters?.[0]) {
                        contacts.push({
                            id: message.key.participant || message.key.remoteJid,
                            verifiedName: message.messageStubParameters?.[0]
                        })
                    }
                }
                if (WABinary_1.isJidUser(chat.id) && chat.readOnly && chat.archived) {
                    delete chat.readOnly
                }
                chats.push(chat)
            }
            break
        case WAProto_1.proto.HistorySync.HistorySyncType.PUSH_NAME:
            for (const c of item.pushnames) {
                contacts.push({ 
                	id: c.id, 
                    name: c.name || undefined, 
                    username: c.username || undefined,
                    lid: c.lidJid || undefined, 
                    jid: WABinary_1.isJidUser(c.id) ? c.id : undefined
                }) 
            }
            break
    }
    return {
        chats,
        contacts,
        messages,
        syncType: item.syncType,
        progress: item.progress
    }
}

const downloadAndProcessHistorySyncNotification = async (msg, options) => {
    const historyMsg = await downloadHistory(msg, options)
    return processHistoryMessage(historyMsg)
}

const getHistoryMsg = (message) => {
    const normalizedContent = !!message ? messages_1.normalizeMessageContent(message) : undefined
    const anyHistoryMsg = normalizedContent?.protocolMessage?.historySyncNotification
    return anyHistoryMsg
}

module.exports = {
  downloadHistory, 
  processHistoryMessage, 
  downloadAndProcessHistorySyncNotification, 
  getHistoryMsg
}
