declare interface Window {
    escribolt?: {
        platform: string;
        request: (channel: string, ...args: any[]) => Promise<any>;
        command: (channel: string, ...args: any[]) => void;
        subscribe: (channel: string, listener: (...args: any[]) => void) => () => void;
        openExternal: (url: string) => Promise<{ status: 'success' | 'error'; message?: string }>;
    };
    __escriboltRecordModeCommandBridgeInstalled?: boolean;
    __escriboltRecordModeCommandBridge?: {
        enqueue: (payload?: any) => void;
        register: (handler: (payload?: any) => void) => () => void;
    };
}

declare module '*.png' {
    const src: string;
    export default src;
}
