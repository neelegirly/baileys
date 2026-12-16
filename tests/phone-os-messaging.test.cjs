'use strict'
/**
 * Phone OS 2.7.0, Messaging Next Generation: Communities (Baustein 7), Kanäle (8), Vorprüfung interaktiver Nachrichten (9),
 * Gruppen-Einladung bei 403 (15), Anruflinks, und Versand aller Nachrichtenarten durch den echten Socket an eine künstliche Gegenstelle,
 * die mitliest. Alles gegen die WhatsApp-Attrappe auf 127.0.0.1; gegen das echte WhatsApp ungeprüft.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { lib, proto, start, warte, sleep, ergebnis, fehler, aufraeumen, getBinaryNodeChild, getBinaryNodeChildren, ICH } = require('./hilfe/wa-attrappe.cjs')
const { S, PEER, versandServer, stellenVon } = require('./hilfe/phone-os-hilfe.cjs')

test.after(aufraeumen)
const COMMUNITY = '120363000000000001@g.us'
const GRUPPE_A = '120363000000000002@g.us'
const GRUPPE_B = '120363000000000003@g.us'
const KANAL = '120363000000000009@newsletter'
const anfragen = (t, tag) => t.server.nodes.filter((n) => n.tag === 'iq' && getBinaryNodeChild(n, tag))
const mex = (data) => [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify(data)) }]

// ── Communities ─────────────────────────────────────────────────────────────
test('Community: Gruppen verbinden (Knotenform wie Baileys), Ablehnung je Gruppe kommt an', async () => {
	const t = await start({ antworte: (n) => getBinaryNodeChild(n, 'links') ? ergebnis(n, [{ tag: 'links', attrs: {}, content: [{ tag: 'link', attrs: { link_type: 'sub_group' }, content: [{ tag: 'group', attrs: { jid: GRUPPE_A } }, { tag: 'group', attrs: { jid: GRUPPE_B, error: '403' } }] }] }]) : undefined })
	const r = await t.sock.communityLinkGroup([GRUPPE_A, GRUPPE_B], COMMUNITY)
	assert.deepEqual(r, [{ jid: GRUPPE_A, status: '200' }, { jid: GRUPPE_B, status: '403' }])
	const [q] = anfragen(t, 'links')
	assert.deepEqual([q.attrs.to, q.attrs.type, q.attrs.xmlns], [COMMUNITY, 'set', 'w:g2'])
	const link = getBinaryNodeChild(getBinaryNodeChild(q, 'links'), 'link')
	assert.equal(link.attrs.link_type, 'sub_group')
	assert.deepEqual(getBinaryNodeChildren(link, 'group').map((g) => g.attrs), [{ jid: GRUPPE_A }, { jid: GRUPPE_B }])
	// eine einzelne Gruppe wie bei Baileys; Antwort ohne Einzelergebnis gilt als angenommen
	assert.deepEqual(await t.sock.communityLinkGroup(GRUPPE_A, COMMUNITY), [{ jid: GRUPPE_A, status: '200' }])
	await assert.rejects(t.sock.communityLinkGroup([], COMMUNITY), (e) => e.output.statusCode === 400)
	await t.stop()
})

test('Community: Gruppe trennen, Gruppenliste (von Community und Untergruppe aus), Mitglieder aller Gruppen', async () => {
	const t = await start({ antworte: (n) => {
		if (getBinaryNodeChild(n, 'unlink')) return ergebnis(n, [{ tag: 'unlink', attrs: { unlink_type: 'sub_group' }, content: [{ tag: 'group', attrs: { jid: GRUPPE_A } }] }])
		if (getBinaryNodeChild(n, 'sub_groups')) return ergebnis(n, [{ tag: 'sub_groups', attrs: {}, content: [
			{ tag: 'group', attrs: { id: '120363000000000002', subject: 'Ankündigungen', s_t: '5', size: '12' }, content: [{ tag: 'default_sub_group', attrs: {} }] },
			{ tag: 'group', attrs: { id: GRUPPE_B, subject: 'Plaudern' } }] }])
		if (getBinaryNodeChild(n, 'linked_groups_participants')) return ergebnis(n, [{ tag: 'linked_groups_participants', attrs: {}, content: [{ tag: 'participant', attrs: { jid: '95300000000001@lid', phone_number: `${PEER.pn}@${S}` } }] }])
		const q = getBinaryNodeChild(n, 'query')
		if (q && n.attrs.xmlns === 'w:g2') {
			const unter = n.attrs.to === GRUPPE_B
			return ergebnis(n, [{ tag: 'group', attrs: { id: n.attrs.to.split('@')[0], subject: 'x', creation: '1' }, content: unter ? [{ tag: 'linked_parent', attrs: { jid: COMMUNITY } }] : [{ tag: 'parent', attrs: {} }] }])
		}
		return undefined
	} })
	assert.deepEqual(await t.sock.communityUnlinkGroup(GRUPPE_A, COMMUNITY), { jid: GRUPPE_A, status: '200' })
	const unlink = getBinaryNodeChild(anfragen(t, 'unlink')[0], 'unlink')
	assert.deepEqual([unlink.attrs.unlink_type, getBinaryNodeChild(unlink, 'group').attrs.jid], ['sub_group', GRUPPE_A])
	const von = await t.sock.communityFetchLinkedGroups(COMMUNITY)
	assert.equal(von.communityJid, COMMUNITY)
	assert.equal(von.isCommunity, true)
	assert.deepEqual(von.linkedGroups.map((g) => [g.id, g.subject, g.size, g.isDefaultSubGroup]), [[GRUPPE_A, 'Ankündigungen', 12, true], [GRUPPE_B, 'Plaudern', undefined, false]])
	const unter = await t.sock.communityFetchLinkedGroups(GRUPPE_B)
	assert.deepEqual([unter.communityJid, unter.isCommunity], [COMMUNITY, false])
	assert.equal(anfragen(t, 'sub_groups').at(-1).attrs.to, COMMUNITY)
	assert.deepEqual(await t.sock.communityFetchLinkedGroupsParticipants(COMMUNITY), [{ id: '95300000000001@lid', phoneNumber: `${PEER.pn}@${S}`, lid: undefined }])
	await t.stop()
})

test('Community auflösen nur mit { confirm: true }; ohne Bestätigung wird nichts gesendet', async () => {
	const t = await start()
	await assert.rejects(t.sock.communityDeactivate(COMMUNITY), (e) => e.output.statusCode === 400)
	await assert.rejects(t.sock.communityDeactivate(COMMUNITY, { confirm: 'ja' }), (e) => e.output.statusCode === 400)
	assert.equal(anfragen(t, 'delete_parent').length, 0)
	await t.sock.communityDeactivate(COMMUNITY, { confirm: true })
	assert.deepEqual(anfragen(t, 'delete_parent').map((n) => [n.attrs.to, n.attrs.type]), [[COMMUNITY, 'set']])
	await t.stop()
})

test('Community: Ablehnung der ganzen Anfrage (403) kommt als Fehler an', async () => {
	const t = await start({ antworte: (n) => getBinaryNodeChild(n, 'links') ? fehler(n, 403, 'forbidden') : undefined })
	await assert.rejects(t.sock.communityLinkGroup(GRUPPE_A, COMMUNITY), (e) => e.data === 403 || e.output?.statusCode === 403)
	await t.stop()
})

// ── Kanäle ──────────────────────────────────────────────────────────────────
const kanalAntwort = (n) => {
	const m = getBinaryNodeChild(n, 'messages')
	if (m && n.attrs.xmlns === 'newsletter') return ergebnis(n, [{ tag: 'messages', attrs: { jid: KANAL }, content: [{ tag: 'message', attrs: { id: 'N41', server_id: '41', t: '1', type: 'text' }, content: [{ tag: 'views_count', attrs: { count: '7' } }, { tag: 'plaintext', attrs: {}, content: proto.Message.encode({ conversation: 'Beitrag' }).finish() }] }] }])
	return undefined
}
test('Kanal: Zurückblättern mit before, ohne Angabe kein festes after=100 mehr, alte Aufrufform geht weiter', async () => {
	const t = await start({ antworte: kanalAntwort })
	const r = await t.sock.newsletterFetchMessages('jid', KANAL, 10, { before: 42 })
	assert.deepEqual(r.map((x) => [x.server_id, x.views, x.message?.message?.conversation]), [['41', 7, 'Beitrag']])
	const attrs = () => getBinaryNodeChild(anfragen(t, 'messages').at(-1), 'messages').attrs
	assert.deepEqual(attrs(), { type: 'jid', jid: KANAL, count: '10', before: '42' })
	await t.sock.newsletterFetchMessages('jid', KANAL, 5)
	assert.deepEqual(attrs(), { type: 'jid', jid: KANAL, count: '5' })
	await t.sock.newsletterFetchMessages('jid', KANAL, 5, 30)
	assert.equal(attrs().after, '30')
	await t.sock.newsletterFetchMessages('jid', KANAL, 5, undefined, { before: 30 })
	assert.equal(attrs().before, '30')
	await t.stop()
})

// Antworten wie in V5 tests/wa_kanal_umzug.test.mjs (Vorfall 05.11.) — gegen das echte WhatsApp ungeprüft
const kanalDaten = (d, weiteres = {}) => mex({ data: { xwa2_newsletter: d }, ...weiteres })
const AKTIV_OHNE_THREAD = { id: KANAL, state: { type: 'ACTIVE' }, thread_metadata: null, viewer_metadata: { role: 'OWNER' } }
const VOLL = { id: KANAL, state: { type: 'ACTIVE' }, viewer_metadata: { role: 'OWNER' }, thread_metadata: { creation_time: '1700000000', name: { text: 'Kanal', update_time: '1700000001' }, description: { text: 'Text', update_time: '1700000002' }, invite: 'INV', subscribers_count: '12', verification: 'UNVERIFIED' } }
const mexServer = (antwort) => (n) => (n.attrs.xmlns === 'w:mex' ? ergebnis(n, antwort()) : undefined)
// V5 lib/waKanal.js liest Fehler über diese Muster (Stand 16.12.); kopiert nur für den Vergleich
const V5_WEG = /not.?found|item-not-found|\b404\b|does ?n[o']t exist|no such|deleted|\bgone\b/i
const V5_NULL_ABSTURZ = /cannot read propert.*\b(?:null|undefined)\b/i

test('Kanal compat (Vorgabe): newsletterMetadata wirft bei kaputten Antworten wie 2.6.0 den TypeError, nie „not found“', async () => {
	const faelle = [
		['thread_metadata null', () => kanalDaten(AKTIV_OHNE_THREAD), "Cannot read properties of null (reading 'creation_time')"],
		['Kanal null', () => kanalDaten(null), "Cannot read properties of null (reading 'id')"],
		['keine Kanaldaten', () => mex({ data: {} }), "Cannot read properties of undefined (reading 'id')"],
		['Persisted query not found', () => mex({ data: null, errors: [{ message: 'Persisted query not found' }] }), "Cannot read properties of null (reading 'xwa2_newsletter')"]
	]
	for (const [name, antwort, meldung] of faelle) {
		const t = await start({ antworte: mexServer(antwort) })
		await assert.rejects(t.sock.newsletterMetadata('jid', KANAL), (e) => {
			assert.ok(e instanceof TypeError, name)
			assert.equal(e.message, meldung, name)
			assert.ok(V5_NULL_ABSTURZ.test(e.message) && !V5_WEG.test(e.message), `${name}: V5 nimmt den eigenen Rückweg`)
			return true
		})
		await t.stop()
	}
	// Teilantwort: vollständige Daten UND errors → wie 2.6.0 die Daten
	const t = await start({ antworte: mexServer(() => kanalDaten(VOLL, { errors: [{ message: 'ein Feld' }] })) })
	const m = await t.sock.newsletterMetadata('jid', KANAL)
	assert.deepEqual([m.id, m.state, m.name, m.subscribers, m.viewer_metadata.role, m.incomplete], [KANAL, 'ACTIVE', 'Kanal', 12, 'OWNER', undefined])
	await t.stop()
})

test('Kanal strict: 404 nur bei ausdrücklich null ohne errors; Teil-Metadaten mit incomplete; GraphQL-Fehler ohne Servertext in der Meldung', async () => {
	let antwort = () => kanalDaten(null)
	const t = await start({ antworte: mexServer(() => antwort()), config: { newsletterErrors: 'strict' } })
	await assert.rejects(t.sock.newsletterMetadata('jid', KANAL), (e) => e.output.statusCode === 404 && e.message === 'Newsletter not found' && e.data.reason === 'newsletter-null')
	antwort = () => kanalDaten(AKTIV_OHNE_THREAD)
	const teil = await t.sock.newsletterMetadata('jid', KANAL)
	assert.deepEqual([teil.id, teil.state, teil.viewer_metadata.role, teil.incomplete, teil.name, teil.picture], [KANAL, 'ACTIVE', 'OWNER', true, undefined, undefined])
	for (const [errors, status] of [[[{ message: 'Persisted query not found' }], 400], [[{ message: 'Newsletter not found', extensions: { error_code: 404 } }], 404], [[{ message: 'deleted' }, { message: 'gone' }], 400]]) {
		antwort = () => mex({ data: null, errors })
		await assert.rejects(t.sock.newsletterMetadata('jid', KANAL), (e) => {
			assert.equal(e.message, 'Newsletter GraphQL request returned errors')
			assert.ok(!V5_WEG.test(e.message), 'Meldung sagt nichts über den Kanal')
			assert.deepEqual(e.data.errors, errors, 'ganze Liste in data.errors')
			assert.equal(e.output.statusCode, status)
			return true
		})
	}
	antwort = () => kanalDaten(null, { errors: [{ message: 'Rate limit' }] })
	await assert.rejects(t.sock.newsletterMetadata('jid', KANAL), (e) => e.output.statusCode === 400 && !V5_WEG.test(e.message))
	for (const kaputt of [() => mex({ data: {} }), () => mex({ data: null }), () => [], () => [{ tag: 'result', attrs: {}, content: Buffer.from('kein json') }]]) {
		antwort = kaputt
		await assert.rejects(t.sock.newsletterMetadata('jid', KANAL), (e) => e.output.statusCode === 502 && !V5_WEG.test(e.message))
	}
	await t.stop()
	// je Aufruf: { strict: true } bei Vorgabe compat
	const c = await start({ antworte: mexServer(() => kanalDaten(null)) })
	await assert.rejects(c.sock.newsletterMetadata('jid', KANAL), (e) => e instanceof TypeError)
	await assert.rejects(c.sock.newsletterMetadata('jid', KANAL, undefined, { strict: true }), (e) => e.output.statusCode === 404)
	await c.stop()
})

test('Kanal: fehlt der messages-Knoten, klarer Fehler (2.6.0: TypeError) statt einer leeren Liste', async () => {
	const t = await start({ antworte: (n) => (getBinaryNodeChild(n, 'messages') && n.attrs.xmlns === 'newsletter' ? ergebnis(n, []) : undefined) })
	await assert.rejects(t.sock.newsletterFetchMessages('jid', KANAL, 5), (e) => e.output.statusCode === 502)
	await t.stop()
})

test('Kanal-Änderungen: compat (Vorgabe) wirft wie 2.6.0 nicht und protokolliert; strict wirft mit data.errors; newsletterWMexMutation wirft immer', async () => {
	const ablehnung = () => mex({ errors: [{ message: 'Not allowed', extensions: { error_code: 403 } }] })
	const c = await start({ antworte: mexServer(ablehnung) })
	await c.sock.newsletterFollow(KANAL)
	await c.sock.newsletterDelete(KANAL)
	assert.ok(c.warnungen.some((w) => /newsletter change refused/.test(String(w))), 'Ablehnung im Protokoll')
	await assert.rejects(c.sock.newsletterWMexMutation(KANAL, lib.QueryIds.FOLLOW), (e) => e.output.statusCode === 403 && e.data.errors[0].message === 'Not allowed')
	await c.stop()
	let ablehnen = true
	const t = await start({ antworte: mexServer(() => (ablehnen ? ablehnung() : mex({ data: { xwa2_newsletter_join_v2: { id: KANAL } } }))), config: { newsletterErrors: 'strict' } })
	await assert.rejects(t.sock.newsletterFollow(KANAL), (e) => e.output.statusCode === 403 && e.data.errors[0].message === 'Not allowed' && !V5_WEG.test(e.message))
	await assert.rejects(t.sock.newsletterDelete(KANAL), (e) => !V5_WEG.test(e.message))
	ablehnen = false
	await t.sock.newsletterFollow(KANAL)
	const vorher = t.server.nodes.length
	await assert.rejects(t.sock.newsletterAction(KANAL, 'gibtsnicht'), (e) => e.output.statusCode === 400)
	assert.equal(t.server.nodes.length, vorher, 'nichts gesendet')
	await t.stop()
})

test('Kanal: Beiträge als gesehen melden (receipt type=view mit Server-IDs), nur ganze Zahlen, jede einmal; Eingaben werden geprüft', async () => {
	const t = await start()
	const gemeldet = await t.sock.newsletterMarkViewed(KANAL, [41, '42', ' 41 ', 'x', -3, 1.5, null])
	assert.deepEqual(gemeldet, ['41', '42'])
	const r = await warte(() => t.server.nodes.find((n) => n.tag === 'receipt'), 'receipt')
	assert.deepEqual([r.attrs.to, r.attrs.type, typeof r.attrs.id], [KANAL, 'view', 'string'])
	assert.deepEqual(getBinaryNodeChildren(getBinaryNodeChild(r, 'list'), 'item').map((i) => i.attrs.server_id), ['41', '42'])
	assert.deepEqual(await t.sock.newsletterMarkViewed(KANAL, 7), ['7'])
	await assert.rejects(t.sock.newsletterMarkViewed(KANAL, []), (e) => e.output.statusCode === 400)
	await assert.rejects(t.sock.newsletterMarkViewed(KANAL, ['abc']), (e) => e.output.statusCode === 400)
	await assert.rejects(t.sock.newsletterMarkViewed(GRUPPE_A, [1]), (e) => e.output.statusCode === 400)
	await t.stop()
})

// ── Gruppen ─────────────────────────────────────────────────────────────────
test('Gruppe: 403 beim Hinzufügen liefert den Einladungscode als addRequest, gesendet wird nichts von selbst', async () => {
	const t = await start({ antworte: (n) => getBinaryNodeChild(n, 'add') ? ergebnis(n, [{ tag: 'add', attrs: {}, content: [
		{ tag: 'participant', attrs: { jid: `${PEER.pn}@${S}`, error: '403' }, content: [{ tag: 'add_request', attrs: { code: 'EINLADUNG1', expiration: '1999999999' } }] },
		{ tag: 'participant', attrs: { jid: `15550100002@${S}`, error: '403' } },
		{ tag: 'participant', attrs: { jid: `15550100003@${S}` } }] }]) : undefined })
	const r = await t.sock.groupParticipantsUpdate(GRUPPE_A, [`${PEER.pn}@${S}`, `15550100002@${S}`, `15550100003@${S}`], 'add')
	assert.deepEqual(r.map((x) => [x.status, x.addRequest]), [['403', { code: 'EINLADUNG1', expiration: 1999999999 }], ['403', undefined], ['200', undefined]])
	await sleep(30)
	assert.equal(t.server.nodes.some((n) => n.tag === 'message'), false, 'keine Einladung von selbst')
	await t.stop()
})

// ── Vorprüfung interaktiver Nachrichten ─────────────────────────────────────
const knopf = (id, text = 'Ja') => ({ name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: text, id }) })
test('Vorprüfung: gültige Knöpfe, Listen, Carousels ohne Fehler; Formfehler werden erkannt', () => {
	const c = lib.checkInteractiveContent
	assert.deepEqual(c({ text: 'x' }), { kind: undefined, errors: [], warnings: [] })
	assert.deepEqual(c({ text: 'Wähle', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }] }).errors, [])
	assert.deepEqual(c({ text: 'Wähle', interactiveButtons: [knopf('a'), knopf('b', 'Nein')] }).errors, [])
	assert.deepEqual(c({ text: 'Menü', buttonText: 'Öffnen', sections: [{ title: 'A', rows: [{ title: 'Eins', rowId: '1' }] }] }).errors, [])
	assert.deepEqual(c({ text: 'K', cards: [{ image: { url: '/x.jpg' }, body: 'b', buttons: [knopf('1')] }, { video: { url: '/y.mp4' }, body: 'c', buttons: [knopf('2')] }] }).errors, [])
	assert.ok(c({ text: 'x', buttons: [] }).errors.length)
	assert.ok(c({ text: 'x', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }, { buttonId: 'a', buttonText: { displayText: 'B' } }] }).errors.some((e) => /doppelt/.test(e)))
	assert.ok(c({ text: 'x', interactiveButtons: [{ name: 'quick_reply', buttonParamsJson: '{kaputt' }] }).errors.some((e) => /JSON/.test(e)))
	assert.ok(c({ text: 'x', buttonText: 'b', sections: [{ title: 'A', rows: [] }] }).errors.some((e) => /ohne Zeilen/.test(e)))
	assert.ok(c({ text: 'x', cards: [{ body: 'ohne Bild', buttons: [] }] }).errors.some((e) => /Bild oder Video/.test(e)))
})

test('Vorprüfung: Grenzen beim verknüpften Gerät nur Warnung, bei business Fehler (3 Knöpfe, 10 Zeilen, 2–10 Karten, keine Gruppen)', () => {
	const c = lib.checkInteractiveContent
	const vier = { text: 'x', interactiveButtons: [knopf('1'), knopf('2'), knopf('3'), knopf('4')] }
	assert.deepEqual([c(vier).errors.length, c(vier).warnings.length], [0, 0])
	assert.ok(c(vier, { target: 'business' }).errors.some((e) => /höchstens 3/.test(e)))
	const elf = { text: 'x', interactiveButtons: Array.from({ length: 11 }, (_, i) => knopf(String(i))) }
	assert.ok(c(elf).warnings.some((w) => /höchstens 10/.test(w)))
	assert.equal(c(elf).errors.length, 0)
	const zeilen = { text: 'x', buttonText: 'b', sections: [{ title: 'A', rows: Array.from({ length: 11 }, (_, i) => ({ title: 'r', rowId: String(i) })) }] }
	assert.ok(c(zeilen).warnings.some((w) => /11 Zeilen/.test(w)))
	assert.ok(c(zeilen, { target: 'business' }).errors.some((w) => /11 Zeilen/.test(w)))
	const eineKarte = { text: 'x', cards: [{ image: { url: '/a' }, body: 'b', buttons: [knopf('1')] }] }
	assert.ok(c(eineKarte, { target: 'business' }).errors.some((e) => /mindestens 2/.test(e)))
	assert.ok(c({ text: 'x', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }] }, { target: 'business', isGroup: true }).errors.some((e) => /Gruppen/.test(e)))
})

test('Antworten aus vier Formaten werden eine Form { kind, id, text }', () => {
	const r = lib.getInteractiveResponse
	assert.deepEqual(r({ buttonsResponseMessage: { selectedButtonId: 'a', selectedDisplayText: 'A' } }), { kind: 'button', id: 'a', text: 'A' })
	assert.deepEqual(r({ listResponseMessage: { title: 'Eins', singleSelectReply: { selectedRowId: '1' } } }), { kind: 'list', id: '1', text: 'Eins' })
	assert.deepEqual(r({ templateButtonReplyMessage: { selectedId: 't', selectedDisplayText: 'T' } }), { kind: 'template', id: 't', text: 'T' })
	assert.deepEqual(r({ ephemeralMessage: { message: { interactiveResponseMessage: { body: { text: 'Ja' }, nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: '{"id":"ja"}' } } } } }), { kind: 'native', id: 'ja', text: 'Ja', name: 'quick_reply' })
	assert.equal(r({ interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{kaputt' } } }).id, undefined)
	assert.equal(r({ conversation: 'x' }), undefined)
})

// ── Versand aller Nachrichtenarten an eine mitlesende Gegenstelle ──────────
const ZIEL = `${PEER.pn}@${S}`
const versand = async (extra) => {
	const stellen = stellenVon()
	const srv = versandServer({ geraete: { [PEER.pn]: [0], [ICH.pn]: [0] }, stellen, extra })
	const t = await start({ antworte: srv.antworte })
	const empfangen = async (id) => {
		const n = await warte(() => t.server.nodes.find((x) => x.tag === 'message' && x.attrs.id === id), `Nachricht ${id}`)
		const an = getBinaryNodeChildren(getBinaryNodeChild(n, 'participants'), 'to').find((x) => x.attrs.jid === ZIEL)
		return stellen(ZIEL).lies(`${ICH.pn}:${ICH.geraet}@${S}`, an)
	}
	return { t, empfangen }
}

test('Versand an die Gegenstelle: Text, Zitat, Reaktion, Bearbeiten, Weiterleiten, Standort, Kontakt, Umfrage', async () => {
	const { t, empfangen } = await versand()
	const erst = await t.sock.sendMessage(ZIEL, { text: 'Hallo' })
	assert.equal((await empfangen(erst.key.id)).extendedTextMessage?.text ?? (await empfangen(erst.key.id)).conversation, 'Hallo')

	const zitat = await t.sock.sendMessage(ZIEL, { text: 'Antwort' }, { quoted: erst })
	const z = (await empfangen(zitat.key.id)).extendedTextMessage
	assert.equal(z.text, 'Antwort')
	assert.equal(z.contextInfo.stanzaId, erst.key.id)
	assert.ok(z.contextInfo.quotedMessage)

	const reaktion = await t.sock.sendMessage(ZIEL, { react: { text: '👍', key: erst.key } })
	const r = (await empfangen(reaktion.key.id)).reactionMessage
	assert.deepEqual([r.text, r.key.id], ['👍', erst.key.id])

	const neu = await t.sock.sendMessage(ZIEL, { text: 'Hallo!', edit: erst.key })
	const e = await empfangen(neu.key.id)
	const p = e.protocolMessage || e.editedMessage?.message?.protocolMessage
	assert.equal(p.type, proto.Message.ProtocolMessage.Type.MESSAGE_EDIT)
	assert.equal(p.key.id, erst.key.id)
	assert.equal(p.editedMessage.conversation ?? p.editedMessage.extendedTextMessage?.text, 'Hallo!')

	const eigen = await t.sock.sendMessage(ZIEL, { forward: erst })
	assert.notEqual((await empfangen(eigen.key.id)).extendedTextMessage?.contextInfo?.isForwarded, true, 'eigene Nachricht ohne force: nicht gekennzeichnet')
	const fremd = { key: { remoteJid: ZIEL, fromMe: false, id: 'FREMD1' }, message: { extendedTextMessage: { text: 'von dir', contextInfo: { forwardingScore: 2, isForwarded: true } } } }
	const w = (await empfangen((await t.sock.sendMessage(ZIEL, { forward: fremd })).key.id)).extendedTextMessage
	assert.deepEqual([w.text, w.contextInfo.isForwarded, w.contextInfo.forwardingScore], ['von dir', true, 3])
	const erzwungen = (await empfangen((await t.sock.sendMessage(ZIEL, { forward: erst, force: true })).key.id)).extendedTextMessage
	assert.deepEqual([erzwungen.contextInfo.isForwarded, erzwungen.contextInfo.forwardingScore], [true, 1])
	// ausdrücklich force: false (so ruft V5 auf): wie bis 2.6.0 kein Zuschlag, vorhandene Kennzeichnung bleibt
	const alt = (await empfangen((await t.sock.sendMessage(ZIEL, { forward: fremd, force: false })).key.id)).extendedTextMessage
	assert.deepEqual([alt.contextInfo.isForwarded, alt.contextInfo.forwardingScore], [true, 2])
	const ohneMarke = { key: { remoteJid: ZIEL, fromMe: false, id: 'FREMD2' }, message: { conversation: 'schlicht' } }
	const alt2 = await empfangen((await t.sock.sendMessage(ZIEL, { forward: ohneMarke, force: false })).key.id)
	assert.notEqual((alt2.extendedTextMessage?.contextInfo ?? {}).isForwarded, true, 'V5-Aufruf mit false: fremde Nachricht wie bisher ohne Kennzeichnung')

	const ort = await t.sock.sendMessage(ZIEL, { location: { degreesLatitude: 52.52, degreesLongitude: 13.405, name: 'Test' } })
	const o = (await empfangen(ort.key.id)).locationMessage
	assert.deepEqual([o.degreesLatitude, o.degreesLongitude, o.name], [52.52, 13.405, 'Test'])

	const vcard = 'BEGIN:VCARD\nVERSION:3.0\nFN:Test Person\nTEL;type=CELL;waid=15550100002:+1 555 010 0002\nEND:VCARD'
	const kontakt = await t.sock.sendMessage(ZIEL, { contacts: { displayName: 'Test Person', contacts: [{ vcard }] } })
	const k = await empfangen(kontakt.key.id)
	assert.equal((k.contactMessage || k.contactsArrayMessage.contacts[0]).vcard, vcard)

	const umfrage = await t.sock.sendMessage(ZIEL, { poll: { name: 'Pizza?', values: ['Ja', 'Nein'], selectableCount: 1 } })
	const u = await empfangen(umfrage.key.id)
	const pc = u.pollCreationMessage || u.pollCreationMessageV2 || u.pollCreationMessageV3
	assert.equal(pc.name, 'Pizza?')
	assert.deepEqual(pc.options.map((x) => x.optionName), ['Ja', 'Nein'])
	assert.equal(u.messageContextInfo.messageSecret.length, 32, 'Geheimnis für verschlüsselte Stimmen')
	await t.stop()
})

test('Umfrage: verschlüsselte Stimme der Gegenstelle wird entschlüsselt und gezählt', async () => {
	const { t, empfangen } = await versand()
	const umfrage = await t.sock.sendMessage(ZIEL, { poll: { name: 'Farbe?', values: ['Rot', 'Blau'], selectableCount: 1 } })
	const u = await empfangen(umfrage.key.id)
	const secret = Buffer.from(u.messageContextInfo.messageSecret)
	// Stimme so verschlüsseln, wie ein Telefon es täte (Gegenrichtung von decryptPollVote)
	const crypto = require('node:crypto')
	const voter = ZIEL
	const sign = Buffer.concat([Buffer.from(umfrage.key.id), Buffer.from(lib.jidNormalizedUser(t.sock.user.id)), Buffer.from(voter), Buffer.from('Poll Vote'), Buffer.from([1])])
	const key0 = lib.hmacSign(secret, Buffer.alloc(32))
	const encKey = lib.hmacSign(sign, key0)
	const iv = crypto.randomBytes(12)
	const vote = proto.Message.PollVoteMessage.encode({ selectedOptions: [crypto.createHash('sha256').update('Blau').digest()] }).finish()
	const encPayload = lib.aesEncryptGCM(vote, encKey, iv, Buffer.from(`${umfrage.key.id}\u0000${voter}`))
	const entschluesselt = lib.decryptPollVote({ encPayload, encIv: iv }, { pollCreatorJid: lib.jidNormalizedUser(t.sock.user.id), pollMsgId: umfrage.key.id, pollEncKey: secret, voterJid: voter })
	assert.equal(Buffer.from(entschluesselt.selectedOptions[0]).equals(crypto.createHash('sha256').update('Blau').digest()), true)
	const stimmen = lib.getAggregateVotesInPollMessage({ message: { pollCreationMessageV3: { options: [{ optionName: 'Rot' }, { optionName: 'Blau' }] } }, pollUpdates: [{ pollUpdateMessageKey: { id: 'S1' }, vote: entschluesselt, senderTimestampMs: 1 }] }, t.sock.user.id)
	assert.deepEqual(stimmen.map((s) => [s.name, s.voters.length]), [['Rot', 0], ['Blau', 1]])
	await t.stop()
})

test('Versand: Knöpfe, Liste und interaktive Knöpfe kommen bei der Gegenstelle an; strict hält Formfehler vor dem Senden auf', async () => {
	const { t, empfangen } = await versand()
	const tief = (m) => m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message || m.documentWithCaptionMessage?.message || m
	const k = await t.sock.sendMessage(ZIEL, { text: 'Wähle', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }, { buttonId: 'b', buttonText: { displayText: 'B' } }] })
	const km = tief(await empfangen(k.key.id))
	const knoepfe = km.buttonsMessage?.buttons?.map((b) => b.buttonId) || km.interactiveMessage?.nativeFlowMessage?.buttons?.map((b) => JSON.parse(b.buttonParamsJson).id)
	assert.deepEqual(knoepfe, ['a', 'b'])
	const l = await t.sock.sendMessage(ZIEL, { text: 'Menü', buttonText: 'Öffnen', sections: [{ title: 'A', rows: [{ title: 'Eins', rowId: '1' }] }] })
	const lm = tief(await empfangen(l.key.id))
	const zeilen = lm.listMessage?.sections?.[0]?.rows?.map((r) => r.rowId) || JSON.parse(lm.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson).sections[0].rows.map((r) => r.id)
	assert.deepEqual(zeilen, ['1'])
	const i = await t.sock.sendMessage(ZIEL, { text: 'Native', interactiveButtons: [knopf('ja')] })
	const im = tief(await empfangen(i.key.id))
	assert.equal(JSON.parse(im.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson).id, 'ja')

	const vorher = t.server.nodes.filter((n) => n.tag === 'message').length
	await assert.rejects(t.sock.sendMessage(ZIEL, { text: 'x', buttons: [] }, { validateInteractive: 'strict' }), (e) => e.output.statusCode === 400 && e.data.kind === 'buttons')
	await sleep(30)
	assert.equal(t.server.nodes.filter((n) => n.tag === 'message').length, vorher, 'nichts gesendet')
	assert.ok(t.warnungen.some((w) => /interactive message pre-check/.test(String(w))), 'Warnung im Protokoll')
	await t.stop()
})

test('Anruflink: Token vom Server wird zum Link; fehlt er, klarer Fehler statt „…/undefined“', async () => {
	let token = 'TOKEN123'
	const t = await start({ antworte: (n) => n.tag === 'call' ? { tag: 'call', attrs: { id: n.attrs.id, from: '@call', type: 'result' }, content: [{ tag: 'link_create', attrs: token ? { token } : {} }] } : undefined })
	const link = await t.sock.createCallLink('video')
	assert.ok(link.endsWith('/TOKEN123'))
	assert.ok(/^https:\/\/call\.whatsapp\.com\/video\//.test(link))
	token = undefined
	await assert.rejects(t.sock.createCallLink('audio'), (e) => e.output.statusCode === 502)
	await assert.rejects(t.sock.createCallLink('fax'))
	await t.stop()
})

test('Beschränkung neuer Chats (reachout timelock): Meldung kommt als connection.update an, Aufheben ebenso', async () => {
	const t = await start()
	const melde = (data) => t.server.sende({ tag: 'notification', attrs: { id: 'M' + Math.random(), from: S, type: 'mex', t: '1' }, content: [{ tag: 'update', attrs: { op_name: 'NotificationUserReachoutTimelockUpdate' }, content: Buffer.from(JSON.stringify({ data: { xwa2_notify_account_reachout_timelock: data } })) }] })
	melde({ is_active: true, time_enforcement_ends: '1999999999', enforcement_type: 'DEFAULT' })
	const an = await warte(() => t.updates.find((u) => u.reachoutTimeLock?.isActive), 'Beschränkung an')
	assert.equal(an.reachoutTimeLock.timeEnforcementEnds.getTime(), 1999999999000)
	melde({ is_active: false })
	await warte(() => t.updates.find((u) => u.reachoutTimeLock && u.reachoutTimeLock.isActive === false), 'Beschränkung aus')
	await t.stop()
})
