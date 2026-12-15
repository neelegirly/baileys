//const utils = require('../../common/utils');
const SenderKeyDistributionMessage = require('./sender_key_distribution_message');

const SenderKeyRecord = require('./sender_key_record');
const keyhelper = require("./keyhelper");
const queue_job = require('./queue_job');
class GroupSessionBuilder {
  constructor(senderKeyStore) {
    this.senderKeyStore = senderKeyStore;
  }

  // dieselbe Warteschlange wie GroupCipher: Laden, Ändern und Speichern gehören zusammen
  queueJob(senderKeyName, awaitable) {
    return queue_job(senderKeyName.toString(), awaitable)
  }

  async process(senderKeyName, senderKeyDistributionMessage) {
    return await this.queueJob(senderKeyName, async () => {
      const senderKeyRecord = await this.senderKeyStore.loadSenderKey(senderKeyName) || new SenderKeyRecord();
      senderKeyRecord.addSenderKeyState(
        senderKeyDistributionMessage.getId(),
        senderKeyDistributionMessage.getIteration(),
        senderKeyDistributionMessage.getChainKey(),
        senderKeyDistributionMessage.getSignatureKey()
      );
      await this.senderKeyStore.storeSenderKey(senderKeyName, senderKeyRecord);
    })
  }

  // [{"senderKeyId":1742199468,"senderChainKey":{"iteration":0,"seed":"yxMY9VFQcXEP34olRAcGCtsgx1XoKsHfDIh+1ea4HAQ="},"senderSigningKey":{"public":""}}]
  async create(senderKeyName) {
    return await this.queueJob(senderKeyName, async () => {
      const senderKeyRecord = await this.senderKeyStore.loadSenderKey(senderKeyName) || new SenderKeyRecord();

      if (senderKeyRecord.isEmpty()) {
        const keyId = keyhelper.generateSenderKeyId();
        const senderKey = keyhelper.generateSenderKey();
        const signingKey = keyhelper.generateSenderSigningKey();

        senderKeyRecord.setSenderKeyState(keyId, 0, senderKey, signingKey);
        await this.senderKeyStore.storeSenderKey(senderKeyName, senderKeyRecord);
      }

      const state = senderKeyRecord.getSenderKeyState();

      return new SenderKeyDistributionMessage(
        state.getKeyId(),
        state.getSenderChainKey().getIteration(),
        state.getSenderChainKey().getSeed(),
        state.getSigningKeyPublic()
      );
    })
  }
}
module.exports = GroupSessionBuilder;