import { proto } from '../../WAProto'
import { SignalRepository } from '../Types'
import { BinaryNode } from '../WABinary'
import { ILogger } from './logger'

export declare const NO_MESSAGE_FOUND_ERROR_TEXT = "Message absent from node"

export declare const MISSING_KEYS_ERROR_TEXT = "Key used already or never filled"

export declare const ACCOUNT_RESTRICTED_TEXT = "Your account has been restricted"

export declare const NACK_REASONS: {
    SenderReachoutTimelocked: number
    ParsingError: number
    UnrecognizedStanza: number
    UnrecognizedStanzaClass: number
    UnrecognizedStanzaType: number
    InvalidProtobuf: number
    InvalidHostedCompanionStanza: number
    MissingMessageSecret: number
    SignalErrorOldCounter: number
    MessageDeletedOnPeer: number
    UnhandledError: number
    UnsupportedAdminRevoke: number
    UnsupportedLIDGroup: number
    DBOperationFailed: number
}

/**
 * Decode the received node as a message.
 * @note this will only parse the message, not decrypt it
 */
export declare function decodeMessageNode(stanza: BinaryNode, meId: string, meLid: string): {
    fullMessage: proto.IWebMessageInfo
    author: string
    sender: string
}

/** Gründe für das Attribut `error` der Retry-Quittung (Auszug, wie WhatsApp Web) */
export declare const RETRY_REASON: {
    SignalErrorNoSession: 1
    SignalErrorBadMac: 7
}

/** 1 bei fehlender Sitzung bzw. fehlendem Sender-Key, 7 bei Bad MAC, sonst undefined */
export declare const retryReasonFromError: (error: unknown) => 1 | 7 | undefined

export declare const decryptMessageNode: (stanza: BinaryNode, meId: string, meLid: string, repository: SignalRepository, logger: ILogger) => {
    fullMessage: proto.IWebMessageInfo
    category: string
    author: string
    /** Grund des ersten Entschlüsselungsfehlers (für die Retry-Quittung), undefined = unbekannt */
    getRetryReason(): 1 | 7 | undefined
    decrypt(): Promise<void>
}
