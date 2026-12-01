import type { WABrowserDescription } from '../Types'

export declare const getCompanionWebClientType: (browser: WABrowserDescription) => number
export declare const getCompanionPlatformId: (browser: WABrowserDescription) => string
export declare const buildPairingQRData: (ref: string, noiseKeyB64: string, identityKeyB64: string, advB64: string, browser: WABrowserDescription) => string
