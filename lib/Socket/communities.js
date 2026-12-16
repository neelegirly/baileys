"use strict"
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
}
Object.defineProperty(exports, "__esModule", { value: true })

const WAProto_1 = require("../../WAProto")
const { Boom } = require("@hapi/boom")

const business_1 = require("./business.js")
const { WAMessageStubType } = require("../Types/index.js")
const {
  generateMessageID,
  generateMessageIDV2,
  unixTimestampSeconds,
} = require("../Utils/index.js");
const logger_1 = __importDefault(require("../Utils/logger"));
const {
  getBinaryNodeChild,
  getBinaryNodeChildren,
  getBinaryNodeChildString,
  jidEncode,
  jidNormalizedUser,
} = require("../WABinary/index.js")


const makeCommunitiesSocket = (config) => {
  const Neele = business_1.makeBusinessSocket(config);
  const { authState, ev, query, upsertMessage } = Neele;
  const communityQuery = async (jid, type, content) =>
    query({
      tag: "iq",
      attrs: {
        type,
        xmlns: "w:g2",
        to: jid,
      },
      content,
    });
  const communityMetadata = async (jid) => {
    const result = await communityQuery(jid, "get", [
      { tag: "query", attrs: { request: "interactive" } },
    ]);
    return extractCommunityMetadata(result);
  };
  const communityFetchAllParticipating = async () => {
    const result = await query({
      tag: "iq",
      attrs: {
        to: "@g.us",
        xmlns: "w:g2",
        type: "get",
      },
      content: [
        {
          tag: "participating",
          attrs: {},
          content: [
            { tag: "participants", attrs: {} },
            { tag: "description", attrs: {} },
          ],
        },
      ],
    });
    const data = {};
    const communitiesChild = getBinaryNodeChild(result, "communities");
    if (communitiesChild) {
      const communities = getBinaryNodeChildren(communitiesChild, "community");
      for (const communityNode of communities) {
        const meta = extractCommunityMetadata({
          tag: "result",
          attrs: {},
          content: [communityNode],
        });
        data[meta.id] = meta;
      }
    }
    Neele.ev.emit("groups.update", Object.values(data));
    return data;
  };
  async function parseGroupResult(node) {
    logger_1.default.info({ node }, "parseGroupResult");
    const groupNode = getBinaryNodeChild(node, "group");
    if (groupNode) {
      try {
        logger_1.default.info({ groupNode }, "groupNode");
        const metadata = await Neele.groupMetadata(
          `${groupNode.attrs.id}@g.us`
        );
        return metadata ? metadata : Optional.empty();
      } catch (error) {
        console.error("Error parsing group metadata:", error);
        return Optional.empty();
      }
    }
    return Optional.empty();
  }
  const Optional = {
    empty: () => null,
    of: (value) => (value !== null ? { value } : null),
  };
  Neele.ws.on("CB:ib,,dirty", async (node) => {
    const { attrs } = getBinaryNodeChild(node, "dirty");
    if (attrs.type !== "communities") {
      return;
    }
    await communityFetchAllParticipating();
    await Neele.cleanDirtyBits("groups");
  });
  return {
    ...Neele,
    communityMetadata,
    communityCreate: async (subject, body) => {
      const descriptionId = generateMessageID().substring(0, 12);
      const result = await communityQuery("@g.us", "set", [
        {
          tag: "create",
          attrs: { subject },
          content: [
            {
              tag: "description",
              attrs: { id: descriptionId },
              content: [
                {
                  tag: "body",
                  attrs: {},
                  content: Buffer.from(body || "", "utf-8"),
                },
              ],
            },
            {
              tag: "parent",
              attrs: { default_membership_approval_mode: "request_required" },
            },
            {
              tag: "allow_non_admin_sub_group_creation",
              attrs: {},
            },
            {
              tag: "create_general_chat",
              attrs: {},
            },
          ],
        },
      ]);
      return await parseGroupResult(result);
    },
    communityLeave: async (id) => {
      await communityQuery("@g.us", "set", [
        {
          tag: "leave",
          attrs: {},
          content: [{ tag: "community", attrs: { id } }],
        },
      ]);
    },
    communityUpdateSubject: async (jid, subject) => {
      await communityQuery(jid, "set", [
        {
          tag: "subject",
          attrs: {},
          content: Buffer.from(subject, "utf-8"),
        },
      ]);
    },
    communityRequestParticipantsList: async (jid) => {
      const result = await communityQuery(jid, "get", [
        {
          tag: "membership_approval_requests",
          attrs: {},
        },
      ]);
      const node = getBinaryNodeChild(result, "membership_approval_requests");
      const participants = getBinaryNodeChildren(
        node,
        "membership_approval_request"
      );
      return participants.map((v) => v.attrs);
    },
    communityRequestParticipantsUpdate: async (jid, participants, action) => {
      const result = await communityQuery(jid, "set", [
        {
          tag: "membership_requests_action",
          attrs: {},
          content: [
            {
              tag: action,
              attrs: {},
              content: participants.map((jid) => ({
                tag: "participant",
                attrs: { jid },
              })),
            },
          ],
        },
      ]);
      const node = getBinaryNodeChild(result, "membership_requests_action");
      const nodeAction = getBinaryNodeChild(node, action);
      const participantsAffected = getBinaryNodeChildren(
        nodeAction,
        "participant"
      );
      return participantsAffected.map((p) => {
        return { status: p.attrs.error || "200", jid: p.attrs.jid };
      });
    },
    communityParticipantsUpdate: async (jid, participants, action) => {
      const result = await communityQuery(jid, "set", [
        {
          tag: action,
          attrs: {},
          content: participants.map((jid) => ({
            tag: "participant",
            attrs: { jid },
          })),
        },
      ]);
      const node = getBinaryNodeChild(result, action);
      const participantsAffected = getBinaryNodeChildren(node, "participant");
      return participantsAffected.map((p) => {
        return { status: p.attrs.error || "200", jid: p.attrs.jid, content: p };
      });
    },
    communityUpdateDescription: async (jid, description) => {
      const metadata = await communityMetadata(jid);
      const prev = metadata.descId ?? null;
      await communityQuery(jid, "set", [
        {
          tag: "description",
          attrs: {
            ...(description ? { id: generateMessageID() } : { delete: "true" }),
            ...(prev ? { prev } : {}),
          },
          content: description
            ? [
                {
                  tag: "body",
                  attrs: {},
                  content: Buffer.from(description, "utf-8"),
                },
              ]
            : undefined,
        },
      ]);
      
    },
    communityInviteCode: async (jid) => {
      const result = await communityQuery(jid, "get", [
        { tag: "invite", attrs: {} },
      ]);
      const inviteNode = getBinaryNodeChild(result, "invite");
      return inviteNode?.attrs.code;
    },
    communityRevokeInvite: async (jid) => {
      const result = await communityQuery(jid, "set", [
        { tag: "invite", attrs: {} },
      ]);
      const inviteNode = getBinaryNodeChild(result, "invite");
      return inviteNode?.attrs.code;
    },
    communityAcceptInvite: async (code) => {
      const results = await communityQuery("@g.us", "set", [
        { tag: "invite", attrs: { code } },
      ]);
      const result = getBinaryNodeChild(results, "community");
      return result?.attrs.jid;
    },
    /**
     * revoke a v4 invite for someone
     * @param communityJid community jid
     * @param invitedJid jid of person you invited
     * @returns true if successful
     */
    communityRevokeInviteV4: async (communityJid, invitedJid) => {
      const result = await communityQuery(communityJid, "set", [
        {
          tag: "revoke",
          attrs: {},
          content: [{ tag: "participant", attrs: { jid: invitedJid } }],
        },
      ]);
      return !!result;
    },
    /**
     * accept a CommunityInviteMessage
     * @param key the key of the invite message, or optionally only provide the jid of the person who sent the invite
     * @param inviteMessage the message to accept
     */
    communityAcceptInviteV4: ev.createBufferedFunction(
      async (key, inviteMessage) => {
        key = typeof key === "string" ? { remoteJid: key } : key;
        const results = await communityQuery(inviteMessage.groupJid, "set", [
          {
            tag: "accept",
            attrs: {
              code: inviteMessage.inviteCode,
              expiration: inviteMessage.inviteExpiration.toString(),
              admin: key.remoteJid,
            },
          },
        ]);
        // if we have the full message key
        // update the invite message to be expired
        if (key.id) {
          // create new invite message that is expired
          inviteMessage =
            WAProto_1.proto.Message.GroupInviteMessage.fromObject(inviteMessage);
          inviteMessage.inviteExpiration = 0;
          inviteMessage.inviteCode = "";
          ev.emit("messages.update", [
            {
              key,
              update: {
                message: {
                  groupInviteMessage: inviteMessage,
                },
              },
            },
          ]);
        }
        // generate the community add message
        await upsertMessage(
          {
            key: {
              remoteJid: inviteMessage.groupJid,
              // bis 2.7.0: sock.user?.id — `sock` gab es hier nicht (ReferenceError nach angenommener Einladung)
              id: generateMessageIDV2(authState.creds.me?.id),
              fromMe: false,
              participant: key.remoteJid,
            },
            messageStubType: WAMessageStubType.GROUP_PARTICIPANT_ADD,
            messageStubParameters: [authState.creds.me.id],
            participant: key.remoteJid,
            messageTimestamp: unixTimestampSeconds(),
          },
          "notify"
        );
        return results.attrs.from;
      }
    ),
    communityGetInviteInfo: async (code) => {
      const results = await communityQuery("@g.us", "get", [
        { tag: "invite", attrs: { code } },
      ]);
      return extractCommunityMetadata(results);
    },
    communityToggleEphemeral: async (jid, ephemeralExpiration) => {
      const content = ephemeralExpiration
        ? {
            tag: "ephemeral",
            attrs: { expiration: ephemeralExpiration.toString() },
          }
        : { tag: "not_ephemeral", attrs: {} };
      await communityQuery(jid, "set", [content]);
    },
    communitySettingUpdate: async (jid, setting) => {
      await communityQuery(jid, "set", [{ tag: setting, attrs: {} }]);
    },
    communityMemberAddMode: async (jid, mode) => {
      await communityQuery(jid, "set", [
        { tag: "member_add_mode", attrs: {}, content: mode },
      ]);
    },
    communityJoinApprovalMode: async (jid, mode) => {
      await communityQuery(jid, "set", [
        {
          tag: "membership_approval_mode",
          attrs: {},
          content: [{ tag: "community_join", attrs: { state: mode } }],
        },
      ]);
    },
    communityFetchAllParticipating,
    // ── Gruppen einer Community (Baustein 7). Knotenform wie WhiskeySockets/Baileys 7.2.x (MIT, Rajeh Taher/WhiskeySockets):
    // links/link(link_type=sub_group)/group(jid), unlink(unlink_type=sub_group), sub_groups, linked_groups_participants, delete_parent.
    // Eigener Code; gegen das echte WhatsApp ungeprüft.
    /** Gruppen mit einer Community verbinden. Ergebnis je Gruppe `{ jid, status }`; status '200' oder der Fehlercode von WhatsApp */
    communityLinkGroup: async (groupJids, parentCommunityJid) => {
      const list = communityJidList(groupJids);
      const result = await communityQuery(parentCommunityJid, "set", [
        {
          tag: "links",
          attrs: {},
          content: [
            {
              tag: "link",
              attrs: { link_type: "sub_group" },
              content: list.map((jid) => ({ tag: "group", attrs: { jid } })),
            },
          ],
        },
      ]);
      return communityGroupResults(getBinaryNodeChild(getBinaryNodeChild(result, "links"), "link"), list);
    },
    /** Gruppe von einer Community trennen. Ergebnis `{ jid, status }` */
    communityUnlinkGroup: async (groupJid, parentCommunityJid) => {
      const [jid] = communityJidList(groupJid);
      const result = await communityQuery(parentCommunityJid, "set", [
        {
          tag: "unlink",
          attrs: { unlink_type: "sub_group" },
          content: [{ tag: "group", attrs: { jid } }],
        },
      ]);
      return communityGroupResults(getBinaryNodeChild(result, "unlink"), [jid])[0];
    },
    /**
     * Gruppen einer Community. `jid` darf die Community oder eine ihrer Gruppen sein (dann wird die Community über `linkedParent`
     * bestimmt). Ergebnis `{ communityJid, isCommunity, linkedGroups: [{ id, subject, subjectTime, size, isDefaultSubGroup }] }`
     */
    communityFetchLinkedGroups: async (jid) => {
      let communityJid = jid;
      let isCommunity = true;
      const metadata = await Neele.groupMetadata(jid);
      if (metadata?.linkedParent) {
        communityJid = metadata.linkedParent;
        isCommunity = false;
      }
      const result = await communityQuery(communityJid, "get", [{ tag: "sub_groups", attrs: {} }]);
      const holder = getBinaryNodeChild(result, "sub_groups");
      if (!holder) {
        throw new Boom("Community reply carried no sub_groups", { statusCode: 502 });
      }
      const linkedGroups = getBinaryNodeChildren(holder, "group").map((group) => ({
        id: group.attrs.id?.includes("@") ? group.attrs.id : jidEncode(group.attrs.id, "g.us"),
        subject: group.attrs.subject || "",
        subjectTime: Number(group.attrs.s_t || 0),
        size: group.attrs.size !== undefined ? Number(group.attrs.size) : undefined,
        isDefaultSubGroup: !!getBinaryNodeChild(group, "default_sub_group"),
      }));
      return { communityJid, isCommunity, linkedGroups };
    },
    /** Alle Mitglieder aller Gruppen einer Community (nur für Admins der Community) */
    communityFetchLinkedGroupsParticipants: async (communityJid) => {
      const result = await communityQuery(communityJid, "get", [{ tag: "linked_groups_participants", attrs: {} }]);
      const holder = getBinaryNodeChild(result, "linked_groups_participants");
      if (!holder) {
        throw new Boom("Community reply carried no linked_groups_participants", { statusCode: 502 });
      }
      return getBinaryNodeChildren(holder, "participant").map(({ attrs }) => ({
        id: attrs.jid,
        phoneNumber: attrs.phone_number || undefined,
        lid: attrs.lid || undefined,
      }));
    },
    /** Community auflösen. Nicht rückgängig zu machen, deshalb nur mit `{ confirm: true }`; ohne Bestätigung wird nichts gesendet */
    communityDeactivate: async (communityJid, options = {}) => {
      if (options?.confirm !== true) {
        throw new Boom("communityDeactivate needs { confirm: true }", { statusCode: 400 });
      }
      await communityQuery(communityJid, "set", [{ tag: "delete_parent", attrs: {} }]);
    },
  };
};
const communityJidList = (jids) => {
  const list = (Array.isArray(jids) ? jids : [jids]).filter(Boolean);
  if (!list.length) {
    throw new Boom("At least one group JID is required", { statusCode: 400 });
  }
  return list.map((jid) => (String(jid).includes("@") ? String(jid) : jidEncode(String(jid), "g.us")));
};
/** Ergebnis je Gruppe aus der Antwort; fehlt eine Gruppe in der Antwort, gilt die Anfrage als angenommen (Status '200') */
const communityGroupResults = (holder, requested) => {
  const answered = new Map(
    getBinaryNodeChildren(holder, "group").map(({ attrs }) => {
      const jid = attrs.jid || attrs.value || attrs.id;
      return [jid && !String(jid).includes("@") ? jidEncode(jid, "g.us") : jid, attrs.error || "200"];
    })
  );
  return requested.map((jid) => ({ jid, status: answered.get(jid) || "200" }));
};
 const extractCommunityMetadata = (result) => {

  const community = getBinaryNodeChild(result, "community") || getBinaryNodeChild(result, "group");

  const descChild = getBinaryNodeChild(community, "description");
  let desc;
  let descId;
  if (descChild) {
    desc = getBinaryNodeChildString(descChild, "body");
    descId = descChild.attrs.id;
  }
  const communityId = community.attrs.id?.includes("@")
    ? community.attrs.id
    : jidEncode(community.attrs.id || "", "g.us");
  const eph = getBinaryNodeChild(community, "ephemeral")?.attrs.expiration;
  const memberAddMode =
    getBinaryNodeChildString(community, "member_add_mode") === "all_member_add";
  const metadata = {
    id: communityId,
    subject: community.attrs.subject || "",
    subjectOwner: community.attrs.s_o,
    subjectTime: Number(community.attrs.s_t || 0),
    size: getBinaryNodeChildren(community, "participant").length,
    creation: Number(community.attrs.creation || 0),
    owner: community.attrs.creator
      ? jidNormalizedUser(community.attrs.creator)
      : undefined,
    desc,
    descId,
    linkedParent:
      getBinaryNodeChild(community, "linked_parent")?.attrs.jid || undefined,
    restrict: !!getBinaryNodeChild(community, "locked"),
    announce: !!getBinaryNodeChild(community, "announcement"),
    isCommunity: !!getBinaryNodeChild(community, "parent"),
    isCommunityAnnounce: !!getBinaryNodeChild(
      community,
      "default_sub_community"
    ),
    joinApprovalMode: !!getBinaryNodeChild(
      community,
      "membership_approval_mode"
    ),
    memberAddMode,
    participants: getBinaryNodeChildren(community, "participant").map(
      ({ attrs }) => {
        return {
          id: attrs.jid,
          admin: attrs.type || null,
        };
      }
    ),
    ephemeralDuration: eph ? +eph : undefined,
    addressingMode: getBinaryNodeChildString(community, "addressing_mode"),
  };
  return metadata;
};
module.exports = {
makeCommunitiesSocket,
extractCommunityMetadata,
}