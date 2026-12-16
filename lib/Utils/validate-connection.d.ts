import { proto } from '../../WAProto'
import type { AuthenticationCreds, SignalCreds, SocketConfig } from '../Types'
import { BinaryNode } from '../WABinary'

export declare const generateLoginNode: (userJid: string, config: SocketConfig) => proto.IClientPayload

export declare const generateRegistrationNode: ({ registrationId, signedPreKey, signedIdentityKey }: SignalCreds, config: SocketConfig) => proto.ClientPayload

export declare const configureSuccessfulPairing: (stanza: BinaryNode, { advSecretKey, signedIdentityKey, signalIdentities }: Pick<AuthenticationCreds, 'advSecretKey' | 'signedIdentityKey' | 'signalIdentities'>) => {
    creds: Partial<AuthenticationCreds>
    reply: BinaryNode
}
export declare const encodeSignedDeviceIdentity: (account: proto.IADVSignedDeviceIdentity, includeSignatureKey: boolean) => Uint8Array
/** verknüpftes Gerät: Konto oder Gerätenummer ist da; `registered` allein genügt nicht */
export declare const isLinkedDevice: (creds?: Partial<Pick<AuthenticationCreds, 'me' | 'account'>> | null) => boolean
/** Rest einer angeforderten, nie bestätigten Kopplung: `me` ohne Gerätenummer und ohne Konto */
export declare const isUnconfirmedPairing: (creds?: Partial<Pick<AuthenticationCreds, 'me' | 'account'>> | null) => boolean
