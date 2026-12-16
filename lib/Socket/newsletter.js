"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")
const Types_1 = require("../Types")
const Utils_1 = require("../Utils")
const WABinary_1 = require("../WABinary")
const groups_1 = require("./groups")

const makeNewsletterSocket = (config) => {
    const Neele = groups_1.makeGroupsSocket(config)
    const { authState, signalRepository, query, generateMessageTag } = Neele
    const encoder = new TextEncoder()
    
    const newsletterQuery = async (jid, type, content) => (query({
        tag: 'iq',
        attrs: {
            id: generateMessageTag(),
            type,
            xmlns: 'newsletter',
            to: jid,
        },
        content
    }))
    
    const newsletterWMexQuery = async (jid, queryId, content) => (query({
        tag: 'iq',
        attrs: {
            id: generateMessageTag(),
            type: 'get',
            xmlns: 'w:mex',
            to: WABinary_1.S_WHATSAPP_NET,
        },
        content: [
            {
                tag: 'query',
                attrs: { 'query_id': queryId },
                content: encoder.encode(JSON.stringify({
                    variables: {
                        'newsletter_id': jid,
                        ...content
                    }
                }))
            }
        ]
    }))
    
    /*
     * Fehlerform der Kanal-Aufrufe (Baustein 8), Socket-Option `newsletterErrors`:
     *  - 'compat' (Vorgabe): wie 2.6.0. newsletterMetadata/newsletterCreate lesen die Antwort unverändert (fehlt ein Feld, entsteht der
     *    bisherige TypeError); die benannten Änderungen (folgen, Name, löschen …) werfen bei einer Ablehnung nicht, sie steht im Protokoll.
     *    Onimai V5 (lib/waKanal.js) erkennt an genau diesen Formen, wann es selbst nachfragen und einen zweiten Beleg holen muss.
     *  - 'strict': klare Boom-Fehler. Abgelehnte Abfrage → Fehler ohne Servertext in der Meldung, die Liste in `data.errors`;
     *    404 'Newsletter not found' nur, wenn WhatsApp den Kanal ausdrücklich mit null beantwortet und keine errors schickt; fehlen nur
     *    Felder (z. B. thread_metadata), kommen Teil-Metadaten mit `incomplete: true`.
     * newsletterMetadata nimmt { strict } auch je Aufruf. newsletterWMexMutation ist neu und meldet Ablehnungen immer als Fehler.
     */
    const strictNewsletterErrors = config.newsletterErrors === 'strict'
    
    /** w:mex-Änderung; eine Ablehnung (`errors` in der Antwort) kommt immer als Fehler an */
    const newsletterWMexMutation = async (jid, queryId, content) => {
        const result = await newsletterWMexQuery(jid, queryId, content)
        parseNewsletterMexResult(result)
        return result
    }
    
    /** benannte Änderungen: Ablehnung als Fehler nur mit newsletterErrors 'strict', sonst wie bis 2.6.0 ohne Fehler (nur Protokoll) */
    const newsletterChange = async (jid, queryId, content) => {
        const result = await newsletterWMexQuery(jid, queryId, content)
        try {
            parseNewsletterMexResult(result)
        }
        catch (error) {
            if (strictNewsletterErrors) {
                throw error
            }
            config.logger?.warn({ queryId, status: error.output?.statusCode, errors: error.data?.errors }, 'newsletter change refused by WhatsApp (newsletterErrors: compat, not thrown)')
        }
        return result
    }

    const parseFetchedUpdates = async (node, type) => {
        let child
        if (type === 'messages') {
            child = WABinary_1.getBinaryNodeChild(node, 'messages')
        }
        
        else {
            const parent = WABinary_1.getBinaryNodeChild(node, 'message_updates')
            child = WABinary_1.getBinaryNodeChild(parent, 'messages')
        }
        
        return await Promise.all(WABinary_1.getAllBinaryNodeChildren(child).map(async (messageNode) => {
            messageNode.attrs.from = child?.attrs.jid
            
            const views = parseInt(WABinary_1.getBinaryNodeChild(messageNode, 'views_count')?.attrs?.count || '0')
            const reactionNode = WABinary_1.getBinaryNodeChild(messageNode, 'reactions')
            const reactions = WABinary_1.getBinaryNodeChildren(reactionNode, 'reaction')
                .map(({ attrs }) => ({ count: +attrs.count, code: attrs.code }))
                
            const data = {
                'server_id': messageNode.attrs.server_id,
                views,
                reactions
            }
            
            if (type === 'messages') {
                const { fullMessage: message, decrypt } = await Utils_1.decryptMessageNode(messageNode, authState.creds.me.id, authState.creds.me.lid || '', signalRepository, config.logger)
                await decrypt()
                data.message = message
            }
            
            return data
        }))
    }
    
    const newsletterMetadata = async (type, key, role, options) => {
        const result = await newsletterWMexQuery(undefined, Types_1.QueryIds.METADATA, {
            input: {
                key,
                type: type.toUpperCase(),
                view_role: role || 'GUEST'
            },
            fetch_viewer_metadata: true,
            fetch_full_image: true,
            fetch_creation_time: true
        })
            
        return extractNewsletterMetadata(result, false, { strict: options?.strict ?? strictNewsletterErrors })
    }
    
    return {
        ...Neele,
        newsletterQuery, 
        newsletterWMexQuery, 
        subscribeNewsletterUpdates: async (jid) => {
            const result = await newsletterQuery(jid, 'set', [{ tag: 'live_updates', attrs: {}, content: [] }])
            
            return WABinary_1.getBinaryNodeChild(result, 'live_updates')?.attrs
        },
        newsletterWMexMutation,
        newsletterReactionMode: async (jid, mode) => {
            await newsletterChange(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { settings: { 'reaction_codes': { value: mode } } }
            })
        },
        newsletterUpdateDescription: async (jid, description) => {
            await newsletterChange(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { description: description || '', settings: null }
            })
        },
        newsletterUpdateName: async (jid, name) => {
            await newsletterChange(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { name, settings: null }
            })
        },
        newsletterUpdatePicture: async (jid, content) => {
            const { img } = await Utils_1.generateProfilePicture(content)
            
            await newsletterChange(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { picture: img.toString('base64'), settings: null }
            })
        },
        newsletterRemovePicture: async (jid) => {
            await newsletterChange(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { picture: '', settings: null }
            })
        },
        newsletterUnfollow: async (jid) => {
            await newsletterChange(jid, Types_1.QueryIds.UNFOLLOW)
        },
        newsletterFollow: async (jid) => {
            await newsletterChange(jid, Types_1.QueryIds.FOLLOW)
        },
        newsletterUnmute: async (jid) => {
            await newsletterChange(jid, Types_1.QueryIds.UNMUTE)
        },
        newsletterMute: async (jid) => {
            await newsletterChange(jid, Types_1.QueryIds.MUTE)
        },
        newsletterAction: async (jid, type) => {
            const queryId = Types_1.QueryIds[String(type).toUpperCase()]
            if (!queryId) {
                throw new boom_1.Boom(`Unknown newsletter action: ${type}`, { statusCode: 400 })
            }
            await newsletterChange(jid, queryId)
        },
        newsletterCreate: async (name, description, picture) => {
            //TODO: Implement TOS system wide for Meta AI, communities, and here etc.
            /**tos query */
            await query({
                tag: 'iq',
                attrs: {
                    to: WABinary_1.S_WHATSAPP_NET,
                    xmlns: 'tos',
                    id: generateMessageTag(),
                    type: 'set'
                },
                content: [
                    {
                        tag: 'notice',
                        attrs: {
                            id: '20601218',
                            stage: '5'
                        },
                        content: []
                    }
                ]
            })
            
            const result = await newsletterWMexQuery(undefined, Types_1.QueryIds.CREATE, {
                input: { 
                	name, 
                    description: description || null, 
                    picture: picture ? (await Utils_1.generateProfilePicture(picture)).img.toString('base64') : null, 
                    settings: {
                    	reaction_codes: {
                    	    value: 'ALL'
                        }
                    }
                }
            })
            
            return extractNewsletterMetadata(result, true, { strict: strictNewsletterErrors })
        },
        newsletterMetadata, 
        newsletterFetchAllParticipating: async () => {
        	const data = {}
        
        	const result = await newsletterWMexQuery(undefined, Types_1.QueryIds.SUBSCRIBED) 
        	const child = JSON.parse(WABinary_1.getBinaryNodeChild(result, 'result')?.content?.toString())
        	const newsletters = child.data[Types_1.XWAPaths.SUBSCRIBED]
        
        	for (const i of newsletters) {
        		if (!WABinary_1.isJidNewsletter(i.id)) {
        			continue
        		}
        	
        		const metadata = await newsletterMetadata('JID', i.id) 
        		data[metadata.id] = metadata
        	}
        	
        	return data
        }, 
        newsletterAdminCount: async (jid) => {
            const result = await newsletterWMexQuery(jid, Types_1.QueryIds.ADMIN_COUNT)
            const buff = WABinary_1.getBinaryNodeChild(result, 'result')?.content?.toString()
            
            return JSON.parse(buff).data[Types_1.XWAPaths.ADMIN_COUNT].admin_count
        },
        newsletterChangeOwner: async (jid, userLid) => {
            await newsletterChange(jid, Types_1.QueryIds.CHANGE_OWNER, {
                user_id: userLid
            })
        },
        newsletterDemote: async (jid, userLid) => {
            await newsletterChange(jid, Types_1.QueryIds.DEMOTE, {
                user_id: userLid
            })
        },
        newsletterDelete: async (jid) => {
            await newsletterChange(jid, Types_1.QueryIds.DELETE)
        },
        /**if code wasn't passed, the reaction will be removed (if is reacted) */
        newsletterReactMessage: async (jid, serverId, code) => {
            await query({
                tag: 'message',
                attrs: { to: jid, ...(!code ? { edit: '7' } : {}), type: 'reaction', server_id: serverId, id: Utils_1.generateMessageID() },
                content: [{
                        tag: 'reaction',
                        attrs: code ? { code } : {}
                    }]
            })
        },
        /**
         * Beiträge eines Kanals. Zurückblättern mit `{ before: serverId }` (ältere als dieser Beitrag), vorwärts mit `after` (4. Argument
         * oder `{ after }`). Ohne Angabe die neuesten `count` Beiträge — bis 2.6.0 stand hier fest `after=100`.
         */
        newsletterFetchMessages: async (type, key, count, after, options) => {
            const paging = after !== null && typeof after === 'object' ? after : { ...(options || {}), after: after ?? options?.after }
            const attrs = { type, ...(type === 'invite' ? { key } : { jid: key }), count: String(count ?? 50) }
            if (paging.before !== undefined && paging.before !== null && paging.before !== '') {
                attrs.before = String(paging.before)
            }
            if (paging.after !== undefined && paging.after !== null && paging.after !== '') {
                attrs.after = String(paging.after)
            }
            const result = await newsletterQuery(WABinary_1.S_WHATSAPP_NET, 'get', [{ tag: 'messages', attrs }])
            if (!WABinary_1.getBinaryNodeChild(result, 'messages')) {
                throw new boom_1.Boom('Newsletter reply carried no messages', { statusCode: 502 })
            }
            return await parseFetchedUpdates(result, 'messages')
        },
        /**
         * Beiträge eines Kanals als gesehen melden (Aufrufzähler). Nimmt eine Server-ID oder eine Liste; gemeldet werden nur ganze Zahlen,
         * jede einmal. Ergebnis: die gemeldeten IDs. Wartet nicht auf eine Bestätigung von WhatsApp; gegen das echte WhatsApp ungeprüft.
         */
        newsletterMarkViewed: async (jid, serverIds) => {
            if (typeof jid !== 'string' || !WABinary_1.isJidNewsletter(jid)) {
                throw new boom_1.Boom('Channel JID (…@newsletter) expected for a view receipt', { statusCode: 400 })
            }
            const reported = newsletterServerIds(serverIds)
            if (reported.length === 0) {
                throw new boom_1.Boom('No numeric server_id to report as viewed', { statusCode: 400 })
            }
            await Neele.sendNode(newsletterViewReceipt(jid, reported, generateMessageTag()))
            return reported
        },
        newsletterFetchUpdates: async (jid, count, after, since) => {
            const result = await newsletterQuery(jid, 'get', [
                {
                    tag: 'message_updates',
                    attrs: { count: count.toString(), after: after?.toString() || '100', since: since?.toString() || '0' }
                }
            ])
            
            return await parseFetchedUpdates(result, 'updates')
        }
    }
}

/** Server-IDs für eine Gesehen-Meldung: nur ganze Zahlen (als Text), jede einmal, Reihenfolge bleibt */
const newsletterServerIds = (input) => {
    const found = new Set()
    for (const value of Array.isArray(input) ? input : [input]) {
        const text = typeof value === 'number' ? (Number.isSafeInteger(value) && value >= 0 ? `${value}` : '') : `${value ?? ''}`.trim()
        if (/^\d+$/.test(text)) {
            found.add(text)
        }
    }
    return [...found]
}

/** Gesehen-Meldung für Kanal-Beiträge: receipt type=view mit einer Liste von item/server_id (Protokollform) */
const newsletterViewReceipt = (to, serverIds, id) => ({
    tag: 'receipt',
    attrs: { id, to, type: 'view' },
    content: [{ tag: 'list', attrs: {}, content: serverIds.map((server_id) => ({ tag: 'item', attrs: { server_id } })) }]
})

/**
 * Antwort einer w:mex-Anfrage lesen. Unlesbares JSON → 502. `errors` → Boom 'Newsletter GraphQL request returned errors' mit
 * `data.errors` (ganze Liste) und `data.data`; der Servertext steht bewusst nicht in der Meldung (Texte wie „Persisted query not found“
 * sagen etwas über die Abfrage, nicht über den Kanal). Ohne result: leeres Objekt.
 */
const parseNewsletterMexResult = (node) => {
    const text = WABinary_1.getBinaryNodeChild(node, 'result')?.content?.toString()
    if (!text) {
        return {}
    }
    let json
    try {
        json = JSON.parse(text)
    }
    catch {
        throw new boom_1.Boom('Newsletter reply is not valid JSON', { statusCode: 502 })
    }
    if (Array.isArray(json?.errors) && json.errors.length) {
        const code = Number(json.errors[0]?.extensions?.error_code)
        throw new boom_1.Boom('Newsletter GraphQL request returned errors', {
            statusCode: code >= 400 && code < 600 ? code : 400,
            data: { errors: json.errors, data: json.data ?? null }
        })
    }
    return json
}

/** Kanaldaten wie bis 2.6.0, Zeile für Zeile: fehlende Felder ergeben den bisherigen TypeError (Modus 'compat') */
const extractNewsletterMetadataCompat = (node, isCreate) => {
    const result = WABinary_1.getBinaryNodeChild(node, 'result')?.content?.toString()
    const metadataPath = JSON.parse(result).data[isCreate ? Types_1.XWAPaths.CREATE : Types_1.XWAPaths.NEWSLETTER]
    
    const metadata = {
        id: metadataPath.id,
        state: metadataPath.state.type,
        creation_time: +metadataPath.thread_metadata.creation_time,
        name: metadataPath.thread_metadata.name.text,
        nameTime: +metadataPath.thread_metadata.name.update_time,
        description: metadataPath.thread_metadata.description.text,
        descriptionTime: +metadataPath.thread_metadata.description.update_time,
        invite: metadataPath.thread_metadata.invite,
        handle: metadataPath.thread_metadata.handle,
        picture: Utils_1.getUrlFromDirectPath(metadataPath.thread_metadata.picture?.direct_path || ''), 
        preview: Utils_1.getUrlFromDirectPath(metadataPath.thread_metadata.preview?.direct_path || ''), 
        reaction_codes: metadataPath.thread_metadata?.settings?.reaction_codes?.value,
        subscribers: +metadataPath.thread_metadata.subscribers_count,
        verification: metadataPath.thread_metadata.verification,
        viewer_metadata: metadataPath.viewer_metadata
    }
    return metadata
}

const optionalNumber = (value) => (value === undefined || value === null || value === '' ? undefined : +value)

/**
 * Kanaldaten aus einer w:mex-Antwort. Ohne `{ strict: true }` genau wie bis 2.6.0 (siehe extractNewsletterMetadataCompat).
 * Mit strict: abgelehnte Abfrage → Fehler aus parseNewsletterMexResult; Kanal ausdrücklich null (ohne errors) → 404 'Newsletter not found';
 * keine Kanaldaten in der Antwort → 502; fehlen thread_metadata oder state → Teil-Metadaten mit `incomplete: true`.
 */
const extractNewsletterMetadata = (node, isCreate, options) => {
    if (!options?.strict) {
        return extractNewsletterMetadataCompat(node, isCreate)
    }
    if (!WABinary_1.getBinaryNodeChild(node, 'result')?.content) {
        throw new boom_1.Boom('Newsletter reply carried no result', { statusCode: 502 })
    }
    const json = parseNewsletterMexResult(node)
    const data = json?.data && typeof json.data === 'object' ? json.data : undefined
    const channel = data?.[isCreate ? Types_1.XWAPaths.CREATE : Types_1.XWAPaths.NEWSLETTER]
    if (channel === null) {
        throw new boom_1.Boom('Newsletter not found', { statusCode: 404, data: { reason: 'newsletter-null' } })
    }
    if (!channel || typeof channel !== 'object') {
        throw new boom_1.Boom('Newsletter reply carried no channel data', { statusCode: 502 })
    }
    const thread = channel.thread_metadata && typeof channel.thread_metadata === 'object' ? channel.thread_metadata : undefined
    const metadata = {
        id: channel.id,
        state: channel.state?.type,
        creation_time: optionalNumber(thread?.creation_time),
        name: thread?.name?.text,
        nameTime: optionalNumber(thread?.name?.update_time),
        description: thread?.description?.text,
        descriptionTime: optionalNumber(thread?.description?.update_time),
        invite: thread?.invite,
        handle: thread?.handle,
        picture: thread ? Utils_1.getUrlFromDirectPath(thread.picture?.direct_path || '') : undefined,
        preview: thread ? Utils_1.getUrlFromDirectPath(thread.preview?.direct_path || '') : undefined,
        reaction_codes: thread?.settings?.reaction_codes?.value,
        subscribers: optionalNumber(thread?.subscribers_count),
        verification: thread?.verification,
        viewer_metadata: channel.viewer_metadata
    }
    if (!thread || !channel.state?.type) {
        metadata.incomplete = true
    }
    return metadata
}

module.exports = {
  makeNewsletterSocket, 
  extractNewsletterMetadata, 
  parseNewsletterMexResult
}