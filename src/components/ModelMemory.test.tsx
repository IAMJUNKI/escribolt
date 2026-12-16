import { describeIdleLimits, describeModelMemory, formatIdleCountdown, type ModelMemoryEntry } from './ModelMemory';

function entry(fields: Partial<ModelMemoryEntry> = {}): ModelMemoryEntry {
    return {
        loaded: true,
        model: 'mlx-community/Qwen3.5-4B-MLX-4bit',
        id: 'qwen35',
        bytes: 2_368_000_000,
        idleUnloadSeconds: 300,
        inUse: false,
        unloadsInSeconds: 272,
        ...fields,
    };
}

describe('describeModelMemory', () => {
    it('shows the size and a countdown that keeps running between polls', () => {
        expect(describeModelMemory(entry(), 0)).toBe('In memory · 2.4 GB · unloads in 4:32');
        expect(describeModelMemory(entry(), 2500)).toBe('In memory · 2.4 GB · unloads in 4:30');
        expect(describeModelMemory(entry(), 300_000)).toBe('In memory · 2.4 GB · unloading soon');
    });

    it('says when the model is working or kept loaded, and nothing when it is not loaded', () => {
        expect(describeModelMemory(entry({ inUse: true, unloadsInSeconds: null }), 0)).toBe('In memory · 2.4 GB · working now');
        expect(describeModelMemory(entry({ idleUnloadSeconds: 0, unloadsInSeconds: null }), 0)).toBe('In memory · 2.4 GB · stays loaded');
        expect(describeModelMemory(entry({ loaded: false, bytes: 0, unloadsInSeconds: null }), 0)).toBeNull();
    });

    it('formats the countdown as minutes and seconds', () => {
        expect(formatIdleCountdown(65)).toBe('1:05');
        expect(formatIdleCountdown(-3)).toBe('0:00');
    });
});

describe('describeIdleLimits', () => {
    it('names the idle limits', () => {
        const status = { speech: entry({ idleUnloadSeconds: 300 }), llm: entry({ idleUnloadSeconds: 300 }), totalBytes: null };
        expect(describeIdleLimits(status)).toBe("A model stays in memory for 5 minutes after it runs, then unloads until it's needed again.");
        expect(describeIdleLimits({ ...status, llm: entry({ idleUnloadSeconds: 0 }) }))
            .toBe('Models unload when unused: the speech model after 5 minutes, the AI model never.');
    });
});
