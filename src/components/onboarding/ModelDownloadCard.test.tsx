import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ModelDownloadCard, { formatMegabytes, modelPhase } from './ModelDownloadCard';

describe('ModelDownloadCard', () => {
    it('shows bytes and percent while the model downloads', () => {
        render(
            <ModelDownloadCard
                status={{
                    status: 'warming',
                    warming: true,
                    stage: 'downloading-model',
                    progress: { downloadedBytes: 250_000_000, totalBytes: 464_280_053 },
                }}
            />,
        );

        expect(screen.getByText('Downloading the speech model')).toBeInTheDocument();
        expect(screen.getByText(/250 MB of 464 MB/)).toBeInTheDocument();
        expect(screen.getByText('53%')).toBeInTheDocument();
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '53');
        expect(screen.getByText('Download')).toHaveAttribute('aria-current', 'step');
    });

    it('marks download done and shows an indeterminate bar while loading', () => {
        render(<ModelDownloadCard status={{ status: 'warming', warming: true, stage: 'loading-model' }} />);

        expect(screen.getByText('Loading model')).toBeInTheDocument();
        expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
        expect(screen.getByText('Load')).toHaveAttribute('aria-current', 'step');
    });

    it('offers a retry when preparing fails', () => {
        const onRetry = jest.fn();
        render(<ModelDownloadCard status={{ status: 'error', message: 'Network unreachable.' }} onRetry={onRetry} />);

        expect(screen.getByText('Network unreachable.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /try again/i }));
        expect(onRetry).toHaveBeenCalled();
    });

    it('maps backend stages to phases', () => {
        expect(modelPhase(null)).toBe('checking');
        expect(modelPhase({ available: true })).toBe('ready');
        expect(modelPhase({ status: 'warming', stage: 'importing-runtime' })).toBe('starting');
        expect(modelPhase({ status: 'warming', stage: 'dummy-inference' })).toBe('warm');
        expect(formatMegabytes(12_345_678)).toBe('12.3 MB');
    });
});
