import { AxiosRequestConfig } from 'axios'
import { WAMediaUploadFunction, WAUrlInfo } from '../Types'
import { ILogger } from './logger'

export type URLGenerationOptions = {
    thumbnailWidth: number
    fetchOpts: {
        /** Timeout in ms */
        timeout: number
        proxyUrl?: string
        /** undici-Dispatcher (z. B. ProxyAgent): die Adresse wird dann vor jedem Sprung geprüft, nicht beim Verbindungsaufbau */
        dispatcher?: unknown
        /** Vorschaubilder größer als so viele Bytes ablehnen */
        maxContentLength?: number
        /** gehen nur an den angefragten Ursprung; an fremde Ursprünge nur Accept/User-Agent/Cache-Header */
        headers?: AxiosRequestConfig<{}>['headers']
    }
    uploadImage?: WAMediaUploadFunction
    logger?: ILogger
}

/**
 * Given a piece of text, checks for any URL present, generates link preview for the same and returns it
 * Return undefined if the fetch failed or no URL was found
 * @param text first matched URL in text
 * @returns the URL info required to generate link preview
 */
export declare const getUrlInfo: (text: string, opts?: URLGenerationOptions) => Promise<WAUrlInfo | undefined>
/** Wirft (Boom 400/403), außer `url` ist http(s) und jede Adresse des Hosts ist öffentlich. Liefert die erste Adresse. */
export declare const assertPublicHttpUrl: (url: string) => Promise<string>

/** true, wenn die IP-Adresse öffentlich ist (keine Loopback-, privaten, Link-Local- oder Sonderadressen) */
export declare const isPublicAddress: (address: string) => boolean
