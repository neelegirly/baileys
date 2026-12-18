"use strict";

var __importDefault =
  (this && this.__importDefault) ||
  function (mod) {
    return mod && mod.__esModule ? mod : { default: mod };
  };

Object.defineProperty(exports, "__esModule", { value: true });

const node_cache_1 = __importDefault(require("@cacheable/node-cache"));
const boom_1 = require("@hapi/boom");
const crypto_1 = require("crypto");
const WAProto_1 = require("../../WAProto");
const Defaults_1 = require("../Defaults");
const Types_1 = require("../Types");
const Utils_1 = require("../Utils");
const make_mutex_1 = require("../Utils/make-mutex");
const WABinary_1 = require("../WABinary");
const groups_1 = require("./groups");
const messages_send_1 = require("./messages-send");

const ENFORCEMENT_TYPE_VALUES = new Set(
  Object.values(Types_1.ReachoutTimelockEnforcementType)
);

const isValidEnforcementType = (value) =>
  typeof value === "string" && ENFORCEMENT_TYPE_VALUES.has(value);

// ONIMAI(retry-lid): Der Baileys-Logger steht in wa-api auf "silent". Ob eine
// Retry-Anfrage ("Warte auf diese Nachricht") beantwortet wurde, war deshalb nie
// sichtbar. Eine Zeile je Ereignis, hoechstens 30 pro Minute.
// Abschaltbar mit ONIMAI_LOG_RETRY_RESEND=0.
const onimaiRetryLogState = { windowStart: 0, lines: 0, dropped: 0 };
const onimaiRetryLog = (stage, info = {}) => {
  if (process.env.ONIMAI_LOG_RETRY_RESEND === "0") return;
  try {
    const now = Date.now();
    if (now - onimaiRetryLogState.windowStart > 60000) {
      if (onimaiRetryLogState.dropped) {
        console.warn(`[ONIMAI retry] ${onimaiRetryLogState.dropped} weitere Zeilen unterdrueckt`);
      }
      onimaiRetryLogState.windowStart = now;
      onimaiRetryLogState.lines = 0;
      onimaiRetryLogState.dropped = 0;
    }
    if (onimaiRetryLogState.lines >= 30) {
      onimaiRetryLogState.dropped += 1;
      return;
    }
    onimaiRetryLogState.lines += 1;
    const parts = [`[ONIMAI retry] ${stage}`];
    for (const [k, v] of Object.entries(info)) {
      if (v !== undefined && v !== null && v !== "") parts.push(`${k}=${v}`);
    }
    console.warn(parts.join(" "));
  } catch (_) {
    /* Logging darf den Empfang nie stoeren */
  }
};

// ONIMAI(retry-bundle): portiert aus WhiskeySockets/Baileys 7.0.0-rc14,
// Utils/signal.js `extractE2ESessionFromRetryReceipt` (MIT, (c) WhiskeySockets).
// Das anfragende Geraet schickt in der Retry-Anfrage seine EIGENEN aktuellen
// Schluessel mit (<keys>). Daraus gebaut passt die Session garantiert zu genau
// diesem Geraet — kein Umweg ueber den Server (spart auch eine Abfrage).
const onimaiIsValidUInt = (n) => typeof n === "number" && Number.isInteger(n);
const onimaiBundleFromRetryReceipt = (receipt) => {
  try {
    const keysNode = WABinary_1.getBinaryNodeChild(receipt, "keys");
    if (!keysNode) return null;
    const typeBuf = WABinary_1.getBinaryNodeChildBuffer(keysNode, "type");
    if (!typeBuf || typeBuf.length !== 1 || typeBuf[0] !== Defaults_1.KEY_BUNDLE_TYPE[0]) return null;
    const identity = WABinary_1.getBinaryNodeChildBuffer(keysNode, "identity");
    const skey = WABinary_1.getBinaryNodeChild(keysNode, "skey");
    if (!identity || identity.length !== 32 || !skey) return null;
    const registrationId = WABinary_1.getBinaryNodeChildUInt(receipt, "registration", 4);
    if (!onimaiIsValidUInt(registrationId)) return null;
    const signedPubKey = WABinary_1.getBinaryNodeChildBuffer(skey, "value");
    const signedSig = WABinary_1.getBinaryNodeChildBuffer(skey, "signature");
    const signedKeyId = WABinary_1.getBinaryNodeChildUInt(skey, "id", 3);
    if (!signedPubKey || signedPubKey.length !== 32 || !signedSig || !onimaiIsValidUInt(signedKeyId)) return null;
    let preKey;
    const preKeyNode = WABinary_1.getBinaryNodeChild(keysNode, "key");
    if (preKeyNode) {
      const preKeyPub = WABinary_1.getBinaryNodeChildBuffer(preKeyNode, "value");
      const preKeyId = WABinary_1.getBinaryNodeChildUInt(preKeyNode, "id", 3);
      if (!preKeyPub || preKeyPub.length !== 32 || !onimaiIsValidUInt(preKeyId)) return null;
      preKey = { keyId: preKeyId, publicKey: Utils_1.generateSignalPubKey(preKeyPub) };
    }
    return {
      registrationId,
      identityKey: Utils_1.generateSignalPubKey(identity),
      signedPreKey: {
        keyId: signedKeyId,
        publicKey: Utils_1.generateSignalPubKey(signedPubKey),
        signature: signedSig,
      },
      preKey,
    };
  } catch (_error) {
    return null;
  }
};

const makeMessagesRecvSocket = (config) => {
  const {
    logger,
    retryRequestDelayMs,
    maxMsgRetryCount,
    getMessage,
    shouldIgnoreJid,
  } = config;
  const Neele = messages_send_1.makeMessagesSocket(config);
  const {
    ev,
    authState,
    ws,
    processingMutex,
    signalRepository,
    query,
    upsertMessage,
    groupMetadata,
    resyncAppState,
    onUnexpectedError,
    assertSessions,
    sendNode,
    relayMessage,
    sendReceipt,
    uploadPreKeys,
    getUSyncDevices,
    createParticipantNodes,
    sendPeerDataOperationMessage,
    fetchAccountReachoutTimelock,
    // OniSelf fork fix: needed by sendMessagesAgain() as fallback message
    // source for incoming retry receipts (see comment there).
    messageRetryManager,
  } = Neele;

  /** this mutex ensures that each retryRequest will wait for the previous one to finish */
  const retryMutex = make_mutex_1.makeMutex();

  const ownsMsgRetryCache = !config.msgRetryCounterCache;
  const ownsCallOfferCache = !config.callOfferCache;
  const ownsPlaceholderResendCache = !config.placeholderResendCache;

  const msgRetryCache =
    config.msgRetryCounterCache ||
    new node_cache_1.default({
      stdTTL: Defaults_1.DEFAULT_CACHE_TTLS.MSG_RETRY,
      useClones: false,
    });

  const callOfferCache =
    config.callOfferCache ||
    new node_cache_1.default({
      stdTTL: Defaults_1.DEFAULT_CACHE_TTLS.CALL_OFFER,
      useClones: false,
    });

  const placeholderResendCache =
    config.placeholderResendCache ||
    new node_cache_1.default({
      stdTTL: Defaults_1.DEFAULT_CACHE_TTLS.MSG_RETRY,
      useClones: false,
    });

  let sendActiveReceipts = false;
  /** 15-s-Timer der Platzhalter-Neuanforderungen, werden beim Schliessen abgebrochen */
  const pendingPdoTimers = new Set();
  /** eigene Platzhalter-Nachforderungen, die noch in ihrer Wartezeit sind; beim Beenden werden sie abgebrochen */
  const pendingPlaceholderResends = new Set();
  let placeholderResendsClosed = false;

  /**
   * <unavailable>-Arten, bei denen WhatsApp Web das Handy nicht um die Nachricht bittet (Upstream 7.2.2/7.2.3,
   * #3127/#3142): eingeschränkte Chats (sender_drop) und hosted-Konten beantwortet das Handy nie.
   */
  const EXCLUDED_PLACEHOLDER_UNAVAILABLE_TYPES = new Set([
    "sender_drop",
    "bot_unavailable_fanout",
    "hosted_unavailable_fanout",
    "view_once_unavailable_fanout",
    "view_once",
  ]);

  /** Grund, das Handy NICHT zu fragen (Text für messageStubParameters[1]), sonst undefined */
  const placeholderSkipReason = (node, messageTimestamp) => {
    const unavailable = WABinary_1.getBinaryNodeChild(node, "unavailable");
    if (unavailable) {
      if (unavailable.attrs?.hosted === "true") {
        return "hosted";
      }
      const unavailableType = unavailable.attrs?.type;
      if (unavailableType && EXCLUDED_PLACEHOLDER_UNAVAILABLE_TYPES.has(unavailableType)) {
        return unavailableType;
      }
    }
    const ts = Utils_1.toNumber(messageTimestamp);
    if (ts > 0 && Utils_1.unixTimestampSeconds() - ts > Defaults_1.PLACEHOLDER_MAX_AGE_SECONDS) {
      return "too_old";
    }
    return undefined;
  };

  /** Die Nachricht ist da: laufende Nachforderung sofort abbrechen (sie prüft nach der Wartezeit) */
  const cancelPlaceholderResend = (msgId) => {
    if (!msgId) {
      return;
    }
    pendingPlaceholderResends.delete(msgId);
    if (placeholderResendCache.get(msgId)) {
      placeholderResendCache.del(msgId);
    }
  };

  const normalizeOptionalJid = (jid) =>
    jid ? WABinary_1.jidNormalizedUser(jid) : "";

  const sendMessageAck = async ({ tag, attrs, content }, errorCode) => {
    const stanza = {
      tag: "ack",
      attrs: {
        id: attrs.id,
        to: attrs.from,
        class: tag,
      },
    };

    if (!!errorCode) {
      stanza.attrs.error = errorCode.toString();
    }

    if (!!attrs.participant) {
      stanza.attrs.participant = attrs.participant;
    }

    if (!!attrs.recipient) {
      stanza.attrs.recipient = attrs.recipient;
    }

    if (
      !!attrs.type &&
      (tag !== "message" ||
        WABinary_1.getBinaryNodeChild({ tag, attrs, content }, "unavailable") ||
        errorCode !== 0)
    ) {
      stanza.attrs.type = attrs.type;
    }

    if (
      tag === "message" &&
      WABinary_1.getBinaryNodeChild({ tag, attrs, content }, "unavailable")
    ) {
      stanza.attrs.from = authState.creds.me.id;
    }

    logger.debug({ recv: { tag, attrs }, sent: stanza.attrs }, "sent ack");
    await sendNode(stanza);
  };

  const offerCall = async (toJid, isVideo = false) => {
    const callId = crypto_1
      .randomBytes(16)
      .toString("hex")
      .toUpperCase()
      .substring(0, 64);
    const offerContent = [];
    offerContent.push({
      tag: "audio",
      attrs: { enc: "opus", rate: "16000" },
      content: undefined,
    });
    offerContent.push({
      tag: "audio",
      attrs: { enc: "opus", rate: "8000" },
      content: undefined,
    });
    if (isVideo) {
      offerContent.push({
        tag: "video",
        attrs: {
          enc: "vp8",
          dec: "vp8",
          orientation: "0",
          screen_width: "1920",
          screen_height: "1080",
          device_orientation: "0",
        },
        content: undefined,
      });
    }
    offerContent.push({
      tag: "net",
      attrs: { medium: "3" },
      content: undefined,
    });
    offerContent.push({
      tag: "capability",
      attrs: { ver: "1" },
      content: new Uint8Array([1, 4, 255, 131, 207, 4]),
    });
    offerContent.push({
      tag: "encopt",
      attrs: { keygen: "2" },
      content: undefined,
    });
    const encKey = crypto_1.randomBytes(32);
    const rawDevices = await getUSyncDevices([toJid], true, false);
    const devices = rawDevices.map(({ user, device }) =>
      WABinary_1.jidEncode(user, "s.whatsapp.net", device)
    );
    await assertSessions(devices, true);
    const { nodes: destinations, shouldIncludeDeviceIdentity } =
      await createParticipantNodes(
        devices,
        { call: { callKey: new Uint8Array(encKey) } },
        { count: "0" }
      );
    offerContent.push({ tag: "destination", attrs: {}, content: destinations });
    if (shouldIncludeDeviceIdentity) {
      offerContent.push({
        tag: "device-identity",
        attrs: {},
        content: Utils_1.encodeSignedDeviceIdentity(
          authState.creds.account,
          true
        ),
      });
    }
    const stanza = {
      tag: "call",
      attrs: {
        id: Utils_1.generateMessageIDV2(),
        to: toJid,
      },
      content: [
        {
          tag: "offer",
          attrs: {
            "call-id": callId,
            "call-creator": authState.creds.me.id,
          },
          content: offerContent,
        },
      ],
    };
    await query(stanza);
    return {
      id: callId,
      to: toJid,
    };
  };

  const rejectCall = async (callId, callFrom) => {
    const stanza = {
      tag: "call",
      attrs: {
        from: authState.creds.me.id,
        to: callFrom,
      },
      content: [
        {
          tag: "reject",
          attrs: {
            "call-id": callId,
            "call-creator": callFrom,
            count: "0",
          },
          content: undefined,
        },
      ],
    };

    await query(stanza);
  };

  const sendRetryRequest = async (node, forceIncludeKeys = false, retryReason = undefined) => {
    const { fullMessage } = Utils_1.decodeMessageNode(
      node,
      authState.creds.me.id,
      authState.creds.me.lid || ""
    );
    const { key: msgKey } = fullMessage;
    const msgId = msgKey.id;
    const key = `${msgId}:${msgKey?.participant}`;
    let retryCount = msgRetryCache.get(key) || 0;

    if (retryCount >= maxMsgRetryCount) {
      // Zaehler behalten: frueher wurde er hier geloescht, die naechste Zustellung derselben Nachricht
      // fing dadurch wieder bei 1 an — eine endlose Schleife (Upstream 7.2.2, #3107). Er laeuft mit der
      // Lebensdauer des Caches ab.
      logger.debug({ retryCount, msgId }, "reached retry limit, not asking again");
      return;
    }
    retryCount += 1;
    msgRetryCache.set(key, retryCount);

    const {
      account,
      signedPreKey,
      signedIdentityKey: identityKey,
    } = authState.creds;

    if (retryCount === 1) {
      // request a resend via phone — nicht bei eingeschränkten Chats, hosted-Konten oder Nachrichten älter
      // als 14 Tage (Upstream 7.2.2/7.2.3, #3127/#3142)
      const skip = placeholderSkipReason(node, fullMessage.messageTimestamp);
      if (skip) {
        logger.debug({ msgId, reason: skip }, "sendRetryRequest: not asking the phone");
      } else {
        // eine gescheiterte Anfrage ans Handy darf die Retry-Quittung nicht verhindern (wie Upstream 7.2.x)
        try {
          const requestId = await requestPlaceholderResend(msgKey);
          logger.debug(
            `sendRetryRequest: requested placeholder resend for message ${requestId}`
          );
        } catch (error) {
          logger.warn({ error, msgId }, "failed to request placeholder resend from phone");
        }
      }
    }

    const deviceIdentity = Utils_1.encodeSignedDeviceIdentity(account, true);

    await authState.keys.transaction(async () => {
      const receipt = {
        tag: "receipt",
        attrs: {
          id: msgId,
          type: "retry",
          to: node.attrs.from,
        },
        content: [
          {
            tag: "retry",
            attrs: {
              count: retryCount.toString(),
              id: node.attrs.id,
              t: node.attrs.t,
              v: "1",
              // Grund wie WhatsApp Web, unbekannt = kein Attribut (Upstream 7.2.2, #3113)
              ...(retryReason !== undefined ? { error: retryReason.toString() } : {}),
            },
          },
          {
            tag: "registration",
            attrs: {},
            content: Utils_1.encodeBigEndian(authState.creds.registrationId),
          },
        ],
      };

      if (node.attrs.recipient) {
        receipt.attrs.recipient = node.attrs.recipient;
      }

      if (node.attrs.participant) {
        receipt.attrs.participant = node.attrs.participant;
      }

      if (retryCount > 1 || forceIncludeKeys) {
        const { update, preKeys } = await Utils_1.getNextPreKeys(authState, 1);
        const [keyId] = Object.keys(preKeys);
        const key = preKeys[+keyId];
        const content = receipt.content;

        content.push({
          tag: "keys",
          attrs: {},
          content: [
            {
              tag: "type",
              attrs: {},
              content: Buffer.from(Defaults_1.KEY_BUNDLE_TYPE),
            },
            { tag: "identity", attrs: {}, content: identityKey.public },
            Utils_1.xmppPreKey(key, +keyId),
            Utils_1.xmppSignedPreKey(signedPreKey),
            { tag: "device-identity", attrs: {}, content: deviceIdentity },
          ],
        });
        ev.emit("creds.update", update);
      }

      await sendNode(receipt);

      logger.info({ msgAttrs: node.attrs, retryCount }, "sent retry receipt");
    }, "pre-key");
  };

  const handleEncryptNotification = async (node) => {
    const from = node.attrs.from;
    if (from === WABinary_1.S_WHATSAPP_NET) {
      const countChild = WABinary_1.getBinaryNodeChild(node, "count");
      if (!countChild) {
        // WhatsApp Web fuellt nur mit <count> nach (Upstream 7.2.0, #3011); vorher TypeError
        logger.debug({ node }, "encrypt notification without <count>, nothing to upload");
        return;
      }
      const count = +countChild.attrs.value;
      const shouldUploadMorePreKeys = count < Defaults_1.MIN_PREKEY_COUNT;
      logger.debug({ count, shouldUploadMorePreKeys }, "recv pre-key count");

      if (shouldUploadMorePreKeys) {
        await uploadPreKeys();
      }
    } else {
      const identityNode = WABinary_1.getBinaryNodeChild(node, "identity");
      if (identityNode) {
        logger.info({ jid: from }, "identity changed");
        // not handling right now
        // signal will override new identity anyway
      } else {
        logger.info({ node }, "unknown encrypt notification");
      }
    }
  };

  const handleGroupNotification = (
    participant,
    child,
    msg,
    participantPhoneNumber,
    mode,
    participantUsername
  ) => {
    if (participant && participant.endsWith("@lid") && participantPhoneNumber) {
      participant = participantPhoneNumber;
    }

    const participantNode = WABinary_1.getBinaryNodeChild(child, "participant");

    const participantJid = participantNode
      ? [participantNode]
          .map((p) => {
            const { jid, lid, phone_number } = p.attrs;

            if (phone_number && phone_number.endsWith("@s.whatsapp.net")) {
              return phone_number;
            }

            if (jid && (0, WABinary_1.isJidUser)(jid)) {
              return jid;
            }

            if (phone_number) {
              return (0, WABinary_1.jidNormalizedUser)(phone_number);
            }

            if (lid && lid.endsWith("@lid")) {
              return lid;
            }

            return null;
          })
          .filter(Boolean)[0]
      : null;

    msg.participant_pn = participantPhoneNumber;
    if (participantPhoneNumber) {
      msg.key = {
        ...(msg.key || {}),
        participant: participantPhoneNumber,
      };
    }

    switch (child.tag) {
      case "create":
        const metadata = groups_1.extractGroupMetadata(child);
        msg.messageStubType = Types_1.WAMessageStubType.GROUP_CREATE;
        msg.messageStubParameters = [metadata.subject];
        msg.key = { participant: metadata.owner, participantUsername: metadata.ownerUsername };
        ev.emit("chats.upsert", [
          {
            id: metadata.id,
            name: metadata.subject,
            conversationTimestamp: metadata.creation,
          },
        ]);
        ev.emit("groups.upsert", [
          {
            ...metadata,
            author: participant,
            authorPn: participantPhoneNumber,
            authorUsername: participantUsername,
          },
        ]);
        break;
      case "delete":
        msg.messageStubType =
          Types_1.WAMessageStubType.COMMUNITY_PARENT_GROUP_DELETED;
        msg.messageStubParameters = [participantJid, "delete"];
        break;
      case "ephemeral":
      case "not_ephemeral":
        msg.message = {
          protocolMessage: {
            type: WAProto_1.proto.Message.ProtocolMessage.Type
              .EPHEMERAL_SETTING,
            ephemeralExpiration: +(child.attrs.expiration || 0),
          },
        };
        break;
      case "modify":
        const oldNumber = WABinary_1.getBinaryNodeChildren(
          child,
          "participant"
        ).map((p) => p.attrs.jid);
        msg.messageStubParameters = oldNumber || [];
        msg.messageStubType =
          Types_1.WAMessageStubType.GROUP_PARTICIPANT_CHANGE_NUMBER;
        break;
      case "promote":
      case "demote":
      case "remove":
      case "add":
      case "leave":
        let stubType = `GROUP_PARTICIPANT_${child.tag.toUpperCase()}`;
        if (child.attrs?.reason === "linked_group_join") {
          stubType = "GROUP_PARTICIPANT_LINKED_GROUP_JOIN";
        }
        msg.messageStubType = Types_1.WAMessageStubType[stubType];
        const participants = (0, WABinary_1.getBinaryNodeChildren)(
          child,
          "participant"
        )
          .map((p) => {
            const { jid, lid, phone_number } = p.attrs;
            if (phone_number && phone_number.endsWith("@s.whatsapp.net")) {
              return phone_number;
            }
            if (jid && jid.endsWith("@s.whatsapp.net")) {
              return jid;
            }
            if (lid && lid.endsWith("@lid")) {
            }
            return null;
          })
          .filter(Boolean);

        if (
          participants.length === 1 &&
          // if recv. "remove" message and sender removed themselves
          // mark as left
          WABinary_1.areJidsSameUser(participants[0], participant) &&
          child.tag === "remove"
        ) {
          msg.messageStubType =
            Types_1.WAMessageStubType.GROUP_PARTICIPANT_LEAVE;
        }
        msg.messageStubParameters = participants;
        break;
      case "subject":
        msg.messageStubType = Types_1.WAMessageStubType.GROUP_CHANGE_SUBJECT;
        msg.messageStubType =
          Types_1.WAMessageStubType.COMMUNITY_PARENT_GROUP_SUBJECT_CHANGED;
        msg.messageStubParameters = [child.attrs.subject, participantJid];
        break;
      case "description":
        const description = WABinary_1.getBinaryNodeChild(
          child,
          "body"
        )?.content?.toString();
        msg.messageStubType =
          Types_1.WAMessageStubType.GROUP_CHANGE_DESCRIPTION;
        msg.messageStubType =
          Types_1.WAMessageStubType.COMMUNITY_CHANGE_DESCRIPTION;
        msg.messageStubParameters = description ? [description] : undefined;

        break;
      case "announcement":
      case "not_announcement":
        msg.messageStubType = Types_1.WAMessageStubType.GROUP_CHANGE_ANNOUNCE;
        msg.messageStubParameters = [
          child.tag === "announcement" ? "on" : "off",
        ];
        break;
      case "locked":
      case "unlocked":
        msg.messageStubType = Types_1.WAMessageStubType.GROUP_CHANGE_RESTRICT;
        msg.messageStubParameters = [child.tag === "locked" ? "on" : "off"];
        break;
      case "invite":
        msg.messageStubType =
          Types_1.WAMessageStubType.GROUP_CHANGE_INVITE_LINK;
        msg.messageStubParameters = [child.attrs.code];
        break;
      case "member_add_mode":
        const addMode = child.content;
        if (addMode) {
          msg.messageStubType = Types_1.WAMessageStubType.GROUP_MEMBER_ADD_MODE;
          msg.messageStubParameters = [addMode.toString()];
        }
        break;
      case "membership_approval_mode":
        const approvalMode = WABinary_1.getBinaryNodeChild(child, "group_join");
        if (approvalMode) {
          msg.messageStubType =
            Types_1.WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE;
          msg.messageStubParameters = [approvalMode.attrs.state];
        }
        break;
      case "created_membership_requests":
        msg.messageStubType =
          Types_1.WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD;
        msg.messageStubParameters = [
          participantJid,
          "created",
          child.attrs.request_method,
        ];
        break;
      case "revoked_membership_requests":
        const isDenied = WABinary_1.areJidsSameUser(
          participantJid,
          participant
        );
        msg.messageStubType =
          Types_1.WAMessageStubType.GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD;
        msg.messageStubParameters = [
          participantJid,
          isDenied ? "revoked" : "rejected",
        ];
        break;
      case "link":
      case "unlink":
        const type = child.attrs?.unlink_type || child.attrs?.link_type;
        const stubMap = {
          parent_group:
            Types_1.WAMessageStubType[
              `COMMUNITY_${child.tag.toUpperCase()}_PARENT_GROUP`
            ],
          sibling_group:
            Types_1.WAMessageStubType[
              `COMMUNITY_${child.tag.toUpperCase()}_SIBLING_GROUP`
            ],
          sub_group:
            Types_1.WAMessageStubType[
              `COMMUNITY_${child.tag.toUpperCase()}_SUB_GROUP`
            ],
        };
        const groups = WABinary_1.getBinaryNodeChildren(child, "group")
          .map((g) => g.attrs?.jid || g.attrs?.subject || "")
          .filter((x) => x);
        msg.messageStubType =
          stubMap?.[type] ||
          Types_1.WAMessageStubType[
            `COMMUNITY_${child.tag.toUpperCase()}_PARENT_GROUP`
          ];
        msg.messageStubParameters = [participantJid, child.tag, groups];
        break;
      case "linked_group_promote":
      case "linked_group_demote":
        const stubtype = `COMMUNITY_PARTICIPANT_${child.tag
          .split("_")[2]
          .toUpperCase()}`;
        const participantS =
          mode === "lid"
            ? WABinary_1.getBinaryNodeChildren(child, "participant").map(
                (p) => p.attrs.phone_number
              )
            : WABinary_1.getBinaryNodeChildren(child, "participant").map(
                (p) => p.attrs.jid
              );
        msg.messageStubType = Types_1.WAMessageStubType[stubtype];
        msg.messageStubParameters = participantS;
        break;
      case "created_sub_group_suggestion":
        msg.messageStubType =
          Types_1.WAMessageStubType.SUGGESTED_SUBGROUP_ANNOUNCE;
        msg.messageStubParameters = [participantJid, "add"];
        break;
      case "revoked_sub_group_suggestions":
        const res = WABinary_1.getBinaryNodeChildren(
          child,
          "sub_group_suggestions"
        );
        const reason = res[0]?.attrs?.reason;
        if (reason === "approved")
          msg.messageStubType = Types_1.WAMessageStubType.GROUP_CREATE;
        else
          msg.messageStubType = Types_1.WAMessageStubType.GENERIC_NOTIFICATION;
        msg.messageStubParameters = [participantJid, reason];
        break;
      default:
        logger.warn(child.tag, "Unhandled group node");
        break;
    }
  };

  const handleNewsletterNotification = (id, node) => {
    const messages = WABinary_1.getBinaryNodeChild(node, "messages");
    const message = WABinary_1.getBinaryNodeChild(node, "message");
    const serverId = node.attrs.server_id;

    const reactionsList = WABinary_1.getBinaryNodeChild(node, "reactions");
    const viewsList = WABinary_1.getBinaryNodeChildren(node, "views_count");

    if (reactionsList) {
      const reactions = WABinary_1.getBinaryNodeChildren(
        reactionsList,
        "reaction"
      );

      if (reactions.length === 0) {
        ev.emit("newsletter.reaction", {
          id,
          newsletter_server_id: serverId,
          reaction: {
            removed: true,
          },
        });
      }

      reactions.forEach((item) => {
        ev.emit("newsletter.reaction", {
          id,
          newsletter_server_id: serverId,
          reaction: {
            code: item.attrs?.code,
            count: +item.attrs.count,
          },
        });
      });
    }

    if (viewsList.length) {
      viewsList.forEach((item) => {
        ev.emit("newsletter.view", {
          id,
          newsletter_server_id: serverId,
          count: +item.attrs.count,
        });
      });
    }
  };

  const handleReachoutTimelockNotification = (payload) => {
    if (!payload) {
      logger.warn("reachout timelock notification missing payload");
      return;
    }

    if (!payload.is_active) {
      logger.info("reachout timelock restriction lifted");
      ev.emit("connection.update", {
        reachoutTimeLock: {
          isActive: false,
          enforcementType: Types_1.ReachoutTimelockEnforcementType.DEFAULT,
        },
      });
      return;
    }

    const timeEnforcementEnds = payload.time_enforcement_ends
      ? new Date(Number.parseInt(payload.time_enforcement_ends, 10) * 1000)
      : new Date(Date.now() + 60_000);
    const enforcementType = isValidEnforcementType(payload.enforcement_type)
      ? payload.enforcement_type
      : Types_1.ReachoutTimelockEnforcementType.DEFAULT;

    logger.info(
      { enforcementType, timeEnforcementEnds },
      "reachout timelock restriction set"
    );
    ev.emit("connection.update", {
      reachoutTimeLock: {
        isActive: true,
        timeEnforcementEnds,
        enforcementType,
      },
    });
  };

  const handleMessageCappingNotification = (payload) => {
    if (!payload) {
      logger.warn("message capping notification missing payload");
      return;
    }

    logger.info({ payload }, "received message capping update");
    ev.emit("message-capping.update", payload);
  };

  const handleMexNotification = async (id, node) => {
    const updateNode = !node || node.content ? null : WABinary_1.getBinaryNodeChild(node, "update") || WABinary_1.getAllBinaryNodeChildren(node)[0];
    const payloadNode = node?.content ? node : updateNode;
    if (!payloadNode?.content) {
      logger.warn({ node }, "Invalid mex newsletter notification");
      return;
    }

    let content;
    try {
      const payloadContent = payloadNode.content;
      if (Array.isArray(payloadContent)) {
        logger.warn({ payloadNode }, "Invalid mex newsletter notification payload format");
        return;
      }

      const contentBuf = typeof payloadContent === "string"
        ? Buffer.from(payloadContent, "binary")
        : Buffer.from(payloadContent);
      content = JSON.parse(contentBuf.toString());
    } catch (error) {
      logger.error({ err: error, node }, "Failed to parse mex newsletter notification");
      return;
    }

    const operation = content?.operation || payloadNode?.attrs?.op_name || node?.attrs?.op_name;
    if (Array.isArray(content?.errors) && content.errors.length) {
      logger.warn({ errors: content.errors, operation }, "mex notification has GQL errors");
      return;
    }

    const data = content?.data || {};

    if (operation === "NotificationUserReachoutTimelockUpdate") {
      handleReachoutTimelockNotification(data.xwa2_notify_account_reachout_timelock);
      return;
    }

    if (operation === "MessageCappingInfoNotification") {
      handleMessageCappingNotification(data.xwa2_notify_new_chat_messages_capping_info_update);
      return;
    }

    const linkedProfiles = content?.data?.[Types_1.XWAPathsMexUpdates.LINKED_PROFILES];
    const updates = content?.updates || (linkedProfiles ? [linkedProfiles] : undefined);

    if (operation === Types_1.MexUpdatesOperations.LINKED_PROFILES) {
      const mappings = [];
      for (const update of updates || []) {
        const lid = normalizeOptionalJid(update?.jid);
        const addedProfiles = Array.isArray(update?.added_profiles) ? update.added_profiles : [];
        for (const profile of addedProfiles) {
          const pn = normalizeOptionalJid(typeof profile === "string" ? profile : (profile?.pn || profile?.jid || ""));
          if (lid && pn) {
            const mapping = { lid, pn };
            ev.emit("lid-mapping.update", mapping);
            mappings.push(mapping);
          }
        }
      }

      if (mappings.length && signalRepository?.lidMapping?.storeLIDPNMappings) {
        await signalRepository.lidMapping.storeLIDPNMappings(mappings);
      }
      if (mappings.length && signalRepository?.migrateSession) {
        for (const mapping of mappings) {
          await signalRepository.migrateSession(mapping.pn, mapping.lid);
        }
      }
      return;
    }

    let contentPath;
    let action;

    if (operation === Types_1.MexOperations.UPDATE) {
      contentPath = content.data[Types_1.XWAPaths.METADATA_UPDATE];

      ev.emit("newsletter-settings.update", {
        id,
        update: contentPath.thread_metadata.settings,
      });
    } else if (operation === Types_1.MexUpdatesOperations.GROUP_LIMIT_SHARING) {
      contentPath =
        content.data[Types_1.XWAPathsMexUpdates.GROUP_SHARING_CHANGE];

      ev.emit("limit-sharing.update", {
        id,
        author: contentPath.updated_by?.pn
          ? contentPath.updated_by.pn
          : contentPath.updated_by.id,
        action: `${
          contentPath.properties.limit_sharing.limit_sharing_enabled
            ? "on"
            : "off"
        }`,
        trigger: contentPath.properties.limit_sharing.limit_sharing_trigger,
        update_time: contentPath.update_time,
      });
    } else if (operation === Types_1.MexUpdatesOperations.OWNER_COMMUNITY) {
      contentPath =
        content.data[Types_1.XWAPathsMexUpdates.COMMUNITY_OWNER_CHANGE];

      ev.emit("community-owner.update", {
        id,
        author: contentPath.updated_by?.pn
          ? contentPath.updated_by.pn
          : contentPath.updated_by.id,
        user: contentPath.role_updates[0].user?.pn
          ? contentPath.role_updates[0].user.pn
          : contentPath.role_updates[0].user.jid,
        new_role: contentPath.role_updates[0].new_role,
        update_time: contentPath.update_time,
      });
    } else {
      if (operation === Types_1.MexOperations.PROMOTE) {
        action = "promote";
        contentPath = content.data[Types_1.XWAPaths.PROMOTE];
      } else {
        action = "demote";
        contentPath = content.data[Types_1.XWAPaths.DEMOTE];
      }

      ev.emit("newsletter-participants.update", {
        id,
        author: contentPath.actor.pn,
        user: contentPath.user.pn,
        new_role: contentPath.user_new_role,
        action,
      });
    }
  };

  const processNotification = async (node) => {
    const result = {};
    const [child] = WABinary_1.getAllBinaryNodeChildren(node);
    const nodeType = node.attrs.type;
    const from = WABinary_1.jidNormalizedUser(node.attrs.from);

    switch (nodeType) {
      case "privacy_token":
        const tokenList = WABinary_1.getBinaryNodeChildren(child, "token");
        for (const { attrs, content } of tokenList) {
          const jid = attrs.jid;
          ev.emit("chats.update", [
            {
              id: jid,
              tcToken: content,
            },
          ]);
          logger.debug({ jid }, "got privacy token update");
        }
        break;
      case "w:gp2":
        const mode = node.attrs.addressing_mode;
        handleGroupNotification(
          node.attrs.participant,
          child,
          result,
          node.attrs.participant_pn,
          mode,
          node.attrs.participant_username
        );
        break;
      case "newsletter": {
        const newsletterChildren = WABinary_1.getAllBinaryNodeChildren(node);
        const nodesToHandle = newsletterChildren.length
          ? newsletterChildren
          : child
          ? [child]
          : [];

        for (const newsletterChild of nodesToHandle) {
          handleNewsletterNotification(node.attrs.from, newsletterChild);
        }
        break;
      }
      case "mex":
        await handleMexNotification(node.attrs.from, child);
        break;
      case "mediaretry":
        const event = Utils_1.decodeMediaRetryNode(node);
        ev.emit("messages.media-update", [event]);
        break;
      case "encrypt":
        await handleEncryptNotification(node);
        break;
      case "devices":
        const devices = WABinary_1.getBinaryNodeChildren(child, "device");
        if (
          WABinary_1.areJidsSameUser(child.attrs.jid, authState.creds.me.id)
        ) {
          const deviceJids = devices.map((d) => d.attrs.jid);
          logger.info({ deviceJids }, "got my own devices");
        } else if (child.attrs.jid) {
          // OniSelf fork fix: a CONTACT changed devices. Force-refresh their
          // device list (bypass the 5-min USER_DEVICES cache) so the next send
          // reaches the new/changed device immediately instead of leaving it on
          // WhatsApp's "Waiting for this message" until the cache expires.
          // Benign + fail-safe: worst case is one extra usync query.
          try {
            await getUSyncDevices([child.attrs.jid], false, false);
            logger.info({ jid: child.attrs.jid }, "refreshed contact devices after change");
          } catch (e) {
            logger.debug({ e }, "contact device refresh failed (non-fatal)");
          }
        }
        break;
      case "server_sync":
        // alle genannten Sammlungen, nicht nur die erste (Upstream 7.2.0, #3019)
        const collections = [
          ...new Set(
            WABinary_1.getBinaryNodeChildren(node, "collection")
              .map(({ attrs }) => attrs.name)
              .filter(Boolean)
          ),
        ];
        if (collections.length) {
          await resyncAppState(collections, false);
        }
        break;
      case "picture":
        const setPicture = WABinary_1.getBinaryNodeChild(node, "set");
        const delPicture = WABinary_1.getBinaryNodeChild(node, "delete");
        ev.emit("contacts.update", [
          {
            id:
              WABinary_1.jidNormalizedUser(node?.attrs?.from) ||
              (setPicture || delPicture)?.attrs?.hash ||
              "",
            imgUrl: setPicture ? "changed" : "removed",
          },
        ]);
        if (WABinary_1.isJidGroup(from)) {
          const node = setPicture || delPicture;
          result.messageStubType = Types_1.WAMessageStubType.GROUP_CHANGE_ICON;
          if (setPicture) {
            result.messageStubParameters = [setPicture.attrs.id];
          }
          result.participant = node?.attrs?.author;
          result.key = {
            ...(result.key || {}),
            participant: setPicture?.attrs?.author,
          };
        }
        break;
      case "account_sync":
        if (child.tag === "disappearing_mode") {
          const newDuration = +child.attrs.duration;
          const timestamp = +child.attrs.t;
          logger.info({ newDuration }, "updated account disappearing mode");
          ev.emit("creds.update", {
            accountSettings: {
              ...authState.creds.accountSettings,
              defaultDisappearingMode: {
                ephemeralExpiration: newDuration,
                ephemeralSettingTimestamp: timestamp,
              },
            },
          });
        } else if (child.tag === "blocklist") {
          const blocklists = WABinary_1.getBinaryNodeChildren(child, "item");
          for (const { attrs } of blocklists) {
            const blocklist = [attrs.jid];
            const type = attrs.action === "block" ? "add" : "remove";
            ev.emit("blocklist.update", { blocklist, type });
          }
        }
        break;
      case "link_code_companion_reg":
        const linkCodeCompanionReg = WABinary_1.getBinaryNodeChild(
          node,
          "link_code_companion_reg"
        );
        // refresh_code: am Handy wurde ein falscher Code eingegeben. Einmal melden (pairingCodeRefresh), aber nur bei
        // laufender eigener Anfrage und passender Kennung; KEIN neuer Code von selbst (2.8.0, Logik nach whatsmeow #1405)
        if (linkCodeCompanionReg?.attrs.stage === "refresh_code") {
          const refreshRef = WABinary_1.getBinaryNodeChildBuffer(
            linkCodeCompanionReg,
            "link_code_pairing_ref"
          );
          Neele.handlePairingCodeRefresh?.(
            refreshRef ? Buffer.from(refreshRef).toString("base64") : undefined
          );
          break;
        }
        // nur primary_hello traegt die Schluessel des Handys; fruehere Meldungen
        // endeten sonst mit „Invalid buffer“ (Upstream 7.2.2, #3104)
        if (linkCodeCompanionReg?.attrs.stage !== "primary_hello") {
          logger.debug(
            { stage: linkCodeCompanionReg?.attrs.stage },
            "ignoring link code notification without primary_hello"
          );
          break;
        }
        const ref = toRequiredBuffer(
          WABinary_1.getBinaryNodeChildBuffer(
            linkCodeCompanionReg,
            "link_code_pairing_ref"
          )
        );
        // gehört nicht zur laufenden Code-Anfrage (frühere Anfrage oder fremd): ignorieren, der wartende Code bleibt gültig
        const pendingRef = Neele.getPendingPairingRef?.();
        if (pendingRef && ref.toString("base64") !== pendingRef) {
          logger.warn("ignoring primary_hello with a foreign pairing ref");
          break;
        }
        const primaryIdentityPublicKey = toRequiredBuffer(
          WABinary_1.getBinaryNodeChildBuffer(
            linkCodeCompanionReg,
            "primary_identity_pub"
          )
        );
        const primaryEphemeralPublicKeyWrapped = toRequiredBuffer(
          WABinary_1.getBinaryNodeChildBuffer(
            linkCodeCompanionReg,
            "link_code_pairing_wrapped_primary_ephemeral_pub"
          )
        );
        const codePairingPublicKey = await decipherLinkPublicKey(
          primaryEphemeralPublicKeyWrapped
        );
        const companionSharedKey = Utils_1.Curve.sharedKey(
          authState.creds.pairingEphemeralKeyPair.private,
          codePairingPublicKey
        );
        const random = crypto_1.randomBytes(32);
        const linkCodeSalt = crypto_1.randomBytes(32);

        const linkCodePairingExpanded = await Utils_1.hkdf(
          companionSharedKey,
          32,
          {
            salt: linkCodeSalt,
            info: "link_code_pairing_key_bundle_encryption_key",
          }
        );

        const encryptPayload = Buffer.concat([
          Buffer.from(authState.creds.signedIdentityKey.public),
          primaryIdentityPublicKey,
          random,
        ]);
        const encryptIv = crypto_1.randomBytes(12);
        const encrypted = Utils_1.aesEncryptGCM(
          encryptPayload,
          linkCodePairingExpanded,
          encryptIv,
          Buffer.alloc(0)
        );
        const encryptedPayload = Buffer.concat([
          linkCodeSalt,
          encryptIv,
          encrypted,
        ]);
        const identitySharedKey = Utils_1.Curve.sharedKey(
          authState.creds.signedIdentityKey.private,
          primaryIdentityPublicKey
        );
        const identityPayload = Buffer.concat([
          companionSharedKey,
          identitySharedKey,
          random,
        ]);

        authState.creds.advSecretKey = (
          await Utils_1.hkdf(identityPayload, 32, { info: "adv_secret" })
        ).toString("base64");

        await query({
          tag: "iq",
          attrs: {
            to: WABinary_1.S_WHATSAPP_NET,
            type: "set",
            id: Neele.generateMessageTag(),
            xmlns: "md",
          },
          content: [
            {
              tag: "link_code_companion_reg",
              attrs: {
                jid: authState.creds.me.id,
                stage: "companion_finish",
              },
              content: [
                {
                  tag: "link_code_pairing_wrapped_key_bundle",
                  attrs: {},
                  content: encryptedPayload,
                },
                {
                  tag: "companion_identity_public",
                  attrs: {},
                  content: authState.creds.signedIdentityKey.public,
                },
                {
                  tag: "link_code_pairing_ref",
                  attrs: {},
                  content: ref,
                },
              ],
            },
          ],
        });

        // Verknüpft ist das Gerät erst mit pair-success (setzt registered, Konto und Gerätenummer). Stünde registered schon hier auf true,
        // bekäme eine jetzt abgebrochene Kopplung nie wieder einen Code. Das neue advSecretKey muss aber gespeichert werden.
        ev.emit("creds.update", authState.creds);
    }

    if (Object.keys(result).length) {
      return result;
    }
  };

  async function decipherLinkPublicKey(data) {
    const buffer = toRequiredBuffer(data);
    const salt = buffer.slice(0, 32);
    const secretKey = await Utils_1.derivePairingCodeKey(
      authState.creds.pairingCode,
      salt
    );
    const iv = buffer.slice(32, 48);
    const payload = buffer.slice(48, 80);
    return Utils_1.aesDecryptCTR(payload, secretKey, iv);
  }

  function toRequiredBuffer(data) {
    if (data === undefined) {
      throw new boom_1.Boom("Invalid buffer", { statusCode: 400 });
    }
    return data instanceof Buffer ? data : Buffer.from(data);
  }

  const willSendMessageAgain = (id, participant) => {
    const key = `${id}:${participant}`;
    const retryCount = msgRetryCache.get(key) || 0;
    return retryCount < maxMsgRetryCount;
  };

  const updateSendMessageAgainCount = (id, participant) => {
    const key = `${id}:${participant}`;
    const newValue = (msgRetryCache.get(key) || 0) + 1;
    msgRetryCache.set(key, newValue);
  };

  const sendMessagesAgain = async (key, ids, retryNode, receiptNode) => {
    // ╭─ OniSelf fork fix (bug ≤2.2.26, shipped in 2.2.27) ───────────────────╮
    // │ BUG: this fork populates messageRetryManager's recent-message cache  │
    // │ on every outgoing send (enableRecentMessageCache defaults to true,   │
    // │ see messages-send.js "addRecentMessage") but never read it back      │
    // │ here. With the default `getMessage: async () => undefined` every     │
    // │ incoming retry receipt from a peer died with "recv retry request,    │
    // │ but message not available" — the recipient stayed stuck on           │
    // │ WhatsApp's "Waiting for this message" placeholder forever.           │
    // │ Upstream Baileys consults the recent-message cache as fallback;      │
    // │ this restores exactly that behaviour. No security check is touched:  │
    // │ we only re-encrypt a message WE sent moments ago for the SAME        │
    // │ recipient, via the normal relayMessage path below.                   │
    // ╰───────────────────────────────────────────────────────────────────────╯
    const msgs = await Promise.all(
      ids.map(async (id) => {
        const msg = await getMessage({ ...key, id });
        if (msg) return msg;
        const recent = messageRetryManager?.getRecentMessage(key.remoteJid, id);
        return recent?.message;
      })
    );
    const remoteJid = key.remoteJid;
    const participant = key.participant || remoteJid;

    // if it's the primary jid sending the request
    // just re-send the message to everyone
    // prevents the first message decryption failure
    // (wie WhiskeySockets: Hauptgeraet -> an alle, Zweitgeraet -> gezielt. Ein gezielter
    // Gruppen-Resend an "<nummer>@lid" ohne Geraeteteil kam im Live-Test nicht an.)
    const sendToAll = !WABinary_1.jidDecode(participant)?.device;
    // ONIMAI(retry-lid): dasselbe Geraet hat zwei Adressen (LID + Telefonnummer). Der
    // Retry kommt meist ueber die LID, der normale Sendeweg (auch "an alle") nimmt in
    // diesem Fork aber die Nummer. Wurde nur die LID-Session erneuert, lief die Nachricht
    // wieder ueber die alte, fuer das Geraet unlesbare Nummern-Session. Beide frisch.
    const retrySessionJids = [participant];
    try {
      const decodedParticipant = WABinary_1.jidDecode(participant);
      const mapping = signalRepository?.lidMapping;
      if (decodedParticipant?.user && mapping) {
        let counterpart = null;
        if (WABinary_1.isLidUser(participant)) {
          counterpart = await mapping.getPNForLID?.(`${decodedParticipant.user}@lid`);
        } else if (WABinary_1.isJidUser(participant)) {
          counterpart = await mapping.getLIDForPN?.(`${decodedParticipant.user}@s.whatsapp.net`);
        }
        const decodedCounterpart = counterpart ? WABinary_1.jidDecode(counterpart) : null;
        if (decodedCounterpart?.user && decodedCounterpart.user !== decodedParticipant.user) {
          retrySessionJids.push(
            WABinary_1.jidEncode(decodedCounterpart.user, decodedCounterpart.server, decodedParticipant.device)
          );
        }
      }
    } catch (_error) {
      /* ohne Zuordnung bleibt es bei der Adresse aus dem Retry */
    }
    // ONIMAI(retry-bundle): Schluessel aus der Retry-Anfrage selbst (s. o.) fuer die
    // Adresse aus dem Retry; die zweite Adresse holt wie bisher frisch vom Server
    // (ein Einmal-Prekey darf nicht fuer zwei Sessions benutzt werden).
    let injectedFromBundle = false;
    const bundle = receiptNode ? onimaiBundleFromRetryReceipt(receiptNode) : null;
    if (bundle) {
      try {
        await signalRepository.injectE2ESession({ jid: participant, session: bundle });
        injectedFromBundle = true;
      } catch (error) {
        logger.warn({ error: error?.message, participant }, "failed to inject session from retry receipt");
      }
    }
    const sessionJidsToFetch = injectedFromBundle ? retrySessionJids.slice(1) : retrySessionJids;
    if (sessionJidsToFetch.length) {
      await assertSessions(sessionJidsToFetch, true);
    }

    if (WABinary_1.isJidGroup(remoteJid)) {
      await authState.keys.set({ "sender-key-memory": { [remoteJid]: null } });
    }

    logger.debug(
      { participant, sendToAll },
      "forced new session for retry recp"
    );

    for (const [i, msg] of msgs.entries()) {
      if (msg) {
        updateSendMessageAgainCount(ids[i], participant);
        const msgRelayOpts = { messageId: ids[i] };

        if (sendToAll) {
          // Geraeteliste im Einzelchat frisch (wie Upstream). In Gruppen haette das die
          // Listen ALLER Mitglieder neu abgefragt — je Retry (rate-overlimit); die Liste
          // des Anfragenden haelt der devices-Hinweis (2.2.29) ohnehin aktuell.
          if (!WABinary_1.isJidGroup(remoteJid)) {
            msgRelayOpts.useUserDevicesCache = false;
          }
        } else {
          msgRelayOpts.participant = {
            jid: participant,
            count: +retryNode.attrs.count,
          };
        }

        await relayMessage(key.remoteJid, msg, msgRelayOpts);
        onimaiRetryLog("resent", {
          jid: key.remoteJid,
          id: ids[i],
          participant,
          count: retryNode?.attrs?.count,
          to: sendToAll ? "all" : "device",
          keys: injectedFromBundle ? "receipt" : "server",
        });
      } else {
        logger.debug(
          { jid: key.remoteJid, id: ids[i] },
          "recv retry request, but message not available"
        );
        onimaiRetryLog("missing", { jid: key.remoteJid, id: ids[i], participant, count: retryNode?.attrs?.count });
      }
    }
  };

  const handleReceipt = async (node) => {
    const { attrs, content } = node;
    const isLid = attrs.from.includes("lid");
    const isNodeFromMe = WABinary_1.areJidsSameUser(
      attrs.participant || attrs.from,
      isLid ? authState.creds.me?.lid : authState.creds.me?.id
    );
    const remoteJid =
      !isNodeFromMe || WABinary_1.isJidGroup(attrs.from)
        ? attrs.from
        : attrs.recipient;
    const fromMe =
      !attrs.recipient ||
      ((attrs.type === "retry" || attrs.type === "sender") && isNodeFromMe);

    const key = {
      remoteJid,
      id: "",
      fromMe,
      participant: attrs.participant,
    };

    if (shouldIgnoreJid(remoteJid) && remoteJid !== "@s.whatsapp.net") {
      logger.debug({ remoteJid }, "ignoring receipt from jid");
      await sendMessageAck(node);
      return;
    }

    const ids = [attrs.id];
    if (Array.isArray(content)) {
      const items = WABinary_1.getBinaryNodeChildren(content[0], "item");
      ids.push(...items.map((i) => i.attrs.id));
    }

    try {
      await Promise.all([
        processingMutex.mutex(async () => {
          const status = Utils_1.getStatusFromReceiptType(attrs.type);

          if (
            typeof status !== "undefined" &&
            // basically, we only want to know when a message from us has been delivered to/read by the other person
            // or another device of ours has read some messages
            (status >= WAProto_1.proto.WebMessageInfo.Status.SERVER_ACK ||
              !isNodeFromMe)
          ) {
            if (
              WABinary_1.isJidGroup(remoteJid) ||
              WABinary_1.isJidStatusBroadcast(remoteJid)
            ) {
              if (attrs.participant) {
                const updateKey =
                  status === WAProto_1.proto.WebMessageInfo.Status.DELIVERY_ACK
                    ? "receiptTimestamp"
                    : "readTimestamp";
                ev.emit(
                  "message-receipt.update",
                  ids.map((id) => ({
                    key: { ...key, id },
                    receipt: {
                      userJid: WABinary_1.jidNormalizedUser(attrs.participant),
                      [updateKey]: +attrs.t,
                    },
                  }))
                );
              }
            } else {
              ev.emit(
                "messages.update",
                ids.map((id) => ({
                  key: { ...key, id },
                  update: { status },
                }))
              );
            }
          }

          if (attrs.type === "retry") {
            // correctly set who is asking for the retry
            key.participant = key.participant || attrs.from;
            const retryNode = WABinary_1.getBinaryNodeChild(node, "retry");

            if (willSendMessageAgain(ids[0], key.participant)) {
              if (key.fromMe) {
                try {
                  logger.debug({ attrs, key }, "recv retry request");
                  await sendMessagesAgain(key, ids, retryNode, node);
                } catch (error) {
                  logger.error(
                    { key, ids, trace: error.stack },
                    "error in sending message again"
                  );
                  onimaiRetryLog("failed", {
                    jid: key.remoteJid,
                    id: ids[0],
                    participant: key.participant,
                    error: String(error?.message || error).slice(0, 120),
                  });
                }
              } else {
                logger.info(
                  { attrs, key },
                  "recv retry for not fromMe message"
                );
              }
            } else {
              logger.info(
                { attrs, key },
                "will not send message again, as sent too many times"
              );
              onimaiRetryLog("limit", { jid: key.remoteJid, id: ids[0], participant: key.participant });
            }
          }
        }),
      ]);
    } finally {
      await sendMessageAck(node);
    }
  };

  const handleNotification = async (node) => {
    const remoteJid = node.attrs.from;

    if (shouldIgnoreJid(remoteJid) && remoteJid !== "@s.whatsapp.net") {
      logger.debug({ remoteJid, id: node.attrs.id }, "ignored notification");
      await sendMessageAck(node);
      return;
    }

    try {
      await Promise.all([
        processingMutex.mutex(async () => {
          const msg = await processNotification(node);

          if (msg) {
            const fromMe = WABinary_1.areJidsSameUser(
              node.attrs.participant || remoteJid,
              authState.creds.me.id
            );
            msg.key = {
              remoteJid,
              fromMe,
              participant: node.attrs.participant,
              participantUsername: node.attrs.participant_username,
              id: node.attrs.id,
              ...(msg.key || {}),
            };
            msg.participant = msg.participant
              ? msg.participant
              : node.attrs.participant;
            msg.messageTimestamp = +node.attrs.t;
            const fullMsg = WAProto_1.proto.WebMessageInfo.fromObject(msg);
            await upsertMessage(fullMsg, "append");
          }
        }),
      ]);
    } finally {
      await sendMessageAck(node);
    }
  };

  const handleMessage = async (node) => {
    if (
      shouldIgnoreJid(node.attrs.from) &&
      node.attrs.from !== "@s.whatsapp.net"
    ) {
      logger.debug({ key: node.attrs.key }, "ignored message");
      await sendMessageAck(node);
      return;
    }
    const groupJid = node.attrs.from;
    const communityJid = linkedParentMap[groupJid];
    let response;
    /** Grund, warum das Handy nicht gefragt wurde (kommt mit dem Platzhalter in messageStubParameters[1]) */
    let skipReason;

    if (
      WABinary_1.getBinaryNodeChild(node, "unavailable") &&
      !WABinary_1.getBinaryNodeChild(node, "enc")
    ) {
      await sendMessageAck(node);
      const { key, messageTimestamp } = Utils_1.decodeMessageNode(
        node,
        authState.creds.me.id,
        authState.creds.me.lid || ""
      ).fullMessage;
      skipReason = placeholderSkipReason(node, messageTimestamp);
      if (skipReason) {
        // WhatsApp Web zeigt hier nur den Platzhalter (ACP_UNAVAILABLE_FANOUT, HOSTED_UNAVAILABLE_FANOUT, Alter)
        logger.debug(
          { msgId: key.id, reason: skipReason },
          "received unavailable message, not asking the phone"
        );
      } else {
        response = await requestPlaceholderResend(key);

        if (response === "RESOLVED") {
          return;
        }

        logger.debug(
          "received unavailable message, acked and requested resend from phone"
        );
      }
    } else {
      cancelPlaceholderResend(node.attrs.id);
    }

    const {
      fullMessage: msg,
      category,
      author,
      decrypt,
      getRetryReason,
    } = Utils_1.decryptMessageNode(
      node,
      authState.creds.me.id,
      authState.creds.me.lid || "",
      signalRepository,
      logger
    );
    /** Grund bzw. Anfrage-Kennung an den Platzhalter hängen; geht erst nach decrypt(), das den Platzhalter setzt */
    const markPlaceholder = () => {
      const extra = skipReason || response;
      if (
        extra &&
        msg?.messageStubParameters?.[0] === Utils_1.NO_MESSAGE_FOUND_ERROR_TEXT
      ) {
        msg.messageStubParameters = [
          Utils_1.NO_MESSAGE_FOUND_ERROR_TEXT,
          extra,
        ];
      }
    };

    if (
      msg.message?.protocolMessage?.type ===
        WAProto_1.proto.Message.ProtocolMessage.Type.SHARE_PHONE_NUMBER &&
      node.attrs.sender_pn
    ) {
      ev.emit("chats.phoneNumberShare", {
        lid: node.attrs.from,
        jid: node.attrs.sender_pn,
      });
    }

    try {
      await Promise.all([
        processingMutex.mutex(async () => {
          /** Quittung gescheitert, stattdessen schon ein ack gesendet (#3143) */
          let substituteAckSent = false;
          const lidPnMappings = [];
          const normalizedFrom = normalizeOptionalJid(node.attrs.from);
          const normalizedParticipant = normalizeOptionalJid(
            node.attrs.participant
          );
          const normalizedSenderPn = normalizeOptionalJid(node.attrs.sender_pn);
          // peer_recipient_pn ist die Nummer des EMPFAENGERS (Nachricht von einem eigenen Geraet,
          // from = eigene LID). Frueher galt sie ohne sender_pn als Nummer des Absenders: die eigene LID
          // zeigte danach auf die Nummer des Gespraechspartners (und umgekehrt) — dieselbe Folge wie
          // GHSA-gr39-hf76-ppfv, nur ohne Angreifer. Sie gehoert zu `recipient` (so auch whatsmeow).
          const normalizedRecipient = normalizeOptionalJid(node.attrs.recipient);
          const normalizedRecipientPn = normalizeOptionalJid(
            node.attrs.peer_recipient_pn
          );
          const normalizedParticipantPn = normalizeOptionalJid(
            node.attrs.participant_pn
          );

          if (
            WABinary_1.isLidUser(normalizedFrom) &&
            normalizedSenderPn &&
            !WABinary_1.areJidsSameUser(normalizedFrom, normalizedSenderPn)
          ) {
            lidPnMappings.push({ lid: normalizedFrom, pn: normalizedSenderPn });
          }

          if (
            WABinary_1.isLidUser(normalizedParticipant) &&
            normalizedParticipantPn &&
            !WABinary_1.areJidsSameUser(
              normalizedParticipant,
              normalizedParticipantPn
            )
          ) {
            lidPnMappings.push({
              lid: normalizedParticipant,
              pn: normalizedParticipantPn,
            });
          }

          const recipientMappings =
            WABinary_1.isLidUser(normalizedRecipient) &&
            WABinary_1.isJidUser(normalizedRecipientPn)
              ? [{ lid: normalizedRecipient, pn: normalizedRecipientPn }]
              : [];

          if (lidPnMappings.length + recipientMappings.length > 0) {
            if (signalRepository?.lidMapping?.storeLIDPNMappings) {
              await signalRepository.lidMapping.storeLIDPNMappings([
                ...lidPnMappings,
                ...recipientMappings,
              ]);
            }
            if (signalRepository?.migrateSession) {
              for (const mapping of lidPnMappings) {
                await signalRepository.migrateSession(mapping.pn, mapping.lid);
              }
            }
          }

          await decrypt();
          markPlaceholder();
          // message failed to decrypt
          if (
            msg.messageStubType ===
            WAProto_1.proto.WebMessageInfo.StubType.CIPHERTEXT
          ) {
            if (
              msg?.messageStubParameters?.[0] ===
              Utils_1.MISSING_KEYS_ERROR_TEXT
            ) {
              return sendMessageAck(node, Utils_1.NACK_REASONS.ParsingError);
            }

            retryMutex.mutex(async () => {
              if (ws.isOpen) {
                if (WABinary_1.getBinaryNodeChild(node, "unavailable")) {
                  return;
                }

                const encNode = WABinary_1.getBinaryNodeChild(node, "enc");
                await sendRetryRequest(node, !encNode, getRetryReason?.());

                if (retryRequestDelayMs) {
                  await Utils_1.delay(retryRequestDelayMs);
                }
              } else {
                logger.debug({ node }, "connection closed, ignoring retry req");
              }
            }).catch((err) => {
              // vorher eine unbehandelte Ablehnung (kann den Prozess beenden)
              logger.error({ err, msgId: node.attrs.id }, "Failed to send retry");
            });
          } else {
            // no type in the receipt => message delivered
            let type = undefined;
 if (communityJid) {
              msg.communityJid = communityJid;
            }
            const content = Utils_1.normalizeMessageContent(msg.message);
            const type_2 = Utils_1.getContentType(content);
            const message = msg.message[type_2];
            const participantPn = normalizeOptionalJid(node.attrs.participant_pn);

            if (node?.attrs?.addressing_mode === "lid") {
              const metadata = await groupMetadata(node.attrs.from);
              let found = metadata.participants.find(
                (p) => p.lid === node.attrs.participant
              );

              if (participantPn) {
                msg.key.participant = participantPn;
              } else if (found?.id) {
                msg.key.participant = found.id;
              }

              if (message?.contextInfo?.participant) {
                found = metadata.participants.find(
                  (p) => p.lid === msg.message[type_2].contextInfo.participant
                );
                if (found?.id) {
                  msg.message[type_2].contextInfo.participant = found.id;
                }
              }

              if (message?.contextInfo?.mentionedJid?.length > 0) {
                let mentions = [];
                for (const id of message.contextInfo.mentionedJid) {
                  found = metadata.participants.find((p) => p.lid === id);
                  mentions.push(found?.id || id);
                }
                msg.message[type_2].contextInfo.mentionedJid = mentions;
              }
            }

            if (
              !WABinary_1.isJidGroup(node.attrs.from) &&
              WABinary_1.isLidUser(
                WABinary_1.jidNormalizedUser(node.attrs.from)
              )
            ) {
              const senderPn = WABinary_1.jidNormalizedUser(
                node.attrs.peer_recipient_pn || node.attrs.sender_pn
              );
              if (senderPn) {
                msg.key.remoteJid = senderPn;
              }

              if (message?.contextInfo?.participant) {
                const isMe =
                  msg.message[type_2].contextInfo.participant ===
                  WABinary_1.jidNormalizedUser(authState.creds.me.lid);
                msg.message[type_2].contextInfo.participant = isMe
                  ? WABinary_1.jidNormalizedUser(authState.creds.me.id)
                  : senderPn || msg.message[type_2].contextInfo.participant;
              }

              if (message?.contextInfo?.mentionedJid?.length > 0) {
                msg.message[type_2].contextInfo.mentionedJid = senderPn
                  ? [senderPn]
                  : msg.message[type_2].contextInfo.mentionedJid;
              }
            }

            let participant = msg.key.participant;

            if (category === "peer") {
              // special peer message
              type = "peer_msg";
            } else if (msg.key.fromMe) {
              // message was sent by us from a different device
              type = "sender";
              // 1:1-Absender-Quittungen gehen an das sendende Gerät (author), der Chat wird recipient —
              // für Nummer, LID, @hosted und @hosted.lid (Upstream 7.2.3, #3140; vorher nur @s.whatsapp.net)
              const remoteJid = msg.key.remoteJid;
              if (
                WABinary_1.isJidUser(remoteJid) ||
                WABinary_1.isLidUser(remoteJid) ||
                WABinary_1.isHostedPnUser(remoteJid) ||
                WABinary_1.isHostedLidUser(remoteJid)
              ) {
                participant = author;
              }
            } else if (!sendActiveReceipts) {
              type = "inactive";
            }

            // Scheitert die Quittung (Verbindung weg), geht die entschlüsselte Nachricht trotzdem raus: dieselbe
            // Chiffre lässt sich nach dem Neuverbinden nicht noch einmal entschlüsseln (Upstream 7.2.3, #3143).
            // Ersatzweise ein einfaches ack, wenn die Verbindung noch offen ist.
            try {
              await sendReceipt(
                msg.key.remoteJid,
                participant,
                [msg.key.id],
                type
              );
            } catch (error) {
              logger.error(
                { error, msgId: msg.key.id },
                "failed to send delivery receipt"
              );
              if (ws.isOpen) {
                substituteAckSent = true;
                await sendMessageAck(node).catch((ackErr) =>
                  logger.error({ ackErr }, "failed to ack message without receipt")
                );
              }
            }
            // send ack for history message
            const isAnyHistoryMsg = Utils_1.getHistoryMsg(msg.message);

            if (isAnyHistoryMsg) {
              const jid = WABinary_1.jidNormalizedUser(msg.key.remoteJid);
              await sendReceipt(jid, undefined, [msg.key.id], "hist_sync").catch(
                (error) =>
                  logger.error(
                    { error, msgId: msg.key.id },
                    "failed to send history sync receipt"
                  )
              );
            }
          }

          // if (node?.attrs?.addressing_mode === 'lid' && node?.attrs?.participant_pn) {
          // 	msg.key.participant = WABinary_1.jidNormalizedUser(node.attrs.participant_pn)
          // }

          Utils_1.cleanMessage(msg, authState.creds.me.id, authState.creds.me?.lid);
          if (!substituteAckSent) {
            // auch ein gescheitertes ack hält die Nachricht nicht mehr auf (#3143)
            await sendMessageAck(node).catch((ackErr) =>
              logger.error({ ackErr, msgId: msg.key.id }, "failed to ack message")
            );
          }
          await upsertMessage(msg, node.attrs.offline ? "append" : "notify");
        }),
      ]);
    } catch (error) {
      logger.error({ error, node }, "error in handling message");
    }
  };

  const fetchMessageHistory = async (
    count,
    oldestMsgKey,
    oldestMsgTimestamp
  ) => {
    if (!authState.creds.me?.id) {
      throw new boom_1.Boom("Not authenticated");
    }

    const pdoMessage = {
      historySyncOnDemandRequest: {
        chatJid: oldestMsgKey.remoteJid,
        oldestMsgFromMe: oldestMsgKey.fromMe,
        oldestMsgId: oldestMsgKey.id,
        oldestMsgTimestampMs: oldestMsgTimestamp,
        onDemandMsgCount: count,
      },
      peerDataOperationRequestType:
        WAProto_1.proto.Message.PeerDataOperationRequestType
          .HISTORY_SYNC_ON_DEMAND,
    };

    return sendPeerDataOperationMessage(pdoMessage);
  };

  const requestPlaceholderResend = async (messageKey) => {
    if (!authState.creds.me?.id) {
      throw new boom_1.Boom("Not authenticated");
    }

    const resendId = messageKey?.id;
    if (!resendId) {
      logger.warn({ messageKey }, "requestPlaceholderResend called without message id");
      return;
    }

    if (placeholderResendsClosed) {
      logger.debug({ messageKey }, "socket closed, not requesting resend");
      return;
    }

    if (placeholderResendCache.get(resendId)) {
      logger.debug({ messageKey }, "already requested resend");
      return;
    } else {
      placeholderResendCache.set(resendId, true);
    }

    pendingPlaceholderResends.add(resendId);
    try {
      await Utils_1.delay(5000);
    } finally {
      // beim Beenden wurde die Anfrage schon abgebrochen und ihr Eintrag entfernt
      if (placeholderResendsClosed) {
        pendingPlaceholderResends.delete(resendId);
      }
    }

    if (placeholderResendsClosed) {
      // Socket beendet: nicht mehr senden; der Platzhalter geht trotzdem an die App
      logger.debug({ messageKey }, "socket closed while resend was pending");
      return;
    }

    const stillWanted =
      pendingPlaceholderResends.has(resendId) &&
      !!placeholderResendCache.get(resendId);
    pendingPlaceholderResends.delete(resendId);
    if (!stillWanted) {
      logger.debug({ messageKey }, "message received while resend requested");
      return "RESOLVED";
    }

    // WhatsApp Web nennt den Autor ohne Gerät und bei eigenen Nachrichten gar nicht (Upstream 7.2.3)
    const { remoteJid, fromMe, participant } = messageKey;
    const phoneKey = {
      remoteJid: remoteJid ? WABinary_1.jidNormalizedUser(remoteJid) : remoteJid,
      fromMe,
      id: resendId,
    };
    if (!fromMe && participant) {
      phoneKey.participant = WABinary_1.jidNormalizedUser(participant);
    }

    const pdoMessage = {
      placeholderMessageResendRequest: [
        {
          messageKey: phoneKey,
        },
      ],
      peerDataOperationRequestType:
        WAProto_1.proto.Message.PeerDataOperationRequestType
          .PLACEHOLDER_MESSAGE_RESEND,
    };

    const pdoTimer = setTimeout(() => {
      pendingPdoTimers.delete(pdoTimer);
      if (placeholderResendCache.get(messageKey?.id)) {
        logger.debug(
          { messageKey },
          "PDO message without response after 15 seconds. Phone possibly offline"
        );
        placeholderResendCache.del(messageKey?.id);
      }
    }, 15000);
    pendingPdoTimers.add(pdoTimer);

    return sendPeerDataOperationMessage(pdoMessage);
  };

  const handleCall = async (node) => {
    let status;

    const { attrs } = node;
    const [infoChild] = WABinary_1.getAllBinaryNodeChildren(node);
    const callId = infoChild.attrs["call-id"];
    const from = infoChild.attrs.from || infoChild.attrs["call-creator"];
    status = Utils_1.getCallStatusFromNode(infoChild);

    if (WABinary_1.isLidUser(from) && infoChild.tag === "relaylatency") {
      const verify = callOfferCache.get(callId);

      if (!verify) {
        status = "offer";

        const callLid = {
          chatId: attrs.from,
          from,
          id: callId,
          date: new Date(+attrs.t * 1000),
          offline: !!attrs.offline,
          status,
        };
        callOfferCache.set(callId, callLid);
      }
    }

    const call = {
      chatId: attrs.from,
      from,
      callerPn: infoChild.attrs["caller_pn"],
      id: callId,
      date: attrs.t === undefined ? new Date() : new Date(+attrs.t * 1000),
      offline: !!attrs.offline,
      status,
    };

    if (status === "relaylatency") {
      const latencyValue =
        infoChild.attrs.latency ||
        infoChild.attrs["latency_ms"] ||
        infoChild.attrs["latency-ms"];
      const latencyMs = latencyValue ? Number(latencyValue) : undefined;
      if (Number.isFinite(latencyMs)) {
        call.latencyMs = latencyMs;
      }
    }

    if (status === "offer") {
      call.isVideo = !!WABinary_1.getBinaryNodeChild(infoChild, "video");
      call.isGroup =
        infoChild.attrs.type === "group" || !!infoChild.attrs["group-jid"];
      call.groupJid = infoChild.attrs["group-jid"];
      callOfferCache.set(call.id, call);
    }

    const existingCall = callOfferCache.get(call.id);

    // use existing call info to populate this event
    if (existingCall) {
      call.isVideo = existingCall.isVideo;
      call.isGroup = existingCall.isGroup;
      call.callerPn = call.callerPn || existingCall.callerPn;
      if (existingCall.groupJid && !call.groupJid) {
        call.groupJid = existingCall.groupJid;
      }
    }

    // delete data once call has ended
    // (Upstream 7.1.1: nach "timeout" kann noch ein "terminate" ohne die Angebots-Daten kommen → bei timeout behalten)
    if (
      status === "reject" ||
      status === "accept" ||
      status === "terminate"
    ) {
      callOfferCache.del(call.id);
    }

    ev.emit("call", [call]);

    await sendMessageAck(node);
  };

  /** Senderschranken (463/475), die auf dieser Verbindung schon gemeldet wurden */
  const reportedSendRestrictions = new Set();
  const SEND_RESTRICTION_HINTS = {
    463: "Kontobeschränkung ODER fehlendes Privatsphäre-Token (tctoken): neue Chats evtl. gesperrt, bestehende laufen weiter. Nicht wiederholen, nicht neu koppeln.",
    475: "Senderschranke (Bedeutung gegen das echte WhatsApp ungeprüft). Nicht wiederholen, nicht neu koppeln.",
  };
  const handleBadAck = async ({ attrs }) => {
    const key = {
      remoteJid: attrs.from,
      fromMe: true,
      id: attrs.id,
      newsletter_server_id: attrs?.server_id,
    };
    // WARNING: REFRAIN FROM ENABLING THIS FOR NOW. IT WILL CAUSE A LOOP
    // // current hypothesis is that if pash is sent in the ack
    // // it means -- the message hasn't reached all devices yet
    // // we'll retry sending the message here
    // if(attrs.phash) {
    // 	logger.info({ attrs }, 'received phash in ack, resending message...')
    // 	const msg = await getMessage(key)
    // 	if(msg) {
    // 		await relayMessage(key.remoteJid!, msg, { messageId: key.id!, useUserDevicesCache: false })
    // 	} else {
    // 		logger.warn({ attrs }, 'could not send message again, as it was not found')
    // 	}
    // }
    // error in acknowledgement,
    // device could not display the message
    if (attrs.error) {
      // einmal je Verbindung und Code als Ereignis, sofort (2.8.0); der Platzhalter in messages.update bleibt wie bisher
      const restrictionCode = Number(attrs.error);
      if (SEND_RESTRICTION_HINTS[restrictionCode] && !reportedSendRestrictions.has(restrictionCode)) {
        reportedSendRestrictions.add(restrictionCode);
        ev.emit("connection.update", {
          sendRestriction: {
            code: restrictionCode,
            at: Date.now(),
            hint: SEND_RESTRICTION_HINTS[restrictionCode],
          },
        });
      }
      const isReachoutTimelocked = attrs.error === String(Utils_1.NACK_REASONS.SenderReachoutTimelocked);
      if (isReachoutTimelocked && fetchAccountReachoutTimelock) {
        await fetchAccountReachoutTimelock().catch((err) =>
          logger.warn({ err }, "failed to fetch reachout timelock")
        );
      }
      logger.warn({ attrs }, "received error in ack");
      ev.emit("messages.update", [
        {
          key,
          update: {
            status: Types_1.WAMessageStatus.ERROR,
            messageStubParameters: isReachoutTimelocked ? [attrs.error, Utils_1.ACCOUNT_RESTRICTED_TEXT] : [attrs.error],
          },
        },
      ]);
    }
  };

  /// processes a node with the given function
  /// and adds the task to the existing buffer if we're buffering events
  const processNodeWithBuffer = async (node, identifier, exec) => {
    ev.buffer();
    await execTask();
    ev.flush();
    function execTask() {
      return exec(node, false).catch((err) =>
        onUnexpectedError(err, identifier)
      );
    }
  };

  let latestNodeInMemory = null;
  const nodelogger = (node) => {
    if (!node) return null;
    latestNodeInMemory = node;
    return latestNodeInMemory;
  };
  const setNodeLoggerListener = () => {
    return latestNodeInMemory;
  };

  const makeOfflineNodeProcessor = () => {
    const nodeProcessorMap = new Map([
      ["message", handleMessage],
      ["call", handleCall],
      ["receipt", handleReceipt],
      ["notification", handleNotification],
    ]);

    const nodes = [];
    let isProcessing = false;

    const enqueue = (type, node) => {
      nodes.push({ type, node });

      if (isProcessing) {
        return;
      }

      isProcessing = true;

      const promise = async () => {
        let processed = 0;
        try {
          while (nodes.length && ws.isOpen) {
            const { type, node } = nodes.shift();
            const nodeProcessor = nodeProcessorMap.get(type);
            if (!nodeProcessor) {
              onUnexpectedError(
                new Error(`unknown offline node type: ${type}`),
                "processing offline node"
              );
              continue;
            }
            // Ein werfender Verarbeiter darf den Rest nicht aufhalten (wie Upstream 7.2.2)
            try {
              await nodeProcessor(node);
            } catch (error) {
              onUnexpectedError(error, `processing offline ${type}`);
            }
            processed += 1;
            if (processed % 10 === 0) {
              await new Promise((resolve) => setImmediate(resolve)); // auch anderes an die Reihe lassen
            }
          }
        } finally {
          isProcessing = false;
        }
      };
      promise().catch((error) =>
        onUnexpectedError(error, "processing offline nodes")
      );
    };

    return { enqueue };
  };

  const offlineNodeProcessor = makeOfflineNodeProcessor();

  const processNode = (type, node, identifier, exec) => {
    const isOffline = !!node.attrs.offline;

    if (isOffline) {
      offlineNodeProcessor.enqueue(type, node);
    } else {
      processNodeWithBuffer(node, identifier, exec);
    }
  };

  // recv a message
  ws.on("CB:message", (node) => {
    processNode("message", node, "processing message", handleMessage);
    nodelogger(node);
    const messageJid = node.attrs.from;

    if (linkedParentMap[messageJid]) {
      // console.log(`Community JID for ${messageJid}: ${linkedParentMap[messageJid]}`);
    } else {
      // console.log(`No Community JID found for ${messageJid}`);
    }
  });
  ws.on("CB:call", async (node) => {
    processNode("call", node, "handling call", handleCall);
    nodelogger(node);
  });
  ws.on("CB:receipt", (node) => {
    processNode("receipt", node, "handling receipt", handleReceipt);
  });
  ws.on("CB:notification", async (node) => {
    processNode(
      "notification",
      node,
      "handling notification",
      handleNotification
    );
    // nodelogger(node)
  });
  ws.on("CB:ack,class:message", (node) => {
    handleBadAck(node).catch((error) =>
      onUnexpectedError(error, "handling bad ack")
    );
    //  nodelogger(node)
  });
  const linkedParentMap = {};
  ws.on("CB:iq", (node) => {
    if (node && node.tag === "iq" && node.attrs.type === "result") {
      const groups = node.content;

      if (Array.isArray(groups)) {
        for (const group of groups) {
          const groupId = group.attrs.id + "@g.us";

          if (group && Array.isArray(group.content)) {
            for (const item of group.content) {
              if (
                item.tag === "linked_parent" &&
                item.attrs &&
                item.attrs.jid
              ) {
                linkedParentMap[groupId] = item.attrs.jid;
              }
            }
          }
        }
      }
    }
  });
  // codes in telegram channel @wegschleifen
  ev.on("call", ([call]) => {
    // missed call + group call notification message generation
    if (
      call.status === "timeout" ||
      (call.status === "offer" && call.isGroup)
    ) {
      const msg = {
        key: {
          remoteJid: call.chatId,
          id: call.id,
          fromMe: false,
        },
        messageTimestamp: Utils_1.unixTimestampSeconds(call.date),
      };

      if (call.status === "timeout") {
        if (call.isGroup) {
          msg.messageStubType = call.isVideo
            ? Types_1.WAMessageStubType.CALL_MISSED_GROUP_VIDEO
            : Types_1.WAMessageStubType.CALL_MISSED_GROUP_VOICE;
        } else {
          msg.messageStubType = call.isVideo
            ? Types_1.WAMessageStubType.CALL_MISSED_VIDEO
            : Types_1.WAMessageStubType.CALL_MISSED_VOICE;
        }
      } else {
        msg.message = { call: { callKey: Buffer.from(call.id) } };
      }

      const protoMsg = WAProto_1.proto.WebMessageInfo.fromObject(msg);
      upsertMessage(protoMsg, call.offline ? "append" : "notify");
    }
  });

  ev.on("connection.update", ({ isOnline, connection }) => {
    if (typeof isOnline !== "undefined") {
      sendActiveReceipts = isOnline;
      logger.trace(`sendActiveReceipts set to "${sendActiveReceipts}"`);
    }
    // Beim Schliessen selbst erzeugte Caches schliessen (stoppt ihre
    // Pruef-Intervalle); vom Aufrufer uebergebene Caches bleiben offen.
    if (connection === "close") {
      for (const timer of pendingPdoTimers) clearTimeout(timer);
      pendingPdoTimers.clear();
      // offene Platzhalter-Nachforderungen abbrechen: ein vom Aufrufer übergebener Cache überlebt den Socket,
      // sein Eintrag sperrte sonst die Nachforderung auf der nächsten Verbindung (Upstream 7.2.3)
      placeholderResendsClosed = true;
      for (const msgId of pendingPlaceholderResends) {
        try {
          placeholderResendCache.del(msgId);
        } catch (error) {
          logger.warn({ error, msgId }, "failed to clear placeholder resend cache");
        }
      }
      pendingPlaceholderResends.clear();
      if (ownsMsgRetryCache) msgRetryCache.close?.();
      if (ownsCallOfferCache) callOfferCache.close?.();
      if (ownsPlaceholderResendCache) placeholderResendCache.close?.();
    }
  });

  return {
    ...Neele,
    sendMessageAck,
    sendRetryRequest,
    offerCall,
    rejectCall,
    nodelogger,
    setNodeLoggerListener,
    fetchMessageHistory,
    requestPlaceholderResend,
  };
};

module.exports = {
  makeMessagesRecvSocket,
  // fuer Tests (tests/wa_retry_lid_geraet.test.mjs in Onimai)
  onimaiBundleFromRetryReceipt,
};
