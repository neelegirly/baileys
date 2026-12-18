import { AuthenticationState, SignalDataTypeMap } from '../Types'
import { ILogger } from './logger'

export type MigrateAuthStateResult = {
    /** copied: im Speicher des Ziels ersetzt; saved: saveCreds des Ziels abgewartet */
    creds: { copied: boolean, saved: boolean }
    counts: Partial<Record<keyof SignalDataTypeMap | string, number>>
    /** Kennungsmengen beider Seiten stimmen überein */
    verified: boolean
    /** nur Art und Kennung, nie Schlüssel */
    warnings: string[]
    /** Arten in der Quelle, die dieses Paket nicht kennt */
    unknownTypes: string[]
}

export type MigrateAuthStateOptions = {
    from: AuthenticationState
    to: AuthenticationState
    /** saveCreds des Ziels: wird erst nach allen Schlüsseln abgewartet */
    saveCreds?: () => Promise<void>
    batchSize?: number
    skipExisting?: boolean
    verify?: boolean
    /** unbekannte Arten der Quelle mitnehmen: true = alle gemeldeten, oder eine Liste */
    includeUnknownTypes?: boolean | string[]
    logger?: ILogger
}

/**
 * Kopiert alle Schlüssel (Typliste dieses Pakets inklusive pn-mapping) und ersetzt danach die Zugangsdaten des Ziels. Die Quelle bleibt
 * unverändert. Nur bei gestopptem Socket, mit Sicherung; den alten Ordner nie löschen. Nach Baileys 7.2.4 (MIT), angepasst.
 */
export declare function migrateAuthState(options: MigrateAuthStateOptions): Promise<MigrateAuthStateResult>
