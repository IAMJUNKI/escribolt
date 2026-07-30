declare interface Window {
    require: (module: string) => any;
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
