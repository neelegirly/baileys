import { AxiosRequestConfig } from 'axios'
import { proto } from '../../WAProto'
import { Chat, Contact } from '../Types'

/** limits.maxBytes: Obergrenze des entpackten Verlaufs (Vorgabe 256 MiB), gilt für Download und eingebetteten Verlauf */
export declare const downloadHistory: (msg: proto.Message.IHistorySyncNotification, options: AxiosRequestConfig<{}>, limits?: { maxBytes?: number }) => Promise<proto.HistorySync>

export declare const processHistoryMessage: (item: proto.IHistorySync) => {
    chats: Chat[]
    contacts: Contact[]
    messages: proto.IWebMessageInfo[]
    syncType: proto.HistorySync.HistorySyncType
    progress: number | null | undefined
}

export declare const downloadAndProcessHistorySyncNotification: (msg: proto.Message.IHistorySyncNotification, options: AxiosRequestConfig<{}>) => Promise<{
    chats: Chat[]
    contacts: Contact[]
    messages: proto.IWebMessageInfo[]
    syncType: proto.HistorySync.HistorySyncType
    progress: number | null | undefined
}>

export declare const getHistoryMsg: (message: proto.IMessage) => proto.Message.IHistorySyncNotification | null | undefined