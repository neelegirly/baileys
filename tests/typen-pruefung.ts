// Typprüfung der neuen 2.7.0-Schnittstellen (nur tsc --noEmit, wird nicht ausgeführt)
import makeWASocket, { checkInteractiveContent, getInteractiveResponse, isViewOnceContent, toStorableMessage, getMessageExpiry, pairingNumberMatches, pairRejectionNode, pairingRejected, makeInMemoryStore, downloadHistory } from '../lib'
declare const sock: ReturnType<typeof makeWASocket>
async function probe() {
    const r = checkInteractiveContent({ text: 'x', buttons: [] }, { target: 'business', isGroup: true })
    const k: string | undefined = r.kind
    const a = getInteractiveResponse({})?.id
    const v: boolean = isViewOnceContent({}) && pairingNumberMatches('1', '1@s.whatsapp.net')
    const s = toStorableMessage({ key: {} }).expiresAt
    const e: number | undefined = getMessageExpiry({ key: {} })
    const l = await sock.communityLinkGroup(['1@g.us'], '2@g.us')
    const st: string = l[0].status
    const g = await sock.communityFetchLinkedGroups('2@g.us')
    const n: boolean = g.isCommunity
    await sock.communityDeactivate('2@g.us', { confirm: true })
    await sock.newsletterFetchMessages('jid', 'x@newsletter', 10, { before: 5 })
    const gemeldet: string[] = await sock.newsletterMarkViewed('x@newsletter', [1, '2'])
    const meta = await sock.newsletterMetadata('jid', 'x@newsletter', undefined, { strict: true })
    const teil: true | undefined = meta.incomplete
    await sock.sendMessage('1@s.whatsapp.net', { text: 'x' }, { validateInteractive: 'strict' })
    await sock.sendMessage('1@s.whatsapp.net', { text: 'x' }, { validateInteractive: false })
    await downloadHistory({}, {}, { maxBytes: 1024 })
    const link: string = await sock.createCallLink('audio')
    const add = (await sock.groupParticipantsUpdate('1@g.us', ['x'], 'add'))[0].addRequest?.code
    const ref = sock.getPendingPairingRef()
    const absage = pairRejectionNode('P1', 'hmac-mismatch')
    const grund: 'hmac-mismatch' | 'signature-mismatch' | 'internal-error' = pairingRejected('x', 'internal-error').pairRejectReason
    const code: number = pairingRejected('x', 'signature-mismatch', { statusCode: 400 }).output.statusCode
    const store = makeInMemoryStore({ expirySweepIntervalMs: 60_000 })
    const n2: number = store.sweepExpiredMessages()
    store.stopExpirySweep()
    sock.ev.on('connection.update', (u) => { const at: number | undefined = u.passkeyRequired?.at })
    return [k, a, v, s, e, st, n, link, add, ref, code, n2, gemeldet, teil, absage, grund]
}
makeWASocket({ auth: {} as any, expectedPhoneNumber: '15550100009', newsletterErrors: 'strict' })
import { makeRegistrationSocket } from '../lib/Socket/registration'
const nie: never = makeRegistrationSocket()
// 2.8.0
import { classifyDisconnect, DisconnectReason, useSqliteAuthState, migrateAuthState, AUTH_STATE_KEY_TYPES, AuthStoreLockedError, makeGroupMetadataCache, useMultiFileAuthState, makeCacheableSignalKeyStore, retryReasonFromError, DisconnectInfo } from '../lib'
async function probe28() {
    sock.ev.on('connection.update', (u) => {
        const info: DisconnectInfo | undefined = u.lastDisconnect?.info
        const aktion: 'restart' | 'reconnect' | 'wait' | 'stop' | 'update' | undefined = info?.action
        const bis: number | undefined = info?.until
        const grund: string | undefined = info?.banReason?.text
        const schranke: 463 | 475 | undefined = u.sendRestriction?.code
        const neu: number | undefined = u.pairingCodeRefresh?.at
        return [aktion, bis, grund, schranke, neu]
    })
    const i = classifyDisconnect(undefined)
    const p: boolean = i.permanent && i.reconnect && i.verified
    const codes: number[] = [DisconnectReason.tempBanned, DisconnectReason.locked, DisconnectReason.clientOutdated, DisconnectReason.banned, DisconnectReason.badUserAgent, DisconnectReason.forbidden]
    const r: 1 | 7 | undefined = retryReasonFromError(new Error('x'))
    const datei = await useMultiFileAuthState('ordner')
    const sqlite = await useSqliteAuthState({ dbPath: 'x.db', lock: true, lockStaleMs: 30_000 })
    const kurz = await useSqliteAuthState('y.db')
    const ergebnis = await migrateAuthState({ from: datei.state, to: sqlite.state, saveCreds: sqlite.saveCreds, includeUnknownTypes: ['identity-key'], batchSize: 50 })
    const ok: boolean = ergebnis.verified && ergebnis.creds.saved
    const warnungen: string[] = ergebnis.warnings
    sqlite.close(); kurz.close()
    for await (const [id, wert] of datei.state.keys.list!('pn-mapping')) { const lid: string = wert.lid; void id; void lid }
    for await (const id of makeCacheableSignalKeyStore(datei.state.keys).listIds!('session')) { void id }
    const arten: readonly string[] = AUTH_STATE_KEY_TYPES
    const fehler = new AuthStoreLockedError()
    const code: 'AUTH_STORE_LOCKED' = fehler.code
    const cache = makeGroupMetadataCache({ ttlMs: 60_000, max: 100 })
    const s2 = makeWASocket({ auth: datei.state, cachedGroupMetadata: cache.cachedGroupMetadata, pairingCodeCooldownMs: 3_600_000 })
    const los: () => void = cache.bind(s2)
    const blockiert: number | undefined = datei.state.creds.pairingCodeBlockedUntil
    return [p, codes, r, ok, warnungen, arten, code, los, blockiert]
}
import { downloadContentFromMessage } from '../lib'
downloadContentFromMessage({ directPath: '/x', mediaKey: new Uint8Array(32), fileSha256: new Uint8Array(32) }, 'image', { verifyChecksum: false, checksums: { fileSha256: 'abc' } })
