/**
 * Shared TypeScript types used across multiple components.
 */

export type AppMode = 'local' | 'byok' | 'pro';
export type ThemeId = 'black' | 'white';
export type ThemePreference = ThemeId | 'system';
export type SttProvider = 'deepgram' | 'openai' | 'groq';
export type LlmProvider = string;
export type LlmSummaryProvider = LlmProvider;
export type SttTranscriptionMode = 'streaming' | 'prerecorded';
export type SttStreamingProfile = 'nova3-multilingual' | 'nova3-monolingual';
export type ByokProvider = 'deepgram' | 'openai' | 'groq' | 'xai' | 'anthropic' | 'gemini';
export type FluxLanguageHint = 'en' | 'es' | 'fr' | 'de' | 'hi' | 'ru' | 'pt' | 'ja' | 'it' | 'nl';
export type SectionId = 'library' | 'settings' | 'account' | 'notes' | 'recordings' | 'general' | 'ai';
export type RecordModeStatus = 'idle' | 'selecting' | 'capturing' | 'processing' | 'done' | 'error';
export type RecordModeCaptureEngine = 'electron-mediarecorder' | 'native-helper';
export type MeetingSpeakerLabels = 'me-them' | 'speakers';
export type RecordingCaptureMode = 'system-only' | 'all-audio';
export type RecordingNoticeLevel = 'error' | 'warning';
export type ProcessingLocation = 'local' | 'cloud';
export type ProcessingFeature = 'dictation' | 'meetingTranscription' | 'aiActions' | 'summaries';
export type DictationHoldShortcutPreset = 'fn_hold' | 'disabled';
export type DictationHandsFreeShortcutPreset = 'fn_space_toggle' | 'ctrl_space_toggle' | 'cmd_ctrl_e_toggle';
export type QuickNoteShortcutPreset = 'ctrl_n' | 'fn_n_toggle' | 'cmd_ctrl_n' | 'cmd_shift_n' | 'opt_cmd_n';
export type RecordModeShortcutPreset = 'ctrl_r' | 'fn_r_toggle' | 'cmd_ctrl_r' | 'cmd_shift_r' | 'opt_cmd_r';
export type StickyNoteDefaultPlacement = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type StickyNoteColorId = 'yellow' | 'blue' | 'green' | 'pink';

export interface ShortcutSettings {
    dictationHoldPreset: DictationHoldShortcutPreset;
    dictationHandsFreePreset: DictationHandsFreeShortcutPreset;
    quickNotePreset: QuickNoteShortcutPreset;
    recordModePreset: RecordModeShortcutPreset;
}

export interface SidebarPinnedItem {
    type: 'note' | 'recording' | 'folder' | 'chat';
    id: string;
}

export interface ApiKeyMetadata {
    present: boolean;
    last4: string;
}

export interface CustomByokProvider {
    id: string;
    label: string;
    endpoint: string;
    protocol?: 'openai-compatible';
    models: Array<{ id: string; label?: string }>;
    custom?: true;
}

export type RecordingSummaryStyle = 'concise' | 'standard' | 'detailed';

export type McpClientConnectionStatus = 'connected' | 'outdated' | 'not_connected' | 'invalid_config';

export interface McpClientInfo {
    id: string;
    name: string;
    description: string;
    configPath: string;
    detected: boolean;
    status: McpClientConnectionStatus;
    configuredCommand?: string;
    error?: string;
    restartHint: string;
}

export interface McpStatusSnapshot {
    enabled: boolean;
    running: boolean;
    binaryPath: string;
    socketPath: string;
    appNeedsApplicationsInstall?: boolean;
    configSnippet: string;
    clients: McpClientInfo[];
}

export interface UiSettings {
    mode: AppMode;
    theme: ThemePreference;
    effectiveTheme?: ThemeId;
    onboardingCompleted: boolean;
    productTourVersionSeen: number;
    launchAtLogin: boolean;
    mcpServerEnabled?: boolean;
    quickNotePopupEnabled: boolean;
    meetingPromptEnabled: boolean;
    meetingPromptConsentGranted?: boolean;
    recordingConsentGranted?: boolean;
    stickyNoteDefaultPlacement: StickyNoteDefaultPlacement;
    stickyNoteDefaultColorId: StickyNoteColorId;
    /** On-device AI model (see src/utils/localModels.ts). */
    model: 'qwen35' | 'qwen';
    /** On-device speech model. */
    localSttModel?: 'parakeet-v3' | 'whisper-turbo';
    aiEngine: {
        sttProvider: SttProvider;
        sttModel: string;
        llmProvider: LlmProvider;
        summaryProvider: LlmSummaryProvider;
        llmModel: string;
        summaryModel: string;
        sttTranscriptionMode: SttTranscriptionMode;
        sttStreamingProfile: SttStreamingProfile;
        sttNova3Language: string;
        localSttLanguageMode?: 'auto' | 'fixed';
        localSttLanguage?: string;
        sttKeyterms: string[];
        sttFluxKeyterms?: string[];
        sttFluxLanguageHints?: FluxLanguageHint[];
        sttLanguageHints?: string[];
        meetingLanguageMode?: 'shared' | 'auto';
        sttDictionary?: Array<{ term: string; heardAs?: string; addedAt: number | null }>;
        customProviders: CustomByokProvider[];
        apiKeys: {
            deepgram: ApiKeyMetadata;
            openai: ApiKeyMetadata;
            groq: ApiKeyMetadata;
            xai: ApiKeyMetadata;
            anthropic: ApiKeyMetadata;
            gemini: ApiKeyMetadata;
            custom: Record<string, ApiKeyMetadata>;
        };
    };
    recordingCaptureMode?: RecordingCaptureMode;
    /** Stream meetings to the cloud for a live transcript (counts meeting hours twice). */
    meetingLiveTranscript?: boolean;
    meetingSpeakerLabels?: MeetingSpeakerLabels;
    recordingSummaryLanguage?: string;
    recordingSummaryStyle?: RecordingSummaryStyle;
    /** Free-text preferences added to the summary prompt (max 500 characters). */
    recordingSummaryInstructions?: string;
    processingModes: {
        dictation: ProcessingLocation;
        meetingTranscription: ProcessingLocation;
        aiActions: ProcessingLocation;
        summaries: ProcessingLocation;
    };
    layout?: {
        sidebarCollapsed?: boolean;
        sidebarWidth?: number;
        pinnedExpanded?: boolean;
        notesExpanded?: boolean;
        recordingsExpanded?: boolean;
        recentExpanded?: boolean;
        chatsExpanded?: boolean;
        spacesExpanded?: boolean;
        pinnedSidebarItems?: SidebarPinnedItem[];
    };
    syncSettings?: {
        autoSyncEnabled?: boolean;
        intervalMs?: number;
        /** Device-only storage for new library items. It does not affect where workflows run. */
        strictPrivacyMode?: boolean;
    };
    shortcuts?: ShortcutSettings;
}

export interface AuthState {
    isLoggedIn: boolean;
    plan: 'free' | 'standard' | 'pro';
    email?: string;
    displayName?: string;
    accessToken?: string;
    refreshToken?: string;
    secureStorageAvailable: boolean;
    usingFallbackStorage: boolean;
    lastLoginAt: number | null;
}

export interface UsageQuota {
    used: number;
    limit: number;
    unit: string;
    percentUsed: number;
}

export interface UsageSummary {
    billingMonth: string;
    billingPeriodStart?: number | null;
    billingPeriodEnd?: number | null;
    meterMode?: 'pro' | 'trial' | 'none';
    plan: string;
    stt: UsageQuota;
    aiActions: UsageQuota;
    cloudAccess?: boolean;
    trialEligible?: boolean;
    trialRemaining?: {
        sttSeconds: number;
        aiActions: number;
    };
    deviceIdRequiredForTrial?: boolean;
}



export interface RecordingItem {
    id: string;
    title: string;
    transcript: string;
    summary: string;
    isCloudSynced: boolean;
    syncStatus?: 'synced' | 'pending' | 'failed' | 'deletion-pending';
    syncedAt?: number | null;
    summaryUpdatedAt: number | null;
    createdAt: number;
    updatedAt: number;
    route: {
        provider?: string;
        mode?: string;
        transport?: string;
        source?: string;
    };
    summaryRoute?: {
        provider?: string;
        mode?: string;
        transport?: string;
    } | null;
    captureMode?: RecordingCaptureMode;
    recordingConsentAt?: number | null;
    /** 'live' while a live meeting is recording; 'interrupted' if it never finished. */
    liveStatus?: '' | 'live' | 'interrupted';
    stats: {
        chunkCount?: number;
        totalBytes?: number;
        durationMs?: number;
    };
    linkedNoteId?: string | null;
    folderId?: string;
    cloudPolicy?: 'enabled' | 'paused';
    cloudState?: 'local-only' | 'pending' | 'synced' | 'paused' | 'deletion-pending' | 'conflict' | 'failed';
    syncAccountId?: string;
    cloudRemoteId?: string;
    localRevision?: number;
}

export type RecordingNoticeAction = 'open-screen-recording-settings';

export interface RecordingNotice {
    id: string;
    level: RecordingNoticeLevel;
    message: string;
    createdAt: number;
    action?: RecordingNoticeAction;
}

export interface SyncConflict {
    entityType: 'folders' | 'recordings' | 'notes' | 'transcripts' | 'chats';
    entityId: string;
    clientPayload: Record<string, any>;
    serverPayload: Record<string, any>;
    createdAt: number;
}

export interface Note {
    id: string;
    title?: string;
    text?: string;
    isCloudSynced?: boolean;
    syncStatus?: 'synced' | 'pending' | 'failed' | 'deletion-pending';
    colorId: string;
    folderId: string;
    createdAt: number;
    lastModified: number;
    syncedAt?: number | null;
    sourceRecordingIds?: string[];
    updatedAt?: number;
    version?: number;
    deletedAt?: number | null;
    cloudPolicy?: 'enabled' | 'paused';
    cloudState?: 'local-only' | 'pending' | 'synced' | 'paused' | 'deletion-pending' | 'conflict' | 'failed';
    syncAccountId?: string;
    cloudRemoteId?: string;
    localRevision?: number;
}

export interface Folder {
    id: string;
    name: string;
    parentId?: string;
    iconId?: string;
    colorId?: string;
    isCloudSynced?: boolean;
    syncStatus?: 'synced' | 'pending' | 'failed' | 'deletion-pending';
    createdAt?: number;
    updatedAt?: number;
    version?: number;
    deletedAt?: number | null;
    syncedAt?: number | null;
    cloudPolicy?: 'enabled' | 'paused';
    cloudState?: 'local-only' | 'pending' | 'synced' | 'paused' | 'deletion-pending' | 'conflict' | 'failed';
    syncAccountId?: string;
    cloudRemoteId?: string;
    localRevision?: number;
}

export interface NotesData {
    folders: Folder[];
    notes: Note[];
    isAuthenticated?: boolean;
}

export interface AskMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    createdAt: number;
}

export interface ChatSession {
    id: string;
    title: string;
    messages: AskMessage[];
    isCloudSynced: boolean;
    syncStatus?: 'synced' | 'pending' | 'failed' | 'deletion-pending';
    createdAt: number;
    updatedAt: number;
    version?: number;
    deletedAt?: number | null;
    syncedAt?: number | null;
    folderId?: string;
    contextOptionIds?: string[];
    cloudPolicy?: 'enabled' | 'paused';
    cloudState?: 'local-only' | 'pending' | 'synced' | 'paused' | 'deletion-pending' | 'conflict' | 'failed';
    syncAccountId?: string;
    cloudRemoteId?: string;
    localRevision?: number;
}
