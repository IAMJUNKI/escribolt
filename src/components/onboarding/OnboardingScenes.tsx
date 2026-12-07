import React from 'react';
import {
    Check,
    Laptop,
    Lock,
    Mic,
    RefreshCw,
    ShieldCheck,
    Smartphone,
    Cloud,
    WifiOff,
    Wifi,
    BatteryFull,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/*
 * Flat, animated scenes in the landing page's style (escribolt-landing-page
 * src/components/scenes): pastel panel, white cards, dark ink, the capture
 * widget with its waveform. Colors come from CSS variables in onboarding.css so
 * the scenes follow the app's light or dark theme. Motion stops when the
 * system asks for reduced motion.
 */

export type SceneTone = 'green' | 'blue' | 'yellow' | 'beige' | 'lilac' | 'coral';

const W = 480;
const H = 400;
const ACCENT = '#4CAE6B';

const C = {
    card: 'var(--scene-card)',
    bar: 'var(--scene-card-bar)',
    ink: 'var(--scene-ink)',
    muted: 'var(--scene-muted)',
    line: 'var(--scene-line)',
    keyBase: 'var(--scene-key-base)',
    pill: 'var(--scene-pill)',
    pillWave: 'var(--scene-pill-wave)',
};

/* ── Frame ─────────────────────────────────────────── */

interface SceneFrameProps {
    tone: SceneTone;
    label: string;
    /** Changing it replays the entrance animation. */
    sceneKey: string;
    children: React.ReactNode;
    className?: string;
}

export function SceneFrame({ tone, label, sceneKey, children, className = '' }: SceneFrameProps) {
    return (
        <div className={`es-ob-scene-panel flex items-center justify-center ${className}`} data-tone={tone}>
            <svg className="es-ob-scene-deco" viewBox="0 0 1200 900" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
                <path d="M-100 200 C 200 150, 400 450, 600 250 C 800 50, 1100 350, 1300 200" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                <path d="M-50 450 C 300 350, 500 750, 750 450 C 1000 150, 1150 650, 1350 500" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
                <path d="M100 800 C 450 600, 650 900, 950 680 C 1150 500, 1250 850, 1400 700" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                <circle cx="950" cy="180" r="160" stroke="currentColor" strokeWidth="3" />
                <circle cx="200" cy="720" r="240" stroke="currentColor" strokeWidth="3" />
            </svg>
            <svg
                key={sceneKey}
                className="es-ob-scene es-ob-scene-enter"
                viewBox={`0 0 ${W} ${H}`}
                role="img"
                aria-label={label}
            >
                <defs>
                    <filter id="es-ob-shadow" filterUnits="userSpaceOnUse" x="-80" y="-80" width={W + 160} height={H + 160}>
                        <feDropShadow dx="0" dy="12" stdDeviation="12" floodColor="#14142a" floodOpacity="0.16" />
                    </filter>
                    <filter id="es-ob-shadow-soft" filterUnits="userSpaceOnUse" x="-80" y="-80" width={W + 160} height={H + 160}>
                        <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#14142a" floodOpacity="0.15" />
                    </filter>
                </defs>
                {children}
            </svg>
        </div>
    );
}

/* ── Primitives ────────────────────────────────────── */

function Icon({ icon: IconComponent, x, y, size = 16, color = C.ink, strokeWidth = 2 }: {
    icon: LucideIcon;
    x: number;
    y: number;
    size?: number;
    color?: string;
    strokeWidth?: number;
}) {
    return (
        <g style={{ color }}>
            <IconComponent x={x} y={y} width={size} height={size} strokeWidth={strokeWidth} aria-hidden="true" />
        </g>
    );
}

function Window({ x, y, w, h, title, children }: {
    x: number;
    y: number;
    w: number;
    h: number;
    title?: string;
    children?: React.ReactNode;
}) {
    const r = 14;
    const barH = 32;
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect filter="url(#es-ob-shadow)" width={w} height={h} rx={r} fill={C.card} stroke="rgba(0,0,0,0.08)" />
            <path d={`M0 ${r}a${r} ${r} 0 0 1 ${r} ${-r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${barH - r}H0z`} fill={C.bar} />
            <line x1="0" x2={w} y1={barH} y2={barH} stroke={C.line} />
            <circle cx="18" cy="16" r="5" fill="#ff5f57" />
            <circle cx="34" cy="16" r="5" fill="#febc2e" />
            <circle cx="50" cy="16" r="5" fill="#28c840" />
            {title ? (
                <text x={w / 2} y="20.5" textAnchor="middle" fontSize="11.5" fontWeight="500" fill={C.muted}>{title}</text>
            ) : null}
            {children}
        </g>
    );
}

function Wave({ x, y, n = 9, h = 28, w = 4, gap = 4, color = C.ink, live = true, seed = 1 }: {
    x: number;
    y: number;
    n?: number;
    h?: number;
    w?: number;
    gap?: number;
    color?: string;
    live?: boolean;
    seed?: number;
}) {
    const centre = (n - 1) / 2;
    return (
        <g transform={`translate(${x} ${y})`}>
            {Array.from({ length: n }, (_, i) => {
                const envelope = 1 - Math.abs(i - centre) / (centre + 1.5);
                const jitter = 0.55 + 0.45 * Math.abs(Math.sin((i + 1) * 12.9898 * seed));
                const bh = Math.max(4, h * envelope * jitter);
                return (
                    <rect
                        key={i}
                        className="es-ob-bar"
                        data-still={live ? undefined : 'true'}
                        style={{ '--d': `${(-((i * 0.17 * seed) % 0.9)).toFixed(2)}s` } as React.CSSProperties}
                        x={i * (w + gap)}
                        y={-bh / 2}
                        width={w}
                        height={bh}
                        rx={w / 2}
                        fill={color}
                    />
                );
            })}
        </g>
    );
}

/** The floating Escribolt capture widget: dark bar, icon in a white circle, live waveform. */
function CapturePill({ x, y, icon = Mic, live = true }: { x: number; y: number; icon?: LucideIcon; live?: boolean }) {
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect filter="url(#es-ob-shadow-soft)" width="148" height="46" rx="15" fill={C.pill} stroke="#2c2c2e" />
            <circle cx="25" cy="23" r="15" fill="#ffffff" />
            <Icon icon={icon} x={17} y={15} size={16} color="#0b0b0c" strokeWidth={2.2} />
            <Wave x={54} y={23} n={9} h={28} w={5} gap={4} color={C.pillWave} live={live} />
        </g>
    );
}

/** A green check badge, or a neutral lock while access is pending. */
function StatusBadge({ x, y, done }: { x: number; y: number; done: boolean }) {
    return (
        <g transform={`translate(${x} ${y})`} key={done ? 'done' : 'pending'}>
            <g className={done ? 'es-ob-pop' : undefined}>
                <circle r="17" fill={done ? ACCENT : C.card} stroke={done ? 'none' : C.line} filter="url(#es-ob-shadow-soft)" />
                <Icon icon={done ? Check : Lock} x={-8} y={-8} size={16} color={done ? '#ffffff' : C.muted} strokeWidth={done ? 3 : 2} />
            </g>
        </g>
    );
}

/* ── Scenes ────────────────────────────────────────── */

/**
 * Welcome: the real dictation sequence, on a 6-second loop (timings in
 * onboarding.css, es-ob-wl-*). Hold fn → the capture widget appears and
 * listens → let go → the widget goes away → the text is written where the
 * cursor was. With reduced motion it shows the end state.
 */
export function WelcomeScene() {
    const field = { x: 80, y: 158, w: 320, h: 42 };
    const textX = field.x + 16;
    // Where the caret sits after the paste: measured from the real text once
    // it renders, with an estimate until then.
    const textRef = React.useRef<SVGTextElement>(null);
    const [textWidth, setTextWidth] = React.useState(236);
    React.useLayoutEffect(() => {
        const measured = textRef.current?.getComputedTextLength?.();
        if (measured && Number.isFinite(measured)) setTextWidth(measured);
    }, []);
    const caret = (x: number) => (
        <rect className="es-ob-wl-blink" x={x} y={field.y + 13} width={1.6} height={16} rx={0.8} fill={ACCENT} />
    );
    return (
        <>

            <Window x={60} y={24} w={360} h={196} title="Messages">
                <g>
                    <circle cx={36} cy={66} r={16} fill="#fce788" />
                    <text x={36} y={71} textAnchor="middle" fontSize="15">👨🏻‍🦰</text>
                </g>
                <rect x={62} y={52} width={176} height={30} rx={12} fill={C.bar} />
                <text x={74} y={71.5} fontSize="12" fill={C.ink}>How is the launch going?</text>
            </Window>

            {/* The message box: placeholder until the dictated text is written in. */}
            <rect x={field.x} y={field.y} width={field.w} height={field.h} rx={12} fill={C.card} stroke={C.line} />
            <text className="es-ob-wl-placeholder" x={textX + 3} y={field.y + 25} fontSize="12" fill={C.muted}>Message Lucas</text>
            <g className="es-ob-wl-text">
                <text ref={textRef} x={textX} y={field.y + 25} fontSize="12.5" fontWeight="500" fill={C.ink}>
                    Going great! Sending the draft tonight.
                </text>
            </g>
            {/* The text caret, blinking: in the empty field, then after the pasted text. */}
            <g className="es-ob-wl-caret-start">{caret(textX - 1)}</g>
            <g className="es-ob-wl-caret-end">{caret(textX + textWidth + 2)}</g>

            {/* The capture widget: only on screen while fn is held. */}
            <g className="es-ob-wl-widget">
                <CapturePill x={166} y={240} />
            </g>

            <g transform="translate(60 300)">
                <rect y="5" width="58" height="50" rx="10" fill={C.keyBase} />
                <g className="es-ob-wl-press">
                    <rect width="58" height="50" rx="10" fill={C.card} stroke={C.line} />
                    <text x="29" y="30.5" textAnchor="middle" fontSize="15" fontWeight="600" fill={C.ink}>fn</text>
                    <g className="es-ob-wl-lit">
                        <rect width="58" height="50" rx="10" fill={ACCENT} />
                        <text x="29" y="30.5" textAnchor="middle" fontSize="15" fontWeight="600" fill="#ffffff">fn</text>
                    </g>
                </g>
            </g>

            <g fontSize="13" fontWeight="600" fill={C.ink}>
                <text className="es-ob-wl-cap1" x="140" y="331">1. Hold fn</text>
                <text className="es-ob-wl-cap2" x="140" y="331">2. Speak while the widget listens</text>
                <text className="es-ob-wl-cap3" x="140" y="331">3. Let go: your words are written</text>
            </g>
            <text x="140" y="350" fontSize="11.5" fill={C.muted}>Works in any app where you can type.</text>
        </>
    );
}

/* ── Permission scenes: what macOS will show ───────── */

const MAC_BLUE = '#0a84ff';

/** The Escribolt mark (pencil tip, bolt, and mic), drawn from the landing page logo. */
function BrandMark({ x, y, size, color }: { x: number; y: number; size: number; color: string }) {
    return (
        <g transform={`translate(${x} ${y}) scale(${size / 1024})`} fill={color}>
            <path d="M354 850 L354 854 L355 855 L355 858 L356 859 L356 863 L357 864 L357 868 L358 869 L358 872 L359 873 L359 877 L360 878 L360 881 L361 882 L361 886 L362 887 L362 891 L363 892 L363 895 L364 896 L364 900 L365 901 L365 905 L366 906 L366 912 L367 913 L367 917 L368 918 L368 922 L369 923 L369 927 L370 928 L370 931 L371 932 L371 936 L372 937 L372 940 L373 941 L373 945 L374 946 L374 949 L375 950 L375 952 L376 953 L377 952 L380 952 L383 950 L387 950 L388 949 L390 949 L391 948 L393 948 L394 947 L396 947 L399 945 L401 945 L402 944 L404 944 L407 942 L409 942 L410 941 L412 941 L413 940 L415 940 L418 938 L420 938 L421 937 L423 937 L426 935 L428 935 L429 934 L431 934 L434 932 L436 932 L437 931 L440 931 L441 930 L443 930 L444 929 L446 929 L447 928 L449 928 L452 926 L454 926 L457 924 L459 924 L460 923 L462 923 L465 921 L467 921 L468 920 L469 920 L470 919 L472 919 L473 918 L471 916 L470 916 L469 915 L468 915 L467 914 L464 913 L462 911 L459 910 L457 908 L456 908 L454 906 L451 905 L449 903 L446 902 L444 900 L443 900 L442 899 L439 898 L437 896 L435 896 L433 894 L432 894 L431 893 L428 892 L426 890 L423 889 L421 887 L420 887 L418 885 L415 884 L413 882 L412 882 L411 881 L410 881 L409 880 L408 880 L407 879 L406 879 L405 878 L402 877 L400 875 L399 875 L398 874 L397 874 L395 872 L394 872 L393 871 L390 870 L388 868 L385 867 L383 865 L380 864 L378 862 L377 862 L374 860 L372 860 L370 858 L369 858 L368 857 L365 856 L360 852 L359 852 L356 850 Z" />
            <path d="M790 442 L275 503 L283 510 L440 601 L340 781 L345 807 L513 904 L535 896 L745 526 Z" />
            <path d="M633 97 L594 65 L572 55 L536 48 L483 55 L442 78 L425 97 L492 135 L477 163 L407 125 L379 174 L448 215 L438 237 L433 242 L362 205 L338 248 L339 253 L411 293 L395 320 L320 279 L215 471 L543 432 L553 411 L451 352 L467 327 L571 382 L595 335 L493 277 L509 251 L614 307 L640 256 L537 196 L551 170 L631 215 L657 225 L663 195 L662 161 L655 134 Z" />
        </g>
    );
}

/** The Escribolt mark as a macOS app icon: a white rounded tile with the bolt and mic. */
function AppIcon({ x, y, size }: { x: number; y: number; size: number }) {
    const pad = size * 0.14;
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect width={size} height={size} rx={size * 0.23} fill="#ffffff" stroke="rgba(0,0,0,0.12)" />
            <BrandMark x={pad} y={pad} size={size - pad * 2} color="#1f2937" />
        </g>
    );
}

/** The macOS pointer, with a ring pulsing where it is about to click. */
function ClickHint({ x, y }: { x: number; y: number }) {
    return (
        <g aria-hidden="true">
            <circle className="es-ob-click-ring" cx={x} cy={y} r="14" fill="none" stroke={MAC_BLUE} strokeWidth="2.5" />
            <path
                transform={`translate(${x + 3} ${y + 2})`}
                d="M0 0 L0 17 L4.6 12.6 L7.6 19.6 L10.4 18.4 L7.4 11.6 L13.4 11.6 Z"
                fill="#111111"
                stroke="#ffffff"
                strokeWidth="1.3"
                strokeLinejoin="round"
            />
        </g>
    );
}

/** A macOS switch; slides on when access is given. */
function MacSwitch({ x, y, on }: { x: number; y: number; on: boolean }) {
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect width="30" height="18" rx="9" fill={on ? MAC_BLUE : C.line} style={{ transition: 'fill 250ms ease' }} />
            <circle
                cx="9"
                cy="9"
                r="7.2"
                fill="#ffffff"
                filter="url(#es-ob-shadow-soft)"
                style={{ transform: `translateX(${on ? 12 : 0}px)`, transition: 'transform 250ms ease' }}
            />
        </g>
    );
}

function SceneCaption({ lines }: { lines: string[] }) {
    return (
        <text x="240" y={lines.length > 1 ? 336 : 346} textAnchor="middle" fontSize="12.5" fontWeight="500" fill={C.muted}>
            {lines.map((line, i) => (
                <tspan key={line} x="240" dy={i === 0 ? 0 : 18}>{line}</tspan>
            ))}
        </text>
    );
}

/** Microphone: the macOS alert that asks for the microphone, with Allow to click. */
export function MicrophoneScene({ granted }: { granted: boolean }) {
    const card = { x: 116, y: 36, w: 248, h: 246 };
    const allow = { x: card.x + 132, y: card.y + 198, w: 100, h: 30 };
    return (
        <>
            <g transform={`translate(${card.x} ${card.y})`}>
                <rect width={card.w} height={card.h} rx="16" fill={C.card} stroke="rgba(0,0,0,0.08)" filter="url(#es-ob-shadow)" />
                <AppIcon x={card.w / 2 - 26} y={22} size={52} />
                <text x={card.w / 2} y="102" textAnchor="middle" fontSize="13" fontWeight="700" fill={C.ink}>
                    <tspan x={card.w / 2}>“Escribolt” would like to</tspan>
                    <tspan x={card.w / 2} dy="17">access the microphone.</tspan>
                </text>
                <text x={card.w / 2} y="146" textAnchor="middle" fontSize="11" fill={C.muted}>
                    <tspan x={card.w / 2}>Escribolt hears you only while you</tspan>
                    <tspan x={card.w / 2} dy="15">hold the shortcut or record.</tspan>
                </text>
                <rect x="16" y="198" width="100" height="30" rx="8" fill={C.bar} stroke={C.line} />
                <text x="66" y="217.5" textAnchor="middle" fontSize="12" fontWeight="500" fill={C.ink}>Don’t Allow</text>
                <rect x="132" y="198" width="100" height="30" rx="8" fill={MAC_BLUE} />
                <text x="182" y="217.5" textAnchor="middle" fontSize="12" fontWeight="600" fill="#ffffff">Allow</text>
            </g>
            {granted ? null : <ClickHint x={allow.x + allow.w / 2 + 26} y={allow.y + allow.h / 2 + 2} />}
            <StatusBadge x={card.x + card.w} y={card.y} done={granted} />
            <SceneCaption lines={granted
                ? ['Allowed. The mic is used only while you', 'hold the shortcut or record.']
                : ['macOS will ask once. Click Allow.']}
            />
        </>
    );
}

const SIDEBAR_ITEMS = [
    { label: 'Wi-Fi', color: '#0a84ff' },
    { label: 'Bluetooth', color: '#0a84ff' },
    { label: 'General', color: '#8e8e93' },
    { label: 'Privacy & Security', color: '#0a84ff', selected: true },
    { label: 'Desktop & Dock', color: '#1c1c1e' },
];

/**
 * A System Settings window opened at a Privacy & Security pane, with
 * Escribolt in the list and its switch to turn on.
 */
function SystemSettingsWindow({ pane, section, description, granted }: {
    pane: string;
    section?: string;
    description: string;
    granted: boolean;
}) {
    const win = { x: 24, y: 30, w: 432, h: 270 };
    const list = { x: 146, y: section ? 108 : 94, w: 272 };
    const rowH = 38;
    const switchX = list.x + list.w - 44;
    const firstRowY = list.y;
    return (
        <>
            <Window x={win.x} y={win.y} w={win.w} h={win.h}>
                {/* Sidebar */}
                <rect x="8" y="40" width="128" height={win.h - 48} rx="10" fill={C.bar} />
                <rect x="16" y="48" width="112" height="18" rx="6" fill={C.card} stroke={C.line} />
                <text x="26" y="60.5" fontSize="9" fill={C.muted}>Search</text>
                {SIDEBAR_ITEMS.map((item, i) => {
                    const y = 78 + i * 24;
                    return (
                        <g key={item.label}>
                            {item.selected ? <rect x="14" y={y - 3} width="116" height="21" rx="6" fill={MAC_BLUE} /> : null}
                            <rect x="20" y={y + 1} width="13" height="13" rx="3.5" fill={item.selected ? '#ffffff' : item.color} opacity={item.selected ? 0.9 : 1} />
                            <text x="38" y={y + 11} fontSize="9" fontWeight={item.selected ? 600 : 500} fill={item.selected ? '#ffffff' : C.ink}>
                                {item.label}
                            </text>
                        </g>
                    );
                })}

                {/* Pane */}
                <text x="146" y="60" fontSize="13" fontWeight="700" fill={C.ink}>‹  {pane}</text>
                {section ? (
                    <>
                        <text x="146" y="84" fontSize="10.5" fontWeight="700" fill={C.ink}>{section}</text>
                        <text x="146" y="98" fontSize="9.5" fill={C.muted}>{description}</text>
                    </>
                ) : (
                    <text x="146" y="82" fontSize="9.5" fill={C.muted}>{description}</text>
                )}

                <rect x={list.x} y={list.y} width={list.w} height={rowH * 3} rx="9" fill={C.card} stroke={C.line} />
                {/* Escribolt */}
                <rect
                    x={list.x + 1}
                    y={firstRowY + 1}
                    width={list.w - 2}
                    height={rowH - 1}
                    rx="8"
                    fill={MAC_BLUE}
                    opacity={granted ? 0 : 0.08}
                    style={{ transition: 'opacity 250ms ease' }}
                />
                <AppIcon x={list.x + 12} y={firstRowY + 8} size={22} />
                <text x={list.x + 44} y={firstRowY + 23} fontSize="11.5" fontWeight="600" fill={C.ink}>Escribolt</text>
                <MacSwitch x={switchX} y={firstRowY + 10} on={granted} />
                {/* Other apps, faded */}
                {[1, 2].map((row) => (
                    <g key={row} opacity="0.45">
                        <line x1={list.x + 12} x2={list.x + list.w - 12} y1={firstRowY + rowH * row} y2={firstRowY + rowH * row} stroke={C.line} />
                        <rect x={list.x + 12} y={firstRowY + rowH * row + 8} width="22" height="22" rx="5" fill={C.line} />
                        <rect x={list.x + 44} y={firstRowY + rowH * row + 15} width={row === 1 ? 74 : 56} height="8" rx="4" fill={C.line} />
                        <MacSwitch x={switchX} y={firstRowY + rowH * row + 10} on={row === 1} />
                    </g>
                ))}
                <text x={list.x + 4} y={list.y + rowH * 3 + 22} fontSize="13" fill={C.muted}>+   −</text>
            </Window>
            {granted ? null : <ClickHint x={win.x + switchX + 22} y={win.y + firstRowY + 22} />}
            <StatusBadge x={win.x + win.w - 4} y={win.y + 4} done={granted} />
        </>
    );
}

/** Shortcuts and pasting: System Settings › Accessibility, with Escribolt to switch on. */
export function ShortcutsScene({ granted }: { granted: boolean }) {
    return (
        <>
            <SystemSettingsWindow
                pane="Accessibility"
                description="Allow the apps below to control your computer."
                granted={granted}
            />
            <SceneCaption lines={granted
                ? ['Done. Hold fn in any app and your words', 'are pasted where you type.']
                : ['In System Settings › Accessibility,', 'turn on Escribolt.']}
            />
        </>
    );
}

/** System audio: System Settings › Screen & System Audio Recording, audio-only list. */
export function SystemAudioScene({ granted }: { granted: boolean }) {
    return (
        <>
            <SystemSettingsWindow
                pane="Screen & System Audio Recording"
                section="System Audio Recording Only"
                description="Allow the apps below to record system audio."
                granted={granted}
            />
            <SceneCaption lines={granted
                ? ['Done. Escribolt hears the other side', 'of your calls. Audio only, never your screen.']
                : ['Under System Audio Recording Only,', 'turn on Escribolt. Audio only, never your screen.']}
            />
        </>
    );
}

function usePrefersReducedMotion() {
    const [reduced, setReduced] = React.useState(() => (
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
            : false
    ));
    React.useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
        const query = window.matchMedia('(prefers-reduced-motion: reduce)');
        const update = () => setReduced(query.matches);
        query.addEventListener?.('change', update);
        return () => query.removeEventListener?.('change', update);
    }, []);
    return reduced;
}

/** Dots that travel along a path, for a flow that is running. */
function FlowDots({ path, color, count = 3, duration = 2.4 }: { path: string; color: string; count?: number; duration?: number }) {
    return (
        <>
            {Array.from({ length: count }, (_, i) => (
                <circle key={i} r="4.5" fill={color}>
                    <animateMotion
                        dur={`${duration}s`}
                        repeatCount="indefinite"
                        begin={`${(-(i * duration) / count).toFixed(2)}s`}
                        path={path}
                        keyPoints="0;1"
                        keyTimes="0;1"
                        calcMode="linear"
                    />
                </circle>
            ))}
        </>
    );
}

/** The overlapping shapes that make up the Escribolt Cloud drawing. */
const CLOUD_SHAPES = (
    <>
        <circle cx="322" cy="232" r="32" />
        <circle cx="364" cy="214" r="40" />
        <circle cx="406" cy="236" r="28" />
        <rect x="294" y="226" width="134" height="44" rx="22" />
    </>
);

/**
 * Where speech and AI run. Your voice leaves the capture widget and goes either
 * to this Mac (Whisper on the device, works offline) or to Escribolt Cloud
 * (faster, synced to your other devices). The chosen route is drawn solid with
 * dots moving along it; the other one fades back.
 */
export function AccountScene({ choice }: { choice: 'login' | 'local' | null }) {
    const reducedMotion = usePrefersReducedMotion();
    const localPath = 'M240 82 C 240 140, 120 124, 120 184';
    const cloudPath = 'M240 82 C 240 140, 360 124, 360 176';

    const side = (id: 'local' | 'login') => {
        const selected = choice === id;
        const faded = choice !== null && !selected;
        return { selected, faded, opacity: faded ? 0.35 : 1 };
    };
    const local = side('local');
    const cloud = side('login');

    const route = (path: string, state: ReturnType<typeof side>) => (
        <g opacity={state.opacity} style={{ transition: 'opacity 300ms ease' }}>
            <path
                d={path}
                fill="none"
                stroke={state.selected ? ACCENT : C.ink}
                strokeOpacity={state.selected ? 1 : 0.3}
                strokeWidth={state.selected ? 3 : 2}
                strokeDasharray={state.selected ? undefined : '5 7'}
                strokeLinecap="round"
            />
            {!reducedMotion && !state.faded ? (
                <FlowDots path={path} color={state.selected ? ACCENT : C.muted} count={state.selected ? 3 : 2} duration={state.selected ? 1.8 : 3} />
            ) : null}
        </g>
    );

    const benefits = (x: number, items: string[], state: ReturnType<typeof side>) => (
        <g opacity={state.opacity} style={{ transition: 'opacity 300ms ease' }}>
            {items.map((item, i) => (
                <g key={item} transform={`translate(${x} ${336 + i * 20})`}>
                    <Icon icon={Check} x={0} y={-10} size={13} color={state.selected ? ACCENT : C.muted} strokeWidth={3} />
                    <text x="20" y="0" fontSize="11.5" fontWeight={state.selected ? 600 : 500} fill={state.selected ? C.ink : C.muted}>{item}</text>
                </g>
            ))}
        </g>
    );

    return (
        <>
            {route(localPath, local)}
            {route(cloudPath, cloud)}

            {/* Source: the capture widget, listening. */}
            <CapturePill x={166} y={36} live={!reducedMotion} />

            {/* This Mac: a laptop running Whisper. */}
            <g opacity={local.opacity} style={{ transition: 'opacity 300ms ease' }}>
                <g filter="url(#es-ob-shadow)">
                    <rect x="45" y="186" width="150" height="98" rx="10" fill={C.card} stroke={local.selected ? ACCENT : 'rgba(0,0,0,0.1)'} strokeWidth={local.selected ? 2 : 1} />
                    <rect x="28" y="284" width="184" height="10" rx="5" fill={C.keyBase} />
                </g>
                <rect x="54" y="195" width="132" height="80" rx="6" fill={C.bar} />
                <Icon icon={ShieldCheck} x={108} y={204} size={24} color={local.selected ? ACCENT : C.ink} />
                <text x="120" y="248" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={C.ink}>On this Mac</text>
                <text x="120" y="264" textAnchor="middle" fontSize="10.5" fill={C.muted}>Whisper · your own keys</text>
                <g transform="translate(70 310)">
                    <Icon icon={WifiOff} x={0} y={-11} size={14} color={C.muted} />
                    <text x="20" y="0" fontSize="11" fill={C.muted}>Works offline</text>
                </g>
            </g>
            {local.selected ? <StatusBadge x={192} y={190} done /> : null}

            {/* Escribolt Cloud, synced to your other devices. */}
            <g opacity={cloud.opacity} style={{ transition: 'opacity 300ms ease' }}>
                {/*
                  * The cloud is several overlapping shapes. Each is drawn first with a
                  * stroke twice the outline width, then filled on top: the fill hides
                  * the inner half of every stroke, so only the outer edge of the
                  * whole cloud shows, green when this route is chosen.
                  */}
                <g
                    filter="url(#es-ob-shadow)"
                    fill={C.card}
                    stroke={cloud.selected ? ACCENT : 'rgba(0,0,0,0.1)'}
                    strokeWidth={cloud.selected ? 4 : 2}
                >
                    {CLOUD_SHAPES}
                </g>
                <g fill={C.card}>{CLOUD_SHAPES}</g>
                <Icon icon={Cloud} x={352} y={194} size={22} color={cloud.selected ? ACCENT : C.ink} />
                <text x="362" y="240" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={C.ink}>Escribolt Cloud</text>
                <text x="362" y="256" textAnchor="middle" fontSize="10.5" fill={C.muted}>Starter credits included</text>
                <g stroke={C.ink} strokeOpacity="0.3" strokeWidth="1.5" strokeDasharray="3 4">
                    <line x1="334" y1="272" x2="334" y2="292" />
                    <line x1="392" y1="272" x2="392" y2="292" />
                </g>
                <g transform="translate(322 292)">
                    <rect width="24" height="24" rx="7" fill={C.card} filter="url(#es-ob-shadow-soft)" />
                    <Icon icon={Laptop} x={5} y={5} size={14} />
                </g>
                <g transform="translate(380 292)">
                    <rect width="24" height="24" rx="7" fill={C.card} filter="url(#es-ob-shadow-soft)" />
                    <Icon icon={Smartphone} x={5} y={5} size={14} />
                </g>
                <g transform="translate(356 296)">
                    <g className={cloud.selected ? 'es-ob-spin' : undefined}>
                        <Icon icon={RefreshCw} x={0} y={0} size={14} color={cloud.selected ? ACCENT : C.muted} />
                    </g>
                </g>
            </g>
            {cloud.selected ? <StatusBadge x={426} y={196} done /> : null}

            {benefits(52, ['Private by default', 'Dictation offline', 'Bring your own keys'], local)}
            {benefits(300, ['Faster transcription', 'Live meeting notes', 'Synced across devices'], cloud)}
        </>
    );
}

const MENU_ITEMS: Array<{ label: string; submenu?: boolean; highlighted?: boolean } | 'separator'> = [
    { label: 'Open Escribolt', highlighted: true },
    { label: 'Paste last dictation' },
    'separator',
    { label: 'Shortcuts', submenu: true },
    { label: 'Storage Default', submenu: true },
    'separator',
    { label: 'Quit Escribolt' },
];

/**
 * Ready: where Escribolt lives once setup is done. A Mac screen with the
 * Escribolt icon in the menu bar and its menu open, as it really appears.
 */
export function ReadyScene() {
    const screen = { x: 24, y: 34, w: 432, h: 272 };
    const barH = 24;
    const icon = { x: 300, w: 26 };
    const menu = { x: 278, y: screen.y + barH + 4, w: 166 };
    const rowH = 22;
    const sepH = 9;
    let cursor = menu.y + 6;
    const rows = MENU_ITEMS.map((item) => {
        const top = cursor;
        cursor += item === 'separator' ? sepH : rowH;
        return { item, top };
    });
    const menuH = cursor + 6 - menu.y;
    return (
        <>
            <defs>
                <clipPath id="es-ob-ready-screen">
                    <rect x={screen.x} y={screen.y} width={screen.w} height={screen.h} rx="14" />
                </clipPath>
            </defs>

            {/* The screen, with a window of whatever app you are in */}
            <rect x={screen.x} y={screen.y} width={screen.w} height={screen.h} rx="14" fill={C.bar} stroke="rgba(0,0,0,0.08)" filter="url(#es-ob-shadow)" />
            <g clipPath="url(#es-ob-ready-screen)">
                <Window x={52} y={86} w={196} h={150} title="Notes">
                    <rect x="18" y="52" width="150" height="8" rx="4" fill={C.line} />
                    <rect x="18" y="70" width="120" height="8" rx="4" fill={C.line} />
                    <rect x="18" y="88" width="136" height="8" rx="4" fill={C.line} />
                </Window>

                {/* Menu bar */}
                <rect x={screen.x} y={screen.y} width={screen.w} height={barH} fill={C.card} opacity="0.92" />
                <line x1={screen.x} x2={screen.x + screen.w} y1={screen.y + barH} y2={screen.y + barH} stroke={C.line} />
                <g fontSize="10.5" fill={C.ink}>
                    <text x={screen.x + 16} y={screen.y + 16} fontWeight="700">Notes</text>
                    {[['File', 58], ['Edit', 86], ['Format', 114], ['View', 156]].map(([label, offset]) => (
                        <text key={label} x={screen.x + Number(offset)} y={screen.y + 16}>{label}</text>
                    ))}
                </g>
                <rect x={icon.x} y={screen.y + 3} width={icon.w} height={barH - 6} rx="5" fill={C.line} />
                <BrandMark x={icon.x + 5} y={screen.y + 4} size={16} color={C.ink} />
                <Icon icon={Wifi} x={icon.x + 38} y={screen.y + 5} size={14} />
                <Icon icon={BatteryFull} x={icon.x + 62} y={screen.y + 5} size={15} />
                <text x={screen.x + screen.w - 14} y={screen.y + 16} textAnchor="end" fontSize="10.5" fill={C.ink}>Thu 9:41</text>
            </g>

            {/* Escribolt's menu, open */}
            <g filter="url(#es-ob-shadow)">
                <rect x={menu.x} y={menu.y} width={menu.w} height={menuH} rx="9" fill={C.card} stroke="rgba(0,0,0,0.1)" />
            </g>
            {rows.map(({ item, top }, i) => {
                if (item === 'separator') {
                    return <line key={`sep-${i}`} x1={menu.x + 10} x2={menu.x + menu.w - 10} y1={top + sepH / 2} y2={top + sepH / 2} stroke={C.line} />;
                }
                return (
                    <g key={item.label}>
                        {item.highlighted ? <rect x={menu.x + 5} y={top} width={menu.w - 10} height={rowH} rx="5" fill={MAC_BLUE} /> : null}
                        <text x={menu.x + 14} y={top + 15} fontSize="11" fontWeight={item.highlighted ? 600 : 500} fill={item.highlighted ? '#ffffff' : C.ink}>
                            {item.label}
                        </text>
                        {item.submenu ? (
                            <text x={menu.x + menu.w - 14} y={top + 15} textAnchor="end" fontSize="11" fill={C.muted}>›</text>
                        ) : null}
                    </g>
                );
            })}

            {/* The pointer, on the menu bar icon */}
            <path
                transform={`translate(${icon.x + 16} ${screen.y + 14})`}
                d="M0 0 L0 17 L4.6 12.6 L7.6 19.6 L10.4 18.4 L7.4 11.6 L13.4 11.6 Z"
                fill="#111111"
                stroke="#ffffff"
                strokeWidth="1.3"
                strokeLinejoin="round"
                aria-hidden="true"
            />

            <SceneCaption lines={['Escribolt lives in your menu bar.', 'Open it from there anytime.']} />
        </>
    );
}
