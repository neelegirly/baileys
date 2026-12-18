import type { proto } from '../../WAProto'
import type { Contact } from './Contact'
import type { MinimalMessage } from './Message'

export type KeyPair = {
    public: Uint8Array
    private: Uint8Array
}

export type SignedKeyPair = {
    keyPair: KeyPair
    signature: Uint8Array
    keyId: number
    timestampS?: number
}

export type ProtocolAddress = {
    name: string
    deviceId: number
}

export type SignalIdentity = {
    identifier: ProtocolAddress
    identifierKey: Uint8Array
}

export type LTHashState = {
    version: number
    hash: Buffer
    indexValueMap: {
        [indexMacBase64: string]: {
            valueMac: Uint8Array | Buffer
        }
    }
}

export type SignalCreds = {
    readonly signedIdentityKey: KeyPair
    readonly signedPreKey: SignedKeyPair
    readonly registrationId: number
}

export type AccountSettings = {
    /** unarchive chats when a new message is received */
    unarchiveChats: boolean
    /** the default mode to start new conversations with */
    defaultDisappearingMode?: Pick<proto.IConversation, 'ephemeralExpiration' | 'ephemeralSettingTimestamp'>
}

export type AuthenticationCreds = SignalCreds & {
    readonly noiseKey: KeyPair
    readonly pairingEphemeralKeyPair: KeyPair
    advSecretKey: string
    me?: Contact
    account?: proto.IADVSignedDeviceIdentity
    signalIdentities?: SignalIdentity[]
    myAppStateKeyId?: string
    firstUnuploadedPreKeyId: number
    nextPreKeyId: number
    lastAccountSyncTimestamp?: number
    platform?: string
    processedHistoryMessages: MinimalMessage[]
    /** number of times history & app state has been synced */
    accountSyncCounter: number
    accountSettings: AccountSettings
    registered: boolean
    pairingCode: string | undefined
    /**
     * bis zu diesem Zeitpunkt (ms seit 1970) keine Pairing-Codes anfordern: gesetzt, nachdem WhatsApp eine Anfrage mit 429/rate-overlimit
     * abgelehnt hat (mindestens 40 min, 2.8.0). Ältere Fassungen ignorieren das Feld.
     */
    pairingCodeBlockedUntil?: number
    lastPropHash: string | undefined
    routingInfo: Buffer | undefined
}

export type SignalDataTypeMap = {
    'pre-key': KeyPair
    'session': Uint8Array
    'sender-key': Uint8Array
    'sender-key-memory': {
        [jid: string]: boolean
    }
    'app-state-sync-key': proto.Message.IAppStateSyncKeyData
    'app-state-sync-version': LTHashState
    /** LID → Nummer (Schlüssel `…@lid`) */
    'lid-mapping': { lid: string, pn: string, updatedAt?: number }
    /** Nummer → LID (Schlüssel `…@s.whatsapp.net`); fehlt in Upstream */
    'pn-mapping': { lid: string, pn: string, updatedAt?: number }
    /** Geräte eines Nutzers (Schlüssel: Nutzerteil der Nummer) */
    'device-list': string[]
    'tctoken': { token: Buffer, timestamp?: string }
}

export type SignalDataSet = {
    [T in keyof SignalDataTypeMap]?: {
        [id: string]: SignalDataTypeMap[T] | null
    }
}

type Awaitable<T> = T | Promise<T>

export type SignalKeyStore = {
    get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]): Awaitable<{
        [id: string]: SignalDataTypeMap[T]
    }>
    set(data: SignalDataSet): Awaitable<void>
    /** clear all the data in the store */
    clear?(): Awaitable<void>
    /** alle Einträge einer Art (2.8.0, optional; useMultiFileAuthState und useSqliteAuthState können es) */
    list?<T extends keyof SignalDataTypeMap>(type: T): AsyncIterable<readonly [id: string, value: SignalDataTypeMap[T]]>
    /** alle Kennungen einer Art (2.8.0, optional) */
    listIds?<T extends keyof SignalDataTypeMap>(type: T): AsyncIterable<string>
    /** Arten, für die Einträge gespeichert sind, auch unbekannte (2.8.0, optional) */
    listStoredTypes?(): Promise<string[]>
}

export type SignalKeyStoreWithTransaction = SignalKeyStore & {
    isInTransaction: () => boolean
    /**
     * `sender-key-memory` and `app-state-sync-version` are stored only when `exec` succeeds, everything else immediately.
     * Transactions with the same `lockKey` run one after the other; without one there is no lock.
     */
    transaction<T>(exec: () => Promise<T>, lockKey?: string): Promise<T>
}

export type TransactionCapabilityOptions = {
    maxCommitRetries: number
    delayBetweenTriesMs: number
}

export type SignalAuthState = {
    creds: SignalCreds
    keys: SignalKeyStore | SignalKeyStoreWithTransaction
}

export type AuthenticationState = {
    creds: AuthenticationCreds
    keys: SignalKeyStore
}

export {}