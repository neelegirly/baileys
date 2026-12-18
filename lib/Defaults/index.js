"use strict"

var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
}

Object.defineProperty(exports, "__esModule", { value: true })

exports.DEFAULT_CACHE_TTLS = exports.INITIAL_PREKEY_COUNT = exports.MIN_PREKEY_COUNT = exports.MEDIA_KEYS = exports.MEDIA_HKDF_KEY_MAPPING = exports.MEDIA_PATH_MAP = exports.DEFAULT_CONNECTION_CONFIG = exports.PROCESSABLE_HISTORY_TYPES = exports.WA_CERT_DETAILS = exports.URL_REGEX = exports.NOISE_WA_HEADER = exports.KEY_BUNDLE_TYPE = exports.DICT_VERSION = exports.NOISE_MODE = exports.WA_DEFAULT_EPHEMERAL = exports.PHONE_CONNECTION_CB = exports.DEF_TAG_PREFIX = exports.DEF_CALLBACK_PREFIX = exports.CALL_AUDIO_PREFIX = exports.CALL_VIDEO_PREFIX = exports.DEFAULT_ORIGIN = exports.UNAUTHORIZED_CODES = null

const WAProto_1 = require("../../WAProto");
const libsignal_1 = require("../Signal/libsignal");
const Utils_1 = require("../Utils");
const logger_1 = __importDefault(require("../Utils/logger"));
const baileys_version_json_1 = require("./baileys-version.json");
const phonenumber_mcc_json_1 = __importDefault(require("./phonenumber-mcc.json"))

exports.UNAUTHORIZED_CODES = [401, 403, 419]

exports.PHONENUMBER_MCC = phonenumber_mcc_json_1.default

exports.DEFAULT_ORIGIN = 'https://web.whatsapp.com'

exports.CALL_VIDEO_PREFIX = 'https://call.whatsapp.com/video/' 

exports.CALL_AUDIO_PREFIX = 'https://call.whatsapp.com/voice/'

exports.DEF_CALLBACK_PREFIX = 'CB:'

exports.DEF_TAG_PREFIX = 'TAG:'

exports.PHONE_CONNECTION_CB = 'CB:Pong'

exports.WA_DEFAULT_EPHEMERAL = 7 * 24 * 60 * 60

exports.NOISE_MODE = 'Noise_XX_25519_AESGCM_SHA256\0\0\0\0'
exports.DICT_VERSION = 3

exports.KEY_BUNDLE_TYPE = Buffer.from([5])

exports.NOISE_WA_HEADER = Buffer.from([87, 65, 6, exports.DICT_VERSION]) // last is "DICT_VERSION"
/** from: https://stackoverflow.com/questions/3809401/what-is-a-good-regular-expression-to-match-a-url */
exports.URL_REGEX = /https:\/\/(?![^:@\/\s]+:[^:@\/\s]+@)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(:\d+)?(\/[^\s]*)?/g

exports.WA_CERT_DETAILS = {
    SERIAL: 0,
    ISSUER: 'WhatsAppLongTerm1',
    PUBLIC_KEY: Buffer.from('142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b', 'hex'),
}

exports.WA_ADV_ACCOUNT_SIG_PREFIX = Buffer.from([6, 0])
exports.WA_ADV_DEVICE_SIG_PREFIX = Buffer.from([6, 1])
exports.WA_ADV_HOSTED_ACCOUNT_SIG_PREFIX = Buffer.from([6, 5])
exports.WA_ADV_HOSTED_DEVICE_SIG_PREFIX = Buffer.from([6, 6])

/** Pakete bei der Nachlieferung verpasster Nachrichten (offline_batch) und Ruhezeit vor der naechsten Anfrage */
exports.OFFLINE_BATCH_SIZE = 100
exports.OFFLINE_BATCH_DEBOUNCE_MS = 100

/** Status messages older than 24 hours are considered expired */
exports.STATUS_EXPIRY_SECONDS = 24 * 60 * 60

/** Mindestpause für Pairing-Codes, nachdem WhatsApp eine Anfrage mit 429/rate-overlimit abgelehnt hat (Baileys-Issue #2008) */
exports.PAIRING_CODE_MIN_COOLDOWN_MS = 40 * 60 * 1000

/** ältere Platzhalter fragt WhatsApp Web nicht mehr beim Handy nach (Upstream 7.2.3, #3142) */
exports.PLACEHOLDER_MAX_AGE_SECONDS = 14 * 24 * 60 * 60

exports.PROCESSABLE_HISTORY_TYPES = [
    WAProto_1.proto.Message.HistorySyncType.INITIAL_BOOTSTRAP,
    WAProto_1.proto.Message.HistorySyncType.PUSH_NAME,
    WAProto_1.proto.Message.HistorySyncType.RECENT,
    WAProto_1.proto.Message.HistorySyncType.FULL,
    WAProto_1.proto.Message.HistorySyncType.ON_DEMAND,
    WAProto_1.proto.Message.HistorySyncType.INITIAL_STATUS_V3,
    WAProto_1.proto.Message.HistorySyncType.NON_BLOCKING_DATA,
]

exports.DEFAULT_CONNECTION_CONFIG = {
    version: baileys_version_json_1.version,
    browser: Utils_1.Browsers.iOS('SAFARI'),
    waWebSocketUrl: 'wss://web.whatsapp.com/ws/chat',
    connectTimeoutMs: 20000,
    keepAliveIntervalMs: 30000,
    logger: logger_1.default.child({ class: 'silent' }),
    printQRInTerminal: false,
    emitOwnEvents: true,
    defaultQueryTimeoutMs: 60000,
    customUploadHosts: [],
    retryRequestDelayMs: 250,
    maxMsgRetryCount: 5,
    fireInitQueries: true,
    auth: undefined,
    markOnlineOnConnect: true,
    syncFullHistory: false,
    patchMessageBeforeSending: msg => msg,
    shouldSyncHistoryMessage: ({ syncType }) => {
        return syncType !== WAProto_1.proto.HistorySync.HistorySyncType.FULL
    },
    shouldIgnoreJid: () => false,
    linkPreviewImageThumbnailWidth: 192,
    transactionOpts: { maxCommitRetries: 10, delayBetweenTriesMs: 3000 },
    generateHighQualityLinkPreview: false,
    enableAutoSessionRecreation: true,
    enableRecentMessageCache: true,
    options: {},
    appStateMacVerification: {
        patch: false,
        snapshot: false,
    },
    countryCode: 'EN',
    /** Pause nach 429 beim Pairing-Code; kann die 40 min nur verlängern */
    pairingCodeCooldownMs: 40 * 60 * 1000,
    getMessage: async () => undefined,
    cachedGroupMetadata: async () => undefined,
    makeSignalRepository: libsignal_1.makeLibSignalRepository
}

exports.MEDIA_PATH_MAP = {
    image: '/mms/image',
    video: '/mms/video',
    document: '/mms/document',
    audio: '/mms/audio',
    sticker: '/mms/image',
    'sticker-pack': '/mms/sticker',
    'thumbnail-link': '/mms/image',
    'product-catalog-image': '/product/image',
    'md-app-state': '',
    'md-msg-hist': '/mms/md-app-state',
    'biz-cover-photo': '/pps/biz-cover-photo',
}

exports.MEDIA_HKDF_KEY_MAPPING = {
    'audio': 'Audio',
    'document': 'Document',
    'gif': 'Video',
    'image': 'Image',
    'ppic': '',
    'product': 'Image',
    'ptt': 'Audio',
    'video': 'Video', 
    'sticker': 'Image',
    'sticker-pack': 'Sticker Pack', 
    'thumbnail-document': 'Document Thumbnail',
    'thumbnail-image': 'Image Thumbnail',
    'thumbnail-video': 'Video Thumbnail',
    'thumbnail-link': 'Link Thumbnail',
    'md-msg-hist': 'History',
    'md-app-state': 'App State',
    'product-catalog-image': '',
    'payment-bg-image': 'Payment Background',
    'ptv': 'Video',
    'biz-cover-photo': 'Image',
}

exports.MEDIA_KEYS = Object.keys(exports.MEDIA_PATH_MAP)

exports.MIN_PREKEY_COUNT = 5

exports.INITIAL_PREKEY_COUNT = 812

exports.DEFAULT_CACHE_TTLS = {
    SIGNAL_STORE: 5 * 60,
    MSG_RETRY: 60 * 60,
    CALL_OFFER: 5 * 60,
    USER_DEVICES: 5 * 60, // 5 minutes
}