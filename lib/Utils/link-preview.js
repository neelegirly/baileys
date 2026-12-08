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

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const messages_1 = require("./messages")
const messages_media_1 = require("./messages-media")
const dns_1 = require("dns")
const net_1 = require("net")
const http_1 = require("http")
const https_1 = require("https")
const stream_1 = require("stream")
const zlib_1 = require("zlib")

const THUMBNAIL_WIDTH_PX = 192
const MAX_PREVIEW_REDIRECTS = 5
/** für eine Vorschau zählt nur der <head>: Seiten nach so vielen Bytes nicht weiterlesen */
const MAX_PREVIEW_HTML_BYTES = 2 * 1024 * 1024
/** Vorschaubild ohne eigene maxContentLength: höchstens 5 MiB (sonst puffert toBuffer unbegrenzt) */
const MAX_PREVIEW_IMAGE_BYTES = 5 * 1024 * 1024
/** mehr gestapelte Content-Encodings braucht keine echte Seite; viele Decoder kosten nur Speicher */
const MAX_CONTENT_CODINGS = 3

/**
 * SSRF-Schutz (Upstream 7.0.2, GHSA-cwvh-p3gm-x27q): Vorschauen holen URLs aus Nachrichtentext und aus der geladenen Seite.
 * Die Seite, jede Weiterleitung und das Vorschaubild holt Baileys selbst (nicht link-preview-js): jeder Sprung wird
 * vorher geprüft (auch IP-Literale), und beim direkten Abruf prüft ein eigener lookup die Adresse beim Verbindungsaufbau,
 * damit ein Host nach der Prüfung nicht woandershin auflöst.
 */
const NON_PUBLIC_ADDRESSES = new net_1.BlockList()
for (const [network, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
    ['224.0.0.0', 4], ['240.0.0.0', 4]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4')
}
// IPv4-mapped (::ffff:a.b.c.d) prüft die BlockList über die IPv4-Regeln oben — eine eigene Regel ::ffff:0:0/96 sperrte JEDE IPv4-Adresse
for (const [network, prefix] of [
    ['::', 96], ['::ffff:0:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001:db8::', 32],
    ['3fff::', 20], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6')
}

const isPublicAddress = (address) => {
    const family = net_1.isIP(address)
    if (!family) {
        return false
    }
    // BlockList prüft IPv4 in IPv6 (::ffff:a.b.c.d und ::ffff:7f00:1) gegen die IPv4-Regeln
    return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

const nonPublicAddressError = () => new boom_1.Boom('Link preview URL does not resolve to a public address', { statusCode: 403 })

const resolvePublicAddresses = async (hostname) => {
    const addresses = await dns_1.promises.lookup(hostname, { all: true, verbatim: true })
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw nonPublicAddressError()
    }
    return addresses
}

/** Wirft, außer `url` ist http(s) und jede Adresse des Hosts ist öffentlich. Liefert die erste Adresse. */
const assertPublicHttpUrl = async (url) => {
    let parsed
    try {
        parsed = new URL(url)
    }
    catch {
        throw new boom_1.Boom('Invalid link preview URL', { statusCode: 400 })
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new boom_1.Boom('Link preview URL must use http or https', { statusCode: 400 })
    }
    const addresses = await resolvePublicAddresses(parsed.hostname.replace(/^\[|\]$/g, ''))
    return addresses[0].address
}

/** DNS-Auflösung beim Verbindungsaufbau: nur öffentliche Adressen */
const publicOnlyLookup = (hostname, options, callback) => {
    if (typeof options === 'function') {
        callback = options
        options = {}
    }
    resolvePublicAddresses(hostname).then(addresses => {
        if (options?.all) {
            callback(null, addresses)
        }
        else {
            callback(null, addresses[0].address, addresses[0].family)
        }
    }, error => callback(error, '', 0))
}

/** Weiterleitungs-Status; ein 304 mit Location ist keine Weiterleitung */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/** Hat die App einen eigenen globalen undici-Dispatcher (setGlobalDispatcher, z. B. ProxyAgent)? Dann über fetch. */
const hasGlobalDispatcher = () => {
    const dispatcher = globalThis[Symbol.for('undici.globalDispatcher.1')]
    return Boolean(dispatcher) && dispatcher.constructor?.name !== 'Agent'
}

/** Bricht den Stream ab, sobald mehr als `maxBytes` durchgelaufen sind */
/**
 * Ein Fehler-Hörer, damit ein Stream-Fehler (kaputtes gzip, Abbruch, Zeitlimit) im Fenster, bevor der Verbraucher liest,
 * nicht als ungefangenes 'error' den Prozess beendet. Der spätere Leser bekommt den Fehler trotzdem.
 */
const keepErrorsCatchable = (stream) => {
    if (stream && typeof stream.on === 'function') {
        stream.on('error', () => { })
    }
    return stream
}

const limitBytes = (body, maxBytes) => {
    if (!maxBytes || !Number.isFinite(maxBytes)) {
        return body
    }
    let seen = 0
    const limited = new stream_1.Transform({
        transform(chunk, _encoding, callback) {
            seen += chunk.length
            if (seen > maxBytes) {
                callback(new boom_1.Boom('Link preview image exceeds maxContentLength', { statusCode: 413 }))
            }
            else {
                callback(null, chunk)
            }
        }
    })
    body.on('error', err => limited.destroy(err))
    limited.on('close', () => body.destroy())
    return keepErrorsCatchable(body.pipe(limited))
}

const toHeaderRecord = (headers) => {
    const record = {}
    let parsed
    try {
        parsed = new Headers(headers ?? {})
    }
    catch {
        parsed = new Headers()
    }
    parsed.forEach((value, key) => {
        record[key] = value
    })
    return record
}

/**
 * Header für einen anderen Ursprung als den angefragten. Alle anderen Header (Authorization, Cookie, API-Schlüssel)
 * können Zugangsdaten für den angefragten Ursprung sein und gehen deshalb nirgendwo anders hin.
 */
const CROSS_ORIGIN_HEADERS = new Set(['accept', 'accept-language', 'accept-encoding', 'user-agent', 'cache-control', 'pragma'])

const headersForOrigin = (headers, credentialOrigin, url) => {
    if (url.origin === credentialOrigin) {
        return headers
    }
    return Object.fromEntries(Object.entries(headers).filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)))
}

const createDecoder = (coding) => {
    switch (coding) {
        case 'gzip':
        case 'x-gzip':
            return zlib_1.createGunzip()
        case 'deflate':
            return zlib_1.createInflate()
        case 'br':
            return zlib_1.createBrotliDecompress()
        default:
            throw new boom_1.Boom(`Unsupported content encoding for link preview: ${coding}`, { statusCode: 415 })
    }
}

/** node http entpackt nicht wie fetch; Kodierungen in umgekehrter Reihenfolge zurücknehmen */
const decodeBody = (res) => {
    const codings = (res.headers['content-encoding'] ?? '')
        .split(',')
        .map(coding => coding.trim().toLowerCase())
        .filter(coding => coding && coding !== 'identity')
        .reverse()
    if (codings.length > MAX_CONTENT_CODINGS) {
        throw new boom_1.Boom('Too many content encodings for link preview', { statusCode: 415 })
    }
    let body = res
    for (const coding of codings) {
        const decoder = createDecoder(coding)
        const source = body
        source.on('error', err => decoder.destroy(err))
        decoder.on('close', () => source.destroy())
        body = keepErrorsCatchable(source.pipe(decoder))
    }
    return body
}

/**
 * Ein Abruf mit node http(s); publicOnlyLookup prüft die Adresse beim Verbindungsaufbau (gegen DNS-Umbindung).
 * Eigene http(s)-Agents des Aufrufers werden bewusst nicht benutzt (wie Upstream) — Proxys gehen über proxyUrl/dispatcher.
 */
const requestDirect = (url, headers, signal) => new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https_1 : http_1
    let responded = false
    const requestOptions = { method: 'GET', headers, lookup: publicOnlyLookup, agent: false, signal }
    const req = client.request(url, requestOptions, res => {
        responded = true
        const responseHeaders = {}
        for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value !== 'undefined') {
                responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value
            }
        }
        const status = res.statusCode ?? 0
        keepErrorsCatchable(res)
        let body = res
        try {
            // nur 2xx-Antworten werden gelesen; Weiterleitungs- und Fehlerseiten werden ungelesen verworfen
            if (status >= 200 && status < 300) {
                body = decodeBody(res)
            }
        }
        catch (error) {
            res.destroy()
            reject(error)
            return
        }
        resolve({ url: url.toString(), status, headers: responseHeaders, body })
    })
    req.on('error', reject)
    req.on('close', () => {
        if (!responded) {
            reject(new boom_1.Boom('Link preview request closed without a response', { statusCode: 502 }))
        }
    })
    req.end()
})

/** Ein Abruf über fetch, wenn die App einen eigenen Dispatcher bzw. eine proxyUrl nutzt: dann gilt nur die Vorprüfung */
const requestViaFetch = async (url, headers, signal, { dispatcher, proxyUrl }) => {
    const response = await fetch(proxyUrl ? proxyUrl + url.toString() : url.toString(), {
        dispatcher,
        method: 'GET',
        headers,
        redirect: 'manual',
        signal
    })
    const headerRecord = {}
    response.headers.forEach((value, key) => {
        headerRecord[key] = value
    })
    return {
        url: url.toString(),
        status: response.status,
        headers: headerRecord,
        body: keepErrorsCatchable(response.body ? stream_1.Readable.fromWeb(response.body) : stream_1.Readable.from([]))
    }
}

/** Beendet das Warten auf `promise`, wenn `signal` abbricht */
const untilAborted = (promise, signal) => {
    if (!signal) {
        return promise
    }
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
    })
}

const parseUrl = (url, base) => {
    try {
        return new URL(url, base)
    }
    catch {
        return undefined
    }
}

/** Weiterleitung auflösen; bei einem Präfix-Proxy eine Location, die über den Proxy auf eine volle URL zeigt, auspacken */
const resolveRedirect = (location, current, proxyUrl) => {
    if (proxyUrl) {
        const viaProxy = parseUrl(location, proxyUrl + current.toString())?.toString()
        const target = viaProxy?.startsWith(proxyUrl) ? parseUrl(viaProxy.slice(proxyUrl.length)) : undefined
        if (target?.protocol === 'http:' || target?.protocol === 'https:') {
            return target
        }
    }
    return new URL(location, current)
}

/**
 * Holt eine URL für eine Vorschau. Jeder Sprung, Weiterleitungen eingeschlossen, muss http(s) sein und nur auf
 * öffentliche Adressen auflösen. Header außer CROSS_ORIGIN_HEADERS gehen nur an `credentialOrigin` (Standard: Ursprung von `url`).
 */
const fetchPreviewResource = async (url, fetchOpts = {}, credentialOrigin) => {
    const headers = toHeaderRecord(fetchOpts.headers)
    // wie zuvor über fetch: ohne eigenen User-Agent „node“ (manche Seiten liefern sonst keine Vorschau)
    if (!headers['user-agent']) {
        headers['user-agent'] = 'node'
    }
    const signal = typeof fetchOpts.timeout === 'number' && fetchOpts.timeout > 0 ? AbortSignal.timeout(fetchOpts.timeout) : undefined
    let current = new URL(url)
    credentialOrigin ??= current.origin
    for (let redirects = 0; ; redirects++) {
        // deckt auch IP-Literale ab, die den lookup beim Verbindungsaufbau überspringen
        await untilAborted(assertPublicHttpUrl(current.toString()), signal)
        const hopHeaders = headersForOrigin(headers, credentialOrigin, current)
        const response = fetchOpts.dispatcher || fetchOpts.proxyUrl || hasGlobalDispatcher()
            ? await requestViaFetch(current, hopHeaders, signal, fetchOpts)
            : await requestDirect(current, hopHeaders, signal)
        const location = response.headers['location']
        if (REDIRECT_STATUSES.has(response.status) && location) {
            response.body.destroy()
            if (redirects >= MAX_PREVIEW_REDIRECTS) {
                throw new boom_1.Boom('Too many redirects for link preview', { statusCode: 400 })
            }
            current = resolveRedirect(location, current, fetchOpts.proxyUrl)
            continue
        }
        if (response.status < 200 || response.status >= 300) {
            response.body.destroy()
            throw new boom_1.Boom('Failed to fetch link preview resource', {
                statusCode: response.status >= 400 ? response.status : 502,
                data: { status: response.status }
            })
        }
        return response
    }
}

const readPreviewHtml = async ({ body, headers }) => {
    const chunks = []
    let length = 0
    for await (const chunk of body) {
        chunks.push(chunk)
        length += chunk.length
        if (length >= MAX_PREVIEW_HTML_BYTES) {
            break
        }
    }
    const charset = /charset=\s*(?:"([^"]*)"|([^;\s]+))/i
        .exec(headers['content-type'] ?? '')
        ?.slice(1)
        .find(Boolean)
        ?.trim()
    let decoder
    try {
        decoder = new TextDecoder(charset || 'utf-8')
    }
    catch {
        decoder = new TextDecoder('utf-8')
    }
    return decoder.decode(Buffer.concat(chunks).subarray(0, MAX_PREVIEW_HTML_BYTES))
}

/** Fetches an image and generates a thumbnail for it */
const getCompressedJpegThumbnail = async (url, { thumbnailWidth, fetchOpts }, credentialOrigin) => {
    const { body: unlimited } = await fetchPreviewResource(url, fetchOpts || {}, credentialOrigin)
    const body = limitBytes(unlimited, fetchOpts?.maxContentLength || MAX_PREVIEW_IMAGE_BYTES)
    const result = await messages_media_1.extractImageThumb(body, thumbnailWidth)
    return result
}

/**
 * Given a piece of text, checks for any URL present, generates link preview for the same and returns it
 * Return undefined if the fetch failed or no URL was found
 * @param text first matched URL in text
 * @returns the URL info required to generate link preview
 */
const getUrlInfo = async (text, opts = { thumbnailWidth: THUMBNAIL_WIDTH_PX, fetchOpts: { timeout: 3000 }}) => {
    const fetchOpts = opts.fetchOpts || { timeout: 3000 }
    try {
        let previewLink = text
        if (!text.startsWith('https://') && !text.startsWith('http://')) {
            previewLink = 'https://' + previewLink
        }
        if (!parseUrl(previewLink)) {
            return undefined
        }
        // hier statt in link-preview-js geholt, damit jeder Sprung (unter dem Zeitlimit) durch die Adressprüfung geht;
        // link-preview-js erst danach laden: eine gesperrte Adresse braucht das optionale Paket nicht
        const response = await fetchPreviewResource(previewLink, fetchOpts)
        let getPreviewFromContent
        try {
            ({ getPreviewFromContent } = await Promise.resolve().then(() => __importStar(require('link-preview-js'))))
        }
        catch (error) {
            response.body.destroy()
            throw error
        }
        const info = await getPreviewFromContent({
            url: response.url,
            status: response.status,
            headers: response.headers,
            data: await readPreviewHtml(response)
        })
        if (info && 'title' in info && info.title) {
            const [image] = info.images
            const urlInfo = {
                'canonical-url': info.url,
                'matched-text': text,
                title: info.title,
                description: info.description,
                originalThumbnailUrl: image
            }
            // Bild-URL stammt aus der Seite: gleiche Adressprüfung, Header des Aufrufers nur für den angefragten Ursprung.
            // Ein fehlgeschlagenes Bild behält die Text-Vorschau.
            const pageOrigin = new URL(previewLink).origin
            try {
                if (image && opts.uploadImage) {
                    const { body } = await fetchPreviewResource(image, fetchOpts, pageOrigin)
                    const { imageMessage } = await messages_1.prepareWAMessageMedia({ image: { stream: limitBytes(body, fetchOpts.maxContentLength || MAX_PREVIEW_IMAGE_BYTES) } }, {
                        upload: opts.uploadImage,
                        mediaTypeOverride: 'thumbnail-link',
                        options: fetchOpts
                    })
                    urlInfo.jpegThumbnail = imageMessage?.jpegThumbnail
                        ? Buffer.from(imageMessage.jpegThumbnail)
                        : undefined
                    urlInfo.highQualityThumbnail = imageMessage || undefined
                }
                else if (image) {
                    urlInfo.jpegThumbnail = (await getCompressedJpegThumbnail(image, { ...opts, fetchOpts }, pageOrigin)).buffer
                }
            }
            catch (error) {
                opts.logger?.debug({ err: error?.stack || error, url: previewLink }, 'error in generating thumbnail')
            }
            return urlInfo
        }
    }
    catch (error) {
        // keine Vorschau für nicht öffentliche Adressen — kein Fehler für den Aufrufer, nur keine Vorschau
        if (error?.output?.statusCode === 403 && /public address/.test(error?.message || '')) {
            opts.logger?.debug({ url: text }, 'link preview blocked: non-public address')
            return undefined
        }
        if (!error?.message?.includes('receive a valid')) {
            throw error
        }
    }
}

module.exports = {
  getUrlInfo,
  assertPublicHttpUrl,
  isPublicAddress
}
