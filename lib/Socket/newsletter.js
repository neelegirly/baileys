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
    
    /**
     * Wie newsletterWMexQuery, aber eine Ablehnung (`errors` in der Antwort) kommt als Fehler an statt still verloren zu gehen (Baustein 8).
     * Bots bekommen hier Fehler, wo bisher Stille war.
     */
    const newsletterWMexMutation = async (jid, queryId, content) => {
        const result = await newsletterWMexQuery(jid, queryId, content)
        parseNewsletterMexResult(result)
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
    
    const newsletterMetadata = async (type, key, role) => {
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
            
        return extractNewsletterMetadata(result)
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
            await newsletterWMexMutation(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { settings: { 'reaction_codes': { value: mode } } }
            })
        },
        newsletterUpdateDescription: async (jid, description) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { description: description || '', settings: null }
            })
        },
        newsletterUpdateName: async (jid, name) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { name, settings: null }
            })
        },
        newsletterUpdatePicture: async (jid, content) => {
            const { img } = await Utils_1.generateProfilePicture(content)
            
            await newsletterWMexMutation(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { picture: img.toString('base64'), settings: null }
            })
        },
        newsletterRemovePicture: async (jid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.JOB_MUTATION, {
                updates: { picture: '', settings: null }
            })
        },
        newsletterUnfollow: async (jid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.UNFOLLOW)
        },
        newsletterFollow: async (jid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.FOLLOW)
        },
        newsletterUnmute: async (jid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.UNMUTE)
        },
        newsletterMute: async (jid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.MUTE)
        },
        newsletterAction: async (jid, type) => {
            const queryId = Types_1.QueryIds[String(type).toUpperCase()]
            if (!queryId) {
                throw new boom_1.Boom(`Unknown newsletter action: ${type}`, { statusCode: 400 })
            }
            await newsletterWMexMutation(jid, queryId)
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
            
            return extractNewsletterMetadata(result, true)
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
            await newsletterWMexMutation(jid, Types_1.QueryIds.CHANGE_OWNER, {
                user_id: userLid
            })
        },
        newsletterDemote: async (jid, userLid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.DEMOTE, {
                user_id: userLid
            })
        },
        newsletterDelete: async (jid) => {
            await newsletterWMexMutation(jid, Types_1.QueryIds.DELETE)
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
        /** Beiträge als gesehen zählen (Aufrufzähler des Kanals). `serverIds`: eine oder mehrere Server-IDs */
        newsletterMarkViewed: async (jid, serverIds) => {
            const ids = (Array.isArray(serverIds) ? serverIds : [serverIds]).filter(id => id !== undefined && id !== null && id !== '')
            if (!WABinary_1.isJidNewsletter(jid)) {
                throw new boom_1.Boom('newsletterMarkViewed needs a newsletter JID', { statusCode: 400 })
            }
            if (!ids.length) {
                throw new boom_1.Boom('newsletterMarkViewed needs at least one server id', { statusCode: 400 })
            }
            await Neele.sendNode({
                tag: 'receipt',
                attrs: { to: jid, type: 'view', id: Utils_1.generateMessageID() },
                content: [{ tag: 'list', attrs: {}, content: ids.map(id => ({ tag: 'item', attrs: { server_id: String(id) } })) }]
            })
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

/** Antwort einer w:mex-Anfrage lesen; `errors` oder eine unlesbare Antwort werden zum Fehler mit Code */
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
        const first = json.errors[0]
        const code = Number(first?.extensions?.error_code) || 400
        throw new boom_1.Boom(`Newsletter request refused: ${json.errors.map(e => e?.message || 'unknown error').join(', ')}`, { statusCode: code >= 400 && code < 600 ? code : 400, data: first })
    }
    return json
}

const extractNewsletterMetadata = (node, isCreate) => {
    const json = parseNewsletterMexResult(node)
    const metadataPath = json?.data?.[isCreate ? Types_1.XWAPaths.CREATE : Types_1.XWAPaths.NEWSLETTER]
    if (!metadataPath || !metadataPath.thread_metadata) {
        // unbekannter oder gelöschter Kanal: klarer Fehler statt TypeError
        throw new boom_1.Boom('Newsletter not found', { statusCode: 404 })
    }
    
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

module.exports = {
  makeNewsletterSocket, 
  extractNewsletterMetadata, 
  parseNewsletterMexResult
}