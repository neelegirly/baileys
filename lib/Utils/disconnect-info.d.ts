/** Empfehlung für den Neuverbinder der Anwendung; die Bibliothek verbindet, koppelt und löscht selbst nie etwas */
export type DisconnectAction = 'restart' | 'reconnect' | 'wait' | 'stop' | 'update'

export type DisconnectInfo = {
    /** wie lastDisconnect.error.output.statusCode (unverändert); undefined bei absichtlichem end() */
    statusCode: number | undefined
    /** z. B. loggedOut, tempBanned, locked, forbidden, clientOutdated, banned, badUserAgent, connectionReplaced, restartRequired, unknown, intentional */
    name: string
    action: DisconnectAction
    /** dauerhaft (abgemeldet, gesperrt, gebannt): nicht neu verbinden, Mensch benachrichtigen */
    permanent: boolean
    /** action ist reconnect oder restart */
    reconnect: boolean
    /** false = Bedeutung des Codes gegen das echte WhatsApp ungeprüft */
    verified: boolean
    /** Ende einer Sperre/Wartezeit (ms seit 1970), wenn WhatsApp eine nannte */
    until?: number
    /** Restdauer in Sekunden */
    expireSeconds?: number
    /** nur 402: Grund der vorübergehenden Sperre (101–104, 106; sonst „unbekannt“) */
    banReason?: { code: number | undefined, text: string }
    /** Text des Servers, falls mitgeliefert (höchstens 200 Zeichen) */
    serverMessage?: string
}

export declare const TEMP_BAN_REASONS: Readonly<Record<101 | 102 | 103 | 104 | 106, string>>
export declare const DISCONNECT_CODES: Readonly<Record<number, { name: string, action: DisconnectAction, permanent: boolean, verified: boolean }>>
/** Ordnet lastDisconnect.error ein; wirft nie */
export declare const classifyDisconnect: (error: Error | undefined, options?: { now?: number }) => DisconnectInfo
export declare const markDisconnectSource: <T>(error: T, source: 'failure' | 'stream:error' | string) => T
export declare const readDisconnectExpire: (expire: unknown, now?: number) => { until?: number, expireSeconds?: number }
