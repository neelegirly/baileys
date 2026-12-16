import { proto } from '../../WAProto'
/** Einmalansicht (Bild, Video, Sprachnachricht zum einmaligen Ansehen)? Knöpfe in einer viewOnce-Hülle zählen nicht */
export declare const isViewOnceContent: (message: proto.IMessage | null | undefined) => boolean
/** Ablaufzeit (Unix-Sekunden) einer selbstlöschenden Nachricht */
export declare const getMessageExpiry: (msg: proto.IWebMessageInfo) => number | undefined
/** Was abgelegt werden darf: empfangene Einmalansicht ohne Inhalt, Zitate von Einmalansichten entfernt */
export declare const toStorableMessage: (msg: proto.IWebMessageInfo) => {
    msg: proto.IWebMessageInfo
    expiresAt: number | undefined
    viewOnceRemoved?: boolean
}
