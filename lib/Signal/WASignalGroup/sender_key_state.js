const SenderChainKey = require('./sender_chain_key');
const SenderMessageKey = require('./sender_message_key');

const protobufs = require('./protobufs');

class SenderKeyState {
    MAX_MESSAGE_KEYS = 2000;

    constructor(
        id = null,
        iteration = null,
        chainKey = null,
        signatureKeyPair = null,
        signatureKeyPublic = null,
        signatureKeyPrivate = null,
        senderKeyStateStructure = null
    ) {
        if (senderKeyStateStructure) {
            // eigene Kopie: der gelesene Datensatz kann im Zwischenspeicher liegen und darf sich erst mit dem Speichern ändern
            this.senderKeyStateStructure = {
                senderKeyId: senderKeyStateStructure.senderKeyId,
                senderChainKey: senderKeyStateStructure.senderChainKey,
                senderSigningKey: senderKeyStateStructure.senderSigningKey,
                // bis 2.5.1 wurden übersprungene Schlüssel als leere Einträge gespeichert
                senderMessageKeys: (senderKeyStateStructure.senderMessageKeys || []).filter(({ seed }) => seed?.length)
            };
        } else {
            if (signatureKeyPair) {
                signatureKeyPublic = signatureKeyPair.public;
                signatureKeyPrivate = signatureKeyPair.private;
            }

            chainKey = typeof chainKey === 'string' ? Buffer.from(chainKey, 'base64') : chainKey;
            this.senderKeyStateStructure = protobufs.SenderKeyStateStructure.create();
            const senderChainKeyStructure = protobufs.SenderChainKey.create();
            senderChainKeyStructure.iteration = iteration;
            senderChainKeyStructure.seed = chainKey;
            this.senderKeyStateStructure.senderChainKey = senderChainKeyStructure;

            const signingKeyStructure = protobufs.SenderSigningKey.create();
            signingKeyStructure.public =
                typeof signatureKeyPublic === 'string' ?
                Buffer.from(signatureKeyPublic, 'base64') :
                signatureKeyPublic;
            if (signatureKeyPrivate) {
                signingKeyStructure.private =
                    typeof signatureKeyPrivate === 'string' ?
                    Buffer.from(signatureKeyPrivate, 'base64') :
                    signatureKeyPrivate;
            }
            this.senderKeyStateStructure.senderKeyId = id;
            this.senderChainKey = senderChainKeyStructure;
            this.senderKeyStateStructure.senderSigningKey = signingKeyStructure;
        }
        this.senderKeyStateStructure.senderMessageKeys =
            this.senderKeyStateStructure.senderMessageKeys || [];
    }

    SenderKeyState(senderKeyStateStructure) {
        this.senderKeyStateStructure = senderKeyStateStructure;
    }

    getKeyId() {
        return this.senderKeyStateStructure.senderKeyId;
    }

    getSenderChainKey() {
        return new SenderChainKey(
            this.senderKeyStateStructure.senderChainKey.iteration,
            this.senderKeyStateStructure.senderChainKey.seed
        );
    }

    setSenderChainKey(chainKey) {
        const senderChainKeyStructure = protobufs.SenderChainKey.create({
            iteration: chainKey.getIteration(),
            seed: chainKey.getSeed(),
        });
        this.senderKeyStateStructure.senderChainKey = senderChainKeyStructure;
    }

    getSigningKeyPublic() {
        return typeof this.senderKeyStateStructure.senderSigningKey.public === 'string' ?
            Buffer.from(this.senderKeyStateStructure.senderSigningKey.public, 'base64') :
            this.senderKeyStateStructure.senderSigningKey.public;
    }

    getSigningKeyPrivate() {
        return typeof this.senderKeyStateStructure.senderSigningKey.private === 'string' ?
            Buffer.from(this.senderKeyStateStructure.senderSigningKey.private, 'base64') :
            this.senderKeyStateStructure.senderSigningKey.private;
    }

    hasSenderMessageKey(iteration) {
        const list = this.senderKeyStateStructure.senderMessageKeys;
        for (let o = 0; o < list.length; o++) {
            const senderMessageKey = list[o];
            if (senderMessageKey.iteration === iteration) return true;
        }
        return false;
    }

    addSenderMessageKey(senderMessageKey) {
        this.senderKeyStateStructure.senderMessageKeys.push({
            iteration: senderMessageKey.getIteration(),
            seed: senderMessageKey.getSeed(),
        });

        if (this.senderKeyStateStructure.senderMessageKeys.length > this.MAX_MESSAGE_KEYS) {
            this.senderKeyStateStructure.senderMessageKeys.shift();
        }
    }

    removeSenderMessageKey(iteration) {
        let result = null;

        this.senderKeyStateStructure.senderMessageKeys = this.senderKeyStateStructure.senderMessageKeys.filter(
            senderMessageKey => {
                if (senderMessageKey.iteration === iteration) result = senderMessageKey;
                return senderMessageKey.iteration !== iteration;
            }
        );

        if (result != null) {
            return new SenderMessageKey(
                result.iteration,
                typeof result.seed === 'string' ? Buffer.from(result.seed, 'base64') : result.seed
            );
        }
        return null;
    }

    getStructure() {
        // Einfaches Objekt statt Protobuf-Nachricht: so landen die Schlüssel der übersprungenen Nachrichten als Buffer auf der
        // Platte, und auch 2.5.1 kann sie benutzen.
        return {
            senderKeyId: this.senderKeyStateStructure.senderKeyId,
            senderChainKey: this.senderKeyStateStructure.senderChainKey,
            senderSigningKey: this.senderKeyStateStructure.senderSigningKey,
            senderMessageKeys: [...this.senderKeyStateStructure.senderMessageKeys]
        };
    }
}

module.exports = SenderKeyState;