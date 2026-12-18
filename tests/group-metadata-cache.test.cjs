'use strict'
/**
 * 2.8.0: makeGroupMetadataCache — bei Treffer kein groupMetadata-IQ, gleichzeitige Abfragen zusammengefasst, Verwerfen bei jedem
 * Teilnehmerereignis, Abgleich bei groups.update. Echter Socket gegen die WhatsApp-Attrappe; Gruppen und Nummern erfunden.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, start, warte, sleep, ergebnis, aufraeumen, nachAussen, getBinaryNodeChild } = require('./hilfe/wa-attrappe.cjs')
const { versandServer, stellenVon, PEER, S } = require('./hilfe/phone-os-hilfe.cjs')

test.after(aufraeumen)
const GRUPPE = '120363000000000007@g.us'
const DRITTER = '15550100002'
const istGruppenAbfrage = (n) => n.tag === 'iq' && n.attrs.xmlns === 'w:g2' && n.attrs.type === 'get' && getBinaryNodeChild(n, 'query')

const mitGruppe = (teilnehmer) => {
	const srv = versandServer({ geraete: { [PEER.pn]: [0], [DRITTER]: [0], '15550100009': [0] }, stellen: stellenVon(), extra: (n) => {
		if (!istGruppenAbfrage(n)) return undefined
		return ergebnis(n, [{ tag: 'group', attrs: { id: GRUPPE.split('@')[0], subject: 'Test', creation: '1700000000', s_t: '1700000000', addressing_mode: 'pn' }, content: teilnehmer().map((jid) => ({ tag: 'participant', attrs: { jid } })) }])
	} })
	return srv
}

test('Cache-Treffer: kein groupMetadata-IQ; Fehlschlag fragt einmal, gleichzeitige Abfragen werden zusammengefasst', async () => {
	let liste = [`${PEER.pn}@${S}`]
	const cache = lib.makeGroupMetadataCache({ ttlMs: 60000, max: 10 })
	const t = await start({ antworte: mitGruppe(() => liste).antworte, config: { cachedGroupMetadata: cache.cachedGroupMetadata } })
	cache.bind(t.sock)
	const abfragen = () => t.server.nodes.filter(istGruppenAbfrage).length
	// gleichzeitig: eine Abfrage
	const [a, b] = await Promise.all([cache.cachedGroupMetadata(GRUPPE), cache.cachedGroupMetadata(GRUPPE)])
	assert.equal(abfragen(), 1)
	assert.equal(a, b)
	assert.deepEqual(a.participants.map((p) => p.id), [`${PEER.pn}@${S}`])
	// Versand mit Treffer: kein weiterer IQ
	await t.sock.relayMessage(GRUPPE, { conversation: 'eins' }, { messageId: 'C1' })
	await warte(() => t.server.nodes.find((n) => n.tag === 'message' && n.attrs.id === 'C1'), 'gesendet')
	await t.sock.relayMessage(GRUPPE, { conversation: 'zwei' }, { messageId: 'C2' })
	await warte(() => t.server.nodes.find((n) => n.tag === 'message' && n.attrs.id === 'C2'), 'gesendet')
	assert.equal(abfragen(), 1, 'bei Treffer kein groupMetadata-IQ')
	// Teilnehmerereignis: Eintrag verworfen, nächster Versand fragt neu und erreicht das neue Mitglied
	liste = [`${PEER.pn}@${S}`, `${DRITTER}@${S}`]
	t.sock.ev.emit('group-participants.update', { id: GRUPPE, author: `${PEER.pn}@${S}`, participants: [`${DRITTER}@${S}`], action: 'add' })
	await warte(() => cache.get(GRUPPE) === undefined, 'verworfen')
	await t.sock.relayMessage(GRUPPE, { conversation: 'drei' }, { messageId: 'C3' })
	const c3 = await warte(() => t.server.nodes.find((n) => n.tag === 'message' && n.attrs.id === 'C3'), 'gesendet')
	assert.equal(abfragen(), 2)
	const ziele = getBinaryNodeChild(c3, 'participants').content.map((n) => n.attrs.jid)
	assert.ok(ziele.includes(`${DRITTER}@${S}`), 'neues Mitglied bekommt den Sender-Key')
	await t.stop()
	assert.deepEqual(nachAussen, [])
})

test('Ohne bind und vorbelegt: Treffer ohne IQ; groups.update gleicht ab, Teilnehmer/Adressierung verwerfen; Ablauf und Lösen', async () => {
	const cache = lib.makeGroupMetadataCache({ ttlMs: 60000, max: 2 })
	const meta = { id: GRUPPE, subject: 'Alt', addressingMode: 'pn', participants: [{ id: `${PEER.pn}@${S}` }] }
	cache.set(GRUPPE, meta)
	const t = await start({ antworte: mitGruppe(() => [`${PEER.pn}@${S}`]).antworte, config: { cachedGroupMetadata: cache.cachedGroupMetadata } })
	await t.sock.relayMessage(GRUPPE, { conversation: 'eins' }, { messageId: 'D1' })
	await warte(() => t.server.nodes.find((n) => n.tag === 'message' && n.attrs.id === 'D1'), 'gesendet')
	assert.equal(t.server.nodes.filter(istGruppenAbfrage).length, 0, 'vorbelegter Treffer, kein IQ')
	const los = cache.bind(t.sock)
	t.sock.ev.emit('groups.update', [{ id: GRUPPE, subject: 'Neu' }])
	await sleep(5)
	assert.equal(cache.get(GRUPPE).subject, 'Neu')
	assert.equal(cache.get(GRUPPE).participants.length, 1)
	t.sock.ev.emit('groups.update', [{ id: GRUPPE, addressingMode: 'lid' }])
	await sleep(5)
	assert.equal(cache.get(GRUPPE), undefined)
	for (const action of ['remove', 'promote', 'demote', 'modify']) {
		cache.set(GRUPPE, meta)
		t.sock.ev.emit('group-participants.update', { id: GRUPPE, participants: [`${PEER.pn}@${S}`], action })
		await sleep(5)
		assert.equal(cache.get(GRUPPE), undefined, action)
	}
	los()
	cache.set(GRUPPE, meta)
	t.sock.ev.emit('group-participants.update', { id: GRUPPE, participants: [], action: 'add' })
	await sleep(5)
	assert.ok(cache.get(GRUPPE), 'nach dem Lösen hört der Cache nicht mehr zu')
	assert.equal(await cache.cachedGroupMetadata('120363000000000099@g.us'), undefined, 'ohne bind kein eigener Abruf')
	cache.set('a@g.us', meta); cache.set('b@g.us', meta); cache.set('c@g.us', meta)
	assert.equal(cache.size, 2, 'höchstens max Einträge')
	const kurz = lib.makeGroupMetadataCache({ ttlMs: 50 })
	kurz.set(GRUPPE, meta)
	assert.ok(kurz.get(GRUPPE))
	await sleep(120)
	assert.equal(kurz.get(GRUPPE), undefined, 'abgelaufen')
	assert.equal(t.server.nodes.filter(istGruppenAbfrage).length, 0)
	await t.stop()
})
