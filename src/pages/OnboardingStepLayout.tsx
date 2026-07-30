import React, { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

export interface OnboardingStepLayoutProps {
    onBack?: () => void;
    title?: ReactNode;
    rightAction?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
}

export default function OnboardingStepLayout({
    onBack,
    title,
    rightAction,
    children,
    footer
}: OnboardingStepLayoutProps) {
    return (
        <div className="flex-1 flex flex-col justify-between p-6 md:p-10 select-none relative z-10 font-sans overflow-hidden">
            {/* Top Navigation Bar with Title - Back | Title | Right Action */}
            <div className="relative z-20 flex items-start justify-between max-w-5xl mx-auto w-full px-6 pt-4 shrink-0 min-h-[3rem]">
                <div className="w-24 shrink-0 flex items-start">
                    {onBack ? (
                        <button
                            type="button"
                            onClick={onBack}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 transition-colors shrink-0 z-10 relative"
                        >
                            <ArrowLeft size={16} />
                            <span>Back</span>
                        </button>
                    ) : null}
                </div>

                {/* Title centered absolutely so it doesn't stretch the flex container height */}
                {title ? (
                    <div className="absolute left-1/2 top-3 -translate-x-1/2 flex items-start justify-center pointer-events-none whitespace-nowrap">
                        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-[#1F1F1F] dark:text-gray-100 text-center">
                            {title}
                        </h1>
                    </div>
                ) : null}

                <div className="w-24 shrink-0 flex items-start justify-end relative z-10">
                    {rightAction}
                </div>
            </div>

            {/* Center Content Area */}
            <div className="relative z-10 flex-1 flex flex-col items-center justify-center w-full overflow-y-auto py-4">
                {children}
            </div>

            {/* Bottom Footer Controls */}
            {footer ? (
                <div className="relative z-10 flex items-center justify-end max-w-xl mx-auto w-full h-16 shrink-0 mb-6 md:mb-8">
                    {footer}
                </div>
            ) : null}
        </div>
    );
}
