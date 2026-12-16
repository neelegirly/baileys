"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const crypto_1 = require("crypto")
const WAProto_1 = require("../../WAProto")
const Defaults_1 = require("../Defaults")
const WABinary_1 = require("../WABinary")
const crypto_2 = require("./crypto")
const generics_1 = require("./generics")
const signal_1 = require("./signal")

const getUserAgent = (config) => {
    return {
        appVersion: {
            primary: config.version[0],
            secondary: config.version[1],
            tertiary: config.version[2],
        },
        platform: WAProto_1.proto.ClientPayload.UserAgent.Platform.WEB,
        releaseChannel: WAProto_1.proto.ClientPayload.UserAgent.ReleaseChannel.RELEASE,
        osVersion: '0.1',
        device: 'Desktop',
        deviceType: WAProto_1.proto.ClientPayload.UserAgent.DeviceType.DESKTOP, 
        osBuildNumber: '0.1',
        localeLanguageIso6391: 'en',
        mnc: '000',
        mcc: '000',
        localeCountryIso31661Alpha2: config.countryCode,
    }
}

const PLATFORM_MAP = {
    'Mac OS': WAProto_1.proto.ClientPayload.WebInfo.WebSubPlatform.DARWIN,
    'Windows': WAProto_1.proto.ClientPayload.WebInfo.WebSubPlatform.WIN32, 
    'Android': WAProto_1.proto.ClientPayload.WebInfo.WebSubPlatform.WIN_HYBRID
}

const getWebInfo = (config) => {
    let webSubPlatform = WAProto_1.proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER
    if (
        config.syncFullHistory &&
        PLATFORM_MAP[config.browser[0]] &&
        config.browser[1] === 'Desktop'
    ) {
        webSubPlatform = PLATFORM_MAP[config.browser[0]]
    }
    return { webSubPlatform }
}

const getClientPayload = (config) => {
    const payload = {
        connectType: WAProto_1.proto.ClientPayload.ConnectType.WIFI_UNKNOWN,
        connectReason: WAProto_1.proto.ClientPayload.ConnectReason.USER_ACTIVATED,
        userAgent: getUserAgent(config),
    }
    payload.webInfo = getWebInfo(config)
    return payload
}

const generateLoginNode = (userJid, config) => {
    const { user, device } = WABinary_1.jidDecode(userJid)
    const payload = {
        ...getClientPayload(config),
        passive: true,
        pull: true,
        username: +user,
        device: device,
        lidDbMigrated: false,
    }
    return WAProto_1.proto.ClientPayload.fromObject(payload)
}

const getPlatformType = (platform) => {
    const platformType = platform.toUpperCase()
    return (
        WAProto_1.proto.DeviceProps.PlatformType[platformType] ||
        WAProto_1.proto.DeviceProps.PlatformType.CHROME
    )
}

const generateRegistrationNode = ({ registrationId, signedPreKey, signedIdentityKey }, config) => {
    // the app version needs to be md5 hashed
    // and passed in
    const appVersionBuf = crypto_1.createHash('md5')
        .update(config.version.join('.')) // join as string
        .digest()
    const companion = {
        os: config.browser[0],
        platformType: getPlatformType(config.browser[1]),
        requireFullSync: config.syncFullHistory,
        historySyncConfig: {
            storageQuotaMb: 10240,
            inlineInitialPayloadInE2EeMsg: true,
            recentSyncDaysLimit: undefined,
            supportCallLogHistory: false,
            supportBotUserAgentChatHistory: true,
            supportCagReactionsAndPolls: true,
            supportBizHostedMsg: true,
            supportRecentSyncChunkMessageCountTuning: true,
            supportHostedGroupMsg: true,
            supportFbidBotChatHistory: true,
            supportAddOnHistorySyncMigration: undefined,
            supportMessageAssociation: true,
            supportGroupHistory: false,
            onDemandReady: undefined,
            supportGuestChat: undefined,
        },
        version: {
            primary: 10,
            secondary: 15,
            tertiary: 7,
        },
    }
    const companionProto = WAProto_1.proto.DeviceProps.encode(companion).finish()
    const registerPayload = {
        ...getClientPayload(config),
        passive: false,
        pull: false,
        devicePairingData: {
            buildHash: appVersionBuf,
            deviceProps: companionProto,
            eRegid: generics_1.encodeBigEndian(registrationId),
            eKeytype: Defaults_1.KEY_BUNDLE_TYPE,
            eIdent: signedIdentityKey.public,
            eSkeyId: generics_1.encodeBigEndian(signedPreKey.keyId, 3),
            eSkeyVal: signedPreKey.keyPair.public,
            eSkeySig: signedPreKey.signature,
        },
    }
    return WAProto_1.proto.ClientPayload.fromObject(registerPayload)
}

/**
 * Gehören die Zugangsdaten zu einem verknüpften Gerät? Konto und Gerätenummer schreibt erst pair-success, und zwar zusammen. Im Zweifel
 * (eines von beiden da) gilt die Sitzung als verknüpft. `registered` zählt nicht: Bis 2.5.1 blieb es nach QR `false`, und beim Pairing-Code
 * stand es schon vor der Bestätigung auf `true`.
 */
const isLinkedDevice = (creds) => Boolean(creds?.account || WABinary_1.jidDecode(creds?.me?.id)?.device !== undefined)
/** Rest einer angeforderten, aber nie bestätigten Kopplung: `me` steht schon da, verknüpft ist die Sitzung nicht. */
const isUnconfirmedPairing = (creds) => Boolean(creds?.me && !isLinkedDevice(creds))

/*
 * Absage auf ein pair-success, das dieses Gerät nicht annimmt: WhatsApp bekommt ein <iq type="error"> mit Code und Kurztext, das Telefon
 * muss nicht auf eine Zeitüberschreitung warten. Die drei Kurztexte und ihre Codes sind Protokollwerte; andere Clients senden dieselben
 * (z. B. whatsmeow pair.go, MPL-2.0, nur als Protokollbeleg gelesen). Code ist eigener; seit der Prüfung vom 16.12. ohne die Struktur
 * aus whalibmob. Gegen das echte WhatsApp ungeprüft.
 */
const PAIR_REJECT_CODES = new Map([
    ['hmac-mismatch', 401],
    ['signature-mismatch', 401],
    ['internal-error', 500]
])
const pairRejectText = (reason) => (PAIR_REJECT_CODES.has(reason) ? reason : 'internal-error')
/**
 * Fehler für ein abgelehntes pair-success. `pairRejectReason` ist der Kurztext, den WhatsApp als Absage erfährt. Die Verbindung endet wie
 * bisher mit 500 (oder `statusCode`): 401 hieße für Bots „abgemeldet“ und löschte dort ganze Sitzungsordner.
 */
const pairingRejected = (message, reason, { statusCode = 500, data } = {}) => Object.assign(new boom_1.Boom(message, { statusCode, data }), { pairRejectReason: pairRejectText(reason) })
/** `<iq id type="error"><error code text/></iq>` als Antwort auf das pair-success mit dieser `id` */
const pairRejectionNode = (id, reason) => {
    const text = pairRejectText(reason)
    return {
        tag: 'iq',
        attrs: { id, type: 'error', to: WABinary_1.S_WHATSAPP_NET },
        content: [{ tag: 'error', attrs: { text, code: `${PAIR_REJECT_CODES.get(text)}` } }]
    }
}
/** nur die Ziffern einer Nummer oder JID (ohne Gerät, Server, +, Leerzeichen) */
const phoneDigits = (value) => {
    const text = String(value ?? '')
    const user = text.includes('@') ? WABinary_1.jidDecode(text)?.user : text.split(':')[0]
    return String(user ?? '').replace(/\D/g, '')
}
/**
 * `expectedPhoneNumber` (Socket-Option): Gehört das Konto aus pair-success zu dieser Nummer? Ohne Vorgabe immer `true`. Verglichen werden
 * nur Ziffern; Sonderformen einzelner Länder (z. B. 52/521, 55 mit/ohne 9) gelten als andere Nummer — deshalb nur auf ausdrücklichen Wunsch.
 */
const pairingNumberMatches = (expectedPhoneNumber, deviceJid) => {
    if (expectedPhoneNumber === undefined || expectedPhoneNumber === null || expectedPhoneNumber === '') {
        return true
    }
    const expected = phoneDigits(expectedPhoneNumber)
    return Boolean(expected) && expected === phoneDigits(deviceJid)
}

const configureSuccessfulPairing = (stanza, { advSecretKey, signedIdentityKey, signalIdentities }) => {
    const msgId = stanza.attrs.id
    const pairSuccessNode = WABinary_1.getBinaryNodeChild(stanza, 'pair-success')
    const deviceIdentityNode = WABinary_1.getBinaryNodeChild(pairSuccessNode, 'device-identity')
    const platformNode = WABinary_1.getBinaryNodeChild(pairSuccessNode, 'platform')
    const deviceNode = WABinary_1.getBinaryNodeChild(pairSuccessNode, 'device')
    const businessNode = WABinary_1.getBinaryNodeChild(pairSuccessNode, 'biz')
    if (!deviceIdentityNode || !deviceNode) {
        throw pairingRejected('Missing device-identity or device in pair success node', 'internal-error', { data: stanza })
    }
    const bizName = businessNode?.attrs?.name
    const jid = deviceNode.attrs.jid
    const lid = deviceNode.attrs.lid
    const { details, hmac, accountType } = WAProto_1.proto.ADVSignedDeviceIdentityHMAC.decode(deviceIdentityNode.content)
    const isHostedAccount = accountType !== undefined && accountType === WAProto_1.proto.ADVEncryptionType.HOSTED
    const hmacPrefix = isHostedAccount ? Buffer.from([6, 5]) : Buffer.alloc(0) 
    const advSign = crypto_2.hmacSign(Buffer.concat([hmacPrefix, details]), Buffer.from(advSecretKey, 'base64'))
    if (Buffer.compare(hmac, advSign) !== 0) {
        throw pairingRejected('Invalid account signature', 'hmac-mismatch')
    }
    const account = WAProto_1.proto.ADVSignedDeviceIdentity.decode(details)
    const { accountSignatureKey, accountSignature, details: deviceDetails } = account
    // hosted-Geräte signieren das Konto mit [6,5] statt [6,0] (Upstream 7.0.2); seit Curve.verify wirklich prüft, zählt das
    const advDeviceIdentity = WAProto_1.proto.ADVDeviceIdentity.decode(deviceDetails)
    const accountSignaturePrefix = advDeviceIdentity.deviceType === WAProto_1.proto.ADVEncryptionType.HOSTED
        ? Buffer.from([6, 5])
        : Buffer.from([6, 0])
    const accountMsg = Buffer.concat([accountSignaturePrefix, deviceDetails, signedIdentityKey.public])
    if (!crypto_2.Curve.verify(accountSignatureKey, accountMsg, accountSignature)) {
        throw pairingRejected('Failed to verify account signature', 'signature-mismatch')
    }
    const devicePrefix = isHostedAccount ? Buffer.from([6, 6]) : Buffer.from([6, 1]) 
    const deviceMsg = Buffer.concat([devicePrefix, deviceDetails, signedIdentityKey.public, accountSignatureKey])
    account.deviceSignature = crypto_2.Curve.sign(signedIdentityKey.private, deviceMsg)
    const identity = signal_1.createSignalIdentity(lid || jid, accountSignatureKey)
    const accountEnc = encodeSignedDeviceIdentity(account, false)
    const deviceIdentity = WAProto_1.proto.ADVDeviceIdentity.decode(account.details)
    const reply = {
        tag: 'iq',
        attrs: {
            to: WABinary_1.S_WHATSAPP_NET,
            type: 'result',
            id: msgId,
        },
        content: [
            {
                tag: 'pair-device-sign',
                attrs: {},
                content: [
                    {
                        tag: 'device-identity',
                        attrs: { 'key-index': deviceIdentity.keyIndex.toString() },
                        content: accountEnc
                    }
                ]
            }
        ]
    }
    const authUpdate = {
        account,
        me: { id: jid, name: bizName, lid },
        signalIdentities: [
            ...(signalIdentities || []),
            identity
        ],
        platform: platformNode?.attrs?.name,
        // auch nach QR: wa-api bis 1.10 fragt nur dieses Feld ab und forderte sonst einen Code für ein verknüpftes Gerät an
        registered: true
    }
    return {
        creds: authUpdate,
        reply
    }
}

const encodeSignedDeviceIdentity = (account, includeSignatureKey) => {
    account = { ...account }
    // set to null if we are not to include the signature key
    // or if we are including the signature key but it is empty
    if (!includeSignatureKey || !account.accountSignatureKey?.length) {
        account.accountSignatureKey = null
    }
    return WAProto_1.proto.ADVSignedDeviceIdentity.encode(account).finish()
}

module.exports = {
  generateLoginNode, 
  generateRegistrationNode, 
  configureSuccessfulPairing, 
  isLinkedDevice, 
  isUnconfirmedPairing, 
  pairingRejected, 
  pairRejectionNode, 
  pairingNumberMatches, 
  encodeSignedDeviceIdentity
}