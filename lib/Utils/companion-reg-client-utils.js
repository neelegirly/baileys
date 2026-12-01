'use strict'

// Selective protocol adaptation from WhiskeySockets/Baileys v7.0.0 (MIT),
// 8e2544459b1e3015e278896aacd8f1f47045d82b. These are companion web client IDs,
// not the similarly named DeviceProps.PlatformType enum.
const browserTypes = new Map([
    ['Chrome', 1], ['Edge', 2], ['Firefox', 3], ['IE', 4], ['Opera', 5], ['Safari', 6]
])

const getCompanionWebClientType = ([os, name]) => name === 'Desktop'
    ? (os === 'Windows' ? 8 : 7)
    : (browserTypes.get(name) || 9)

const getCompanionPlatformId = (browser) => String(getCompanionWebClientType(browser))

const buildPairingQRData = (ref, noiseKeyB64, identityKeyB64, advB64, browser) =>
    'https://wa.me/settings/linked_devices#' +
    [ref, noiseKeyB64, identityKeyB64, advB64, getCompanionPlatformId(browser)].join(',')

module.exports = { getCompanionWebClientType, getCompanionPlatformId, buildPairingQRData }
