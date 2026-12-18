import { GroupMetadata } from '../Types'
import { ILogger } from './logger'

export type GroupMetadataCache = {
    /** für die Socket-Option `cachedGroupMetadata` */
    cachedGroupMetadata: (jid: string) => Promise<GroupMetadata | undefined>
    get: (jid: string) => GroupMetadata | undefined
    set: (jid: string, metadata: GroupMetadata) => void
    delete: (jid: string) => void
    clear: () => void
    readonly size: number
    /** fragt bei Fehlschlag über sock.groupMetadata (gleichzeitige Abfragen zusammengefasst) und hört auf groups.upsert/groups.update/group-participants.update */
    bind: (sock: { groupMetadata: (jid: string) => Promise<GroupMetadata>, ev: { on: Function, off: Function } }) => () => void
}

/** Optionaler LRU-Zwischenspeicher für Gruppendaten (Vorgabe 5 min, 1000 Gruppen); verwirft Einträge bei jedem Teilnehmerereignis */
export declare const makeGroupMetadataCache: (options?: { ttlMs?: number, max?: number, logger?: ILogger }) => GroupMetadataCache
