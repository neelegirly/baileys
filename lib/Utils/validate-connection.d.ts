import { proto } from '../../WAProto'
import { Boom } from '@hapi/boom'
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
/** Kurztext der Absage auf ein pair-success (Protokollwert); Code 401 bzw. 500 ergibt sich daraus */
export type PairRejectReason = 'hmac-mismatch' | 'signature-mismatch' | 'internal-error'
/** Fehler für ein abgelehntes pair-success; Verbindung endet mit 500 bzw. `statusCode`, nie 401 */
export declare const pairingRejected: (message: string, reason: PairRejectReason, options?: { statusCode?: number, data?: unknown }) => Boom & { pairRejectReason: PairRejectReason }
/** <iq type="error"> als Antwort auf das pair-success mit dieser id; unbekannter Grund wird 'internal-error' */
export declare const pairRejectionNode: (id: string, reason?: PairRejectReason) => BinaryNode
/** Gehört die Geräte-JID zu expectedPhoneNumber? Ohne Vorgabe immer true; verglichen werden nur Ziffern */
export declare const pairingNumberMatches: (expectedPhoneNumber: string | undefined | null, deviceJid: string | undefined) => boolean
