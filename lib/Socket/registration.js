"use strict"

/**
 * Platzhalter seit 2.7.0. Die Handy-Registrierung (Hauptgerät) war in diesem Fork nie lauffähig: Ihr fehlten die App-Konstanten,
 * und ein Hauptgerät lässt sich ohne die offizielle WhatsApp-App nur mit gefälschten Nachweisen registrieren — das baut dieses Paket
 * nicht. Der Platzhalter hält `require('@neelegirly/baileys/lib/Socket/registration')` lauffähig (MINOR); jeder Aufruf wirft 410.
 * Weg zum Hauptgerät: Nummer in der offiziellen App registrieren, dieses Paket danach als verknüpftes Gerät koppeln.
 */
Object.defineProperty(exports, "__esModule", { value: true })

const boom_1 = require("@hapi/boom")

const notAvailable = (name) => () => {
    throw new boom_1.Boom(`${name} is not available: mobile (primary) registration was removed in 2.7.0. Register the number in the official WhatsApp app, then link this library as a companion device.`, { statusCode: 410, data: { reason: 'primary-registration-unavailable' } })
}

for (const name of ['makeRegistrationSocket', 'registrationParams', 'mobileRegisterCode', 'mobileRegisterExists', 'mobileRegister', 'mobileRegisterEncrypt', 'mobileRegisterFetch']) {
    exports[name] = notAvailable(name)
}
