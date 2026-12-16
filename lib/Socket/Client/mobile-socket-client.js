"use strict"

/** Platzhalter seit 2.7.0 (siehe lib/Socket/registration.js): Der Handy-Socket ist entfernt; `new MobileSocketClient()` wirft 410. */
Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")

class MobileSocketClient {
    constructor() {
        throw new boom_1.Boom('MobileSocketClient is not available: mobile (primary) registration was removed in 2.7.0.', { statusCode: 410, data: { reason: 'primary-registration-unavailable' } })
    }
}

exports.MobileSocketClient = MobileSocketClient
