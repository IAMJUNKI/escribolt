import { formatLocalModelLoadCountdown } from './LocalModelLoadCountdown';

describe('formatLocalModelLoadCountdown', () => {
    it('counts the estimate down in whole seconds', () => {
        expect(formatLocalModelLoadCountdown(4000, 1000, 1000)).toBe('Loading the local AI model · about 4 s left');
        expect(formatLocalModelLoadCountdown(4000, 1000, 2100)).toBe('Loading the local AI model · about 3 s left');
        expect(formatLocalModelLoadCountdown(4000, 1000, 4900)).toBe('Loading the local AI model · about 1 s left');
    });

    it('says it is almost ready once the estimate has run out', () => {
        expect(formatLocalModelLoadCountdown(4000, 1000, 5000)).toBe('Loading the local AI model · almost ready');
        expect(formatLocalModelLoadCountdown(4000, 1000, 9000)).toBe('Loading the local AI model · almost ready');
    });
});
