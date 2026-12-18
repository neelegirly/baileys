'use strict'
/**
 * Künstliche Sitzung für Speicher-Tests (2.8.0): echte Signal-Sitzungen und Gruppenschlüssel gegen erfundene Gegenstellen, dazu
 * App-State-Schlüssel, LID-Zuordnung in beide Richtungen, Geräteliste und tctoken. Alle Nummern erfunden (555-01xx), keine echten Schlüssel.
 * Werte und Schlüssel werden nie ausgegeben; Vergleiche nur als ja/nein.
 */
const fs = require('node:fs')
const path = require('node:path')
const { lib, proto, gegenstelle } = require('./wa-attrappe.cjs')
const { makeLibSignalRepository } = require('../../lib/Signal/libsignal')

const S = 's.whatsapp.net'
const ICH = { pn: '15550100009', lid: '95300000000009' }
const PEER = { pn: '15550100001', lid: '95300000000001' }
const GRUPPE = '120363000000000001@g.us'

/** füllt einen Speicher (state aus useMultiFileAuthState oder useSqliteAuthState) mit einer künstlichen, verknüpften Sitzung */
const fuelle = async (state) => {
	Object.assign(state.creds, {
		me: { id: `${ICH.pn}:3@${S}`, lid: `${ICH.lid}:3@lid`, name: 'Bot' },
		registered: true,
		account: { details: Buffer.alloc(4, 1), accountSignatureKey: Buffer.alloc(32, 2), accountSignature: Buffer.alloc(64, 3), deviceSignature: Buffer.alloc(64, 4) },
		platform: 'android'
	})
	const repo = makeLibSignalRepository({ creds: state.creds, keys: state.keys })
	// 1:1 (Nummer und LID) mit echter Signal-Sitzung
	for (const jid of [`${PEER.pn}@${S}`, `${PEER.lid}@lid`, `${PEER.lid}:2@lid`]) {
		const peer = gegenstelle()
		await lib.parseAndInjectE2ESessions({ tag: 'iq', attrs: {}, content: [{ tag: 'list', attrs: {}, content: [await peer.bundle(jid)] }] }, repo)
		await repo.encryptMessage({ jid, data: Buffer.from('hallo') })
	}
	// Gruppe: eigener Sender-Key + Gedächtnis, wer ihn hat
	await repo.encryptGroupMessage({ group: GRUPPE, meId: `${ICH.pn}:3@${S}`, data: Buffer.from('gruppe') })
	await state.keys.set({ 'sender-key-memory': { [GRUPPE]: { [`${PEER.pn}:0@${S}`]: true, [`${PEER.lid}:2@lid`]: true } } })
	// Vorabschlüssel
	const { preKeys } = await lib.getNextPreKeys({ creds: state.creds, keys: state.keys }, 3)
	void preKeys
	// App-State (Kennung mit '/' und '+', wird im Ordner zu '__')
	const keyId = Buffer.from([0xfb, 0xff, 0xfe, 0x01, 0x02, 0x03]).toString('base64')
	await state.keys.set({
		'app-state-sync-key': { [keyId]: proto.Message.AppStateSyncKeyData.fromObject({ keyData: Buffer.alloc(32, 9), fingerprint: { rawId: 7, currentIndex: 1, deviceIndexes: [0, 3] }, timestamp: 1700000000 }) },
		'app-state-sync-version': { regular_high: { version: 12, hash: Buffer.alloc(128, 5), indexValueMap: { 'aGFsbG8=': { valueMac: Buffer.alloc(32, 6) } } } },
		'lid-mapping': { [`${PEER.lid}@lid`]: { lid: `${PEER.lid}@lid`, pn: `${PEER.pn}@${S}`, updatedAt: 1700000000000 }, [`${ICH.lid}@lid`]: { lid: `${ICH.lid}@lid`, pn: `${ICH.pn}@${S}`, updatedAt: 1700000000001 } },
		'pn-mapping': { [`${PEER.pn}@${S}`]: { lid: `${PEER.lid}@lid`, pn: `${PEER.pn}@${S}`, updatedAt: 1700000000000 }, [`${ICH.pn}@${S}`]: { lid: `${ICH.lid}@lid`, pn: `${ICH.pn}@${S}`, updatedAt: 1700000000001 } },
		'device-list': { [PEER.pn]: ['0', '2'], [ICH.pn]: ['3'] },
		tctoken: { [`${PEER.pn}@${S}`]: { token: Buffer.alloc(16, 8), timestamp: '1700000000' } }
	})
	return { keyId }
}

/** alle Dateien eines Ordners als Name → Bytes */
const abbild = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f))]))

module.exports = { fuelle, abbild, ICH, PEER, GRUPPE, S }