'use strict'
/**
 * Hilfen für die Phone-OS-Tests (2.7.0): Versand-Server mit Geräteliste und Schlüsseln, künstliche Gegenstellen, lokaler HTTPS-Medienserver
 * mit selbst erzeugtem Zertifikat (nur 127.0.0.1, wird nach dem Test gelöscht). Keine echten Nummern, Schlüssel oder Verbindungen nach außen.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const https = require('node:https')
const { execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { ergebnis, fehler, gegenstelle, getBinaryNodeChild, getBinaryNodeChildren } = require('./wa-attrappe.cjs')

const S = 's.whatsapp.net'
const PEER = { pn: '15550100001', lid: '95300000000001' }

/** Server mit Geräteliste und Schlüsseln; `extra(node, v)` beantwortet weitere Anfragen */
const versandServer = ({ geraete = { [PEER.pn]: [0], '15550100009': [0] }, stellen, extra } = {}) => {
	const antworte = (node, v) => {
		const e = extra?.(node, v)
		if (e !== undefined) return e
		const usync = getBinaryNodeChild(node, 'usync')
		if (usync) {
			const users = getBinaryNodeChildren(getBinaryNodeChild(usync, 'list'), 'user').map(({ attrs }) => ({
				tag: 'user', attrs: { jid: attrs.jid }, content: [{ tag: 'devices', attrs: {}, content: [{ tag: 'device-list', attrs: {}, content: (geraete[attrs.jid.split('@')[0]] || [0]).map((id) => ({ tag: 'device', attrs: { id: String(id), ...(id ? { 'key-index': '1' } : {}) } })) }] }]
			}))
			return ergebnis(node, [{ tag: 'usync', attrs: {}, content: [{ tag: 'result', attrs: {} }, { tag: 'list', attrs: {}, content: users }] }])
		}
		const key = node.attrs.xmlns === 'encrypt' && getBinaryNodeChild(node, 'key')
		if (key) {
			const jids = getBinaryNodeChildren(key, 'user').map((u) => u.attrs.jid)
			Promise.all(jids.map((jid) => stellen(jid).bundle(jid))).then((users) => v.sende(ergebnis(node, [{ tag: 'list', attrs: {}, content: users }])))
			return null
		}
		return undefined
	}
	return { antworte }
}
const stellenVon = () => { const m = new Map(); return (jid) => { if (!m.has(jid)) m.set(jid, gegenstelle()); return m.get(jid) } }

/** Lokaler HTTPS-Server; `behandle(req, body, res)` antwortet. Zertifikat per openssl in einem eigenen Temp-Ordner */
const medienServer = async (behandle) => {
	const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-os-tls-'))
	const key = path.join(ordner, 'k.pem'), cert = path.join(ordner, 'c.pem')
	execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-subj', '/CN=localhost',
		'-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-days', '1', '-keyout', key, '-out', cert], { stdio: 'ignore' })
	const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }
	fs.rmSync(ordner, { recursive: true, force: true })
	const anfragen = []
	const server = https.createServer(tls, (req, res) => {
		const teile = []
		req.on('data', (c) => teile.push(c))
		req.on('end', () => { const body = Buffer.concat(teile); anfragen.push({ method: req.method, url: req.url, body }); behandle(req, body, res) })
	})
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	const agent = new https.Agent({ ca: tls.cert })
	return { host: `127.0.0.1:${server.address().port}`, agent, anfragen, stop: () => new Promise((r) => { agent.destroy(); server.closeAllConnections?.(); server.close(r) }) }
}

module.exports = { S, PEER, versandServer, stellenVon, medienServer, ergebnis, fehler }
