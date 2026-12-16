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
import { downloadContentFromMessage } from '../lib'
downloadContentFromMessage({ directPath: '/x', mediaKey: new Uint8Array(32), fileSha256: new Uint8Array(32) }, 'image', { verifyChecksum: false, checksums: { fileSha256: 'abc' } })
