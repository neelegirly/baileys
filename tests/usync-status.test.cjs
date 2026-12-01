'use strict'
/**
 * fetchStatus / USync-Status (Upstream-Issue #2448): kein 01.01.1970 ohne Zeitstempel, ein Fehlerknoten trifft nur
 * seinen Nutzer, `state` unterscheidet vorhanden / nicht freigegeben (401) / nicht zurückgegeben / Fehler.
 * Ohne Netz: es werden echte Binärknoten-Objekte durch den Parser geschickt.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { USyncQuery } = require('../lib/WAUSync')

const antwort = (nutzer) => ({
    tag: 'iq',
    attrs: { type: 'result' },
    content: [{ tag: 'usync', attrs: {}, content: [{ tag: 'list', attrs: {}, content: nutzer }] }]
})
const nutzer = (jid, status) => ({ tag: 'user', attrs: { jid }, content: [status] })
const statusKnoten = (attrs, inhalt) => ({ tag: 'status', attrs, content: inhalt })
const auswerten = (liste) => new USyncQuery().withStatusProtocol().parseUSyncQueryResult(antwort(liste)).list

test('Text mit Emoji und Zeilenumbruch bleibt erhalten, setAt aus t', () => {
    const [a] = auswerten([nutzer('1@s.whatsapp.net', statusKnoten({ t: '1764547200' }, Buffer.from('Onimai 🌸\nbin da ✨', 'utf8')))])
    assert.equal(a.status.status, 'Onimai 🌸\nbin da ✨')
    assert.equal(a.status.state, 'available')
    assert.equal(a.status.setAt.toISOString(), '2025-12-01T00:00:00.000Z')
})

test('ohne Zeitstempel kein 01.01.1970 mehr (setAt fehlt)', () => {
    const [a] = auswerten([nutzer('1@s.whatsapp.net', statusKnoten({}, Buffer.from('Hallo')))])
    assert.equal(a.status.status, 'Hallo')
    assert.equal(a.status.setAt, undefined)
    const [b] = auswerten([nutzer('2@s.whatsapp.net', statusKnoten({ t: '0' }, Buffer.from('Hallo')))])
    assert.equal(b.status.setAt, undefined)
    const [c] = auswerten([nutzer('3@s.whatsapp.net', statusKnoten({ t: 'kaputt' }, Buffer.from('Hallo')))])
    assert.equal(c.status.setAt, undefined)
})

test('Code 401 = nicht freigegeben (status bleibt "" wie bisher)', () => {
    const [a] = auswerten([nutzer('1@s.whatsapp.net', statusKnoten({ code: '401' }, undefined))])
    assert.equal(a.status.status, '')
    assert.equal(a.status.state, 'not_authorized')
    assert.equal(a.status.code, 401)
    assert.equal(a.status.setAt, undefined)
})

test('ohne Text und ohne Begründung = nicht zurückgegeben (nicht „leer gesetzt“)', () => {
    const [a] = auswerten([nutzer('1@s.whatsapp.net', statusKnoten({}, undefined))])
    assert.equal(a.status.status, null)
    assert.equal(a.status.state, 'not_returned')
    const [b] = auswerten([nutzer('2@s.whatsapp.net', statusKnoten({ t: '1764547200' }, Buffer.alloc(0)))])
    assert.equal(b.status.status, null)
    assert.equal(b.status.state, 'not_returned')
    assert.ok(b.status.setAt instanceof Date)
})

test('Fehlerknoten bei einem Nutzer bricht die Abfrage für die anderen nicht ab', () => {
    const fehler = { tag: 'status', attrs: {}, content: [{ tag: 'error', attrs: { code: '500', text: 'internal-server-error' } }] }
    const liste = auswerten([
        nutzer('1@s.whatsapp.net', fehler),
        nutzer('2@s.whatsapp.net', statusKnoten({ t: '1764547200' }, Buffer.from('Zweiter')))
    ])
    assert.equal(liste.length, 2)
    assert.equal(liste[0].status.state, 'error')
    assert.equal(liste[0].status.code, 500)
    assert.equal(liste[0].status.error, 'internal-server-error')
    assert.equal(liste[0].status.status, null)
    assert.equal(liste[1].status.state, 'available')
    assert.equal(liste[1].status.status, 'Zweiter')
})

test('Text als Zeichenkette statt Buffer wird angenommen', () => {
    const [a] = auswerten([nutzer('1@s.whatsapp.net', statusKnoten({}, 'als Text'))])
    assert.equal(a.status.status, 'als Text')
    assert.equal(a.status.state, 'available')
})
