"use strict"

Object.defineProperty(exports, "__esModule", { value: true })

const events_1 = require("events")

class AbstractSocketClient extends events_1.EventEmitter {
    constructor(url, config) {
        // captureRejections: ein async-Listener, der ablehnt, ist sonst eine unbehandelte Ablehnung und beendet
        // den Prozess (Upstream 7.0.2, GHSA-mpch-h3qj-2v56)
        super({ captureRejections: true })
        this.url = url
        this.config = config
        /** wird aufgerufen, wenn ein async-Listener ablehnt (socket.js setzt hier das Logging) */
        this.onListenerError = undefined
        this.setMaxListeners(0)
    }
    [events_1.captureRejectionSymbol](err, event) {
        if (typeof this.onListenerError === 'function') {
            this.onListenerError(err, event)
        }
        else {
            this.emit('error', err)
        }
    }
}

module.exports = {
  AbstractSocketClient
}