import { ILogger } from './logger'
import { type Transform } from 'stream'
import { proto } from '../../WAProto'
import { AnyMediaMessageContent, AnyMessageContent, MediaGenerationOptions, MessageContentGenerationOptions, MessageGenerationOptions, MessageGenerationOptionsFromContent, MessageUserReceipt, WAMediaUpload, WAMessage, WAMessageContent, WAProto } from '../Types'
import { MediaDownloadOptions } from './messages-media'

/**
 * Uses a regex to test whether the string contains a URL, and returns the URL if it does.
 * @param text eg. hello https://google.com
 * @returns the URL, eg. https://google.com
 */
export declare const extractUrlFromText: (text: string) => string | undefined

export declare const generateLinkPreviewIfRequired: (text: string, getUrlInfo: MessageGenerationOptions['getUrlInfo'], logger: MessageGenerationOptions['logger']) => Promise<import("../Types").WAUrlInfo | undefined>

export declare const prepareWAMessageMedia: (message: AnyMediaMessageContent, options: MediaGenerationOptions) => Promise<proto.Message>

export declare const prepareDisappearingMessageSettingContent: (ephemeralExpiration?: number) => proto.Message

/**
 * Generate forwarded message content like WA does
 * @param message the message to forward
 * @param options.forceForward will show the message as forwarded even if it is from you
 */
export declare const generateForwardMessageContent: (message: WAMessage, forceForward?: boolean) => proto.IMessage

export declare const generateWAMessageContent: (message: AnyMessageContent, options: MessageContentGenerationOptions) => Promise<proto.Message>

export declare const generateWAMessageFromContent: (jid: string, message: WAMessageContent, options: MessageGenerationOptionsFromContent) => proto.WebMessageInfo

export declare const generateWAMessage: (jid: string, content: AnyMessageContent, options: MessageGenerationOptions) => Promise<proto.WebMessageInfo>

/** Get the key to access the true type of content */
export declare const getContentType: (content: WAProto.IMessage | undefined) => keyof proto.IMessage | undefined

/**
 * Normalizes ephemeral, view once messages to regular message content
 * Eg. image messages in ephemeral messages, in view once messages etc.
 * @param content
 * @returns
 */
export declare const normalizeMessageContent: (content: WAMessageContent | null | undefined) => WAMessageContent | undefined
/** Eine Hüllen-Ebene (FutureProofMessage: ephemeral, viewOnce, editiert, Sound-Sticker …) oder undefined. */
export declare function getFutureProofMessage(message: WAMessageContent | null | undefined): proto.Message.IFutureProofMessage | undefined
/** Sticker- und Audio-Teil eines Sound-Stickers (ohne Download). */
export interface StickerAudioParts {
    /** der Sticker (WebP), wie bei einem normalen Sticker */
    sticker: proto.Message.IStickerMessage
    /** der Ton (Opus/OGG) — fehlt bei einem Sticker ohne Ton */
    audio?: proto.Message.IAudioMessage
    /** true, wenn die Nachricht als Sound-Sticker kam (audioStickerMessage) oder der Sticker einen Ton trägt */
    isAudioSticker: boolean
}
/**
 * Sticker- und Audio-Teil eines Sound-Stickers (audioStickerMessage = 134 → stickerMessage.audioMessage = 26),
 * ohne etwas herunterzuladen. Auch verpackt (ephemeral, viewOnce …). undefined, wenn kein Sticker darin ist.
 */
/** Mimetype des Tons in einem Sound-Sticker (belegt: mit nur 'audio/ogg' bleibt er stumm). */
export declare const AUDIO_STICKER_MIMETYPE: 'audio/ogg; codecs=opus'
/** Größenangabe für den Ton eines Sound-Stickers (etwa 1 000 000 B, unbestätigt) — nur Warnung. */
export declare const AUDIO_STICKER_SIZE_HINT: number
/** true, wenn der Puffer wie Ogg/Opus beginnt. */
export declare const isOggOpus: (buffer: unknown) => boolean
/** Baut audioStickerMessage → stickerMessage → audioMessage aus fertigen (hochgeladenen) Teilen. */
export declare const buildAudioStickerMessage: (parts: {
    stickerMessage: proto.Message.IStickerMessage
    audioMessage: proto.Message.IAudioMessage
    emojis?: string
    contextInfo?: proto.IContextInfo
}) => proto.Message
/** Sticker und Ton einzeln verschlüsseln und hochladen, dann als EINE Sound-Sticker-Nachricht bauen. */
export declare const prepareAudioStickerMessage: (message: { sticker: WAMediaUpload, audio: WAMediaUpload, seconds?: number, waveform?: Uint8Array, emojis?: string, mentions?: string[], contextInfo?: proto.IContextInfo, [key: string]: unknown }, options: MediaGenerationOptions) => Promise<proto.Message>
export declare const extractStickerAudio: (message: WAMessageContent | WAMessage | null | undefined) => StickerAudioParts | undefined

/**
 * Extract the true message content from a message
 * Eg. extracts the inner message from a disappearing message/view once message
 */
export declare const extractMessageContent: (content: WAMessageContent | undefined | null) => WAMessageContent | undefined

/**
 * Returns the device predicted by message ID
 */
export declare const getDevice: (id: string) => "android" | "unknown" | "web" | "ios" | "desktop"

/** Upserts a receipt in the message */
export declare const updateMessageWithReceipt: (msg: Pick<WAMessage, 'userReceipt'>, receipt: MessageUserReceipt) => void

/** Update the message with a new reaction */
export declare const updateMessageWithReaction: (msg: Pick<WAMessage, 'reactions'>, reaction: proto.IReaction) => void

/** Update the message with a new poll update */
export declare const updateMessageWithPollUpdate: (msg: Pick<WAMessage, 'pollUpdates'>, update: proto.IPollUpdate) => void

type VoteAggregation = {
    name: string
    voters: string[]
}

/** Felder, die eine Umfrage direkt als PollCreationMessage tragen. */
export declare const POLL_CREATION_KEYS: readonly ['pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3', 'pollCreationMessageV5', 'pollCreationMessageV6']
/** PollCreationMessage einer Nachricht (V1, V2, V3, V5, V6; V4 über normalizeMessageContent) oder undefined. */
export declare function getPollCreationMessage(message: WAMessageContent | null | undefined): proto.Message.IPollCreationMessage | undefined
/**
 * Aggregates all poll updates in a poll.
 * @param msg the poll creation message
 * @param meId your jid
 * @returns A list of options & their voters
 */
export declare function getAggregateVotesInPollMessage({ message, pollUpdates }: Pick<WAMessage, 'pollUpdates' | 'message'>, meId?: string): VoteAggregation[]

/** Given a list of message keys, aggregates them by chat & sender. Useful for sending read receipts in bulk */
export declare const aggregateMessageKeysNotFromMe: (keys: proto.IMessageKey[]) => {
    jid: string
    participant: string | undefined
    messageIds: string[]
}[]

type DownloadMediaMessageContext = {
    reuploadRequest: (msg: WAMessage) => Promise<WAMessage>
    logger: ILogger
}

/**
 * Downloads the given message. Throws an error if it's not a media message
 */
export declare const downloadMediaMessage: <Type extends "stream" | "buffer">(message: WAMessage, type: Type, options: MediaDownloadOptions, ctx?: DownloadMediaMessageContext) => Promise<Type extends "buffer" ? Buffer : Transform>

/** Checks whether the given message is a media message if it is returns the inner content */
export declare const assertMediaContent: (content: proto.IMessage | null | undefined) => proto.Message.IVideoMessage | proto.Message.IImageMessage | proto.Message.IAudioMessage | proto.Message.IDocumentMessage | proto.Message.IStickerMessage

/**
 * this is an experimental patch to make buttons work
 * Don't know how it works, but it does for now
 */
export declare const patchMessageForMdIfRequired: (message: proto.IMessage) => proto.IMessage

export {}