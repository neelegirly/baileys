import { proto } from '../../WAProto'
import { KeyPair } from '../Types'
import { BinaryNode } from '../WABinary'
import { ILogger } from './logger'

export type NoiseCertificateRoot = {
    /** 32-Byte-Curve25519-Schlüssel, der das Zwischenzertifikat signiert */
    publicKey: Uint8Array
    /** Seriennummer der Wurzel (issuerSerial des Zwischenzertifikats), Standard 0 */
    serial?: number
}
/** Prüft die Noise-Zertifikatskette des Servers; wirft Boom 400 bei jedem Fehler */
export declare const verifyNoiseCertificateChain: (certChain: Uint8Array, serverStaticKey: Uint8Array, root?: NoiseCertificateRoot) => void
export declare const makeNoiseHandler: ({ keyPair: { private: privateKey, public: publicKey }, NOISE_HEADER, logger, routingInfo, certificateRoot }: {
    keyPair: KeyPair
    NOISE_HEADER: Uint8Array
    logger: ILogger
    routingInfo?: Buffer | undefined
    /** nur für Test-Server: ersetzt die WhatsApp-Wurzel */
    certificateRoot?: NoiseCertificateRoot
}) => {
    encrypt: (plaintext: Uint8Array) => Buffer
    decrypt: (ciphertext: Uint8Array) => Buffer
    authenticate: (data: Uint8Array) => void
    mixIntoKey: (data: Uint8Array) => Promise<void>
    finishInit: () => Promise<void>
    processHandshake: ({ serverHello }: proto.HandshakeMessage, noiseKey: KeyPair) => Promise<Buffer>
    encodeFrame: (data: Buffer | Uint8Array) => Buffer
    decodeFrame: (newData: Buffer | Uint8Array, onFrame: (buff: Uint8Array | BinaryNode) => void) => Promise<void>
}