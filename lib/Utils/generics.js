"use strict"

var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k
    var desc = Object.getOwnPropertyDescriptor(m, k)
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k] } }
    }
    Object.defineProperty(o, k2, desc)
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k
    o[k2] = m[k]
}))

var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v })
}) : function(o, v) {
    o["default"] = v
})

var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod
    var result = {}
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k)
    __setModuleDefault(result, mod)
    return result
}

var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod }
}

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const axios_1 = __importDefault(require("axios"))
const crypto_1 = require("crypto")
const os_1 = require("os")
const WAProto_1 = require("../../WAProto")
const baileys_version_json_1 = require("../Defaults/baileys-version.json")
const branding_1 = require("./branding")
const Types_1 = require("../Types")
const WABinary_1 = require("../WABinary")

const COMPANION_PLATFORM_MAP = {
    'Chrome': '49',
    'Edge': '50',
    'Firefox': '51',
    'Opera': '53',
    'Safari': '54',
    'Brave': '1.79.112',
    'Vivaldi': '6.2.3105.58',
    'Tor': '12.5.3',
    'Yandex': '23.7.1',
    'Falkon': '22.08.3',
    'Epiphany': '44.2'
}

const PLATFORM_MAP = {
    'aix': 'AIX',
    'darwin': 'Mac OS',
    'win32': 'Windows',
    'android': 'Android',
    'freebsd': 'FreeBSD',
    'openbsd': 'OpenBSD',
    'sunos': 'Solaris',
    'linux': 'Linux',
    'ubuntu': 'Ubuntu',
    'ios': 'iOS',
    'baileys': 'Baileys', 
    'chromeos': 'Chrome OS',
    'tizen': 'Tizen',
    'watchos': 'watchOS',
    'wearos': 'Wear OS',
    'harmonyos': 'HarmonyOS',
    'kaios': 'KaiOS',
    'smarttv': 'Smart TV',
    'raspberrypi': 'Raspberry Pi OS',
    'symbian': 'Symbian',
    'blackberry': 'Blackberry OS',
    'windowsphone': 'Windows Phone'
}

const PLATFORM_VERSIONS = {
    'ubuntu': '22.04.4',
    'darwin': '18.5', 
    'win32': '10.0.22631', 
    'android': '14.0.0',
    'freebsd': '13.2',
    'openbsd': '7.3',
    'sunos': '11',
    'linux': '6.5',
    'ios': '18.2',
    'baileys': '6.5.0', 
    'chromeos': '117.0.5938.132',
    'tizen': '6.5',
    'watchos': '10.1',
    'wearos': '4.1',
    'harmonyos': '4.0.0',
    'kaios': '3.1',
    'smarttv': '23.3.1',
    'raspberrypi': '11 (Bullseye)',
    'symbian': '3',
    'blackberry': '10.3.3',
    'windowsphone': '8.1'
}

const Browsers = {
    ubuntu: (browser) => {
        return [PLATFORM_MAP['ubuntu'], browser, PLATFORM_VERSIONS['ubuntu']]
    },
    macOS: (browser) => {
        return [PLATFORM_MAP['darwin'], browser, PLATFORM_VERSIONS['darwin']]
    },
    windows: (browser) => {
        return [PLATFORM_MAP['win32'], browser, PLATFORM_VERSIONS['win32']]
    },
    linux: (browser) => {
        return [PLATFORM_MAP['linux'], browser, PLATFORM_VERSIONS['linux']]
    },
    solaris: (browser) => {
        return [PLATFORM_MAP['sunos'], browser, PLATFORM_VERSIONS['sunos']]
    },
    baileys: (browser) => {
        return [PLATFORM_MAP['baileys'], browser, PLATFORM_VERSIONS['baileys']]
    },
    android: (browser) => {
        return [PLATFORM_MAP['android'], browser, PLATFORM_VERSIONS['android']]
    },
    iOS: (browser) => {
        return [PLATFORM_MAP['ios'], browser, PLATFORM_VERSIONS['ios']]
    },
    kaiOS: (browser) => {
        return [PLATFORM_MAP['kaios'], browser, PLATFORM_VERSIONS['kaios']]
    },
    chromeOS: (browser) => {
        return [PLATFORM_MAP['chromeos'], browser, PLATFORM_VERSIONS['chromeos']]
    },
    appropriate: (browser) => {
        const platform = os_1.platform()
        const platformName = PLATFORM_MAP[platform] || 'Unknown OS'
        return [platformName, browser, PLATFORM_VERSIONS[platform] || 'latest']
    },
    custom: (platform, browser, version) => {
        const platformName = PLATFORM_MAP[platform.toLowerCase()] || platform
        return [platformName, browser, version || PLATFORM_VERSIONS[platform] || 'latest']
    }
}



const BufferJSON = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    replacer: (k, value) => {
        if (Buffer.isBuffer(value) || value instanceof Uint8Array || value?.type === 'Buffer') {
            return { type: 'Buffer', data: Buffer.from(value?.data || value).toString('base64') }
        }
        return value
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    reviver: (_, value) => {
        if (typeof value === 'object' && !!value && (value.buffer === true || value.type === 'Buffer')) {
            const val = value.data || value.value
            return typeof val === 'string' ? Buffer.from(val, 'base64') : Buffer.from(val || [])
        }
        return value
    }
}

const getPlatformId = (browser) => {
    const platformType = WAProto_1.proto.DeviceProps.PlatformType[browser.toUpperCase()]
    return platformType ? platformType.toString() : '1'
}

/** App-Namen und Betriebssysteme, die WhatsApp in `companion_platform_display` annimmt (Upstream 7.2.2, #3129) */
const PAIRING_CODE_BROWSERS = ['Chrome', 'Edge', 'Firefox', 'IE', 'Opera', 'Safari', 'Desktop']
const PAIRING_CODE_OS = ['Mac OS', 'Windows', 'Ubuntu']

/**
 * Plattform-Felder einer Pairing-Code-Anfrage. Mit eigenem App-Namen in der Anzeige antwortet WhatsApp mit
 * bad-request; solche Namen fallen hier auf `Chrome` / `Mac OS` zurueck. Das gekoppelte Geraet behaelt den
 * eingestellten Namen, der geht getrennt in der Registrierung mit.
 */
const getPairingCodePlatform = (browser) => {
    const [os = '', name = ''] = browser || []
    if (String(name).toLowerCase().includes('android')) {
        return { id: getPlatformId(String(name)), display: `${name} (${os})` }
    }
    const knownName = PAIRING_CODE_BROWSERS.find(entry => entry.toLowerCase() === String(name).toLowerCase())
    const knownOs = PAIRING_CODE_OS.includes(os) ? os : 'Mac OS'
    return {
        id: getPlatformId(knownName || 'Chrome'),
        display: `${knownName || 'Chrome'} (${knownOs})`
    }
}

const getKeyAuthor = (key, meId = 'me') => {
  return key?.fromMe ? meId : key?.participant || key?.remoteJid || ''
}

const writeRandomPadMax16 = (msg) => {
    const pad = crypto_1.randomBytes(1)
    const padLength = (pad[0] & 0x0f) + 1 
    
    return Buffer.concat([msg, Buffer.alloc(padLength, padLength)])
}

const unpadRandomMax16 = (e) => {
    const t = new Uint8Array(e)
    if (0 === t.length) {
        throw new Error('unpadPkcs7 given empty bytes')
    }
    var r = t[t.length - 1]
    if (r > t.length) {
        throw new Error(`unpad given ${t.length} bytes, but pad is ${r}`)
    }
    return new Uint8Array(t.buffer, t.byteOffset, t.length - r)
}

const encodeWAMessage = (message) => {
    return writeRandomPadMax16(WAProto_1.proto.Message.encode(message).finish()) 
}

const encodeNewsletterMessage = (message) => {
	return WAProto_1.proto.Message.encode(message).finish()
}

const generateRegistrationId = () => {
    return Uint16Array.from(crypto_1.randomBytes(2))[0] & 16383
}

const encodeBigEndian = (e, t = 4) => {
    let r = e
    const a = new Uint8Array(t)
    for (let i = t - 1; i >= 0; i--) {
        a[i] = 255 & r
        r >>>= 8
    }
    return a
}

const toNumber = (t) => ((typeof t === 'object' && t) ? ('toNumber' in t ? t.toNumber() : t.low) : t || 0)

/** unix timestamp of a date in seconds */
const unixTimestampSeconds = (date = new Date()) => Math.floor(date.getTime() / 1000)

const debouncedTimeout = (intervalMs = 1000, task) => {
    let timeout
    return {
        start: (newIntervalMs, newTask) => {
            task = newTask || task
            intervalMs = newIntervalMs || intervalMs
            timeout && clearTimeout(timeout)
            timeout = setTimeout(() => task?.(), intervalMs)
        },
        cancel: () => {
            timeout && clearTimeout(timeout)
            timeout = undefined
        },
        setTask: (newTask) => task = newTask,
        setInterval: (newInterval) => intervalMs = newInterval
    }
}

const delay = (ms) => {
	return delayCancellable(ms).delay
}

const delayCancellable = (ms) => {
    const stack = new Error().stack
    let timeout
    let reject
    const delay = new Promise((resolve, _reject) => {
        timeout = setTimeout(resolve, ms)
        reject = _reject
    })
    const cancel = () => {
        clearTimeout(timeout)
        reject(new boom_1.Boom('Cancelled', {
            statusCode: 500,
            data: {
                stack
            }
        }))
    }
    return { delay, cancel }
}

async function promiseTimeout(ms, promise) {
    if (!ms) {
        return new Promise(promise)
    }
    const stack = new Error().stack
    // Create a promise that rejects in <ms> milliseconds
    const { delay, cancel } = delayCancellable(ms)
    const p = new Promise((resolve, reject) => {
        delay.then(() => reject(new boom_1.Boom('Timed Out', {
            statusCode: Types_1.DisconnectReason.timedOut,
            data: {
                stack
            }
        }))).catch(err => reject(err))
        promise(resolve, reject)
    }).finally(cancel)
    return p
}

const IOS_MESSAGE_ID_PREFIX = '3A';
const IOS_MESSAGE_ID_SIGNATURE = 'NEELE';
const IOS_MESSAGE_ID_TOTAL_LENGTH = 20;
const IOS_SIGNATURE_FILL = Math.max(1, IOS_MESSAGE_ID_TOTAL_LENGTH - IOS_MESSAGE_ID_PREFIX.length - IOS_MESSAGE_ID_SIGNATURE.length);
const randomHex = (length) => length <= 0 ? '' : (0, crypto_1.randomBytes)(Math.ceil(length / 2)).toString('hex').toUpperCase().slice(0, length);
const buildIosStyledMessageId = (seed) => {
    let buffer = (seed || '').toUpperCase().replace(/[^0-9A-F]/g, '');
    if (buffer.length < IOS_SIGNATURE_FILL) {
        buffer += randomHex(IOS_SIGNATURE_FILL - buffer.length);
    }
    buffer = buffer.slice(0, IOS_SIGNATURE_FILL);
    const insertIndex = (0, crypto_1.randomBytes)(1)[0] % (IOS_SIGNATURE_FILL + 1);
    const left = buffer.slice(0, insertIndex);
    const right = buffer.slice(insertIndex);
    return IOS_MESSAGE_ID_PREFIX + left + IOS_MESSAGE_ID_SIGNATURE + right;
};
const generateMessageID = () => buildIosStyledMessageId();

const generateMessageIDV2 = (userId) => {
    const data = Buffer.alloc(8 + 20 + 16);
    data.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000)));
    if (userId) {
        const id = (0, WABinary_1.jidDecode)(userId);
        if (id === null || id === void 0 ? void 0 : id.user) {
            data.write(id.user, 8);
            data.write('@c.us', 8 + id.user.length);
        }
    }
    const random = (0, crypto_1.randomBytes)(16);
    random.copy(data, 28);
    const hash = (0, crypto_1.createHash)('sha256').update(data).digest('hex').toUpperCase();
    return buildIosStyledMessageId(hash);
};
const generateAndroidMessageID = () => {
    const random = crypto_1.randomBytes(16); // 16 bytes = 32 hex chars
    return random.toString('hex').toUpperCase(); // 32-stellig
};

const generateIOSMessageID = () => {
    const prefix = '3A';
    const random = crypto_1.randomBytes(9.5); // 19 hex chars = 9.5 bytes
    return (prefix + random.toString('hex')).toUpperCase().substring(0, 21);
};
const generateDesktopMessageID = () => {
    const prefix = '3F';
    const random = crypto_1.randomBytes(8); // 8 bytes = 16 hex-Zeichen
    return (prefix + random.toString('hex')).toUpperCase(); // ergibt 18 Zeichen
};

function bindWaitForEvent(ev, event) {
    return async (check, timeoutMs) => {
        let listener
        let closeListener
        await (promiseTimeout(timeoutMs, (resolve, reject) => {
            closeListener = ({ connection, lastDisconnect }) => {
                if (connection === 'close') {
                    reject((lastDisconnect?.error)
                        || new boom_1.Boom('Connection Closed', { statusCode: Types_1.DisconnectReason.connectionClosed }))
                }
            }
            ev.on('connection.update', closeListener)
            listener = async (update) => {
                if (await check(update)) {
                    resolve()
                }
            }
            ev.on(event, listener)
        }).finally(() => {
            ev.off(event, listener)
            ev.off('connection.update', closeListener)
        }))
    }
}

const bindWaitForConnectionUpdate = (ev) => {
	return bindWaitForEvent(ev, 'connection.update')
}

const printQRIfNecessaryListener = (ev, logger) => {
    ev.on('connection.update', async ({ qr }) => {
        if (qr) {
            const QR = await Promise.resolve().then(() => __importStar(require('qrcode-terminal'))).then(m => m.default || m)
                .catch(() => {
                logger.error('QR code terminal not added as dependency')
            })
            if (!QR) {
                return
            }
            try {
                const branding = await branding_1.getQrBranding()
                branding_1.writeBrandingLines(branding.headerLines, logger)
                QR.generate(qr, { small: true })
                branding_1.writeBrandingLines(branding.footerLines, logger)
            }
            catch (_error) {
                QR.generate(qr, { small: true })
            }
        }
    })
}

/**
 * 🌸 Onimai-Versionswächter (seit 2.3.2)
 *
 * WhatsApp weist abgelaufene Web-Client-Versionen mit 405 ("Connection Failure", Client veraltet) ab. Bis 2.3.1 kam die
 * Version nur aus dem Versions-Pin von WhiskeySockets/Baileys (master). Der blieb seit 26.07.2026 stehen
 * (2.3000.1043857760); am 01.12.2026 lehnte WhatsApp ihn ab und ALLE Sitzungen hingen mit 405 fest.
 *
 * Jetzt werden WhatsApp Web selbst (client_revision aus https://web.whatsapp.com/sw.js) und der Upstream-Pin
 * gleichzeitig gefragt. Es gewinnt die höchste plausible Version — nie eine ältere als die mitgelieferte
 * (lib/Defaults/baileys-version.json, gepflegt vom Onimai ProtoUpdater). Ohne Netz bleibt die mitgelieferte.
 * Rückgabe wie bisher { version, isLatest[, error] }, dazu `quelle`: 'whatsapp-web' | 'upstream-pin' | 'eingebaut'.
 */
const WA_REVISION_MAX_VORSPRUNG = 500000000
const waVersionVergleichen = (a, b) => {
    for (let i = 0; i < 3; i++) {
        const d = (Number(a?.[i]) || 0) - (Number(b?.[i]) || 0)
        if (d !== 0) {
            return d
        }
    }
    return 0
}
const waVersionPlausibel = (v, bezug) => Array.isArray(v) && v.length === 3
    && v.every((n) => Number.isSafeInteger(n) && n >= 0)
    && !(v[0] === bezug[0] && v[1] === bezug[1] && v[2] > bezug[2] + WA_REVISION_MAX_VORSPRUNG)
/**
 * axios' `timeout` ist in Node nur eine Leerlaufgrenze des Sockets: Ein Server, der die Antwort langsam tröpfeln lässt,
 * hält den Abruf unbegrenzt offen — und Verbraucher wie @neelegirly/wa-api warten vor JEDEM Sitzungsstart darauf.
 * Darum gilt eine positive `timeout` hier als Gesamtfrist: danach wird der Abruf abgebrochen (signal) und die Frist
 * gewinnt in jedem Fall (Promise.race), auch wenn ein Adapter das Signal nicht beachtet. Ein eigenes `signal` des
 * Aufrufers wird weiter beachtet. Ohne `timeout` bleibt alles wie bisher.
 */
const mitGesamtfrist = async (options, abruf) => {
    const frist = Number(options && options.timeout)
    if (!Number.isFinite(frist) || frist <= 0 || typeof AbortController !== 'function') {
        return abruf(options)
    }
    const steuerung = new AbortController()
    const fremd = options.signal
    const weiterreichen = () => steuerung.abort(fremd.reason)
    if (fremd && typeof fremd.addEventListener === 'function') {
        if (fremd.aborted) {
            steuerung.abort(fremd.reason)
        }
        else {
            fremd.addEventListener('abort', weiterreichen, { once: true })
        }
    }
    let uhr
    const ablauf = new Promise((_, reject) => {
        uhr = setTimeout(() => {
            const fehler = new Error(`Abruf nach ${frist} ms abgebrochen (Gesamtfrist)`)
            fehler.code = 'ETIMEDOUT'
            steuerung.abort(fehler)
            reject(fehler)
        }, frist)
    })
    try {
        return await Promise.race([
            Promise.resolve().then(() => abruf({ ...options, signal: steuerung.signal })),
            ablauf
        ])
    }
    finally {
        clearTimeout(uhr)
        if (fremd && typeof fremd.removeEventListener === 'function') {
            fremd.removeEventListener('abort', weiterreichen)
        }
    }
}
const fetchLatestBaileysVersion = async (options = {}) => {
    const URL = 'https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json'
    const boden = [...baileys_version_json_1.version]
    const [web, pin] = await Promise.all([
        Promise.resolve()
            .then(() => fetchLatestWaWebVersion(options))
            .catch((error) => ({ isLatest: false, error })),
        Promise.resolve()
            .then(() => mitGesamtfrist(options, (o) => axios_1.default.get(URL, { ...o, responseType: 'json' })))
            .then((result) => ({ version: result?.data?.version, isLatest: true }))
            .catch((error) => ({ isLatest: false, error }))
    ])
    let version = boden
    let quelle = 'eingebaut'
    let online = false
    for (const [name, kandidat] of [['whatsapp-web', web], ['upstream-pin', pin]]) {
        if (!kandidat || kandidat.isLatest !== true || !waVersionPlausibel(kandidat.version, boden)) {
            continue
        }
        online = true
        if (waVersionVergleichen(kandidat.version, version) > 0) {
            version = kandidat.version
            quelle = name
        }
    }
    if (online) {
        return { version, isLatest: true, quelle }
    }
    return {
        version,
        isLatest: false,
        quelle,
        error: (web && web.error) || (pin && pin.error) || new Error('WA-Web-Version nicht abrufbar')
    }
}

/**
 * A utility that fetches the latest web version of whatsapp.
 * Use to ensure your WA connection is always on the latest version
 */
const WA_WEB_KOPF = Object.freeze({
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'sec-fetch-dest': 'serviceworker',
    'sec-fetch-mode': 'same-origin',
    'sec-fetch-site': 'same-origin',
    accept: '*/*'
})
const fetchLatestWaWebVersion = async (options = {}) => {
    try {
        const { data } = await mitGesamtfrist(options || {}, (o) => axios_1.default.get('https://web.whatsapp.com/sw.js', {
            ...o,
            headers: { ...WA_WEB_KOPF, ...(o && o.headers) },
            responseType: 'text'
        }))
        const regex = /\\?"client_revision\\?"\s*:\s*(\d+)/
        const match = String(data).match(regex)
        if (!match?.[1]) {
            return {
                version: baileys_version_json_1.version,
                isLatest: false,
                error: {
                    message: 'Could not find client revision in the fetched content'
                }
            }
        }
        const clientRevision = match[1]
        return {
            version: [2, 3000, +clientRevision],
            isLatest: true
        }
    }
    catch (error) {
        return {
            version: baileys_version_json_1.version,
            isLatest: false,
            error
        }
    }
}

/** unique message tag prefix for MD clients */
const generateMdTagPrefix = () => {
    const bytes = crypto_1.randomBytes(4)
    return `${bytes.readUInt16BE()}.${bytes.readUInt16BE(2)}-`
}

const STATUS_MAP = {
    'sender': WAProto_1.proto.WebMessageInfo.Status.SERVER_ACK,
    'played': WAProto_1.proto.WebMessageInfo.Status.PLAYED,
    'read': WAProto_1.proto.WebMessageInfo.Status.READ,
    'read-self': WAProto_1.proto.WebMessageInfo.Status.READ
}

/**
 * Given a type of receipt, returns what the new status of the message should be
 * @param type type from receipt
 */
const getStatusFromReceiptType = (type) => {
    const status = STATUS_MAP[type]
    if (typeof type === 'undefined') {
        return WAProto_1.proto.WebMessageInfo.Status.DELIVERY_ACK
    }
    return status
}

const CODE_MAP = {
    conflict: Types_1.DisconnectReason.connectionReplaced
}

/**
 * Stream errors generally provide a reason, map that to a baileys DisconnectReason
 * @param reason the string reason given, eg. "conflict"
 */
const getErrorCodeFromStreamError = (node) => {
    const [reasonNode] = WABinary_1.getAllBinaryNodeChildren(node)
    let reason = reasonNode?.tag || 'unknown'
    // Ohne Code (<ack>, <xml-not-well-formed>, unbekannt) schliesst WhatsApp Web nur und verbindet neu — die
    // Zugangsdaten sind in Ordnung. Darum connectionLost (408) statt badSession (500), bei dem Anwendungen ihre
    // Sitzung loeschen (Upstream 7.2.0, #3013). Konflikt und jeder gelieferte Code bleiben unveraendert; die
    // Upstream-Zuordnung „Konflikt/516 -> 401“ ist bewusst NICHT uebernommen (bei 401 wird die Sitzung geloescht).
    const statusCode = +(node.attrs.code || CODE_MAP[reason] || Types_1.DisconnectReason.connectionLost)
    if (statusCode === Types_1.DisconnectReason.restartRequired) {
        reason = 'restart required'
    }
    return {
        reason,
        statusCode
    }
}

const getCallStatusFromNode = ({ tag, attrs }) => {
    let status
    switch (tag) {
        case 'offer':
        case 'offer_notice':
            status = 'offer'
            break
        case 'terminate':
            if (attrs.reason === 'timeout') {
                status = 'timeout'
            }
            else {
                //fired when accepted/rejected/timeout/caller hangs up
                status = 'terminate'
            }
            break
        case 'preaccept':
            status = 'preaccept'
            break
        case 'transport':
            status = 'transport'
            break
        case 'relaylatency':
            status = 'relaylatency'
            break
        case 'reject':
            status = 'reject'
            break
        case 'accept':
            status = 'accept'
            break
        default:
            status = 'ringing'
            break
    }
    return status
}

const getCodeFromWSError = (error) => {
    let statusCode = 500
    if (error?.message?.includes('Unexpected server response: ')) {
        const code = +(error?.message.slice('Unexpected server response: '.length))
        if (!Number.isNaN(code) && code >= 400) {
            statusCode = code
        }
    }
    else if (error?.code?.startsWith('E') || error?.message?.includes('time out')) {
        statusCode = 408
    }
    return statusCode
}

/**
 * Is the given platform WA business
 * @param platform AuthenticationCreds.platform
 */
const isWABusinessPlatform = (platform) => {
    return platform === 'smbi' || platform === 'smba'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function trimUndefined(obj) {
    for (const key in obj) {
        if (typeof obj[key] === 'undefined') {
            delete obj[key]
        }
    }
    return obj
}

function bytesToCrockford(buffer) {
    let value = 0
    let bitCount = 0
    const crockford = []
    for (const element of buffer) {
        value = (value << 8) | (element & 0xff)
        bitCount += 8
        while (bitCount >= 5) {
            crockford.push('123456789ABCDEFGHJKLMNPQRSTVWXYZ'.charAt((value >>> (bitCount - 5)) & 31))
            bitCount -= 5
        }
    }
    if (bitCount > 0) {
        crockford.push('123456789ABCDEFGHJKLMNPQRSTVWXYZ'.charAt((value << (5 - bitCount)) & 31))
    }
    return crockford.join('')
}

const toUnicodeEscape = (text) => {
    return text.split("").map(char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0")).join("")
}

const fromUnicodeEscape = (escapedText) => {
    return escapedText.replace(/\\u[\dA-Fa-f]{4}/g, match => String.fromCharCode(parseInt(match.slice(2), 16)))
}

const asciiEncode = (text) => {
     var encoded = text.split("").map(c => c.charCodeAt(0))
     return encoded
}

const asciiDecode = (...codes) => {
    var codeArray = Array.isArray(codes[0]) ? codes[0] : codes
    return codeArray.map(c => String.fromCharCode(c)).join("")
}

module.exports = {
  Browsers, 
  BufferJSON, 
  getPlatformId, 
  getPairingCodePlatform, 
  getKeyAuthor, 
  writeRandomPadMax16, 
  unpadRandomMax16, 
  encodeWAMessage, 
  encodeNewsletterMessage, 
  generateRegistrationId, 
  encodeBigEndian, 
  toNumber, 
  unixTimestampSeconds, 
  debouncedTimeout, 
  delay, 
  delayCancellable, 
  promiseTimeout, 
  generateMessageID, 
  generateMessageIDV2,
  generateAndroidMessageID,
  generateIOSMessageID,
  generateDesktopMessageID,
  bindWaitForEvent, 
  bindWaitForConnectionUpdate, 
  printQRIfNecessaryListener, 
  fetchLatestBaileysVersion, 
  fetchLatestWaWebVersion, 
  generateMdTagPrefix, 
  getStatusFromReceiptType, 
  getErrorCodeFromStreamError, 
  getCallStatusFromNode, 
  getCodeFromWSError, 
  isWABusinessPlatform, 
  trimUndefined, 
  bytesToCrockford, 
  toUnicodeEscape, 
  fromUnicodeEscape, 
  asciiEncode, 
  asciiDecode
}
