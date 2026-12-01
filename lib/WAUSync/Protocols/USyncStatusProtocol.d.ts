import { USyncQueryProtocol } from '../../Types/USync'
import { BinaryNode } from '../../WABinary'

export type StatusData = {
    status?: string | null
    /** fehlt, wenn WhatsApp keinen gültigen Zeitstempel liefert (früher: 01.01.1970) */
    setAt?: Date
    /** was WhatsApp geantwortet hat; 'not_returned' heißt NICHT „leer gesetzt“ */
    state?: 'available' | 'not_authorized' | 'not_returned' | 'error'
    /** Statuscode der Antwort bzw. des Fehlerknotens (z. B. 401) */
    code?: number
    /** Fehlertext, nur bei state 'error' */
    error?: string
}

export declare class USyncStatusProtocol implements USyncQueryProtocol {
    name: string
    getQueryElement(): BinaryNode
    getUserElement(): null
    parser(node: BinaryNode): StatusData | undefined
}