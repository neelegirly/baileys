export type InteractiveKind = 'buttons' | 'list' | 'carousel' | 'interactive' | 'template'
export type InteractiveCheckTarget = 'linked' | 'business'
export type InteractiveCheckResult = {
    /** undefined, wenn der Inhalt nicht interaktiv ist */
    kind: InteractiveKind | undefined
    /** Formfehler; bei target 'business' auch Grenzverstöße */
    errors: string[]
    /** Grenzen beim verknüpften Gerät (laut whalibmob-Doku, gegen WhatsApp ungeprüft) */
    warnings: string[]
}
export type InteractiveResponse = {
    kind: 'button' | 'list' | 'template' | 'native'
    id?: string
    text?: string
    name?: string
}
export declare const INTERACTIVE_LIMITS: {
    linked: { replyButtons: number, otherButtons: number, cards: number, minCards: number, listRows: number, sections: number }
    business: { replyButtons: number, otherButtons: number, cards: number, minCards: number, listRows: number, sections: number, buttonText: number, rowTitle: number, rowDescription: number, buttonTitle: number }
}
/** Vorprüfung für Buttons, Listen und Carousels vor dem Senden */
export declare const checkInteractiveContent: (content: any, options?: { target?: InteractiveCheckTarget, isGroup?: boolean }) => InteractiveCheckResult
/** Antwort auf Knöpfe/Listen aus allen vier Formaten als eine Form */
export declare const getInteractiveResponse: (message: any) => InteractiveResponse | undefined
export declare const interactiveKind: (content: any) => InteractiveKind | undefined
