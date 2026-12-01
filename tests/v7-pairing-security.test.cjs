'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { proto } = require('../WAProto')
const { processMessage, buildPairingQRData, getCompanionPlatformId } = require('../lib')

test('RC13 self-routing compatibility: PN/LID own-device messages without recipient remain fromMe', () => {
    const { decodeMessageNode } = require('../lib')
    const me = '491700000001@s.whatsapp.net', lid = '777@lid'
    const decode = attrs => decodeMessageNode({ tag: 'message', attrs: { id: 'TEST', t: '1700000000', ...attrs }, content: [] }, me, lid).fullMessage
    assert.equal(decode({ from: '491700000001:4@s.whatsapp.net' }).key.fromMe, true)
    assert.equal(decode({ from: '777:4@lid' }).key.fromMe, true)
    assert.equal(decode({ from: '491700000002:4@s.whatsapp.net' }).key.fromMe, false)
    assert.equal(decode({ from: '888:4@lid' }).key.fromMe, false)
    assert.equal(decode({ from: '120363000000000001@g.us', participant: '888:4@lid', participant_pn: me }).key.fromMe, false, 'alternate phone cannot turn a foreign LID sender into self')
})

test('v7 QR payload preserves every key byte and carries the correct companion client ID', () => {
    for (const [browser, expected] of [['Chrome', '1'], ['Edge', '2'], ['Firefox', '3'], ['IE', '4'], ['Opera', '5'], ['Safari', '6'], ['Custom', '9'], ['__proto__', '9']]) {
        const description = ['Linux', browser, '1.0']
        const parts = ['reference', 'a+/=', 'identity==', 'adv+/=']
        assert.equal(getCompanionPlatformId(description), expected)
        const qr = buildPairingQRData(...parts, description)
        assert.equal(qr, 'https://wa.me/settings/linked_devices#' + [...parts, expected].join(','))
    }
    assert.equal(getCompanionPlatformId(['Windows', 'Desktop', '1']), '8')
    assert.equal(getCompanionPlatformId(['Mac OS', 'Desktop', '1']), '7')
})

const type = proto.Message.ProtocolMessage.Type
const execute = async (protocolMessage, fromMe, wrapped = false) => {
    const events = [], writes = [], deleted = []
    const content = { protocolMessage }
    await processMessage({
        key: { remoteJid: '491700000002@s.whatsapp.net', fromMe, id: 'TEST' },
        message: wrapped ? { ephemeralMessage: { message: content } } : content,
        messageTimestamp: 1700000000
    }, {
        shouldProcessHistoryMsg: false,
        placeholderResendCache: { del: key => deleted.push(key) },
        ev: { emit: (...args) => events.push(args) },
        creds: { me: { id: '491700000001@s.whatsapp.net' } },
        keyStore: { transaction: fn => fn(), set: data => writes.push(data) },
        options: {}, getMessage: async () => undefined
    })
    return { events, writes, deleted }
}

const keyShare = { keys: [{ keyId: { keyId: Buffer.from('key-id') }, keyData: { keyData: Buffer.alloc(32, 7) } }] }
for (const [name, protocolMessage] of [
    ['history', { type: type.HISTORY_SYNC_NOTIFICATION, historySyncNotification: { syncType: 0 } }],
    ['app-state key', { type: type.APP_STATE_SYNC_KEY_SHARE, appStateSyncKeyShare: keyShare }],
    ['LID migration', { type: type.LID_MIGRATION_MAPPING_SYNC }],
    ['placeholder resend', { type: type.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE, peerDataOperationRequestResponseMessage: { stanzaId: 'original', peerDataOperationResult: [] } }]
]) {
    test('non-self ' + name + ' cannot mutate state or inject events (including wrapped messages)', async () => {
        for (const fromMe of [false, undefined]) {
            for (const wrapped of [false, true]) assert.deepEqual(await execute(protocolMessage, fromMe, wrapped), { events: [], writes: [], deleted: [] })
        }
    })
}

test('own-device key shares and placeholder responses still execute', async () => {
    const keys = await execute({ type: type.APP_STATE_SYNC_KEY_SHARE, appStateSyncKeyShare: keyShare }, true)
    assert.equal(keys.writes.length, 1)
    assert.equal(keys.events[0][0], 'creds.update')
    const resend = await execute({ type: type.PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE, peerDataOperationRequestResponseMessage: { stanzaId: 'original', peerDataOperationResult: [] } }, true)
    assert.deepEqual(resend.deleted, ['original'])
})

test('other users can still revoke, edit and change ephemeral settings', async () => {
    for (const kind of [type.REVOKE, type.MESSAGE_EDIT]) {
        const r = await execute({ type: kind, key: { id: 'target' }, editedMessage: { conversation: 'edited' } }, false)
        assert.equal(r.events[0][0], 'messages.update')
        assert.equal(r.events[0][1][0].key.id, 'target')
    }
    const r = await execute({ type: type.EPHEMERAL_SETTING, ephemeralExpiration: 86400 }, false)
    assert.equal(r.events[0][0], 'chats.update')
    assert.equal(r.events[0][1][0].ephemeralExpiration, 86400)
})

test('real socket emits the v7 QR and writes the same companion ID into pairing-code registration', async (t) => {
    const { WebSocketServer } = require('ws')
    const { once } = require('node:events')
    const { setTimeout: sleep } = require('node:timers/promises')
    const { makeWASocket, initAuthCreds, decodeBinaryNode, getBinaryNodeChild } = require('../lib')
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await once(server, 'listening')
    const frames = []
    server.on('connection', socket => socket.on('message', data => frames.push(Buffer.from(data))))
    const logger = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, child() { return this } }
    const creds = initAuthCreds()
    const sock = makeWASocket({
        auth: { creds, keys: { get: async () => ({}), set: async () => {} } },
        browser: ['Windows', 'Desktop', '10'], logger,
        waWebSocketUrl: `ws://127.0.0.1:${server.address().port}/ws/chat`,
        markOnlineOnConnect: false, connectTimeoutMs: 3000
    })
    t.after(async () => {
        sock.end(undefined)
        for (const client of server.clients) client.terminate()
        await new Promise(resolve => server.close(resolve))
    })
    const wait = async fn => {
        const deadline = Date.now() + 2000
        while (!fn()) { assert.ok(Date.now() < deadline, 'fixture timed out'); await sleep(5) }
    }
    await wait(() => sock.ws.isOpen && frames.length > 0)
    const updates = []
    sock.ev.on('connection.update', update => updates.push(update))
    const handler = sock.ws.listeners('CB:iq,type:set,pair-device')[0]
    await handler({ tag: 'iq', attrs: { id: 'PAIR' }, content: [{ tag: 'pair-device', attrs: {}, content: [{ tag: 'ref', attrs: {}, content: Buffer.from('new-reference') }] }] })
    assert.equal(updates.find(update => update.qr).qr, buildPairingQRData('new-reference', Buffer.from(creds.noiseKey.public).toString('base64'), Buffer.from(creds.signedIdentityKey.public).toString('base64'), creds.advSecretKey, ['Windows', 'Desktop', '10']))
    assert.equal(await sock.requestPairingCode('491700000001', 'ONIMAIII'), 'ONIMAIII', 'custom pairing API preserved')
    await wait(() => frames.length >= 3)
    const node = await decodeBinaryNode(frames.at(-1).subarray(3))
    const registration = getBinaryNodeChild(node, 'link_code_companion_reg')
    assert.equal(Buffer.from(getBinaryNodeChild(registration, 'companion_platform_id').content).toString(), '8')
    assert.equal(creds.registered, false, 'fixture never registers or rewrites an existing session')
})
