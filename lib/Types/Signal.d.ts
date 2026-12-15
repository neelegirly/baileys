import { proto } from '../../WAProto'

type DecryptGroupSignalOpts = {
    group: string
    authorJid: string
    msg: Uint8Array
}

type ProcessSenderKeyDistributionMessageOpts = {
    item: proto.Message.ISenderKeyDistributionMessage
    authorJid: string
}

type DecryptSignalProtoOpts = {
    jid: string
    type: 'pkmsg' | 'msg'
    ciphertext: Uint8Array
}

type EncryptMessageOpts = {
    jid: string
    data: Uint8Array
}

type EncryptGroupMessageOpts = {
    group: string
    data: Uint8Array
    meId: string
}

type PreKey = {
    keyId: number
    publicKey: Uint8Array
}

type SignedPreKey = PreKey & {
    signature: Uint8Array
}

type E2ESession = {
    registrationId: number
    identityKey: Uint8Array
    signedPreKey: SignedPreKey
    preKey: PreKey
}

type E2ESessionOpts = {
    jid: string
    session: E2ESession
}

type LIDPNMapping = {
    lid: string
    pn: string
}

export type SignalRepository = {
    lidMapping: {
        storeLIDPNMappings(mappings: LIDPNMapping[]): Promise<boolean>
        getPNForLID(lid: string): Promise<string | null>
        getLIDForPN(pn: string): Promise<string | null>
        getLIDsForPNs(pns: string[]): Promise<LIDPNMapping[]>
    }
    /** stores the mapping; from then on both addresses use the same session record. False if `fromJid` has no session. */
    migrateSession(fromJid: string, toJid: string): Promise<boolean>
    /** existing sessions by signal address; a LID also counts if the same device has a session under its phone number */
    findSessions?(jids: string[]): Promise<{ [signalAddress: string]: boolean }>
    decryptGroupMessage(opts: DecryptGroupSignalOpts): Promise<Uint8Array>
    processSenderKeyDistributionMessage(opts: ProcessSenderKeyDistributionMessageOpts): Promise<void>
    decryptMessage(opts: DecryptSignalProtoOpts): Promise<Uint8Array>
    encryptMessage(opts: EncryptMessageOpts): Promise<{
        type: 'pkmsg' | 'msg'
        ciphertext: Uint8Array
    }>
    encryptGroupMessage(opts: EncryptGroupMessageOpts): Promise<{
        senderKeyDistributionMessage: Uint8Array
        ciphertext: Uint8Array
    }>
    injectE2ESession(opts: E2ESessionOpts): Promise<void>
    jidToSignalProtocolAddress(jid: string): string
    validateSession(jid: string): Promise<{
        exists: boolean
        reason?: string
    }>
}

export {}
