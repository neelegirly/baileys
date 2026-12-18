import { AuthenticationState, SignalDataTypeMap } from '../Types'

/** alle Schlüsselarten, die dieses Paket speichert (inklusive pn-mapping, ohne identity-key/message-secret aus Upstream) */
export declare const AUTH_STATE_KEY_TYPES: readonly (keyof SignalDataTypeMap)[]

/** `creds.json` exists but cannot be used. Nothing was changed on disk; `cause` holds the original error. */
export declare class AuthFileCorruptError extends Error {
    path: string
    constructor(path: string, cause?: unknown)
}

/**
 * stores the full authentication state in a single folder.
 * Far more efficient than singlefileauthstate
 *
 * Again, I wouldn't endorse this for any production level use other than perhaps a bot.
 * Would recommend writing an auth state for use with a proper SQL or No-SQL DB
 * */
export declare const useMultiFileAuthState: (folder: string) => Promise<{
    state: AuthenticationState
    saveCreds: () => Promise<void>
}>

export declare const useMultiFileAuthStateV2: (folder: string) => Promise<{
    state: AuthenticationState
    saveCreds: () => Promise<void>
}>