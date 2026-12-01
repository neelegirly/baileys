#!/usr/bin/env node
'use strict'
/**
 * 🌸 Onimai ProtoUpdater — WAProto-Extraktor für @neelegirly/baileys
 *
 * Holt die aktuelle WhatsApp-Web-Version (client_revision aus https://web.whatsapp.com/sw.js), lädt das dort per
 * importScripts genannte Bootstrap-Bundle und baut daraus WAProto.proto. Vergleicht auf Wunsch mit einem älteren
 * Schema (neue/entfernte Nachrichten, Felder, Enum-Werte) und prüft das Ergebnis mit protobufjs.
 *
 * Grundlage: proto-extract aus WhiskeySockets/Baileys (MIT, Vorfahr dieses Forks; siehe LICENSE). Geändert für Onimai:
 * eingebautes fetch statt request, nur https://*.whatsapp.com/*.whatsapp.net, Zeit- und Größengrenzen, eigener
 * AST-Läufer (auch für neuere Syntax wie ?.), Plausibilitätsprüfung, Vergleichsbericht.
 *
 * Das Skript ändert NIE etwas in lib/ und schreibt nur die ausdrücklich genannten Ausgabedateien. Es ist für die
 * CI (.github/workflows/onimai-protoupdater.yml) und für Entwickler gedacht, nicht für den Bot-Prozess.
 *
 * Aufruf:
 *   node scripts/onimai-proto-extract.cjs version
 *   node scripts/onimai-proto-extract.cjs extract --out <WAProto.proto> [--bundle <datei>] [--version 2.3000.N]
 *                                                [--vergleich <alt.proto>] [--bericht <bericht.md>] [--bundle-speichern <datei>]
 *   node scripts/onimai-proto-extract.cjs diff <alt.proto> <neu.proto> [--bericht <bericht.md>]
 */
const fs = require('fs')

const WA_BASIS = 'https://web.whatsapp.com'
const ERLAUBTE_HOSTS = /(^|\.)whatsapp\.(com|net)$/
const ZEITGRENZE_MS = 45000
const MAX_ANTWORT_BYTES = 64 * 1024 * 1024
const KOPF = {
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0',
    'sec-fetch-dest': 'script',
    'sec-fetch-mode': 'no-cors',
    'sec-fetch-site': 'same-origin',
    referer: 'https://web.whatsapp.com/',
    accept: '*/*',
    'accept-language': 'en-US,en;q=0.5'
}

/* ───────────────────────────── Netzwerk ───────────────────────────── */

const pruefeAdresse = (adresse) => {
    const u = new URL(adresse)
    if (u.protocol !== 'https:' || !ERLAUBTE_HOSTS.test(u.hostname)) {
        throw new Error(`Adresse nicht erlaubt (nur https://*.whatsapp.com|net): ${u.protocol}//${u.hostname}`)
    }
    return u
}

async function holeText(adresse, { zeitgrenzeMs = ZEITGRENZE_MS, kopf = {} } = {}) {
    const u = pruefeAdresse(adresse)
    const res = await fetch(u, { headers: { ...KOPF, ...kopf }, redirect: 'follow', signal: AbortSignal.timeout(zeitgrenzeMs) })
    pruefeAdresse(res.url || u.href) // auch das Ziel einer Weiterleitung prüfen
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} für ${u.hostname}${u.pathname}`)
    }
    const laenge = Number(res.headers.get('content-length') || 0)
    if (laenge > MAX_ANTWORT_BYTES) {
        throw new Error(`Antwort zu groß (${laenge} Bytes)`)
    }
    const daten = Buffer.from(await res.arrayBuffer())
    if (daten.length > MAX_ANTWORT_BYTES) {
        throw new Error(`Antwort zu groß (${daten.length} Bytes)`)
    }
    return daten.toString('utf8')
}

/** client_revision aus sw.js (kommt dort JSON-maskiert vor: \"client_revision\":1056616254). */
function revisionAusServiceWorker(sw) {
    const treffer = String(sw || '').match(/\\?"client_revision\\?"\s*:\s*(\d{6,12})\b/)
    if (!treffer) {
        throw new Error('client_revision nicht in sw.js gefunden')
    }
    return Number(treffer[1])
}

/** Erste importScripts-Adresse aus sw.js (das Bootstrap-Bundle mit den Protobuf-Spezifikationen). */
function bundleAdresseAusServiceWorker(sw) {
    const bereinigt = String(sw || '').replaceAll('/*BTDS*/', '')
    const treffer = bereinigt.match(/(?<=importScripts\(["'])(.*?)(?=["']\);)/g)
    if (!treffer || !treffer.length) {
        throw new Error('importScripts-Adresse nicht in sw.js gefunden')
    }
    return pruefeAdresse(new URL(treffer[0].replaceAll('\\', ''), WA_BASIS).href).href
}

async function aktuelleVersion() {
    const sw = await holeText(`${WA_BASIS}/sw.js`, { kopf: { 'sec-fetch-dest': 'serviceworker' } })
    const revision = revisionAusServiceWorker(sw)
    return { version: [2, 3000, revision], text: `2.3000.${revision}`, sw }
}

/* ───────────────────────────── AST-Läufer ─────────────────────────────
   Wie acorn-walk simple/ancestor (Kinder zuerst, dann der Besucher des Knotens), aber über alle Kinder eines Knotens,
   damit auch Syntax, die acorn-walk 6/7 nicht kennt (ChainExpression, PropertyDefinition, …), nicht abbricht. */

const UEBERSPRINGEN = new Set(['type', 'start', 'end', 'loc', 'range', 'raw', 'regex', 'bigint'])
const kinder = (knoten) => {
    const liste = []
    for (const schluessel of Object.keys(knoten)) {
        if (UEBERSPRINGEN.has(schluessel)) {
            continue
        }
        const wert = knoten[schluessel]
        if (Array.isArray(wert)) {
            for (const eintrag of wert) {
                if (eintrag && typeof eintrag.type === 'string') {
                    liste.push(eintrag)
                }
            }
        }
        else if (wert && typeof wert.type === 'string') {
            liste.push(wert)
        }
    }
    return liste
}

/** Nachordnung ohne Rekursion (das Bundle ist tief verschachtelt). */
function laufe(wurzel, besucher, mitVorfahren) {
    const vorfahren = []
    const stapel = [{ knoten: wurzel, offen: false }]
    while (stapel.length) {
        const oben = stapel[stapel.length - 1]
        if (!oben.offen) {
            oben.offen = true
            vorfahren.push(oben.knoten)
            const k = kinder(oben.knoten)
            for (let i = k.length - 1; i >= 0; i--) {
                stapel.push({ knoten: k[i], offen: false })
            }
            continue
        }
        stapel.pop()
        const f = besucher[oben.knoten.type]
        if (f) {
            if (mitVorfahren) {
                f(oben.knoten, vorfahren)
            }
            else {
                f(oben.knoten)
            }
        }
        vorfahren.pop()
    }
}
const laufeEinfach = (wurzel, besucher) => laufe(wurzel, besucher, false)
const laufeMitVorfahren = (wurzel, besucher) => laufe(wurzel, besucher, true)

/* ───────────────────────────── Extraktion ───────────────────────────── */

const allAusdruecke = (knoten) => {
    const ausdruecke = [knoten]
    const exp = knoten.expression
    if (exp) {
        ausdruecke.push(exp)
    }
    if (knoten?.expression?.arguments?.length) {
        for (const arg of knoten.expression.arguments) {
            if (arg?.body?.body?.length) {
                for (const e of arg.body.body) {
                    ausdruecke.push(...allAusdruecke(e))
                }
            }
        }
    }
    if (knoten?.body?.body?.length) {
        for (const e of knoten.body.body) {
            if (e.expression) {
                ausdruecke.push(...allAusdruecke(e.expression))
            }
        }
    }
    if (knoten.expression?.expressions?.length) {
        for (const e of knoten.expression.expressions) {
            ausdruecke.push(...allAusdruecke(e))
        }
    }
    return ausdruecke
}

function protoModuleFinden(bundleText, acorn) {
    // Diese eine Typenliste ist so lang, dass WhatsApp sie auf zwei Deklarationen verteilt (wie im Upstream-Extraktor).
    const gepatcht = String(bundleText).replaceAll('LimitSharing$Trigger', 'LimitSharing$TriggerType')
    const module = acorn.parse(gepatcht, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true }).body
    return module.filter((m) => allAusdruecke(m).find((e) => e?.left?.property?.name === 'internalSpec'))
}

/**
 * Baut WAProto.proto aus dem Bootstrap-Bundle.
 * @returns {{ proto: string, module: number, eintraege: number, warnungen: string[] }}
 */
function protoAusBundle(bundleText, versionText, { acorn = require('acorn') } = {}) {
    if (!/^2\.\d{4}\.\d{6,12}$/.test(String(versionText))) {
        throw new Error(`ungültige Version: ${versionText}`)
    }
    const warnungen = []
    const warn = (t) => { if (warnungen.length < 200) warnungen.push(t) }
    const ohneSpec = (name) => (name.endsWith('Spec') ? name.slice(0, -4) : name)
    const ohneVerschachtelung = (name) => name.split('$').slice(-1)[0]
    const verschachtelung = (name) => name.split('$').slice(0, -1).join('$')
    const umbenennen = (name) => ohneSpec(name)

    const module = protoModuleFinden(bundleText, acorn)
    if (!module.length) {
        throw new Error('keine Protobuf-Module (internalSpec) im Bundle gefunden — Bundle-Aufbau geändert?')
    }

    const modulInfo = {}
    const einrueckung = {}
    const modulName = (m) => m.expression.arguments[0].value

    module.forEach((m) => {
        const name = modulName(m)
        modulInfo[name] = { crossRefs: [] }
        laufeEinfach(m, {
            AssignmentExpression(k) {
                if (k?.right?.type === 'CallExpression' && k?.right?.arguments?.length === 1 && k?.right?.arguments[0].type !== 'ObjectExpression') {
                    modulInfo[name].crossRefs.push({ alias: k.left.name, module: k.right.arguments[0].value })
                }
            }
        })
    })

    for (const m of module) {
        const info = modulInfo[modulName(m)]
        const zuweisungen = []
        laufeEinfach(m, {
            AssignmentExpression(k) {
                const links = k.left
                if (links.property?.name && links.property?.name !== 'internalSpec' && links.property?.name !== 'internalDefaults' && links.property?.name !== 'name') {
                    zuweisungen.push(links)
                }
            }
        })
        const leererBezeichner = (a) => {
            const schluessel = umbenennen(a?.property?.name)
            const ebene = verschachtelung(schluessel)
            einrueckung[schluessel] = einrueckung[schluessel] || {}
            einrueckung[schluessel].indentation = ebene
            if (ebene.length) {
                einrueckung[ebene] = einrueckung[ebene] || {}
                einrueckung[ebene].members = einrueckung[ebene].members || new Set()
                einrueckung[ebene].members.add(schluessel)
            }
            return [schluessel, { name: schluessel }]
        }
        info.identifiers = Object.fromEntries(zuweisungen.map(leererBezeichner).reverse())
        const enumAliase = {}
        laufeMitVorfahren(m, {
            Property(k, anc) {
                const vater = anc[anc.length - 3]
                const grossvater = anc[anc.length - 4]
                if (vater?.type === 'AssignmentExpression' && vater?.left?.property?.name === 'internalSpec' && vater?.right?.properties?.length) {
                    const werte = vater.right.properties.map((p) => ({ name: p.key.name, id: p.value.value }))
                    enumAliase[vater?.left?.name] = werte
                }
                else if (k?.key && k?.key?.name && vater?.arguments?.length > 0) {
                    const werte = vater.arguments?.[0]?.properties?.map((p) => ({ name: p.key.name, id: p.value.value }))
                    const alias = grossvater?.left?.name || grossvater?.id?.name
                    if (alias && werte) {
                        enumAliase[alias] = werte
                    }
                }
            }
        })
        laufeEinfach(m, {
            AssignmentExpression(k) {
                if (k.left.type === 'MemberExpression' && info.identifiers?.[umbenennen(k.left.property.name)]) {
                    const ident = info.identifiers[umbenennen(k.left.property.name)]
                    ident.alias = k.right.name
                    ident.enumValues = enumAliase[ident.alias]
                }
            }
        })
    }

    for (const m of module) {
        const info = modulInfo[modulName(m)]
        const nachAlias = (obj, alias) => Object.values(obj).find((e) => e.alias === alias)
        laufeEinfach(m, {
            AssignmentExpression(k) {
                if (!(k.left.type === 'MemberExpression' && k.left.property.name === 'internalSpec' && k.right.type === 'ObjectExpression')) {
                    return
                }
                const ziel = Object.values(info.identifiers).find((v) => v.alias === k.left.object.name)
                if (!ziel) {
                    warn(`Spezifikation für unbekannten Alias: ${k.left.object.name}`)
                    return
                }
                const bedingungen = []
                let mitglieder = []
                for (const p of k.right.properties) {
                    p.key.name = p.key.type === 'Identifier' ? p.key.name : p.key.value
                    ;(p.key.name.slice(0, 2) === '__' ? bedingungen : mitglieder).push(p)
                }
                mitglieder = mitglieder.map(({ key: { name }, value: { elements } }) => {
                    let typ
                    const flags = []
                    const oderAuspacken = (n) => (n.type === 'BinaryExpression' && n.operator === '|' ? [].concat(oderAuspacken(n.left), oderAuspacken(n.right)) : [n])
                    oderAuspacken(elements[1]).forEach((e) => {
                        if (e.type === 'MemberExpression' && e.object.type === 'MemberExpression') {
                            if (e.object.property.name === 'TYPES') {
                                typ = e.property.name.toLowerCase()
                                if (typ === 'map' && elements[2]?.type === 'ArrayExpression') {
                                    const teile = elements[2].elements.map((el) => {
                                        if (el?.property?.name) {
                                            return el.property.name.toLowerCase()
                                        }
                                        return nachAlias(info.identifiers, el.name)?.name
                                    })
                                    typ = `map<${teile.join(', ')}>`
                                }
                            }
                            else if (e.object.property.name === 'FLAGS') {
                                flags.push(e.property.name.toLowerCase())
                            }
                        }
                    })
                    if (typ === 'message' || typ === 'enum') {
                        const wo = ` (Feld '${name}' von ${ziel.name})`
                        if (elements[2].type === 'Identifier') {
                            typ = Object.values(info.identifiers).find((v) => v.alias === elements[2].name)?.name
                            if (!typ) {
                                warn(`Alias '${elements[2].name}' nicht auflösbar${wo}`)
                            }
                        }
                        else if (elements[2].type === 'MemberExpression') {
                            const ref = info.crossRefs.find((r) => r.alias === (elements[2]?.object?.name || elements[2]?.object?.left?.name || elements[2]?.object?.callee?.name))
                            if (elements[1]?.property?.name === 'ENUM' && elements[2]?.property?.name?.includes('Type')) {
                                typ = umbenennen(elements[2]?.property?.name)
                            }
                            else if (elements[2]?.property?.name?.includes('Spec')) {
                                typ = umbenennen(elements[2].property.name)
                            }
                            else if (ref && ref.module !== '$InternalEnum' && modulInfo[ref.module]?.identifiers?.[umbenennen(elements[2].property.name)]) {
                                typ = umbenennen(elements[2].property.name)
                            }
                            else {
                                warn(`Verweis auf anderes Modul nicht auflösbar: ${elements[2]?.object?.name}.${elements[2]?.property?.name}${wo}`)
                            }
                        }
                    }
                    return { name, id: elements[0].value, type: typ, flags }
                })
                bedingungen.forEach((c) => {
                    if (c.key.name === '__oneofs__' && c.value.type === 'ObjectExpression') {
                        const oneofs = c.value.properties.map((p) => ({
                            name: p.key.name,
                            type: '__oneof__',
                            members: p.value.elements.map((e) => {
                                const idx = mitglieder.findIndex((x) => x.name === e.value)
                                const mitglied = mitglieder[idx]
                                mitglieder.splice(idx, 1)
                                return mitglied
                            })
                        }))
                        mitglieder.push(...oneofs)
                    }
                })
                ziel.members = mitglieder
            }
        })
    }

    const ausgabe = {}
    const einzug = ' '.repeat(4)
    const voran = (zeilen, p) => zeilen.map((z) => p + z)
    let eintraege = 0
    for (const m of module) {
        const info = modulInfo[modulName(m)]
        const bezeichner = Object.values(info?.identifiers || {})
        const enumText = (ident, name = null) => [].concat([`enum ${name || ident.displayName || ident.name} {`], voran(ident.enumValues.map((v) => `${v.name} = ${v.id};`), einzug), ['}'])
        const mitgliedText = (i, vollFlags, eltern) => {
            if (i.type === '__oneof__') {
                return [].concat([`oneof ${i.name} {`], voran([].concat(...i.members.map((x) => mitgliedText(x, false))), einzug), ['}'])
            }
            if (!i.type) {
                warn(`Feld ohne Typ ausgelassen: ${i.name} = ${i.id}`)
                return [`// Feld ohne erkennbaren Typ: ${i.name} = ${i.id};`]
            }
            if (i.flags.includes('packed')) {
                i.flags.splice(i.flags.indexOf('packed'))
                i.packed = ' [packed=true]'
            }
            // proto3 kennt kein "required" (protobufjs lehnt die Datei sonst ab bzw. würde beim Dekodieren werfen).
            // Auf der Leitung ist es dasselbe wie optional — darum optional + Vermerk.
            let vermerk = ''
            if (i.flags.includes('required')) {
                i.flags = i.flags.filter((f) => f !== 'required')
                if (!i.flags.includes('optional') && !i.flags.includes('repeated')) {
                    i.flags.push('optional')
                }
                vermerk = ' // im WhatsApp-Bundle REQUIRED'
            }
            if (vollFlags && i.flags.length === 0 && !i.type.includes('map')) {
                i.flags.push('optional')
            }
            const ebene = einrueckung[i.type]?.indentation
            let typName = ohneVerschachtelung(i.type)
            if (ebene !== eltern && ebene) {
                typName = `${ebene.replaceAll('$', '.')}.${typName}`
            }
            return [`${i.flags.join(' ') + (i.flags.length === 0 ? '' : ' ')}${typName} ${i.name} = ${i.id}${i.packed || ''};${vermerk}`]
        }
        const nachrichtText = (ident) => {
            const unter = einrueckung[ident.name]?.members
            const zeilen = [`message ${ident.displayName || ident.name} {`, ...voran([].concat(...ident.members.map((x) => mitgliedText(x, true, ident.name))), einzug)]
            if (unter?.size) {
                for (const n of Array.from(unter).sort()) {
                    let e = info.identifiers[n]
                    if (e) {
                        e = { ...e, displayName: e.name.slice(ident.name.length + 1) }
                        zeilen.push(...voran(eintrag(e), einzug))
                    }
                    else {
                        warn(`verschachtelter Eintrag fehlt: ${n}`)
                    }
                }
            }
            zeilen.push('}', '')
            return zeilen
        }
        const eintrag = (v) => {
            if (v.members) {
                return nachrichtText(v)
            }
            if (v.enumValues?.length) {
                return enumText(v)
            }
            return [`// Unbekannter Eintrag ${v.name}`]
        }
        for (const v of bezeichner) {
            if (!einrueckung[v.name]?.indentation?.length) {
                ausgabe[v.name] = eintrag(v).join('\n')
                eintraege++
            }
        }
    }
    const sortiert = Object.keys(ausgabe).sort().map((n) => ausgabe[n]).join('\n')
    const proto = `syntax = "proto3";\npackage proto;\n\n/// WhatsApp Version: ${versionText}\n/// Extrahiert mit dem Onimai ProtoUpdater (scripts/onimai-proto-extract.cjs) — https://onimai.eu\n\n${sortiert}`
    return { proto, module: module.length, eintraege, warnungen }
}

/* ───────────────────────────── Prüfen & Vergleichen ───────────────────────────── */

function schemaLesen(protoText) {
    const protobuf = require('protobufjs')
    const wurzel = protobuf.parse(String(protoText), { keepCase: true, alternateCommentMode: true }).root
    wurzel.resolveAll()
    const typen = new Map()
    const sammeln = (ns) => {
        for (const obj of ns.nestedArray || []) {
            if (obj instanceof protobuf.Type) {
                const felder = {}
                for (const f of obj.fieldsArray) {
                    felder[f.name] = { id: f.id, typ: f.type, regel: f.repeated ? 'repeated' : (f.map ? 'map' : 'optional') }
                }
                typen.set(obj.fullName.replace(/^\./, ''), { art: 'message', felder })
            }
            else if (obj instanceof protobuf.Enum) {
                typen.set(obj.fullName.replace(/^\./, ''), { art: 'enum', werte: { ...obj.values } })
            }
            if (obj.nestedArray) {
                sammeln(obj)
            }
        }
    }
    sammeln(wurzel)
    const kopf = String(protoText).match(/^\/\/\/ WhatsApp Version: (\S+)/m)
    return { typen, version: kopf ? kopf[1] : null, wurzel }
}

/** Mindestanforderungen an ein neues Schema, bevor es irgendwo verwendet werden darf. */
function schemaPruefen(neuText, altText = null) {
    const neu = schemaLesen(neuText)
    const fehler = []
    const pflicht = ['proto.Message', 'proto.Message.ImageMessage', 'proto.Message.StickerMessage', 'proto.WebMessageInfo', 'proto.ClientPayload', 'proto.HandshakeMessage']
    for (const p of pflicht) {
        if (!neu.typen.has(p)) {
            fehler.push(`Pflichttyp fehlt: ${p}`)
        }
    }
    if (altText) {
        const alt = schemaLesen(altText)
        const altOben = [...alt.typen.keys()].filter((n) => n.split('.').length === 2)
        const neuOben = new Set([...neu.typen.keys()].filter((n) => n.split('.').length === 2))
        const behalten = altOben.filter((n) => neuOben.has(n)).length
        const anteil = altOben.length ? behalten / altOben.length : 1
        if (anteil < 0.9) {
            fehler.push(`nur ${(anteil * 100).toFixed(1)} % der bisherigen obersten Typen vorhanden (mindestens 90 %)`)
        }
    }
    try {
        const Message = neu.wurzel.lookupType('proto.Message')
        const probe = Message.fromObject({ conversation: 'Onimai ✨ Probe 🌸' })
        const zurueck = Message.toObject(Message.decode(Message.encode(probe).finish()))
        if (zurueck.conversation !== 'Onimai ✨ Probe 🌸') {
            fehler.push('Rundreise proto.Message (conversation) liefert anderen Text')
        }
    }
    catch (e) {
        fehler.push(`Rundreise proto.Message fehlgeschlagen: ${e.message}`)
    }
    return { ok: fehler.length === 0, fehler, typen: neu.typen.size, version: neu.version }
}

function schemaVergleichen(altText, neuText) {
    const alt = schemaLesen(altText)
    const neu = schemaLesen(neuText)
    const ergebnis = { altVersion: alt.version, neuVersion: neu.version, neueTypen: [], entfernteTypen: [], neueFelder: [], entfernteFelder: [], geaenderteFelder: [], neueEnumWerte: [], entfernteEnumWerte: [] }
    for (const [name, t] of neu.typen) {
        const a = alt.typen.get(name)
        if (!a) {
            ergebnis.neueTypen.push(`${t.art} ${name}`)
            continue
        }
        if (t.art === 'message' && a.art === 'message') {
            for (const [f, d] of Object.entries(t.felder)) {
                const vorher = a.felder[f]
                if (!vorher) {
                    ergebnis.neueFelder.push(`${name}.${f} = ${d.id} (${d.regel} ${d.typ})`)
                }
                else if (vorher.id !== d.id || vorher.typ !== d.typ || vorher.regel !== d.regel) {
                    ergebnis.geaenderteFelder.push(`${name}.${f}: ${vorher.regel} ${vorher.typ} = ${vorher.id} → ${d.regel} ${d.typ} = ${d.id}`)
                }
            }
            for (const f of Object.keys(a.felder)) {
                if (!t.felder[f]) {
                    ergebnis.entfernteFelder.push(`${name}.${f} = ${a.felder[f].id}`)
                }
            }
        }
        else if (t.art === 'enum' && a.art === 'enum') {
            for (const [w, id] of Object.entries(t.werte)) {
                if (!(w in a.werte)) {
                    ergebnis.neueEnumWerte.push(`${name}.${w} = ${id}`)
                }
            }
            for (const [w, id] of Object.entries(a.werte)) {
                if (!(w in t.werte)) {
                    ergebnis.entfernteEnumWerte.push(`${name}.${w} = ${id}`)
                }
            }
        }
    }
    for (const [name, t] of alt.typen) {
        if (!neu.typen.has(name)) {
            ergebnis.entfernteTypen.push(`${t.art} ${name}`)
        }
    }
    return ergebnis
}

function berichtText(v, max = 400) {
    const abschnitt = (titel, liste) => {
        if (!liste.length) {
            return `### ${titel}: keine\n`
        }
        const gezeigt = liste.slice(0, max).map((z) => `- \`${z}\``).join('\n')
        const rest = liste.length > max ? `\n- … und ${liste.length - max} weitere` : ''
        return `### ${titel}: ${liste.length}\n${gezeigt}${rest}\n`
    }
    return [
        '## 🌸 Onimai ProtoUpdater — Schema-Vergleich',
        '',
        `Vorher: \`${v.altVersion || '?'}\` · Nachher: \`${v.neuVersion || '?'}\``,
        '',
        abschnitt('Neue Typen', v.neueTypen),
        abschnitt('Neue Felder', v.neueFelder),
        abschnitt('Geänderte Felder (Typ/Nummer)', v.geaenderteFelder),
        abschnitt('Entfernte Felder', v.entfernteFelder),
        abschnitt('Entfernte Typen', v.entfernteTypen),
        abschnitt('Neue Enum-Werte', v.neueEnumWerte),
        abschnitt('Entfernte Enum-Werte', v.entfernteEnumWerte)
    ].join('\n')
}

/* ───────────────────────────── Befehlszeile ───────────────────────────── */

function argWert(args, name) {
    const i = args.indexOf(name)
    if (i === -1) {
        return null
    }
    const w = args[i + 1]
    if (!w || w.startsWith('--')) {
        throw new Error(`${name} braucht einen Wert`)
    }
    return w
}

async function main(argv) {
    const [befehl, ...args] = argv
    if (befehl === 'version') {
        const v = await aktuelleVersion()
        process.stdout.write(JSON.stringify({ version: v.text, revision: v.version[2] }) + '\n')
        return 0
    }
    if (befehl === 'extract') {
        const aus = argWert(args, '--out')
        if (!aus) {
            throw new Error('--out <datei> fehlt')
        }
        let versionText = argWert(args, '--version')
        const bundleDatei = argWert(args, '--bundle')
        let bundle
        if (bundleDatei) {
            if (!versionText) {
                throw new Error('--bundle braucht --version 2.3000.N')
            }
            bundle = fs.readFileSync(bundleDatei, 'utf8')
        }
        else {
            const v = await aktuelleVersion()
            versionText = versionText || v.text
            const adresse = bundleAdresseAusServiceWorker(v.sw)
            process.stderr.write(`[onimai-proto] WhatsApp Web ${versionText} · Bundle ${new URL(adresse).hostname}${new URL(adresse).pathname}\n`)
            bundle = await holeText(adresse)
            const speichern = argWert(args, '--bundle-speichern')
            if (speichern) {
                fs.writeFileSync(speichern, bundle, { flag: 'wx' })
            }
        }
        const t0 = Date.now()
        const ergebnis = protoAusBundle(bundle, versionText)
        const vergleich = argWert(args, '--vergleich')
        const pruefung = schemaPruefen(ergebnis.proto, vergleich ? fs.readFileSync(vergleich, 'utf8') : null)
        const zusammenfassung = { version: versionText, module: ergebnis.module, eintraege: ergebnis.eintraege, typen: pruefung.typen, warnungen: ergebnis.warnungen.length, gueltig: pruefung.ok, fehler: pruefung.fehler, ms: Date.now() - t0 }
        if (!pruefung.ok) {
            process.stderr.write(`[onimai-proto] Schema NICHT gültig — nichts geschrieben:\n  ${pruefung.fehler.join('\n  ')}\n`)
            process.stdout.write(JSON.stringify(zusammenfassung) + '\n')
            return 2
        }
        fs.writeFileSync(aus, ergebnis.proto)
        const bericht = argWert(args, '--bericht')
        if (vergleich && bericht) {
            fs.writeFileSync(bericht, berichtText(schemaVergleichen(fs.readFileSync(vergleich, 'utf8'), ergebnis.proto)) +
                (ergebnis.warnungen.length ? `\n### Hinweise des Extraktors (${ergebnis.warnungen.length})\n${ergebnis.warnungen.slice(0, 50).map((w) => `- ${w}`).join('\n')}\n` : ''))
        }
        process.stdout.write(JSON.stringify(zusammenfassung) + '\n')
        return 0
    }
    if (befehl === 'diff') {
        const [altDatei, neuDatei] = args.filter((a) => !a.startsWith('--')).slice(0, 2)
        if (!altDatei || !neuDatei) {
            throw new Error('diff <alt.proto> <neu.proto>')
        }
        const v = schemaVergleichen(fs.readFileSync(altDatei, 'utf8'), fs.readFileSync(neuDatei, 'utf8'))
        const text = berichtText(v)
        const bericht = argWert(args, '--bericht')
        if (bericht) {
            fs.writeFileSync(bericht, text)
        }
        else {
            process.stdout.write(text + '\n')
        }
        return 0
    }
    process.stderr.write('Aufruf: onimai-proto-extract.cjs version | extract --out <datei> [...] | diff <alt> <neu>\n')
    return 64
}

module.exports = {
    revisionAusServiceWorker,
    bundleAdresseAusServiceWorker,
    protoAusBundle,
    schemaLesen,
    schemaPruefen,
    schemaVergleichen,
    berichtText,
    laufeEinfach,
    laufeMitVorfahren,
    pruefeAdresse
}

if (require.main === module) {
    main(process.argv.slice(2)).then((code) => { process.exitCode = code }, (e) => {
        process.stderr.write(`[onimai-proto] Fehler: ${e && e.message ? e.message : e}\n`)
        process.exitCode = 1
    })
}
