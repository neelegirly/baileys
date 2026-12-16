"use strict"
Object.defineProperty(exports, "__esModule", { value: true })

/**
 * Vorprüfung für Buttons, Listen und Carousels vor dem Senden (Phone OS 2.7.0, Baustein 9).
 *
 * Zwei Maßstäbe:
 * - `linked` (verknüpftes Gerät, Standard): Grenzen laut whalibmob-Doku (Idee, kein Quelltext), gegen das echte WhatsApp ungeprüft —
 *   deshalb nur Warnungen. Fehler sind nur Formfehler, mit denen die Nachricht nicht gebaut werden kann (leer, ohne Text, doppelte IDs).
 * - `business` (WhatsApp Cloud API, Meta-Doku): 3 Antwortknöpfe, 10 Listenzeilen, 2 bis 10 Karten mit Bild oder Video, nichts in Gruppen.
 *   Verstöße sind Fehler.
 *
 * Ergebnis: `{ kind, errors: string[], warnings: string[] }`; `kind` ist undefined, wenn der Inhalt nicht interaktiv ist.
 */
const LIMITS = {
    linked: { replyButtons: 10, otherButtons: 3, cards: 10, minCards: 1, listRows: 10, sections: 10 },
    business: { replyButtons: 3, otherButtons: 2, cards: 10, minCards: 2, listRows: 10, sections: 10, buttonText: 20, rowTitle: 24, rowDescription: 72, buttonTitle: 20 }
}
const REPLY_FLOW = 'quick_reply'
const MEDIA_KEYS = ['image', 'video']

const textOf = (value) => (typeof value === 'string' ? value : value?.displayText ?? value?.text ?? '')
const parseParams = (button) => {
    if (!button?.buttonParamsJson) {
        return {}
    }
    try {
        return JSON.parse(button.buttonParamsJson)
    }
    catch {
        return undefined
    }
}

const interactiveKind = (content) => {
    if (!content || typeof content !== 'object') {
        return undefined
    }
    if (Array.isArray(content.cards)) return 'carousel'
    if (Array.isArray(content.sections)) return 'list'
    if (Array.isArray(content.buttons)) return 'buttons'
    if (Array.isArray(content.interactiveButtons)) return 'interactive'
    if (Array.isArray(content.templateButtons)) return 'template'
    return undefined
}

const checkInteractiveContent = (content, { target = 'linked', isGroup = false } = {}) => {
    const kind = interactiveKind(content)
    const errors = []
    const warnings = []
    if (!kind) {
        return { kind, errors, warnings }
    }
    const strict = target === 'business'
    const limits = LIMITS[strict ? 'business' : 'linked']
    // Grenzwerte: bei business Fehler, beim verknüpften Gerät erst Warnung
    const limit = (message) => (strict ? errors : warnings).push(message)
    if (strict && isGroup) {
        errors.push('Interaktive Nachrichten gehen über die Business API nicht in Gruppen')
    }
    const checkIds = (ids, what) => {
        const seen = new Set()
        for (const id of ids) {
            if (id === undefined || id === null || id === '') {
                errors.push(`${what}: ID fehlt`)
            }
            else if (seen.has(id)) {
                errors.push(`${what}: ID doppelt (${id})`)
            }
            seen.add(id)
        }
    }
    const checkNativeButtons = (buttons, where) => {
        if (!buttons.length) {
            errors.push(`${where}: keine Knöpfe`)
            return
        }
        const ids = []
        let reply = 0
        let other = 0
        for (const button of buttons) {
            if (!button?.name) {
                errors.push(`${where}: Knopf ohne name`)
                continue
            }
            const params = parseParams(button)
            if (params === undefined) {
                errors.push(`${where}: buttonParamsJson ist kein gültiges JSON (${button.name})`)
                continue
            }
            if (button.name === REPLY_FLOW) {
                reply++
                ids.push(params.id)
                if (!params.display_text) errors.push(`${where}: Antwortknopf ohne display_text`)
                else if (strict && params.display_text.length > limits.buttonTitle) limit(`${where}: Knopftext länger als ${limits.buttonTitle} Zeichen`)
            }
            else {
                other++
            }
        }
        checkIds(ids, where)
        if (reply && other && strict) {
            errors.push(`${where}: Antwortknöpfe und andere Knöpfe gemischt`)
        }
        if (reply > limits.replyButtons) limit(`${where}: ${reply} Antwortknöpfe, höchstens ${limits.replyButtons}`)
        if (other > limits.otherButtons) limit(`${where}: ${other} Link-/Anruf-/Kopierknöpfe, höchstens ${limits.otherButtons}`)
    }
    if (kind === 'buttons') {
        const buttons = content.buttons
        if (!buttons.length) errors.push('Buttons: keine Knöpfe')
        checkIds(buttons.map(b => b?.buttonId), 'Buttons')
        for (const b of buttons) {
            if (!textOf(b?.buttonText)) errors.push(`Buttons: Knopf ${b?.buttonId ?? '?'} ohne Text`)
            else if (strict && textOf(b.buttonText).length > limits.buttonTitle) limit(`Buttons: Knopftext länger als ${limits.buttonTitle} Zeichen`)
        }
        if (buttons.length > limits.replyButtons) limit(`Buttons: ${buttons.length} Antwortknöpfe, höchstens ${limits.replyButtons}`)
        if (!content.text && !content.caption && !MEDIA_KEYS.some(k => content[k]) && !content.document && !content.location) {
            errors.push('Buttons: Nachricht ohne Text')
        }
    }
    else if (kind === 'interactive') {
        checkNativeButtons(content.interactiveButtons, 'Interaktive Knöpfe')
        if (!content.text && !content.caption && !MEDIA_KEYS.some(k => content[k])) errors.push('Interaktive Knöpfe: Nachricht ohne Text')
    }
    else if (kind === 'template') {
        if (!content.templateButtons.length) errors.push('Vorlagenknöpfe: keine Knöpfe')
        if (content.templateButtons.length > limits.otherButtons) limit(`Vorlagenknöpfe: ${content.templateButtons.length}, höchstens ${limits.otherButtons}`)
    }
    else if (kind === 'list') {
        const sections = content.sections
        if (!sections.length) errors.push('Liste: keine Abschnitte')
        if (!content.buttonText) errors.push('Liste: buttonText fehlt')
        else if (strict && content.buttonText.length > limits.buttonText) limit(`Liste: buttonText länger als ${limits.buttonText} Zeichen`)
        if (!content.text) errors.push('Liste: Nachricht ohne Text')
        if (sections.length > limits.sections) limit(`Liste: ${sections.length} Abschnitte, höchstens ${limits.sections}`)
        if (sections.length > 1 && sections.some(s => !s?.title)) errors.push('Liste: bei mehreren Abschnitten braucht jeder einen Titel')
        const rows = sections.flatMap(s => Array.isArray(s?.rows) ? s.rows : [])
        if (sections.some(s => !Array.isArray(s?.rows) || !s.rows.length)) errors.push('Liste: Abschnitt ohne Zeilen')
        checkIds(rows.map(r => r?.rowId), 'Liste')
        for (const r of rows) {
            if (!r?.title) errors.push(`Liste: Zeile ${r?.rowId ?? '?'} ohne Titel`)
            else if (strict && r.title.length > limits.rowTitle) limit(`Liste: Zeilentitel länger als ${limits.rowTitle} Zeichen`)
            if (strict && r?.description && r.description.length > limits.rowDescription) limit(`Liste: Zeilenbeschreibung länger als ${limits.rowDescription} Zeichen`)
        }
        if (rows.length > limits.listRows) limit(`Liste: ${rows.length} Zeilen, höchstens ${limits.listRows}`)
    }
    else if (kind === 'carousel') {
        const cards = content.cards
        if (cards.length < limits.minCards) (strict ? errors : warnings).push(`Carousel: ${cards.length} Karten, mindestens ${limits.minCards}`)
        if (!cards.length) errors.push('Carousel: keine Karten')
        if (cards.length > limits.cards) limit(`Carousel: ${cards.length} Karten, höchstens ${limits.cards}`)
        const counts = new Set()
        cards.forEach((card, i) => {
            const where = `Carousel-Karte ${i + 1}`
            if (!MEDIA_KEYS.some(k => card?.[k]) && !card?.product) errors.push(`${where}: braucht ein Bild oder Video`)
            if (!card?.body) warnings.push(`${where}: ohne Text`)
            const buttons = Array.isArray(card?.buttons) ? card.buttons : []
            counts.add(buttons.length)
            if (buttons.length) checkNativeButtons(buttons, where)
        })
        if (counts.size > 1) limit('Carousel: alle Karten sollten gleich viele Knöpfe haben')
    }
    return { kind, errors, warnings }
}

const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'editedMessage']
const unwrap = (message) => {
    let m = message
    for (let i = 0; i < 5 && m; i++) {
        const wrapper = WRAPPERS.find(name => m[name]?.message)
        if (!wrapper) break
        m = m[wrapper].message
    }
    return m
}
/**
 * Antwort auf Knöpfe oder Listen aus allen vier Formaten als eine Form: `{ kind, id, text }` oder undefined.
 * kind: 'button' (buttonsResponseMessage), 'list' (listResponseMessage), 'template' (templateButtonReplyMessage),
 * 'native' (interactiveResponseMessage/nativeFlowResponseMessage, id aus paramsJson). Die Rohnachricht bleibt unverändert.
 */
const getInteractiveResponse = (message) => {
    const m = unwrap(message)
    if (!m) return undefined
    if (m.buttonsResponseMessage) {
        const r = m.buttonsResponseMessage
        return { kind: 'button', id: r.selectedButtonId ?? undefined, text: r.selectedDisplayText ?? undefined }
    }
    if (m.listResponseMessage) {
        const r = m.listResponseMessage
        return { kind: 'list', id: r.singleSelectReply?.selectedRowId ?? undefined, text: r.title ?? undefined }
    }
    if (m.templateButtonReplyMessage) {
        const r = m.templateButtonReplyMessage
        return { kind: 'template', id: r.selectedId ?? undefined, text: r.selectedDisplayText ?? undefined }
    }
    if (m.interactiveResponseMessage) {
        const r = m.interactiveResponseMessage
        let params
        try {
            params = r.nativeFlowResponseMessage?.paramsJson ? JSON.parse(r.nativeFlowResponseMessage.paramsJson) : undefined
        }
        catch {
            params = undefined
        }
        return { kind: 'native', id: params?.id ?? undefined, text: r.body?.text ?? undefined, name: r.nativeFlowResponseMessage?.name ?? undefined }
    }
    return undefined
}

module.exports = {
  INTERACTIVE_LIMITS: LIMITS,
  checkInteractiveContent,
  getInteractiveResponse,
  interactiveKind
}
