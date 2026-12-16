"use strict"

var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod }
}

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const axios_1 = __importDefault(require("axios"))
const crypto_1 = require("crypto")
const WAProto_1 = require("../../WAProto")
const Defaults_1 = require("../Defaults")
const Types_1 = require("../Types")
const WABinary_1 = require("../WABinary")
const crypto_2 = require("./crypto")
const generics_1 = require("./generics")
const messages_media_1 = require("./messages-media")

const MIMETYPE_MAP = {
    image: 'image/jpeg',
    video: 'video/mp4',
    document: 'application/pdf',
    audio: 'audio/ogg codecs=opus',
    sticker: 'image/webp',
    'product-catalog-image': 'image/jpeg'
}

const MessageTypeProto = {
    'image': Types_1.WAProto.Message.ImageMessage,
    'video': Types_1.WAProto.Message.VideoMessage,
    'audio': Types_1.WAProto.Message.AudioMessage,
    'sticker': Types_1.WAProto.Message.StickerMessage,
    'document': Types_1.WAProto.Message.DocumentMessage,
}

/**
 * Uses a regex to test whether the string contains a URL, and returns the URL if it does.
 * @param text eg. hello https://google.com
 * @returns the URL, eg. https://google.com
 */
const extractUrlFromText = (text) => text.match(Defaults_1.URL_REGEX)?.[0]

const generateLinkPreviewIfRequired = async (text, getUrlInfo, logger) => {
    const url = extractUrlFromText(text)
    
    if (!!getUrlInfo && url) {
        try {
            const urlInfo = await getUrlInfo(url)
            return urlInfo
        }
        
        catch (error) { 
            logger?.warn({ trace: error.stack }, 'url generation failed')
        }
    }
}

const assertColor = async (color) => {
    let assertedColor
    
    if (typeof color === 'number') {
        assertedColor = color > 0 ? color : 0xffffffff + Number(color) + 1
    }
    
    else {
        let hex = color.trim().replace('#', '')
        if (hex.length <= 6) {
            hex = 'FF' + hex.padStart(6, '0')
        }
        assertedColor = parseInt(hex, 16)
        return assertedColor
    }
}

const prepareWAMessageMedia = async (message, options) => {
    const logger = options.logger
    let mediaType
    
    for (const key of Defaults_1.MEDIA_KEYS) {
        if (key in message) {
            mediaType = key
        }
    }
    
    if (!mediaType) {
        throw new boom_1.Boom('Invalid media type', { statusCode: 400 })
    }
    
    const uploadData = {
        ...message,
        media: message[mediaType]
    }
    
    delete uploadData[mediaType]
    
    // check if cacheable + generate cache key
    const cacheableKey = typeof uploadData.media === 'object' &&
        ('url' in uploadData.media) &&
        !!uploadData.media.url &&
        !!options.mediaCache && (
        // generate the key
        mediaType + ':' + uploadData.media.url.toString())
        
    if (mediaType === 'document' && !uploadData.fileName) {
        uploadData.fileName = 'file'
    }
    
    if (!uploadData.mimetype) {
        uploadData.mimetype = MIMETYPE_MAP[mediaType]
    }
    
    // check for cache hit
    if (cacheableKey) {
        const mediaBuff = options.mediaCache.get(cacheableKey)
        if (mediaBuff) {
            logger?.debug({ cacheableKey }, 'got media cache hit')
            const obj = Types_1.WAProto.Message.decode(mediaBuff)
            const key = `${mediaType}Message`
            Object.assign(obj[key], { ...uploadData, media: undefined })
            return obj
        }
    }
    
    const requiresDurationComputation = mediaType === 'audio' && typeof uploadData.seconds === 'undefined'
    const requiresThumbnailComputation = (mediaType === 'image' || mediaType === 'video') &&
        (typeof uploadData['jpegThumbnail'] === 'undefined')
    const requiresWaveformProcessing = mediaType === 'audio' && (uploadData.ptt === true || options.computeWaveform === true) && !uploadData.waveform
    const requiresAudioBackground = options.backgroundColor && mediaType === 'audio' && uploadData.ptt === true
    const requiresOriginalForSomeProcessing = requiresDurationComputation || requiresThumbnailComputation || requiresWaveformProcessing
    
    const { mediaKey, encFilePath, originalFilePath, tmpFiles, fileEncSha256, fileSha256, fileLength } = await (options.newsletter ? messages_media_1.prepareStream : messages_media_1.encryptedStream)(uploadData.media, options.mediaTypeOverride || mediaType, {
        logger,
        saveOriginalFileIfRequired: requiresOriginalForSomeProcessing,
        opts: options.options
    })
    
    // url safe Base64 encode the SHA256 hash of the body
    const fileEncSha256B64 = (options.newsletter ? fileSha256 : fileEncSha256 !== null && fileEncSha256 ? fileEncSha256 : fileSha256).toString('base64')
    
    const [{ mediaUrl, directPath, handle }] = await Promise.all([
        (async () => {
            const result = await options.upload(encFilePath, { fileEncSha256B64, mediaType, timeoutMs: options.mediaUploadTimeoutMs })
            logger?.debug({ mediaType, cacheableKey }, 'uploaded media')
            
            return result
        })(),
        (async () => {
            try {
                if (requiresThumbnailComputation) {
                    const { thumbnail, originalImageDimensions } = await messages_media_1.generateThumbnail(originalFilePath, mediaType, options)
                    uploadData.jpegThumbnail = thumbnail
                    
                    if (!uploadData.width && originalImageDimensions) {
                        uploadData.width = originalImageDimensions.width
                        uploadData.height = originalImageDimensions.height
                        logger?.debug('set dimensions')
                    }
                    logger?.debug('generated thumbnail')
                }
                
                if (requiresDurationComputation) {
                    uploadData.seconds = await messages_media_1.getAudioDuration(originalFilePath)
                    logger?.debug('computed audio duration')
                }
                
                if (requiresWaveformProcessing) {
                    uploadData.waveform = await messages_media_1.getAudioWaveform(originalFilePath, logger)
                    logger?.debug('processed waveform')
                }
                
                if (requiresAudioBackground) {
                    uploadData.backgroundArgb = await assertColor(options.backgroundColor)
                    logger?.debug('computed backgroundColor audio status')
                }
            }
            
            catch (error) {
                logger?.warn({ trace: error.stack }, 'failed to obtain extra info')
            }
        })(),
    ]).finally(async () => {
        // nur die eigenen: originalFilePath kann die Datei des Aufrufers sein
        await messages_media_1.removeTmpFiles(tmpFiles, logger)
        logger?.debug('removed tmp files')
    })
    const obj = Types_1.WAProto.Message.fromObject({
        [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject({
            url: handle ? undefined : mediaUrl,
            directPath,
            mediaKey: mediaKey,
            fileEncSha256: fileEncSha256,
            fileSha256,
            fileLength,
            mediaKeyTimestamp: handle ? undefined : generics_1.unixTimestampSeconds(),
            ...uploadData,
            media: undefined
        })
    })
    
    if (uploadData.ptv) {
        obj.ptvMessage = obj.videoMessage
        delete obj.videoMessage
    }
    
    if (cacheableKey) {
        logger?.debug({ cacheableKey }, 'set cache')
        options.mediaCache.set(cacheableKey, Types_1.WAProto.Message.encode(obj).finish())
    }
    
    return obj
}

/**
 * Sound-Sticker: Vorgaben aus echten Proben (Upstream-Issue #2932). Mit nur 'audio/ogg' bleibt der Sticker stumm.
 */
const AUDIO_STICKER_MIMETYPE = 'audio/ogg; codecs=opus'

/** Größenangabe aus Upstream-Issue #2932 (etwa 1 000 000 B, unbestätigt) — nur Warnung, keine harte Grenze. */
const AUDIO_STICKER_SIZE_HINT = 1000000

/** true, wenn der Puffer wie Ogg/Opus beginnt (Seitenkopf „OggS“, erster Paketkopf „OpusHead“). */
const isOggOpus = (buffer) => Buffer.isBuffer(buffer)
    && buffer.length >= 36
    && buffer.subarray(0, 4).toString('latin1') === 'OggS'
    && buffer.subarray(0, 128).includes('OpusHead', 0, 'latin1')

/**
 * Baut die Sound-Sticker-Nachricht aus fertigen (hochgeladenen) Teilen:
 * audioStickerMessage (134, FutureProofMessage) → message.stickerMessage → audioMessage (26).
 * Der Ton wird immer als 'audio/ogg; codecs=opus' mit ptt: false eingetragen.
 */
const buildAudioStickerMessage = ({ stickerMessage, audioMessage, emojis, contextInfo }) => {
    if (!stickerMessage || !audioMessage) {
        throw new boom_1.Boom('Sound-Sticker braucht stickerMessage und audioMessage', { statusCode: 400 })
    }
    const sticker = Types_1.WAProto.Message.StickerMessage.fromObject(stickerMessage)
    const audio = Types_1.WAProto.Message.AudioMessage.fromObject(audioMessage)
    audio.mimetype = AUDIO_STICKER_MIMETYPE
    audio.ptt = false
    sticker.audioMessage = audio
    if (typeof emojis === 'string' && emojis) {
        sticker.emojis = emojis
    }
    if (contextInfo && Object.keys(contextInfo).length) {
        sticker.contextInfo = contextInfo
    }
    return Types_1.WAProto.Message.fromObject({
        audioStickerMessage: { message: { stickerMessage: sticker } }
    })
}

/**
 * Sound-Sticker senden: Sticker (WebP) und Ton (Ogg/Opus) werden einzeln normal verschlüsselt und hochgeladen
 * und dann als EINE Nachricht (audioStickerMessage mit stickerMessage.audioMessage) gebaut — nicht als Sticker
 * plus getrennte Sprachnachricht.
 */
const prepareAudioStickerMessage = async (message, options) => {
    const logger = options.logger
    const { sticker, audio } = message
    if (!sticker || !audio) {
        throw new boom_1.Boom('Sound-Sticker braucht sticker und audio', { statusCode: 400 })
    }
    if (Buffer.isBuffer(audio) && !isOggOpus(audio)) {
        throw new boom_1.Boom('Sound-Sticker: der Ton muss Ogg/Opus sein (audio/ogg; codecs=opus)', { statusCode: 400 })
    }
    const stickerUpload = { sticker }
    for (const key of ['mimetype', 'isAnimated', 'isAvatar', 'isAiSticker', 'isLottie', 'accessibilityLabel', 'width', 'height']) {
        if (message[key] !== undefined) {
            stickerUpload[key] = message[key]
        }
    }
    const audioUpload = { audio, mimetype: AUDIO_STICKER_MIMETYPE, ptt: false }
    if (message.seconds !== undefined) {
        audioUpload.seconds = message.seconds
    }
    if (message.waveform) {
        audioUpload.waveform = message.waveform
    }
    const [{ stickerMessage }, { audioMessage }] = await Promise.all([
        prepareWAMessageMedia(stickerUpload, options),
        prepareWAMessageMedia(audioUpload, { ...options, computeWaveform: true })
    ])
    if (!audioMessage.waveform || !audioMessage.waveform.length) {
        logger?.warn('Sound-Sticker ohne Wellenform (audio-decode nicht installiert oder Ton nicht lesbar)')
    }
    if (Number(audioMessage.fileLength) > AUDIO_STICKER_SIZE_HINT) {
        logger?.warn({ fileLength: Number(audioMessage.fileLength) }, 'Sound-Sticker: Ton größer als etwa 1 000 000 B (Grenze unbestätigt)')
    }
    return buildAudioStickerMessage({
        stickerMessage,
        audioMessage,
        emojis: message.emojis,
        contextInfo: {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
    })
}

const prepareDisappearingMessageSettingContent = (expiration) => {
    const content = {
        ephemeralMessage: {
            message: {
                protocolMessage: {
                    type: Types_1.WAProto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
                    ephemeralExpiration: expiration ? expiration : 0
                }
            }
        }
    }
    
    return Types_1.WAProto.Message.fromObject(content)
}

/**
 * Generate forwarded message content like WA does
 * @param message the message to forward
 * @param options.forceForward will show the message as forwarded even if it is from you
 */
const generateForwardMessageContent = (message, forceForward) => {
    let content = message.message
    
    if (!content) {
        throw new boom_1.Boom('no content in message', { statusCode: 400 })
    }
    
    // hacky copy
    content = normalizeMessageContent(content)
    content = WAProto_1.proto.Message.decode(WAProto_1.proto.Message.encode(content).finish())
    
    let key = Object.keys(content)[0]
    let score = content[key].contextInfo?.forwardingScore || 0
    
    // ohne Angabe wie WhatsApp und Baileys: fremde Nachrichten gelten beim Weiterleiten als weitergeleitet, eigene nicht.
    // true: immer; ausdrücklich false: wie bis 2.6.0 nie (V5 übergibt immer true/false und behält damit sein Verhalten)
    if (forceForward === true || (forceForward === undefined && !message.key?.fromMe)) score += 1
    
    if (key === 'conversation') {
        content.extendedTextMessage = { text: content[key] }
        delete content.conversation
        key = 'extendedTextMessage'
    }
    
    if (score > 0) {
        content[key].contextInfo = { forwardingScore: score, isForwarded: true }
    }
    
    else {
        content[key].contextInfo = {}
    }
    
    return content
}

const generateWAMessageContent = async (message, options) => {
    let m = {}
    if ('text' in message) {
        const extContent = { text: message.text }
        let urlInfo = message.linkPreview
        
        if (typeof urlInfo === 'undefined') {
            urlInfo = await generateLinkPreviewIfRequired(message.text, options.getUrlInfo, options.logger)
        }
        
        if (urlInfo) {
            extContent.canonicalUrl = urlInfo['canonical-url']
            extContent.matchedText = urlInfo['matched-text']
            extContent.jpegThumbnail = urlInfo.jpegThumbnail
            extContent.description = urlInfo.description
            extContent.title = urlInfo.title
            extContent.previewType = 0
            const img = urlInfo.highQualityThumbnail
            
            if (img) {
                extContent.thumbnailDirectPath = img.directPath
                extContent.mediaKey = img.mediaKey
                extContent.mediaKeyTimestamp = img.mediaKeyTimestamp
                extContent.thumbnailWidth = img.width
                extContent.thumbnailHeight = img.height
                extContent.thumbnailSha256 = img.fileSha256
                extContent.thumbnailEncSha256 = img.fileEncSha256
            }
        }
        
        if (options.backgroundColor) {
            extContent.backgroundArgb = await assertColor(options.backgroundColor)
        }
        
        if (options.textColor) {
            extContent.textArgb = await assertColor(options.textColor) 
        }
        
        if (options.font) {
            extContent.font = options.font
        }
        
        extContent.contextInfo = {
             ...(message.contextInfo || {}),
             ...(message.mentions ? { mentionedJid: message.mentions } : {})
         }
        
        m.extendedTextMessage = extContent
    }
    
    else if ('contacts' in message) {
        const contactLen = message.contacts.contacts.length
        
        let contactMessage
        
        if (!contactLen) {
            throw new boom_1.Boom('require atleast 1 contact', { statusCode: 400 })
        }
        
        if (contactLen === 1) {
            contactMessage = {
            	contactMessage: Types_1.WAProto.Message.ContactMessage.fromObject(message.contacts.contacts[0])
            }
        }
        
        else {
            contactMessage = {
            	contactsArrayMessage: Types_1.WAProto.Message.ContactsArrayMessage.fromObject(message.contacts)
            }
        }
        
        const [type] = Object.keys(contactMessage) 
        
        contactMessage[type].contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = contactMessage
    }
    
    else if ('location' in message) {
    	let locationMessage
    
    	if (message.live) {
    	    locationMessage = {
    	        liveLocationMessage: Types_1.WAProto.Message.LiveLocationMessage.fromObject(message.location) 
            }
        }
        
        else {
        	locationMessage = {
        	    locationMessage: Types_1.WAProto.Message.LocationMessage.fromObject(message.location) 
            }
        }
        
        const [type] = Object.keys(locationMessage)
        
        locationMessage[type].contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = locationMessage
    }
    
    else if ('react' in message) {
        if (!message.react.senderTimestampMs) {
            message.react.senderTimestampMs = Date.now()
        }
        
        m.reactionMessage = Types_1.WAProto.Message.ReactionMessage.fromObject(message.react)
    }
    
    else if ('delete' in message) {
        m.protocolMessage = {
            key: message.delete,
            type: Types_1.WAProto.Message.ProtocolMessage.Type.REVOKE
        }
    } 
     
    else if ('forward' in message) {
        const mess = generateForwardMessageContent(message.forward, message.force)
        const [type] = Object.keys(mess) 
        
        // Kennzeichnung „weitergeleitet“ behalten (bis 2.6.0 wurde sie hier überschrieben)
        mess[type].contextInfo = {
            ...(mess[type].contextInfo || {}),
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = mess
    }
    
    else if ('disappearingMessagesInChat' in message) {
        const exp = typeof message.disappearingMessagesInChat === 'boolean' ?
            (message.disappearingMessagesInChat ? Defaults_1.WA_DEFAULT_EPHEMERAL : 0) :
            message.disappearingMessagesInChat
        m = prepareDisappearingMessageSettingContent(exp)
    }
    
    else if ('groupInvite' in message) {
    	m.messageContextInfo = {}
        m.groupInviteMessage = {} 
        
        m.groupInviteMessage.inviteCode = message.groupInvite.code
        m.groupInviteMessage.inviteExpiration = message.groupInvite.expiration
        m.groupInviteMessage.caption = message.groupInvite.caption
        m.groupInviteMessage.groupJid = message.groupInvite.jid
        m.groupInviteMessage.groupName = message.groupInvite.name 
        m.groupInviteMessage.contextInfo = message.contextInfo    
        
        if (options.getProfilePicUrl) {
            const pfpUrl = await options.getProfilePicUrl(message.groupInvite.jid)
            const { thumbnail } = await messages_media_1.generateThumbnail(pfpUrl, 'image') 
            m.groupInviteMessage.jpegThumbnail = thumbnail
        }
        
        m.groupInviteMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
    }
    
    else if ('adminInvite' in message) {
    	m.messageContextInfo = {}
        m.newsletterAdminInviteMessage = {} 
        
        m.newsletterAdminInviteMessage.newsletterJid = message.adminInvite.jid
        m.newsletterAdminInviteMessage.newsletterName= message.adminInvite.name
        m.newsletterAdminInviteMessage.caption = message.adminInvite.caption
        m.newsletterAdminInviteMessage.inviteExpiration = message.adminInvite.expiration
        m.newsletterAdminInviteMessage.contextInfo = message.contextInfo 
        
        if (options.getProfilePicUrl) {
            const pfpUrl = await options.getProfilePicUrl(message.adminInvite.jid)
            const { thumbnail } = await messages_media_1.generateThumbnail(pfpUrl, 'image') 
            m.newsletterAdminInviteMessage.jpegThumbnail = thumbnail
        }
        
        m.newsletterAdminInviteMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
   }
    
   else if ('pin' in message) {
        m.pinInChatMessage = {}
        m.messageContextInfo = {}
        
        m.pinInChatMessage.key = message.pin.key
        m.pinInChatMessage.type = message.pin?.type || 1
        m.pinInChatMessage.senderTimestampMs = message.pin?.time || Date.now()
        m.messageContextInfo.messageAddOnDurationInSecs = message.pin.type === 1 ? message.pin.time || 86400 : 0
        m.messageContextInfo.messageAddOnExpiryType = WAProto_1.proto.MessageContextInfo.MessageAddonExpiryType.STATIC
    }
    
    else if ('keep' in message) {
        m.keepInChatMessage = {}
        
        m.keepInChatMessage.key = message.keep.key
        m.keepInChatMessage.keepType = message.keep?.type || 1
        m.keepInChatMessage.timestampMs = message.keep?.time || Date.now()
    } 
 
    else if ('call' in message) {
    	m.messageContextInfo = {}
        m.scheduledCallCreationMessage = {}
    
        m.scheduledCallCreationMessage.scheduledTimestampMs = message.call?.time || Date.now()
        m.scheduledCallCreationMessage.callType = message.call?.type || 1
        m.scheduledCallCreationMessage.title = message.call?.name || 'Call Creation'
        
        m.scheduledCallCreationMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
    }
    
    else if ('paymentInvite' in message) {
    	m.messageContextInfo = {}
   	 m.paymentInviteMessage = {}
   
        m.paymentInviteMessage.expiryTimestamp = message.paymentInvite?.expiry || 0
        m.paymentInviteMessage.serviceType = message.paymentInvite?.type || 2
        
        m.paymentInviteMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
   }
   
    else if ('buttonReply' in message) {
        switch (message.type) {
        	case 'list':
                m.listResponseMessage = {
                    title: message.buttonReply.title,
                    description: message.buttonReply.description,
                    singleSelectReply: {
                    	selectedRowId: message.buttonReply.rowId
                    }, 
                    lisType: WAProto_1.proto.Message.ListResponseMessage.ListType.SINGLE_SELECT
                }
                break
            case 'template':
                m.templateButtonReplyMessage = {
                    selectedDisplayText: message.buttonReply.displayText,
                    selectedId: message.buttonReply.id,
                    selectedIndex: message.buttonReply.index
                }
                break
            case 'plain':
                m.buttonsResponseMessage = {
                    selectedButtonId: message.buttonReply.id,
                    selectedDisplayText: message.buttonReply.displayText,
                    type: WAProto_1.proto.Message.ButtonsResponseMessage.Type.DISPLAY_TEXT
                }
                break
            case 'interactive':
                m.interactiveResponseMessage = {
                    body: {
                       text: message.buttonReply.displayText,
                       format: WAProto_1.proto.Message.InteractiveResponseMessage.Body.Format.EXTENSIONS_1 
                    }, 
                    nativeFlowResponseMessage: {
                    	name: message.buttonReply.nativeFlows.name, 
                        paramsJson: message.buttonReply.nativeFlows.paramsJson, 
                        version: message.buttonReply.nativeFlows.version
                    }
                }
                break          
        }
    }
    
    else if ('ptv' in message && message.ptv) {
        const { videoMessage } = await prepareWAMessageMedia({ video: message.video }, options)
        
        m.ptvMessage = videoMessage
    }
    
    else if ('order' in message) {
    	m.orderMessage = Types_1.WAProto.Message.OrderMessage.fromObject(message.order) 
        
        m.orderMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
    }
    
    else if ('event' in message) {   	      
       m.eventMessage = Types_1.WAProto.Message.EventMessage.fromObject(message.event) 
       
       if (!message.event.startTime) {
       	m.eventMessage.startTime = generics_1.unixTimestampSeconds() 
       } 
       
       m.eventMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
   }   
   
    else if ('product' in message) {
        const { imageMessage } = await prepareWAMessageMedia({ image: message.product.productImage }, options)
        
        m.productMessage = Types_1.WAProto.Message.ProductMessage.fromObject({
            ...message,
            product: {
                ...message.product,
                productImage: imageMessage,
            }
        })
        
        m.productMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
    }
    
    else if ('pollResult' in message) {
    	if (!Array.isArray(message.pollResult.values)) {
            throw new boom_1.Boom('Invalid pollResult values', { statusCode: 400 })
        }
        
    	const pollResultSnapshotMessage = {
           name: message.pollResult.name,
           pollVotes: message.pollResult.values.map(([optionName, optionVoteCount]) => ({
               optionName,
               optionVoteCount
           }))
       }
       
       pollResultSnapshotMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m.pollResultSnapshotMessage = pollResultSnapshotMessage
    } 
    
    else if ('poll' in message) {
        if (!Array.isArray(message.poll.values)) {
            throw new boom_1.Boom('Invalid poll values', { statusCode: 400 })
        }
        
        if (message.poll.selectableCount < 0
            || message.poll.selectableCount > message.poll.values.length) {
            throw new boom_1.Boom(`poll.selectableCount in poll should be >= 0 and <= ${message.poll.values.length}`, { statusCode: 400 })
        }
        
        const pollCreationMessage = {
            name: message.poll.name,
            selectableOptionsCount: message.poll?.selectableCount || 0,
            options: message.poll.values.map(optionName => ({ optionName })),
         }
         
         pollCreationMessage.contextInfo = {
             ...(message.contextInfo || {}),
             ...(message.mentions ? { mentionedJid: message.mentions } : {})
         }
         
         if(message.poll?.toAnnouncementGroup) {
			m.pollCreationMessageV2 = pollCreationMessage
		} else {
			if(message.poll.selectableCount > 0) {
				m.pollCreationMessageV3 = pollCreationMessage
			} else {
				m.pollCreationMessage = pollCreationMessage
			}
		}
    } 
     
    else if ('album' in message) {
        m.albumMessage = {
            expectedImageCount: message.album.expectedImageCount,
            expectedVideoCount: message.album.expectedVideoCount
        }
    }

   else if ('payment' in message) {   	
      const requestPaymentMessage = { 
   	    amount: {
			currencyCode: message.payment?.currency || 'IDR',
			offset: message.payment?.offset || 0,
			value: message.payment?.amount || 999999999
		},
		expiryTimestamp: message.payment?.expiry || 0,
		amount1000: message.payment?.amount || 999999999 * 1000,
		currencyCodeIso4217: message.payment?.currency || 'IDR',
		requestFrom: message.payment?.from || '0@s.whatsapp.net',
		noteMessage: {
		extendedTextMessage: {
		  	text: message.payment?.note || 'Notes'
	    	}
     	},
     	background: {      	   
         	placeholderArgb: message.payment?.image?.placeholderArgb || 4278190080, 
         	textArgb: message.payment?.image?.textArgb || 4294967295, 
         	subtextArgb: message.payment?.image?.subtextArgb || 4294967295,          	
         	type: 1
           }
       }
       
       requestPaymentMessage.noteMessage.extendedTextMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m.requestPaymentMessage = requestPaymentMessage
   }
   
   else if ('stickerPack' in message) {   	
       const { stickers, cover, name, publisher, packId, description } = message.stickerPack
       
       const coverBuffer = await messages_media_1.toBuffer((await messages_media_1.getStream(cover)).stream) 
       const imageDataHash = crypto_2.sha256(coverBuffer).toString('base64') 
       
       const [coverUploadResult, ...stickerUploadResults] = await Promise.all([
           prepareWAMessageMedia({ image: coverBuffer }, { ...options, mediaTypeOverride: 'image' }), 
           ...stickers.map(s => prepareWAMessageMedia({ sticker: s.data }, { ...options, mediaTypeOverride: 'sticker' })) 
       ]) 
       
       const stickerPackId = packId || generics_1.generateMessageID() 
       const coverImage = coverUploadResult.imageMessage
       
       const stickerPackSize = stickerUploadResults.reduce((acc, s) => acc + (s.stickerMessage?.fileLength ? +s.stickerMessage.fileLength : 0), 0) 
       
       m.stickerPackMessage = {
            name, 
            publisher, 
            stickerPackId, 
            packDescription: description, 
            stickerPackOrigin: WAProto_1.proto.Message.StickerPackMessage.StickerPackOrigin.THIRD_PARTY, 
            stickerPackSize, 
            stickers: stickerUploadResults.map((uploadResult, i) => { 
            	const stickerMsg = uploadResult.stickerMessage
                const fileSha256B64 = Buffer.from(stickerMsg.fileSha256).toString('base64') 
                
                return {
                	fileName: `${fileSha256B64}.webp`, 
                    mimetype: stickerMsg.mimetype, 
                    isAnimated: stickerMsg.isAnimated, 
                    emojis: stickers[i].emojis || [], 
                    accessibilityLabel: stickers[i].accessibilityLabel
                }
            }), 
            fileSha256: coverImage.fileSha256, 
            fileEncSha256: coverImage.fileEncSha256, 
            mediaKey: coverImage.mediaKey, 
            directPath: coverImage.directPath, 
            fileLength: coverImage.fileLength, 
            mediaKeyTimestamp: coverImage.mediaKeyTimestamp, 
            trayIconFileName: `${stickerPackId}.png`, 
            imageDataHash, 
            thumbnailDirectPath: coverImage.directPath, 
            thumbnailFileSha256: coverImage.fileSha256, 
            thumbnailFileEncSha256: coverImage.fileEncSha256, 
            thumbnailHeight: coverImage.height, 
            thumbnailWidth: coverImage.width
        } 
        
        m.stickerPackMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
   }
   
   else if ('sharePhoneNumber' in message) {
        m.protocolMessage = {
            type: Types_1.WAProto.Message.ProtocolMessage.Type.SHARE_PHONE_NUMBER
        }
    }
    
    else if ('requestPhoneNumber' in message) {
        m.requestPhoneNumberMessage = {}
    }
    
    else if ('interactiveMessage' in message || 'viewOnceMessage' in message || 'viewOnceMessageV2' in message || 'viewOnceMessageV2Extension' in message) {
        m = message;
    }

    else if ('sticker' in message && 'audio' in message && !!message.sticker && !!message.audio) {
        // Sound-Sticker (bisher wurde hier still nur der Sticker gesendet und der Ton verworfen)
        m = await prepareAudioStickerMessage(message, options)
    }

    else {
        const mess = await prepareWAMessageMedia(message, options)
        const [type] = Object.keys(mess) 
        
        mess[type].contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = mess
    }
    
    if ('albumParentKey' in message && !!message.albumParentKey) {
        m.messageContextInfo = {
            ...m.messageContextInfo,
            messageAssociation: {
                associationType: WAProto_1.proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
                parentMessageKey: message.albumParentKey
            }
        }
    }

    if ('sections' in message && !!message.sections) {
        const listMessage = {
            title: message.title, 
            buttonText: message.buttonText, 
            footerText: message.footer, 
            description: message.text, 
            sections: message.sections, 
            listType: WAProto_1.proto.Message.ListMessage.ListType.SINGLE_SELECT
        }
        
        listMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = { listMessage }
    }
    
    else if ('productList' in message && !!message.productList) {
    	const thumbnail = message.thumbnail ? await messages_media_1.generateThumbnail(message.thumbnail, 'image') : null
    
        const listMessage = {
            title: message.title, 
            buttonText: message.buttonText, 
            footerText: message.footer, 
            description: message.text, 
    	    productListInfo: {
            	productSections: message.productList, 
                headerImage: {
                	productId: message.productList[0].products[0].productId, 
                    jpegThumbnail: thumbnail?.thumbnail || null
                }, 
                businessOwnerJid: message.businessOwnerJid
            }, 
            listType: WAProto_1.proto.Message.ListMessage.ListType.PRODUCT_LIST
        }
        
        listMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = { listMessage }
    }
    
    else if ('buttons' in message && !!message.buttons) {        
        const buttonsMessage = {
            buttons: message.buttons.map(b => ({ ...b, type: WAProto_1.proto.Message.ButtonsMessage.Button.Type.RESPONSE }))
        }
        
        if ('text' in message) {
            buttonsMessage.contentText = message.text
            buttonsMessage.headerType = WAProto_1.proto.Message.ButtonsMessage.HeaderType.EMPTY
        }
        
        else {
            if ('caption' in message) {
                buttonsMessage.contentText = message.caption
            }
            
            const type = Object.keys(m)[0].replace('Message', '').toUpperCase()
            
            buttonsMessage.headerType = WAProto_1.proto.Message.ButtonsMessage.HeaderType[type]
            
            Object.assign(buttonsMessage, m)
        }
        
        if ('footer' in message && !!message.footer) {
            buttonsMessage.footerText = message.footer
        }
        
        if ('title' in message && !!message.title) {
        	buttonsMessage.text = message.title
            buttonsMessage.headerType = WAProto_1.proto.Message.ButtonsMessage.HeaderType.TEXT
        }
        
        buttonsMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = { buttonsMessage }
    }
    
    else if ('templateButtons' in message && !!message.templateButtons) {
        const hydratedTemplate = {
            hydratedButtons: message.templateButtons
        }
        
        if ('text' in message) {
            hydratedTemplate.hydratedContentText = message.text
        }
        
        else {
            if ('caption' in message) {
                hydratedTemplate.hydratedContentText = message.caption
            }
            
            Object.assign(hydratedTemplate, m)
        }
        
        if ('footer' in message && !!message.footer) {
            hydratedTemplate.hydratedFooterText = message.footer
        }
        
        hydratedTemplate.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = { templateMessage: { hydratedTemplate }}
    }
    
    else if ('interactiveButtons' in message && !!message.interactiveButtons) {    	
    	const interactiveMessage = {
    	   nativeFlowMessage: {
    	     buttons: message.interactiveButtons
          }
      }
      
      if ('text' in message) {
      	interactiveMessage.body = {
             text: message.text
          }, 
          interactiveMessage.header = {
             title: message.title,
             subtitle: message.subtitle, 
             hasMediaAttachment: false            
          }
      }
      
      else {
      	if ('caption' in message) {
      	interactiveMessage.body = {
              text: message.caption
           }
           
           interactiveMessage.header = {
             title: message.title, 
             subtitle: message.subtitle, 
             hasMediaAttachment: message.hasMediaAttachment ? message.hasMediaAttachment : false, 
             ...Object.assign(interactiveMessage, m)
            }
         }
      } 
      
      if ('footer' in message && !!message.footer) {
      	interactiveMessage.footer = {
             text: message.footer
          }
      }
      
      interactiveMessage.contextInfo = {
          ...(message.contextInfo || {}),
          ...(message.mentions ? { mentionedJid: message.mentions } : {})
      } 
      
      m = { interactiveMessage }
   } 
   
   else if ('shop' in message && !!message.shop) {
    	const interactiveMessage = {
    	   shopStorefrontMessage: {
    	     surface: message.shop.surface, 
             id: message.shop.id
          }
      } 
      
      if ('text' in message) {
      	interactiveMessage.body = {
             text: message.text
          }, 
          interactiveMessage.header = {
             title: message.title,
             subtitle: message.subtitle, 
             hasMediaAttachment: false            
          }
      }
      
      else {
      	if ('caption' in message) {
      	interactiveMessage.body = {
              text: message.caption
           }
           
           interactiveMessage.header = {
             title: message.title, 
             subtitle: message.subtitle, 
             hasMediaAttachment: message.hasMediaAttachment ? message.hasMediaAttachment : false, 
             ...Object.assign(interactiveMessage, m)
            }
         }
      } 
      
      if ('footer' in message && !!message.footer) {
      	interactiveMessage.footer = {
             text: message.footer
          }
      }
      
      interactiveMessage.contextInfo = {
          ...(message.contextInfo || {}),
          ...(message.mentions ? { mentionedJid: message.mentions } : {})
      } 
      
      m = { interactiveMessage }
    }  
   
    else if ('collection' in message && !!message.collection) {
    	const interactiveMessage = {
    	   collectionMessage: {
    	     bizJid: message.collection.bizJid, 
             id: message.collection.id, 
             messageVersion: message?.collection?.version
          }
      } 
      
      if ('text' in message) {
      	interactiveMessage.body = {
             text: message.text
          }, 
          interactiveMessage.header = {
             title: message.title,
             subtitle: message.subtitle, 
             hasMediaAttachment: false            
          }
      }
      
      else {
      	if ('caption' in message) {
      	interactiveMessage.body = {
              text: message.caption
           }
           interactiveMessage.header = {
             title: message.title, 
             subtitle: message.subtitle, 
             hasMediaAttachment: message.hasMediaAttachment ? message.hasMediaAttachment : false, 
             ...Object.assign(interactiveMessage, m)
            }
         }
      } 
      
      if ('footer' in message && !message.footer) {
      	interactiveMessage.footer = {
             text: message.footer
          }
      }
      
      interactiveMessage.contextInfo = {
          ...(message.contextInfo || {}),
          ...(message.mentions ? { mentionedJid: message.mentions } : {})
      }
      
      m = { interactiveMessage }
    }
    
    else if ('cards' in message && !!message.cards) {
        const slides = await Promise.all(message.cards.map(async (slide) => {
            const { image, video, product, title, body, footer, buttons } = slide
            let header
            
            if (product) {
                const { imageMessage } = await prepareWAMessageMedia({ image: product.productImage, ...options }, options)
                header = {
                    productMessage: {
                        product: {
                            ...product,
                            productImage: imageMessage,
                        },
                        ...slide
                    }
                }
            }
            
            else if (image) {
                header = await prepareWAMessageMedia({ image: image, ...options }, options)
            }
            
            else if (video) {
                header = await prepareWAMessageMedia({ video: video, ...options }, options)
            }
            
            const msg = {
                header: {
                    title,
                    hasMediaAttachment: true,
                    ...header
                },
                body: {
                    text: body
                },
                footer: {
                    text: footer
                },
                nativeFlowMessage: {
                    buttons,
                }
            }
            
            return msg
        }))
        
        const interactiveMessage = {
            carouselMessage: {
                cards: slides
            }
        }
        
        if ('text' in message) {
        	interactiveMessage.body = {
               text: message.text
            }, 
            interactiveMessage.header = {
               title: message.title,
               subtitle: message.subtitle, 
               hasMediaAttachment: false            
            }
        }
        
        if ('footer' in message && !!message.footer) {
        	interactiveMessage.footer = {
               text: message.footer
            }
        }
        
        interactiveMessage.contextInfo = {
            ...(message.contextInfo || {}),
            ...(message.mentions ? { mentionedJid: message.mentions } : {})
        }
        
        m = { interactiveMessage }
    }
    
    if ('ephemeral' in message && !!message.ephemeral) {
    	m = { ephemeralMessage: { message: m } }
    }   
    
    if ('viewOnce' in message && !!message.viewOnce) {
        m = { viewOnceMessageV2: { message: m } }
    }
    
    if ('viewOnceExt' in message && !!message.viewOnceExt) {
        m = { viewOnceMessageV2Extension: { message: m } }
    }
    
    if ('edit' in message) {
        m = {
            protocolMessage: {
                key: message.edit,
                editedMessage: m,
                timestampMs: Date.now(),
                type: Types_1.WAProto.Message.ProtocolMessage.Type.MESSAGE_EDIT
            }
        }
    }
    
    return Types_1.WAProto.Message.fromObject(m)
}

const generateWAMessageFromContent = (jid, message, options) => {
    if (!options.timestamp) {
        options.timestamp = new Date()
    }
    
    const innerMessage = normalizeMessageContent(message)
    const key = getContentType(innerMessage)
    const timestamp = generics_1.unixTimestampSeconds(options.timestamp)
    const { quoted, userJid } = options
    
    if (quoted && !WABinary_1.isJidNewsletter(jid)) {
        const participant = quoted.key.fromMe
            ? userJid
            : quoted.participant || quoted.key.participant || quoted.key.remoteJid
            
        let quotedMsg = normalizeMessageContent(quoted.message)
        const msgType = getContentType(quotedMsg)
        
        quotedMsg = WAProto_1.proto.Message.fromObject({ [msgType]: quotedMsg[msgType] })
        
        const quotedContent = quotedMsg[msgType]
        
        if (typeof quotedContent === 'object' && quotedContent && 'contextInfo' in quotedContent) {
            delete quotedContent.contextInfo
        }
        
        let requestPayment
        
        if (key === 'requestPaymentMessage') {
            if (innerMessage?.requestPaymentMessage && innerMessage?.requestPaymentMessage?.noteMessage?.extendedTextMessage) {
                requestPayment = innerMessage?.requestPaymentMessage?.noteMessage?.extendedTextMessage
            } else if (innerMessage?.requestPaymentMessage && innerMessage?.requestPaymentMessage?.noteMessage?.stickerMessage) {
                requestPayment = innerMessage.requestPaymentMessage?.noteMessage?.stickerMessage
            }
        }
        
        const contextInfo = (key === 'requestPaymentMessage' ? requestPayment?.contextInfo : innerMessage[key].contextInfo) || {}
        
        contextInfo.participant = WABinary_1.jidNormalizedUser(participant)
        contextInfo.stanzaId = quoted.key.id
        contextInfo.quotedMessage = quotedMsg
        
        // nur bei einem Zitat aus einem ANDEREN Chat: ein Geraeteteil in der Adresse ist kein anderer Chat, und
        // Handys blenden das Zitat dann aus (Upstream 7.2.1, #3091)
        const quotedChat = quoted.key.remoteJid
        if (quotedChat && WABinary_1.jidNormalizedUser(quotedChat) !== WABinary_1.jidNormalizedUser(jid)) {
            contextInfo.remoteJid = quotedChat
        }
        
        if (key === 'requestPaymentMessage' && requestPayment) {
            requestPayment.contextInfo = contextInfo
        } else {
            innerMessage[key].contextInfo = contextInfo
        }
    }
    
    if (key !== 'protocolMessage' &&
        key !== 'ephemeralMessage' &&
        !WABinary_1.isJidNewsletter(jid)) { 
        message.messageContextInfo = {
            messageSecret: crypto_1.randomBytes(32), 
            ...message.messageContextInfo
        }
        // nur Objekt-Inhalte haben contextInfo (conversation ist ein String)
        if (innerMessage[key] && typeof innerMessage[key] === 'object') {
            innerMessage[key].contextInfo = {
                ...(innerMessage[key].contextInfo || {}),
                expiration: options.ephemeralExpiration ? options.ephemeralExpiration : 0
            }
        }
    }
    
    message = Types_1.WAProto.Message.fromObject(message)
    
    const messageJSON = {
        key: {
            remoteJid: jid,
            fromMe: true,
            id: options?.messageId || generics_1.generateMessageID()
        },
        message: message,
        messageTimestamp: timestamp,
        messageStubParameters: [],
        participant: WABinary_1.isJidGroup(jid) || WABinary_1.isJidStatusBroadcast(jid) ? userJid : undefined,
        status: Types_1.WAMessageStatus.PENDING
    }
    
    return Types_1.WAProto.WebMessageInfo.fromObject(messageJSON)
}

const generateWAMessage = async (jid, content, options) => {
    options.logger = options?.logger?.child({ msgId: options.messageId })
    
    return generateWAMessageFromContent(jid, await generateWAMessageContent(content, { newsletter: WABinary_1.isJidNewsletter(jid), ...options }), options)
}

const getContentType = (content) => {
    if (content) {
        const keys = Object.keys(content)
        const key = keys.find(k => (k === 'conversation' || k.endsWith('Message') || /V\d+$/.test(k)) && k !== 'senderKeyDistributionMessage' && k !== 'messageContextInfo')
        
        return key
    }
}

/**
 * Normalizes ephemeral, view once messages to regular message content
 * Eg. image messages in ephemeral messages, in view once messages etc.
 * @param content
 * @returns
 */
/**
 * Eine Hüllen-Ebene (FutureProofMessage) einer Nachricht: ephemeral, viewOnce, editiert, Sound-Sticker …
 * @returns die Hülle ({ message }) oder undefined
 */
function getFutureProofMessage(message) {
    return (
           (message === null || message === void 0 ? void 0 : message.editedMessage)
        || (message === null || message === void 0 ? void 0 : message.statusAddYours) 
        || (message === null || message === void 0 ? void 0 : message.botTaskMessage) 
        || (message === null || message === void 0 ? void 0 : message.eventCoverImage) 
        || (message === null || message === void 0 ? void 0 : message.questionMessage) 
        || (message === null || message === void 0 ? void 0 : message.viewOnceMessage)
        || (message === null || message === void 0 ? void 0 : message.botInvokeMessage) 
        || (message === null || message === void 0 ? void 0 : message.ephemeralMessage)
        || (message === null || message === void 0 ? void 0 : message.lottieStickerMessage)
        // Sound-Sticker (Feld 134, FutureProofMessage): darin stickerMessage mit audioMessage (Feld 26)
        || (message === null || message === void 0 ? void 0 : message.audioStickerMessage)
        || (message === null || message === void 0 ? void 0 : message.groupStatusMessage)  
        || (message === null || message === void 0 ? void 0 : message.limitSharingMessage)
        || (message === null || message === void 0 ? void 0 : message.viewOnceMessageV2)
        || (message === null || message === void 0 ? void 0 : message.botForwardedMessage) 
        || (message === null || message === void 0 ? void 0 : message.statusMentionMessage)
        || (message === null || message === void 0 ? void 0 : message.groupStatusMessageV2) 
        || (message === null || message === void 0 ? void 0 : message.pollCreationMessageV4)
        // pollCreationMessageV5 (Feld 111) und V6 (119) sind seit WhatsApp Web 2.3000.1056665813 direkt
        // PollCreationMessage, keine Hülle mehr — hier nicht auspacken, sonst ginge die Umfrage verloren.
        || (message === null || message === void 0 ? void 0 : message.associatedChildMessage)
        || (message === null || message === void 0 ? void 0 : message.groupMentionedMessage)             
        || (message === null || message === void 0 ? void 0 : message.groupStatusMentionMessage) 
        || (message === null || message === void 0 ? void 0 : message.viewOnceMessageV2Extension)            
        || (message === null || message === void 0 ? void 0 : message.documentWithCaptionMessage)
        || (message === null || message === void 0 ? void 0 : message.pollCreationOptionImageMessage))
}

const normalizeMessageContent = (content) => {
    if (!content) {
        return undefined
    }
    
    for (let i = 0; i < 5; i++) {
        const inner = getFutureProofMessage(content)
        if (!inner) {
            break
        }
        
        content = inner.message
    }
    
    return content
}

/**
 * Sticker- und Audio-Teil eines Sound-Stickers (audioStickerMessage = 134 → message.stickerMessage mit audioMessage = 26),
 * ohne etwas herunterzuladen. Auch verpackt (ephemeral, viewOnce …) und für einen Sticker ohne Ton.
 * @param message Nachrichteninhalt (proto.IMessage) oder eine ganze WAMessage
 * @returns { sticker, audio, isAudioSticker } oder undefined, wenn kein Sticker darin ist
 */
const extractStickerAudio = (message) => {
    let content = message && typeof message === 'object' && message.key && 'message' in message ? message.message : message
    let isAudioSticker = false
    for (let i = 0; content && i < 6; i++) {
        if (content.audioStickerMessage) {
            isAudioSticker = true
        }
        const inner = getFutureProofMessage(content)
        if (!inner) {
            break
        }
        content = inner.message
    }
    const sticker = content?.stickerMessage
    if (!sticker) {
        return undefined
    }
    // belegt (Schema): stickerMessage.audioMessage; zur Sicherheit auch ein audioMessage neben dem Sticker in der Hülle
    const audio = sticker.audioMessage || (isAudioSticker ? content.audioMessage : undefined) || undefined
    return { sticker, audio, isAudioSticker: isAudioSticker || !!audio }
}

/**
 * Extract the true message content from a message
 * Eg. extracts the inner message from a disappearing message/view once message
 */
const extractMessageContent = (content) => {
    const extractFromButtonsMessage = (msg) => {
    const header = typeof msg.header === 'object' && msg.header !== null

        if (header ? msg.header?.imageMessage : msg.imageMessage) {
            return { imageMessage: header ? msg.header.imageMessage : msg.imageMessage }
        }

        else if (header ? msg.header?.documentMessage : msg.documentMessage) {
            return { documentMessage: header ? msg.header.documentMessage : msg.documentMessage }
        }

        else if (header ? msg.header?.videoMessage : msg.videoMessage) {
            return { videoMessage: header ? msg.header.videoMessage: msg.videoMessage }
        }

        else if (header ? msg.header?.locationMessage : msg.locationMessage) {
            return { locationMessage: header ? msg.header.locationMessage : msg.locationMessage }
        }

        else if (header ? msg.header?.productMessage : msg.productMessage) {
            return { productMessage: header ? msg.header.productMessage : msg.productMessage }
        }

        else {
            return {
                conversation: 'contentText' in msg
                    ? msg.contentText
                    : ('hydratedContentText' in msg ? msg.hydratedContentText : 'body' in msg ? msg.body.text : '')
            }
        }
    }

    content = normalizeMessageContent(content)

    if (content?.buttonsMessage) {
        return extractFromButtonsMessage(content.buttonsMessage)
    }

    if (content?.interactiveMessage) {
        return extractFromButtonsMessage(content.interactiveMessage) 
    }

    if (content?.templateMessage?.interactiveMessageTemplate) {
        return extractFromButtonsMessage(content?.templateMessage?.interactiveMessageTemplate) 
    }

    if (content?.templateMessage?.hydratedFourRowTemplate) {
        return extractFromButtonsMessage(content?.templateMessage?.hydratedFourRowTemplate)
    }

    if (content?.templateMessage?.hydratedTemplate) {
        return extractFromButtonsMessage(content?.templateMessage?.hydratedTemplate)
    }

    if (content?.templateMessage?.fourRowTemplate) {
        return extractFromButtonsMessage(content?.templateMessage?.fourRowTemplate)
    }

    return content
}

/**
 * Returns the device predicted by message ID
 */
const getDevice = (id) => /^3A.{18}$/.test(id) ? 'ios' :
    /^3E.{20}$/.test(id) ? 'web' :
        /^(.{21}|.{32})$/.test(id) ? 'android' :
            /^(3F|.{18}$)/.test(id) ? 'desktop' :
                'baileys'

/** Upserts a receipt in the message */
const updateMessageWithReceipt = (msg, receipt) => {
    msg.userReceipt = msg.userReceipt || []
    const recp = msg.userReceipt.find(m => m.userJid === receipt.userJid)
    
    if (recp) {
        Object.assign(recp, receipt)
    }
    
    else {
        msg.userReceipt.push(receipt)
    }
}

/** Update the message with a new reaction */
const updateMessageWithReaction = (msg, reaction) => {
    const authorID = generics_1.getKeyAuthor(reaction.key)
    const reactions = (msg.reactions || [])
        .filter(r => generics_1.getKeyAuthor(r.key) !== authorID)
        
    reaction.text = reaction.text || ''
    reactions.push(reaction) 
    msg.reactions = reactions
}

/** Update the message with a new poll update */
const updateMessageWithPollUpdate = (msg, update) => {
    const authorID = generics_1.getKeyAuthor(update.pollUpdateMessageKey)
    const votes = (msg.pollUpdates || [])
        .filter(r => generics_1.getKeyAuthor(r.pollUpdateMessageKey) !== authorID)
        
    if (update.vote?.selectedOptions?.length) {
        votes.push(update)
    }
    
    msg.pollUpdates = votes
}

/** Alle Felder, die eine Umfrage direkt als PollCreationMessage tragen (V4 ist eine Hülle und wird vorher ausgepackt). */
const POLL_CREATION_KEYS = ['pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3', 'pollCreationMessageV5', 'pollCreationMessageV6']

/**
 * Liefert die PollCreationMessage einer Nachricht (V1, V2, V3, V5, V6; V4 über normalizeMessageContent) oder undefined.
 * @param message Nachrichteninhalt (proto.IMessage), auch verpackt (ephemeral, viewOnce, V4 …)
 */
function getPollCreationMessage(message) {
    const content = normalizeMessageContent(message)
    if (!content) {
        return undefined
    }
    for (const key of POLL_CREATION_KEYS) {
        if (content[key]) {
            return content[key]
        }
    }
    return undefined
}

/**
 * Aggregates all poll updates in a poll.
 * @param msg the poll creation message
 * @param meId your jid
 * @returns A list of options & their voters
 */
function getAggregateVotesInPollMessage({ message, pollUpdates }, meId) {
    message = normalizeMessageContent(message)
    
    const opts = getPollCreationMessage(message)?.options || []
    
    const voteHashMap = opts.reduce((acc, opt) => {
        const hash = crypto_2.sha256(Buffer.from(opt.optionName || '')).toString()
        acc[hash] = {
            name: opt.optionName || '',
            voters: []
        }
        
        return acc
    }, {})
    
    for (const update of pollUpdates || []) {
        const { vote } = update
        
        if (!vote) {
            continue
        }
        
        for (const option of vote.selectedOptions || []) {
            const hash = option.toString()
            let data = voteHashMap[hash]
            
            if (!data) {
                voteHashMap[hash] = {
                    name: 'Unknown',
                    voters: []
                }
                
                data = voteHashMap[hash]
            }
            
            voteHashMap[hash].voters.push(generics_1.getKeyAuthor(update.pollUpdateMessageKey, meId))
        }
    }
    
    return Object.values(voteHashMap)
}

/** Given a list of message keys, aggregates them by chat & sender. Useful for sending read receipts in bulk */
const aggregateMessageKeysNotFromMe = (keys) => {
    const keyMap = {}
    
    for (const { remoteJid, id, participant, fromMe } of keys) {
        if (!fromMe) {
            const uqKey = `${remoteJid}:${participant || ''}`
            
            if (!keyMap[uqKey]) {
                keyMap[uqKey] = {
                    jid: remoteJid,
                    participant: participant,
                    messageIds: []
                }
            }
            
            keyMap[uqKey].messageIds.push(id)
        }
    }
    
    return Object.values(keyMap)
}

const REUPLOAD_REQUIRED_STATUS = [410, 404]

/**
 * Downloads the given message. Throws an error if it's not a media message
 */
const downloadMediaMessage = async (message, type, options, ctx) => {
    const result = await downloadMsg().catch(async (error) => {
        // getHttpStream wirft seit 2.5.0 Boom (output.statusCode), ältere Wege noch AxiosError (response.status)
        const status = error?.output?.statusCode ?? error?.response?.status ?? error?.status
        if (ctx && REUPLOAD_REQUIRED_STATUS.includes(status)) { // check if the message requires a reupload
            ctx.logger.info({ key: message.key }, 'sending reupload media request...')
            
            // request reupload
            message = await ctx.reuploadRequest(message)
            
            const result = await downloadMsg()
            
            return result
        }
        
        throw error
    })
    
    return result
    
    async function downloadMsg() {
        const mContent = extractMessageContent(message.message)
        
        if (!mContent) {
            throw new boom_1.Boom('No message present', { statusCode: 400, data: message })
        }
        
        const contentType = getContentType(mContent)
        let mediaType = contentType?.replace('Message', '')
        const media = contentType === 'productMessage' ? mContent[contentType]?.product?.productImage : mContent[contentType]
        
        if (!media || typeof media !== 'object' || (!('url' in media) && !('thumbnailDirectPath' in media))) {
            throw new boom_1.Boom(`"${contentType}" message is not a media message`)
        }
        
        let download
        
        if ('thumbnailDirectPath' in media && !('url' in media)) {
            download = {
                directPath: media.thumbnailDirectPath,
                mediaKey: media.mediaKey
            }
            mediaType = 'thumbnail-link'
        }
        
        else {
            download = media
        }
        
        const stream = await messages_media_1.downloadContentFromMessage(download, mediaType, options)
        
        if (type === 'buffer') {
            const bufferArray = []
            
            for await (const chunk of stream) {
                bufferArray.push(chunk)
            }
            
            return Buffer.concat(bufferArray)
        }
        
        return stream
    }
}

/** Checks whether the given message is a media message if it is returns the inner content */
const assertMediaContent = (content) => {
    content = extractMessageContent(content)
    
    const mediaContent = content?.documentMessage
		|| content?.imageMessage
		|| content?.videoMessage
		|| content?.audioMessage
		|| content?.stickerMessage
		
    if (!mediaContent) {
        throw new boom_1.Boom('given message is not a media message', { statusCode: 400, data: content })
    }
    return mediaContent
}

/**
 * this is an experimental patch to make buttons work
 * Don't know how it works, but it does for now
 */
const patchMessageForMdIfRequired = (message) => {
	// ONIMAI(carousel): A raw carousel already carries its card-native flows.
	// Keep the caller's wire shape instead of forcing it into the legacy
	// single-card viewOnce patch. Explicitly wrapped messages stay untouched.
	if (message?.interactiveMessage?.carouselMessage) return message
	if (message?.buttonsMessage || 
	    message?.templateMessage ||
    	message?.listMessage ||
        message?.interactiveMessage
	) {
        message = {
            viewOnceMessageV2Extension: {
                message: {
                    messageContextInfo: {
                       deviceListMetadataVersion: 2,
                         deviceListMetadata: {}
                       }, 
                    ...message
                }
            }
        }
    }
    return message
}

module.exports = {
  extractUrlFromText, 
  generateLinkPreviewIfRequired, 
  prepareWAMessageMedia, 
  prepareDisappearingMessageSettingContent, 
  generateForwardMessageContent, 
  generateWAMessageContent, 
  generateWAMessageFromContent, 
  generateWAMessage, 
  getContentType, 
  normalizeMessageContent, 
  getFutureProofMessage, 
  extractStickerAudio, 
  AUDIO_STICKER_MIMETYPE, 
  AUDIO_STICKER_SIZE_HINT, 
  isOggOpus, 
  buildAudioStickerMessage, 
  prepareAudioStickerMessage, 
  extractMessageContent, 
  getDevice,  
  updateMessageWithReceipt, 
  updateMessageWithReaction, 
  updateMessageWithPollUpdate, 
  getAggregateVotesInPollMessage, 
  getPollCreationMessage, 
  POLL_CREATION_KEYS, 
  aggregateMessageKeysNotFromMe, 
  downloadMediaMessage, 
  assertMediaContent, 
  patchMessageForMdIfRequired
}
