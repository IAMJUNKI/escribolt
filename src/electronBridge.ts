type RendererListener = (...args: any[]) => void;

const listenerSubscriptions = new WeakMap<RendererListener, Map<string, () => void>>();

function getBridge() {
    return window.escribolt;
}

export const platform = getBridge()?.platform || 'unknown';

export function isElectronBridgeAvailable(): boolean {
    return Boolean(getBridge());
}

export const ipcRenderer = {
    invoke(channel: string, ...args: any[]): Promise<any> {
        const bridge = getBridge();
        if (!bridge) return Promise.reject(new Error('Escribolt desktop bridge is unavailable'));
        return bridge.request(channel, ...args);
    },

    send(channel: string, ...args: any[]): void {
        getBridge()?.command(channel, ...args);
    },

    on(channel: string, listener: RendererListener) {
        const bridge = getBridge();
        if (!bridge) return;

        const subscriptions = listenerSubscriptions.get(listener) || new Map<string, () => void>();
        subscriptions.get(channel)?.();
        subscriptions.set(channel, bridge.subscribe(channel, (...args: any[]) => listener(undefined, ...args)));
        listenerSubscriptions.set(listener, subscriptions);
    },

    removeListener(channel: string, listener: RendererListener) {
        const subscriptions = listenerSubscriptions.get(listener);
        subscriptions?.get(channel)?.();
        subscriptions?.delete(channel);
        if (subscriptions && subscriptions.size === 0) listenerSubscriptions.delete(listener);
    },
};

export function openExternal(url: string): Promise<{ status: 'success' | 'error'; message?: string }> {
    const bridge = getBridge();
    if (!bridge) return Promise.resolve({ status: 'error', message: 'Escribolt desktop bridge is unavailable' });
    return bridge.openExternal(url);
}
