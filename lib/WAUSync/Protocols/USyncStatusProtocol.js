"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const WABinary_1 = require("../../WABinary")

class USyncStatusProtocol {
    constructor() {
        this.name = 'status'
    }
    getQueryElement() {
        return {
            tag: 'status',
            attrs: {},
        }
    }
    getUserElement() {
        return null
    }
    /**
     * Status-/Info-Text eines Nutzers aus der USync-Antwort.
     * Seit Onimai-Fix (Upstream-Issue #2448):
     *  - ohne gültigen Zeitstempel kein 01.01.1970 mehr: `setAt` fehlt dann (undefined);
     *  - ein Fehlerknoten bei EINEM Nutzer bricht nicht mehr die ganze Abfrage ab, sondern liefert für diesen Nutzer
     *    `state: 'error'` mit `code`/`error`;
     *  - `state` sagt ehrlich, was WhatsApp geantwortet hat:
     *      'available'      — Text vorhanden (Emojis und Zeilenumbrüche bleiben erhalten)
     *      'not_authorized' — WhatsApp antwortet mit Code 401 (nicht freigegeben, z. B. Privatsphäre); `status` bleibt '' wie bisher
     *      'not_returned'   — kein Text zurückgegeben, ohne Begründung (NICHT als „leer gesetzt“ deuten)
     *      'error'          — Fehlerknoten für diesen Nutzer
     *  Ein bestätigt leerer Text ist ohne Live-Beleg nicht unterscheidbar und wird deshalb nicht behauptet.
     */
    parser(node) {
        if (node.tag !== 'status') {
            return
        }
        const fehler = WABinary_1.getBinaryNodeChild(node, 'error')
        if (fehler) {
            const fehlerCode = Number(fehler.attrs?.code)
            return {
                status: null,
                setAt: undefined,
                state: 'error',
                ...(Number.isFinite(fehlerCode) ? { code: fehlerCode } : {}),
                error: fehler.attrs?.text || 'Unknown error'
            }
        }
        const inhalt = node?.content
        let status = null
        if (typeof inhalt === 'string') {
            status = inhalt
        }
        else if (inhalt && (Buffer.isBuffer(inhalt) || inhalt instanceof Uint8Array)) {
            status = Buffer.from(inhalt).toString('utf8')
        }
        const zeit = Number(node?.attrs?.t)
        const setAt = Number.isFinite(zeit) && zeit > 0 ? new Date(zeit * 1000) : undefined
        const code = node?.attrs?.code !== undefined ? Number(node.attrs.code) : undefined
        let state
        if (status) {
            state = 'available'
        }
        else if (code === 401) {
            status = ''
            state = 'not_authorized'
        }
        else {
            status = null
            state = 'not_returned'
        }
        return {
            status,
            setAt,
            state,
            ...(Number.isFinite(code) ? { code } : {})
        }
    }
}

module.exports = {
  USyncStatusProtocol
}