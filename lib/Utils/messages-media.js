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
const child_process_1 = require("child_process")
const Crypto = __importStar(require("crypto"))
const events_1 = require("events")
const fs_1 = require("fs")
const os_1 = require("os")
const path_1 = require("path")
const stream_1 = require("stream")
const promises_1 = require("stream/promises")
const url_1 = require("url")
const WAProto_1 = require("../../WAProto")
const Defaults_1 = require("../Defaults")
const WABinary_1 = require("../WABinary")
const crypto_1 = require("./crypto")
const generics_1 = require("./generics")

const getImageProcessingLibrary = async () => {
    const [_jimp, sharp] = await Promise.all([
        (async () => {
            const jimp = await (Promise.resolve().then(() => __importStar(require('jimp'))).catch(() => { }))
            return jimp
        })(),
        (async () => {
            const sharp = await (Promise.resolve().then(() => __importStar(require('sharp'))).catch(() => { }))
            return sharp
        })()
    ])
    if (sharp) {
        return { sharp }
    }
    const jimp = _jimp?.default || _jimp
    if (jimp) {
        return { jimp }
    }
    throw new boom_1.Boom('No image processing library available')
}

const hkdfInfoKey = (type) => {
    const hkdfInfo = Defaults_1.MEDIA_HKDF_KEY_MAPPING[type]
    return `WhatsApp ${hkdfInfo} Keys`
}

/** generates all the keys required to encrypt/decrypt & sign a media message */
async function getMediaKeys(buffer, mediaType) {
    if (!buffer) {
        throw new boom_1.Boom('Cannot derive from empty media key')
    }
    if (typeof buffer === 'string') {
        buffer = Buffer.from(buffer.replace('data:base64,', ''), 'base64')
    }
    // expand using HKDF to 112 bytes, also pass in the relevant app info
    const expandedMediaKey = await crypto_1.hkdf(buffer, 112, { info: hkdfInfoKey(mediaType) })
    return {
        iv: expandedMediaKey.slice(0, 16),
        cipherKey: expandedMediaKey.slice(16, 48),
        macKey: expandedMediaKey.slice(48, 80),
    }
}

/** Extracts video thumb using FFMPEG */
const extractVideoThumb = (videoPath, time = '00:00:00', size = { width: 320 }) => {
    return new Promise((resolve, reject) => {
        const args = [
            '-ss', time,
            '-i', videoPath,
            '-y',
            '-vf', `scale=${size.width}:-1`,
            '-vframes', '1',
            '-f', 'image2',
            '-vcodec', 'mjpeg',
            'pipe:1'
        ]

        const ffmpeg = child_process_1.spawn('ffmpeg', args)
        const chunks = []
        let errorOutput = ''

        ffmpeg.stdout.on('data', chunk => chunks.push(chunk))
        ffmpeg.stderr.on('data', data => {
            errorOutput += data.toString()
        })
        ffmpeg.on('error', reject)
        ffmpeg.on('close', code => {
            if (code === 0) return resolve(Buffer.concat(chunks))
            reject(new Error(`ffmpeg exited with code ${code}\n${errorOutput}`))
        })
    })
}

const extractImageThumb = async (bufferOrFilePath, width = 32, quality = 50) => {
    if (typeof bufferOrFilePath === "string" && bufferOrFilePath.startsWith("http")) {
        const response = await axios_1.default.get(bufferOrFilePath, { responseType: "arraybuffer" })
        bufferOrFilePath = Buffer.from(response.data)
    }
    if (bufferOrFilePath instanceof stream_1.Readable) {
        bufferOrFilePath = await toBuffer(bufferOrFilePath)
    }
    const lib = await getImageProcessingLibrary()
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        const img = lib.sharp.default(bufferOrFilePath)
        const dimensions = await img.metadata()
        const buffer = await img
         .resize({ 
             width, 
             height: width, 
             fit: 'contain', 
             background: { r: 255, g: 255, b: 255, alpha: 0 } 
         })
         .jpeg({ quality }) 
         .toBuffer()
        return {
            buffer,
            original: {
                width: dimensions.width,
                height: dimensions.height,
            },
        }
    }
    else if ('jimp' in lib && typeof lib.jimp?.read === 'function') {
        const { read, MIME_JPEG, RESIZE_BEZIER, AUTO } = lib.jimp
        const jimp = await read(bufferOrFilePath)
        const dimensions = {
            width: jimp.getWidth(),
            height: jimp.getHeight()
        }
        const buffer = await jimp
         .quality(quality) 
         .resize(width, AUTO, RESIZE_BEZIER) 
         .getBufferAsync(MIME_JPEG) 
        return {
            buffer,
            original: dimensions
        }
    }
    else {
        throw new boom_1.Boom('No image processing library available')
    }
}

const encodeBase64EncodedStringForUpload = (b64) => (encodeURIComponent(b64
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/\=+$/, '')))
    
const generateProfilePicture = async (mediaUpload) => {
    let bufferOrFilePath
    if (Buffer.isBuffer(mediaUpload)) {
        bufferOrFilePath = mediaUpload
    }
    else if ('url' in mediaUpload) {
        bufferOrFilePath = mediaUpload.url.toString()
    }
    else {
        bufferOrFilePath = await toBuffer(mediaUpload.stream)
    }
    const lib = await getImageProcessingLibrary()
    let img
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        img = await lib.sharp.default(bufferOrFilePath)
        .resize(720, 720, {
            fit: 'inside', 
        })
        .jpeg({ quality: 50 })
        .toBuffer()
    }
    else if ('jimp' in lib && typeof lib.jimp?.read === 'function') {
    	const { read, MIME_JPEG } = lib.jimp        
        const image = await read(bufferOrFilePath)
        const min = image.getWidth()
        const max = image.getHeight()
        const cropped = image.crop(0, 0, min, max)
        img = await cropped.scaleToFit(720, 720).getBufferAsync(MIME_JPEG)
    }
    else {
        throw new boom_1.Boom('No image processing library available')
    }
    return {
        img: await img,
    }
}


/** gets the SHA256 of the given media message */
const mediaMessageSHA256B64 = (message) => {
    const media = Object.values(message)[0]
    return (media === null || media === void 0 ? void 0 : media.fileSha256) && Buffer.from(media.fileSha256).toString('base64')
}

async function getAudioDuration(buffer) {
    // music-metadata 11 gibt es nur als ES-Modul; 7.x haengt bei praeparierten Dateien in einer Endlosschleife
    const musicMetadata = await import('music-metadata')
    const options = {
    	duration: true
    }
    
    let metadata
    
    if (Buffer.isBuffer(buffer)) {
        metadata = await musicMetadata.parseBuffer(buffer, undefined, options)
    }
    else if (typeof buffer === 'string') {
        metadata = await musicMetadata.parseFile(buffer, options) 
    }
    else {
        metadata = await musicMetadata.parseStream(buffer, undefined, options) 
    }
    return metadata.format.duration
}

/**
  referenced from and modifying https://github.com/wppconnect-team/wa-js/blob/main/src/chat/functions/prepareAudioWaveform.ts
 */
async function getAudioWaveform(buffer, logger) {
    try {
        const { default: decoder } = await eval('import(\'audio-decode\')')
        let audioData
        if (Buffer.isBuffer(buffer)) {
            audioData = buffer
        }
        else if (typeof buffer === 'string') {
            const rStream = fs_1.createReadStream(buffer)
            audioData = await toBuffer(rStream)
        }
        else {
            audioData = await toBuffer(buffer)
        }
        // eigene Kopie: audio-decode liest den GANZEN ArrayBuffer und uebersieht den Versatz eines geteilten Puffers.
        // Node 24 teilt Puffer bis 64 KiB — kurze Sprachnachrichten hatten dort keine Wellenform mehr
        const audioBuffer = await decoder(new Uint8Array(audioData))
        const rawData = audioBuffer.getChannelData(0) // We only need to work with one channel of data
        const samples = 64 // Number of samples we want to have in our final data set
        const blockSize = Math.floor(rawData.length / samples) // the number of samples in each subdivision
        const filteredData = []
        for (let i = 0; i < samples; i++) {
            const blockStart = blockSize * i // the location of the first sample in the block
            let sum = 0
            for (let j = 0; j < blockSize; j++) {
                sum = sum + Math.abs(rawData[blockStart + j]) // find the sum of all the samples in the block
            }
            filteredData.push(sum / blockSize) // divide the sum by the block size to get the average
        }
        // This guarantees that the largest data point will be set to 1, and the rest of the data will scale proportionally.
        const multiplier = Math.pow(Math.max(...filteredData), -1)
        const normalizedData = filteredData.map((n) => n * multiplier)
        // Generate waveform like WhatsApp
        const waveform = new Uint8Array(normalizedData.map((n) => Math.floor(100 * n)))
        return waveform
    }
    catch (e) {
        logger?.debug('Failed to generate waveform: ' + e)
    }
}

const toReadable = (buffer) => {
    const readable = new stream_1.Readable({ read: () => { } })
    readable.push(buffer)
    readable.push(null)
    return readable
}

const toBuffer = async (stream) => {
    const chunks = []
    for await (const chunk of stream) {
        chunks.push(chunk)
    }
    stream.destroy()
    return Buffer.concat(chunks)
}

const getStream = async (item, opts) => {
    if (Buffer.isBuffer(item)) {
        return { stream: toReadable(item), type: 'buffer' }
    }
    if ('stream' in item) {
        return { stream: item.stream, type: 'readable' }
    }
    if (item.url.toString().startsWith('http://') || item.url.toString().startsWith('https://')) {
        return { stream: await getHttpStream(item.url, opts), type: 'remote' }
    }
    return { stream: fs_1.createReadStream(localPath(item.url)), type: 'file' }
}

/** Pfad einer lokalen Datei, auch aus `file://…` (Text oder URL) */
const localPath = (url) => url.toString().startsWith('file://') ? url_1.fileURLToPath(url.toString()) : url.toString()

/** generates a thumbnail for a given media, if required */
async function generateThumbnail(file, mediaType, options) {
    let thumbnail
    let originalImageDimensions
    if (mediaType === 'image') {
        const { buffer, original } = await extractImageThumb(file, 256, 95)
        thumbnail = buffer.toString('base64')
        if (original.width && original.height) {
            originalImageDimensions = {
                width: original.width,
                height: original.height,
            }
        }
    }
    else if (mediaType === 'video') {
        try {
            const buff = await extractVideoThumb(file, '00:00:00', { width: 32, height: 32 })
            thumbnail = buff.toString('base64')
        }
        catch (err) {
            options?.logger?.debug('could not generate video thumb: ' + err)
        }
    }
    return {
        thumbnail,
        originalImageDimensions
    }
}

const MAX_MEDIA_REDIRECTS = 5

const destroyQuietly = (stream) => {
    try {
        stream?.destroy?.()
    }
    catch { /* egal */ }
}

/**
 * Lädt eine URL als Stream. Mit `isAllowedRedirect` werden Weiterleitungen von Hand verfolgt — höchstens 5 und nur zu URLs,
 * die die Funktion erlaubt, sonst `Media redirect is not allowed`. Zugangs-Header gehen nie an einen anderen Ursprung
 * (Upstream 7.0.2, GHSA-j837-5w38-8ccf). Ohne `isAllowedRedirect` bleibt das bisherige Verhalten (axios folgt selbst).
 */
const getHttpStream = async (url, options = {}) => {
    const { isAllowedRedirect, ...axiosOptions } = options
    if (typeof isAllowedRedirect !== 'function') {
        const fetched = await axios_1.default.get(url.toString(), { ...axiosOptions, responseType: 'stream' })
        return fetched.data
    }
    let current = new URL(url.toString())
    const initialOrigin = current.origin
    for (let redirects = 0; ; redirects++) {
        const headers = { ...(axiosOptions.headers || {}) }
        if (current.origin !== initialOrigin) {
            for (const name of Object.keys(headers)) {
                if (/^(authorization|cookie|proxy-authorization)$/i.test(name)) {
                    delete headers[name]
                }
            }
        }
        const response = await axios_1.default.get(current.toString(), {
            ...axiosOptions,
            headers,
            responseType: 'stream',
            maxRedirects: 0,
            validateStatus: () => true
        })
        const status = response.status
        const location = response.headers?.location
        if (status >= 300 && status < 400 && location) {
            destroyQuietly(response.data)
            let next
            try {
                next = new URL(location, current)
            }
            catch {
                throw new boom_1.Boom('Media redirect is not allowed', { statusCode: 400 })
            }
            if (redirects >= MAX_MEDIA_REDIRECTS || !isAllowedRedirect(next)) {
                throw new boom_1.Boom('Media redirect is not allowed', { statusCode: 400, data: { url: next.host } })
            }
            current = next
            continue
        }
        if (status < 200 || status >= 300) {
            destroyQuietly(response.data)
            // Boom verlangt 400+: ein 1xx/2xx-fremder/3xx-Status ohne Location gilt als Gateway-Fehler
            throw new boom_1.Boom(`Failed to fetch stream from ${current.host}`, { statusCode: status >= 400 ? status : 502, data: { url: current.host, status } })
        }
        return response.data
    }
}

const __ensureBaileysTmp = () => {
    try {
        const __tmpDir = path_1.join(process.cwd(), 'tmp')
        if (!fs_1.existsSync(__tmpDir)) fs_1.mkdirSync(__tmpDir, { recursive: true })
    } catch (_) { /* never break the caller */ }
}

/** Eigene temporäre Datei im Ordner tmp. `written` ist erfüllt, wenn sie vollständig auf der Platte liegt. */
const createTmpFile = (mediaType, suffix) => {
    __ensureBaileysTmp()
    const path = path_1.join(process.cwd(), 'tmp', mediaType + generics_1.generateMessageID() + suffix)
    const stream = fs_1.createWriteStream(path)
    const written = promises_1.finished(stream)
    written.catch(() => { }) // ein Schreibfehler wird dort gemeldet, wo auf `written` gewartet wird
    return { path, stream, written }
}

/**
 * Schreibt und wartet, bis wieder Platz ist. Ist die Datei schon gescheitert (nicht anlegbar, Platte voll), kommt `drain` nie;
 * dann gilt der Fehler aus `written`.
 */
const writeTmpFile = async ({ stream, written }, data) => {
    if (!stream.write(data)) {
        await Promise.race([events_1.once(stream, 'drain'), written])
    }
}

/** Löscht nur, was createTmpFile angelegt hat. Dateien des Aufrufers gehören nie in diese Liste. */
const removeTmpFiles = (files, logger) => Promise.all(files.map(async (path) => {
    try {
        await fs_1.promises.unlink(path)
    }
    catch (error) {
        logger?.warn({ error, path }, 'failed to remove tmp file')
    }
}))

const discardTmpFiles = async (files, logger) => {
    for (const { stream } of files) {
        stream.destroy()
    }
    await Promise.allSettled(files.map(({ written }) => written)) // erst schließen, dann löschen
    await removeTmpFiles(files.map(({ path }) => path), logger)
}

const prepareStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts } = {}) => {
    const { stream, type } = await getStream(media, opts)
    logger?.debug('fetched media stream')

    const plainFile = createTmpFile(mediaType, '-plain')
    const originalFile = type !== 'file' && saveOriginalFileIfRequired ? createTmpFile(mediaType, '-original') : undefined
    const tmpFiles = [plainFile, originalFile].filter(Boolean)

    let fileLength = 0
    const sha256 = Crypto.createHash('sha256')

    try {
        for await (const data of stream) {
            fileLength += data.length

            if (type === 'remote'
                && opts?.maxContentLength
                && fileLength + data.length > opts.maxContentLength) {
                throw new boom_1.Boom(`content length exceeded when preparing "${type}"`, {
                    data: { media, type }
                })
            }

            sha256.update(data)
            for (const file of tmpFiles) {
                await writeTmpFile(file, data)
            }
        }

        const fileSha256 = sha256.digest()
        for (const file of tmpFiles) {
            file.stream.end()
        }
        stream.destroy()
        // wie encryptedStream: erst zurückgeben, wenn alles geschrieben ist, sonst liest der Upload eine halbe Datei
        await Promise.all(tmpFiles.map(({ written }) => written))

        logger?.debug('prepared plain stream successfully')

        return {
            mediaKey: undefined,
            // bei einem Pfad des Aufrufers dessen eigene Datei: nur lesen, nie löschen (gelöscht wird nur tmpFiles)
            originalFilePath: type === 'file' ? localPath(media.url) : originalFile?.path,
            encFilePath: plainFile.path,
            tmpFiles: tmpFiles.map(({ path }) => path),
            mac: undefined,
            fileEncSha256: undefined,
            fileSha256,
            fileLength
        }
    }
    catch (error) {
        sha256.destroy()
        stream.destroy()
        await discardTmpFiles(tmpFiles, logger)
        throw error
    }
}

const encryptedStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts } = {}) => {
    // vor dem Öffnen: Meldet der Stream einen Fehler, bevor jemand liest, beendet das den ganzen Prozess
    const mediaKey = Crypto.randomBytes(32)
    const { cipherKey, iv, macKey } = await getMediaKeys(mediaKey, mediaType)
    const { stream, type } = await getStream(media, opts)
    logger?.debug('fetched media stream')
    const encFile = createTmpFile(mediaType, '-enc')
    const originalFile = saveOriginalFileIfRequired ? createTmpFile(mediaType, '-original') : undefined
    const tmpFiles = [encFile, originalFile].filter(Boolean)
    let fileLength = 0
    const aes = Crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
    const hmac = Crypto.createHmac('sha256', macKey).update(iv)
    const sha256Plain = Crypto.createHash('sha256')
    const sha256Enc = Crypto.createHash('sha256')
    const onChunk = (buff) => {
        sha256Enc.update(buff)
        hmac.update(buff)
        encFile.stream.write(buff)
    }
    try {
        for await (const data of stream) {
            fileLength += data.length
            if (type === 'remote'
                && opts?.maxContentLength
                && fileLength + data.length > opts.maxContentLength) {
                throw new boom_1.Boom(`content length exceeded when encrypting "${type}"`, {
                    data: { media, type }
                })
            }
            if (originalFile) {
                await writeTmpFile(originalFile, data)
            }
            sha256Plain.update(data)
            onChunk(aes.update(data))
        }
        onChunk(aes.final())
        const mac = hmac.digest().slice(0, 10)
        sha256Enc.update(mac)
        const fileSha256 = sha256Plain.digest()
        const fileEncSha256 = sha256Enc.digest()
        encFile.stream.write(mac)
        for (const file of tmpFiles) {
            file.stream.end()
        }
        stream.destroy()
        // erst zurückgeben, wenn beide Dateien vollständig geschrieben sind — sonst liest der Upload (bzw. die
        // Dauer-/Wellenform-Berechnung) eine halbe Datei
        await Promise.all(tmpFiles.map(({ written }) => written))
        logger?.debug('encrypted data successfully')
        return {
            mediaKey,
            originalFilePath: originalFile?.path,
            encFilePath: encFile.path,
            tmpFiles: tmpFiles.map(({ path }) => path),
            mac,
            fileEncSha256,
            fileSha256,
            fileLength
        }
    }
    catch (error) {
        // destroy all streams with error
        aes.destroy()
        hmac.destroy()
        sha256Plain.destroy()
        sha256Enc.destroy()
        stream.destroy()
        await discardTmpFiles(tmpFiles, logger)
        throw error
    }
}

const DEF_HOST = 'mmg.whatsapp.net'

const AES_CHUNK_SIZE = 16

const toSmallestChunkSize = (num) => {
    return Math.floor(num / AES_CHUNK_SIZE) * AES_CHUNK_SIZE
}
const invalidMediaUrl = (message) => new boom_1.Boom(message, { statusCode: 400 })

/** directPath kommt aus der Nachricht: nur ein Pfad, sonst könnte er den Ziel-Host ändern ("@angreifer.example/x") */
const getUrlFromDirectPath = (directPath, host = DEF_HOST) => {
    // leerer Pfad (z. B. Kanal ohne Bild in newsletter.js/messages-send.js): wie bisher nur der Host
    if (directPath === '') {
        return `https://${host}`
    }
    if (typeof directPath !== 'string' || !directPath.startsWith('/') || directPath.startsWith('//')) {
        throw invalidMediaUrl('Invalid media directPath')
    }
    const url = `https://${host}${directPath}`
    let parsed
    let expectedHost
    try {
        parsed = new URL(url)
        expectedHost = new URL(`https://${host}`).host
    }
    catch {
        throw invalidMediaUrl('Invalid media URL')
    }
    if (parsed.protocol !== 'https:' || parsed.host !== expectedHost) {
        throw invalidMediaUrl('Invalid media URL')
    }
    return url
}

// manche Medien tragen eine `url` auf a.whatsapp.net (löst nicht auf) — dann gilt der directPath auf dem Standard-Host
const PLACEHOLDER_MEDIA_HOST = 'a.whatsapp.net'
const MEDIA_HOST_DOMAIN = 'whatsapp.net'

/** Nur WhatsApps eigene Domain darf Medien liefern */
const isWhatsAppMediaHost = (host) => {
    const hostname = String(host || '').toLowerCase()
    return hostname !== PLACEHOLDER_MEDIA_HOST && hostname.endsWith(`.${MEDIA_HOST_DOMAIN}`)
}

/** Medien-URL aus der Nachricht nur, wenn https auf einem WhatsApp-Medien-Host ohne Port und ohne Zugangsdaten */
const parseTrustedMediaUrl = (url, trustedHost) => {
    if (!url) {
        return undefined
    }
    try {
        const parsed = new URL(url)
        if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password || (!isWhatsAppMediaHost(parsed.hostname) && parsed.host !== trustedHost)) {
            return undefined
        }
        return parsed
    }
    catch {
        return undefined
    }
}

const downloadContentFromMessage = async ({ mediaKey, directPath, url, fileSha256, fileEncSha256 }, type, opts = {}) => {
    // Host: ausdrückliche Angabe > WhatsApp-Medien-Host aus `url` > Standard-Host.
    // `url` und `directPath` stammen vom Absender — keiner von beiden darf einen beliebigen Host wählen (Upstream 7.0.2)
    // ein vom Aufrufer ausdrücklich genannter Host (z. B. eigener Upload-Host) gilt ebenfalls als vertrauenswürdig
    const trustedUrl = parseTrustedMediaUrl(url, opts.host)
    let downloadUrl
    if (directPath) {
        downloadUrl = getUrlFromDirectPath(directPath, opts.host ?? trustedUrl?.host)
    }
    else if (url) {
        if (!trustedUrl) {
            throw invalidMediaUrl('Media URL is not on a WhatsApp media host')
        }
        downloadUrl = trustedUrl.toString()
    }
    if (!downloadUrl) {
        throw invalidMediaUrl('No valid media URL or directPath present in message')
    }
    const keys = await getMediaKeys(mediaKey, type)
    // Prüfsummen aus der Nachricht (Baustein 14): bei vollem Download verglichen, abschaltbar mit verifyChecksum: false.
    // Von selbst nur bei Nachrichten-Medien; Verlauf, App-State, Vorschaubilder & Co. nur mit ausdrücklichem opts.checksums
    const checksums = opts.verifyChecksum === false || !AUTO_CHECKSUM_TYPES.has(type) ? undefined : { fileSha256, fileEncSha256 }
    return downloadEncryptedContent(downloadUrl, keys, { ...opts, checksums: opts.checksums ?? checksums })
}

const AUTO_CHECKSUM_TYPES = new Set(['audio', 'document', 'gif', 'image', 'ptt', 'ptv', 'sticker', 'video'])

const toChecksumBuffer = (value) => {
    if (!value || (typeof value !== 'string' && !value.length)) {
        return undefined
    }
    const buffer = typeof value === 'string' ? Buffer.from(value, 'base64') : Buffer.from(value)
    return buffer.length === 32 ? buffer : undefined
}

/** WhatsApp-Medien enden mit den ersten 10 Bytes von HMAC-SHA256(macKey, iv || Chiffrat) */
const MEDIA_MAC_LENGTH = 10

/**
 * Lädt und entschlüsselt eine AES256-CBC-Datei: Chiffrat + 10 Byte MAC.
 * Bei vollem Download mit `macKey` wird der MAC geprüft; passt er nicht, endet der Stream mit Fehler.
 * Entschlüsselte Bytes fließen schon vor der Prüfung — wer den Stream direkt liest, darf den Daten erst trauen,
 * wenn er ohne Fehler endet. Teil-Downloads (`startByte`/`endByte`) können den MAC nicht prüfen.
 * */
const downloadEncryptedContent = async (downloadUrl, { cipherKey, iv, macKey }, { startByte, endByte, options, checksums } = {}) => {
    let bytesFetched = 0
    let startChunk = 0
    let firstBlockIsIV = false
    // if a start byte is specified -- then we need to fetch the previous chunk as that will form the IV
    if (startByte) {
        const chunk = toSmallestChunkSize(startByte || 0)
        if (chunk) {
            startChunk = chunk - AES_CHUNK_SIZE
            bytesFetched = chunk
            firstBlockIsIV = true
        }
    }
    const endChunk = endByte ? toSmallestChunkSize(endByte || 0) + AES_CHUNK_SIZE : undefined
    const headers = {
        ...(options?.headers) || {},
        Origin: Defaults_1.DEFAULT_ORIGIN,
    }
    if (startChunk || endChunk) {
        headers.Range = `bytes=${startChunk}-`
        if (endChunk) {
            headers.Range += endChunk
        }
    }
    // Weiterleitungen nur auf denselben Host oder einen WhatsApp-Medien-Host
    const initialHost = new URL(downloadUrl).host
    const fetched = await getHttpStream(downloadUrl, {
        ...options || {},
        headers,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        isAllowedRedirect: next => next.protocol === 'https:' &&
            !next.username &&
            !next.password &&
            (next.host === initialHost || (!next.port && isWhatsAppMediaHost(next.hostname)))
    })
    let remainingBytes = Buffer.from([])
    let aes
    // der MAC deckt die ganze Datei: ein selbst gesetzter Range-Header macht den Download ebenfalls zum Teil-Download
    const isPartial = Boolean(startByte || endByte || Object.keys(headers).some(name => name.toLowerCase() === 'range'))
    const hmac = !isPartial && macKey ? Crypto.createHmac('sha256', macKey).update(iv) : undefined
    // SHA-256 der geladenen (verschlüsselten) und der entschlüsselten Datei, nur bei vollem Download
    const expectedEnc = !isPartial ? toChecksumBuffer(checksums?.fileEncSha256) : undefined
    const expectedPlain = !isPartial ? toChecksumBuffer(checksums?.fileSha256) : undefined
    const encHash = expectedEnc ? Crypto.createHash('sha256') : undefined
    const plainHash = expectedPlain ? Crypto.createHash('sha256') : undefined
    const pushBytes = (bytes, push) => {
        plainHash?.update(bytes)
        if (startByte || endByte) {
            const start = bytesFetched >= startByte ? undefined : Math.max(startByte - bytesFetched, 0)
            // ohne endByte bis zum Dateiende (frueher kam dann gar nichts, Upstream 7.2.2, #3108)
            const end = !endByte || bytesFetched + bytes.length < endByte ? undefined : Math.max(endByte - bytesFetched, 0)
            push(bytes.slice(start, end))
            bytesFetched += bytes.length
        }
        else {
            push(bytes)
        }
    }
    const output = new stream_1.Transform({
        transform(chunk, _, callback) {
            encHash?.update(chunk)
            let data = remainingBytes.length ? Buffer.concat([remainingBytes, chunk]) : chunk
            // bei MAC-Prüfung die letzten Bytes zurückhalten: sie können der MAC selbst sein
            const reserved = hmac ? MEDIA_MAC_LENGTH : 0
            const decryptLength = toSmallestChunkSize(Math.max(data.length - reserved, 0))
            remainingBytes = data.slice(decryptLength)
            data = data.slice(0, decryptLength)
            hmac?.update(data)
            if (!data.length && !aes) {
                callback()
                return
            }
            if (!aes) {
                let ivValue = iv
                if (firstBlockIsIV) {
                    ivValue = data.slice(0, AES_CHUNK_SIZE)
                    data = data.slice(AES_CHUNK_SIZE)
                }
                aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, ivValue)
                // if an end byte that is not EOF is specified
                // stop auto padding (PKCS7) -- otherwise throws an error for decryption
                if (endByte) {
                    aes.setAutoPadding(false)
                }
            }
            try {
                pushBytes(aes.update(data), b => this.push(b))
                callback()
            }
            catch (error) {
                callback(error)
            }
        },
        final(callback) {
            try {
                if (hmac) {
                    if (remainingBytes.length !== MEDIA_MAC_LENGTH) {
                        throw new boom_1.Boom('Media file is truncated or malformed', { statusCode: 400 })
                    }
                    const expectedMac = hmac.digest().subarray(0, MEDIA_MAC_LENGTH)
                    if (!Crypto.timingSafeEqual(expectedMac, remainingBytes)) {
                        throw new boom_1.Boom('Media MAC mismatch', { statusCode: 400 })
                    }
                }
                if (!aes) {
                    throw new boom_1.Boom('Media file is empty', { statusCode: 400 })
                }
                pushBytes(aes.final(), b => this.push(b))
                if (encHash && !encHash.digest().equals(expectedEnc)) {
                    throw new boom_1.Boom('Media checksum mismatch (fileEncSha256)', { statusCode: 400, data: { checksum: 'fileEncSha256' } })
                }
                if (plainHash && !plainHash.digest().equals(expectedPlain)) {
                    throw new boom_1.Boom('Media checksum mismatch (fileSha256)', { statusCode: 400, data: { checksum: 'fileSha256' } })
                }
                callback()
            }
            catch (error) {
                callback(error)
            }
        },
    })
    // pipeline statt pipe: pipe() reicht einen Quellfehler nicht weiter — ein Verbindungsabbruch mitten im Download
    // warf ein 'error', auf das niemand hörte, und beendete den Prozess (Upstream 7.0.2, GHSA-mpch-h3qj-2v56)
    stream_1.pipeline(fetched, output, () => { })
    return output
}

function extensionForMediaMessage(message) {
    const getExtension = (mimetype) => mimetype.split('')[0].split('/')[1]
    const type = Object.keys(message)[0]
    let extension
    if (type === 'locationMessage' ||
        type === 'liveLocationMessage' ||
        type === 'productMessage') {
        extension = '.jpeg'
    }
    else {
        const messageContent = message[type]
        extension = getExtension(messageContent.mimetype)
    }
    return extension
}

/**
 * Bricht einen Upload ab, wenn `ms` lang nichts mehr aus der Datei gelesen wurde und keine Antwort kam. Das `timeout`
 * von axios taugt dafuer nicht: es begrenzt die GESAMTDAUER und braeche grosse Dateien auf langsamen Leitungen ab.
 * Gelesene Daten koennen noch im Sendepuffer des Systems liegen (bis etwa 4 MiB, von hier aus nicht sichtbar); dafuer
 * kommt Zeit fuer eine Leitung mit 16 KiB/s dazu.
 */
const watchUploadStall = (stream, ms, userSignal) => {
    if (!(ms > 0)) {
        return { signal: userSignal, stop: () => { } }
    }
    const stall = new AbortController()
    let lastBytes = 0
    let lastProgress = Date.now()
    const timer = setInterval(() => {
        if (stream.bytesRead !== lastBytes) {
            lastBytes = stream.bytesRead
            lastProgress = Date.now()
            return
        }
        const bufferMs = Math.min(lastBytes, 4 * 1024 * 1024) / 16.384
        if (Date.now() - lastProgress > ms + bufferMs) {
            stall.abort()
        }
    }, Math.max(Math.ceil(ms / 4), 1))
    return {
        signal: userSignal ? AbortSignal.any([userSignal, stall.signal]) : stall.signal,
        stop: () => clearInterval(timer)
    }
}

const getWAUploadToServer = ({ customUploadHosts, fetchAgent, logger, options, mediaUploadTimeoutMs = 60000 }, refreshMediaConn) => {
    return async (filePath, { mediaType, fileEncSha256B64, newsletter, timeoutMs }) => {
        // send a query JSON to obtain the url & auth token to upload our media
        let uploadInfo = await refreshMediaConn(false)
        let urls
        let media = Defaults_1.MEDIA_PATH_MAP[mediaType]
        const hosts = [...customUploadHosts, ...uploadInfo.hosts]
        fileEncSha256B64 = encodeBase64EncodedStringForUpload(fileEncSha256B64)
        if (newsletter) {
            media = media?.replace('/mms/', '/newsletter/newsletter-')
        }
        // Upload-Token höchstens einmal je Upload erneuern, wenn ein Host es mit 401/403 ablehnt (Baustein 14); derselbe Host bekommt dann
        // genau einen zweiten Versuch mit dem neuen Token
        let tokenRefreshed = false
        for (let hostIndex = 0; hostIndex < hosts.length; hostIndex++) {
            const { hostname } = hosts[hostIndex]
            logger.debug(`uploading to "${hostname}"`)
            const auth = encodeURIComponent(uploadInfo.auth) // the auth token
            const url = `https://${hostname}${media}/${fileEncSha256B64}?auth=${auth}&token=${fileEncSha256B64}`
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            let result
            const file = fs_1.createReadStream(filePath)
            // ein Host, der die Datei annimmt und nie antwortet, hielt sendMessage sonst fuer immer fest
            // (Upstream 7.2.0, #3024); eine ausdrueckliche timeoutMs gilt wie bisher allein
            const watch = watchUploadStall(file, timeoutMs === undefined ? mediaUploadTimeoutMs : 0, options.signal)
            try {
                const body = await axios_1.default.post(url, file, {
                    ...options,
                    maxRedirects: 0,
                    headers: {
                        ...options.headers || {},
                        'Content-Type': 'application/octet-stream',
                        'Origin': Defaults_1.DEFAULT_ORIGIN
                    },
                    httpsAgent: fetchAgent,
                    timeout: timeoutMs,
                    signal: watch.signal,
                    responseType: 'json',
                    maxBodyLength: Infinity,
                    maxContentLength: Infinity,
                })
                result = body.data
                if (result?.url || result?.directPath) {
                    urls = {
                        mediaUrl: result.url,
                        directPath: result.direct_path
                    }
                    break
                }
                else {
                    uploadInfo = await refreshMediaConn(true)
                    throw new Error(`upload failed, reason: ${JSON.stringify(result)}`)
                }
            }
            catch (error) {
                if (axios_1.default.isAxiosError(error)) {
                    result = error.response?.data
                }
                const status = axios_1.default.isAxiosError(error) ? error.response?.status : undefined
                if ((status === 401 || status === 403) && !tokenRefreshed) {
                    tokenRefreshed = true
                    logger.warn({ status }, `upload token refused by ${hostname}, refreshing it once`)
                    uploadInfo = await refreshMediaConn(true)
                    hostIndex-- // derselbe Host noch einmal, mit neuem Token
                    continue
                }
                const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname
                logger.warn({ trace: error.stack, uploadResult: result }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`)
            }
            finally {
                watch.stop()
                file.destroy()
            }
        }
        if (!urls) {
            throw new boom_1.Boom('Media upload failed on all hosts', { statusCode: 500 })
        }
        return urls
    }
}

const getMediaRetryKey = (mediaKey) => {
    return crypto_1.hkdf(mediaKey, 32, { info: 'WhatsApp Media Retry Notification' })
}
/**
 * Generate a binary node that will request the phone to re-upload the media & return the newly uploaded URL
 */
const encryptMediaRetryRequest = async (key, mediaKey, meId) => {
    const recp = { stanzaId: key.id }
    const recpBuffer = WAProto_1.proto.ServerErrorReceipt.encode(recp).finish()
    const iv = Crypto.randomBytes(12)
    const retryKey = await getMediaRetryKey(mediaKey)
    const ciphertext = crypto_1.aesEncryptGCM(recpBuffer, retryKey, iv, Buffer.from(key.id))
    const req = {
        tag: 'receipt',
        attrs: {
            id: key.id,
            to: WABinary_1.jidNormalizedUser(meId),
            type: 'server-error'
        },
        content: [
            // this encrypt node is actually pretty useless
            // the media is returned even without this node
            // keeping it here to maintain parity with WA Web
            {
                tag: 'encrypt',
                attrs: {},
                content: [
                    { tag: 'enc_p', attrs: {}, content: ciphertext },
                    { tag: 'enc_iv', attrs: {}, content: iv }
                ]
            },
            {
                tag: 'rmr',
                attrs: {
                    jid: key.remoteJid,
                    'from_me': (!!key.fromMe).toString(),
                    // @ts-ignore
                    participant: key.participant || undefined
                }
            }
        ]
    }
    return req
}

const decodeMediaRetryNode = (node) => {
    const rmrNode = WABinary_1.getBinaryNodeChild(node, 'rmr')
    const event = {
        key: {
            id: node.attrs.id,
            remoteJid: rmrNode.attrs.jid,
            fromMe: rmrNode.attrs.from_me === 'true',
            participant: rmrNode.attrs.participant
        }
    }
    const errorNode = WABinary_1.getBinaryNodeChild(node, 'error')
    if (errorNode) {
        const errorCode = +errorNode.attrs.code
        event.error = new boom_1.Boom(`Failed to re-upload media (${errorCode})`, { data: errorNode.attrs, statusCode: getStatusCodeForMediaRetry(errorCode) })
    }
    else {
        const encryptedInfoNode = WABinary_1.getBinaryNodeChild(node, 'encrypt')
        const ciphertext = WABinary_1.getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_p')
        const iv = WABinary_1.getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_iv')
        if (ciphertext && iv) {
            event.media = { ciphertext, iv }
        }
        else {
            event.error = new boom_1.Boom('Failed to re-upload media (missing ciphertext)', { statusCode: 404 })
        }
    }
    return event
}

const decryptMediaRetryData = async ({ ciphertext, iv }, mediaKey, msgId) => {
    const retryKey = await getMediaRetryKey(mediaKey)
    const plaintext = crypto_1.aesDecryptGCM(ciphertext, retryKey, iv, Buffer.from(msgId))
    return WAProto_1.proto.MediaRetryNotification.decode(plaintext)
}

const getStatusCodeForMediaRetry = (code) => MEDIA_RETRY_STATUS_MAP[code]

const MEDIA_RETRY_STATUS_MAP = {
    [WAProto_1.proto.MediaRetryNotification.ResultType.SUCCESS]: 200,
    [WAProto_1.proto.MediaRetryNotification.ResultType.DECRYPTION_ERROR]: 412,
    [WAProto_1.proto.MediaRetryNotification.ResultType.NOT_FOUND]: 404,
    [WAProto_1.proto.MediaRetryNotification.ResultType.GENERAL_ERROR]: 418,
}

module.exports = {
  hkdfInfoKey, 
  getMediaKeys, 
  extractVideoThumb, 
  extractImageThumb, 
  encodeBase64EncodedStringForUpload, 
  generateProfilePicture, 
  mediaMessageSHA256B64, 
  getAudioDuration, 
  getAudioWaveform, 
  toReadable, 
  toBuffer, 
  getStream, 
  generateThumbnail, 
  getHttpStream, 
  prepareStream, 
  encryptedStream, 
  removeTmpFiles, 
  getUrlFromDirectPath, 
  isWhatsAppMediaHost, 
  downloadContentFromMessage, 
  downloadEncryptedContent, 
  extensionForMediaMessage, 
  getWAUploadToServer, 
  getMediaRetryKey, 
  encryptMediaRetryRequest, 
  decodeMediaRetryNode, 
  decryptMediaRetryData, 
  getStatusCodeForMediaRetry, 
  MEDIA_RETRY_STATUS_MAP
}
