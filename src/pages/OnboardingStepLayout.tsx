import React, { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import '../components/onboarding/onboarding.css';

export interface OnboardingStepLayoutProps {
    onBack?: () => void;
    /** Shown between Back and the right action, such as the task list. */
    progress?: ReactNode;
    title?: ReactNode;
    subtitle?: ReactNode;
    rightAction?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
}

export default function OnboardingStepLayout({
    onBack,
    progress,
    title,
    subtitle,
    rightAction,
    children,
    footer,
}: OnboardingStepLayoutProps) {
    return (
        <div className="es-ob flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-4 px-8 pt-5 shrink-0">
                <div className="w-40 shrink-0">
                    {onBack ? (
                        <button type="button" onClick={onBack} className="es-ob-button es-ob-button-ghost">
                            <ArrowLeft size={15} />
                            <span>Back</span>
                        </button>
                    ) : null}
                </div>
                <div className="min-w-0 flex-1 flex justify-center">{progress}</div>
                <div className="w-40 shrink-0 flex justify-end">{rightAction}</div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
                <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col px-8 pb-24 pt-8">
                    {title ? (
                        <div className="text-center">
                            <h1 className="es-ob-title">{title}</h1>
                            {subtitle ? <p className="es-ob-lead mx-auto mt-3 max-w-xl">{subtitle}</p> : null}
                        </div>
                    ) : null}
                    <div className="flex flex-1 flex-col items-center justify-center py-8">
                        {children}
                    </div>
                    {footer ? (
                        <div className="flex min-h-[2.5rem] items-center justify-end">
                            {footer}
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
