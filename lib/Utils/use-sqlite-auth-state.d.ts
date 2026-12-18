import { AuthenticationState } from '../Types'

export type SqliteAuthStateOptions = {
    /** Pfad zur SQLite-Datei (wird mit Rechten 0600 angelegt); ':memory:' für Tests */
    dbPath: string
    /** Besitzerschloss: ein zweiter lebender Prozess auf derselben Datei wird mit AuthStoreLockedError abgelehnt (Vorgabe false) */
    lock?: boolean
    /** ohne Herzschlag gilt ein Besitzer nach so vielen ms als tot (Vorgabe 30000, mindestens 3000) */
    lockStaleMs?: number
}

/** Ein zweiter lebender Prozess hält die Datei (code 'AUTH_STORE_LOCKED') */
export declare class AuthStoreLockedError extends Error {
    code: 'AUTH_STORE_LOCKED'
    path: string
    owner: { pid: number, host: string, heartbeat: number }
}

/**
 * Zugangsdaten und Schlüssel in einer SQLite-Datei über Nodes eingebautes `node:sqlite` (Node 22.13+, keine neue Abhängigkeit). Nur Opt-in:
 * useMultiFileAuthState bleibt Standard, das Sitzungsformat ändert sich nicht. Unter Node 20 wirft der Aufruf (code 'SQLITE_UNAVAILABLE').
 * Eine kaputte creds-Zeile wirft AuthFileCorruptError. Nach Baileys 7.2.4 (#3179, MIT).
 */
export declare function useSqliteAuthState(options: SqliteAuthStateOptions | string): Promise<{
    state: AuthenticationState
    saveCreds: () => Promise<void>
    /** schließt die Datei und gibt das Besitzerschloss frei */
    close: () => void
}>