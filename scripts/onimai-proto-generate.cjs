#!/usr/bin/env node
'use strict'
/**
 * 🌸 Onimai ProtoGenerator — erzeugt WAProto/index.js und WAProto/index.d.ts aus WAProto/WAProto.proto
 *
 * Immer mit protobufjs-cli 1.1.3 (passend zu protobufjs ^7.6.6: Tiefengrenze, Bereichsprüfungen, __proto__-Schutz):
 *   pbjs -t static-module -w commonjs -o WAProto/index.js WAProto/WAProto.proto
 *   pbts -o WAProto/index.d.ts WAProto/index.js
 * und hängt danach den Onimai-Kompatibilitätsblock an (Aliase für Pfade, die WhatsApp im Schema verschoben hat).
 *
 * Aufruf (nicht im npm-Paket):
 *   node scripts/onimai-proto-generate.cjs [--cli-bin <ordner mit pbjs/pbts>]
 *       ohne --cli-bin: npx --yes -p protobufjs-cli@1.1.3 (lädt von registry.npmjs.org)
 *   node scripts/onimai-proto-generate.cjs kompat
 *       nur den Kompatibilitätsblock (erneut) anhängen — idempotent
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const WURZEL = path.join(__dirname, '..')
const PROTO = path.join(WURZEL, 'WAProto', 'WAProto.proto')
const JS = path.join(WURZEL, 'WAProto', 'index.js')
const DTS = path.join(WURZEL, 'WAProto', 'index.d.ts')
const CLI_VERSION = '1.1.3'
const MARKE = '// ---- Onimai-Kompatibilität (scripts/onimai-proto-generate.cjs) ----'

/**
 * Verschobene Pfade: [Elternpfad, Name, Zielpfad, seit]. Nur Aliase, deren Werte/Felder gleich geblieben sind
 * (geprüft in tests/waproto-schema.test.cjs). Nicht als Alias: Message.MediaKeyDomain (ersatzlos entfernt) und
 * InteractiveMessage.CarouselMessage.CarouselCardType (Werte haben eine neue Bedeutung).
 */
const ALIASE = [
	['Message.HistorySyncNotification', 'HistorySyncType', 'Message.HistorySyncType', 'enum'],
	['Message.PollCreationMessage', 'PollType', 'Message.PollType', 'enum'],
	['Message', 'BotFeedbackMessage', 'BotFeedbackMessage', 'class'],
]

const kompatJs = () => [
	'',
	MARKE,
	'// Pfade, die WhatsApp verschoben hat, bleiben unter dem alten Namen erreichbar (nicht aufzählbar).',
	'(function(proto) {',
	'    function pfad(p) { return p.split(".").reduce(function(o, k) { return o == null ? undefined : o[k]; }, proto); }',
	'    function alias(eltern, name, ziel) {',
	'        var e = pfad(eltern), z = pfad(ziel);',
	'        if (e && z !== undefined && !Object.prototype.hasOwnProperty.call(e, name))',
	'            Object.defineProperty(e, name, { value: z, enumerable: false, configurable: true, writable: true });',
	'    }',
	...ALIASE.map(([eltern, name, ziel]) => `    alias(${JSON.stringify(eltern)}, ${JSON.stringify(name)}, ${JSON.stringify(ziel)});`),
	'})($root.proto);',
	'',
].join('\n')

const kompatDts = () => {
	// verschachtelte Namensräume aufbauen: proto.<eltern> { export import <name> = proto.<ziel> }
	const zeilen = ['', MARKE, 'export namespace proto {']
	for (const [eltern, name, ziel] of ALIASE) {
		const teile = eltern.split('.')
		let einzug = '    '
		for (const t of teile) { zeilen.push(`${einzug}namespace ${t} {`); einzug += '    ' }
		zeilen.push(`${einzug}/** @deprecated Verschoben nach proto.${ziel} (gleiche Werte). */`)
		zeilen.push(`${einzug}export import ${name} = proto.${ziel};`)
		for (let i = teile.length; i > 0; i--) zeilen.push(`${'    '.repeat(i)}}`)
	}
	zeilen.push('}', '')
	return zeilen.join('\n')
}

const anhaengen = (datei, block) => {
	let text = fs.readFileSync(datei, 'utf8')
	const pos = text.indexOf(MARKE)
	if (pos !== -1) text = text.slice(0, pos).replace(/\n+$/, '\n')
	fs.writeFileSync(datei, text.replace(/\n*$/, '\n') + block)
}

const kompat = () => {
	anhaengen(JS, kompatJs())
	anhaengen(DTS, kompatDts())
	console.log(`[onimai-proto] Kompatibilitätsblock angehängt (${ALIASE.length} Aliase)`)
}

const lauf = (bin, args) => {
	const befehl = bin ? path.join(bin, args[0]) : 'npx'
	const argumente = bin ? args.slice(1) : ['--yes', '-p', `protobufjs-cli@${CLI_VERSION}`, ...args]
	execFileSync(befehl, argumente, { cwd: WURZEL, stdio: 'inherit' })
}

const erzeugen = (bin) => {
	if (bin) {
		const v = require(path.join(bin, '..', 'protobufjs-cli', 'package.json')).version
		if (v !== CLI_VERSION) throw new Error(`protobufjs-cli ${v} gefunden, erwartet ${CLI_VERSION}`)
	}
	const kopf = fs.readFileSync(PROTO, 'utf8').match(/^\/\/\/ WhatsApp Version: (\S+)/m)
	if (!kopf) throw new Error('WAProto.proto ohne Kopf „/// WhatsApp Version: …“')
	lauf(bin, ['pbjs', '-t', 'static-module', '-w', 'commonjs', '-o', JS, PROTO])
	lauf(bin, ['pbts', '-o', DTS, JS])
	kompat()
	console.log(`[onimai-proto] WAProto/index.js + index.d.ts aus WhatsApp Web ${kopf[1]} erzeugt`)
}

if (require.main === module) {
	const args = process.argv.slice(2)
	try {
		if (args[0] === 'kompat') kompat()
		else {
			const i = args.indexOf('--cli-bin')
			erzeugen(i !== -1 ? path.resolve(args[i + 1]) : undefined)
		}
	} catch (e) {
		console.error('[onimai-proto] Fehler:', e.message)
		process.exitCode = 1
	}
}

module.exports = { ALIASE, MARKE, kompatJs, kompatDts }
