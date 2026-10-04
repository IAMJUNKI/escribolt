# Electron Main Functions

## Config Functions

| Function | Location | Use |
| --- | --- | --- |
| loadRootEnv | src/main/app/config.js | Loads root `.env` values before main-process config constants are created. |

## Utility Functions

| Function | Location | Use |
| --- | --- | --- |
| toSlug | src/main/utils/format.js | Normalizes model aliases into stable IDs. |
| formatModelAliasLabel | src/main/utils/format.js | Builds display labels from model aliases. |
| parseProBrandedLlmModels | src/main/utils/format.js | Parses managed Pro model aliases from environment configuration. |
| isExecutableFile | src/main/utils/ffmpeg.js | Checks whether a candidate ffmpeg path is executable. |
| toUnpackedAsarPath | src/main/utils/ffmpeg.js | Rewrites packaged asar paths to unpacked resource paths. |
| resolveFfmpegBinaryPath | src/main/utils/ffmpeg.js | Resolves the ffmpeg binary path for dev and packaged builds. |
| delay | src/main/utils/timing.js | Creates a promise-based delay. |
| waitMs | src/main/utils/timing.js | Waits for a specified number of milliseconds. |
| createOperationTimeoutError | src/main/utils/timing.js | Creates timeout errors for long-running dictation operations. |
| runWithTimeout | src/main/utils/timing.js | Runs an async task with a timeout guard. |

## Data Store Functions

| Function | Location | Use |
| --- | --- | --- |
| openLocalStateDb | src/main/data/localStateDb.js | Opens and initializes the local SQLite state database. |
| ensureLocalStateDbAvailableOrExit | src/main/data/localStateDb.js | Stops startup when local SQLite storage is unavailable. |
| deepClone | src/main/data/localStateDb.js | Clones persisted state defaults and fallback values. |
| readLocalStateValue | src/main/data/localStateDb.js | Reads a JSON value from the local state database. |
| writeLocalStateValue | src/main/data/localStateDb.js | Writes a JSON value to the local state database. |
| hasLocalStateValue | src/main/data/localStateDb.js | Checks whether a local state key exists. |
| createSqliteStateStore | src/main/data/localStateDb.js | Creates a small cached store backed by SQLite. |
| cleanupLegacyConversationsData | src/main/data/localStateDb.js | Removes the obsolete conversations JSON file. |
| readJsonFileIfExists | src/main/data/localStateDb.js | Reads a legacy JSON state file when present. |
| removeFileIfExists | src/main/data/localStateDb.js | Deletes a legacy state file when present. |
| migrateLegacyJsonStateStores | src/main/data/localStateDb.js | Migrates legacy JSON settings, auth, and sync state into SQLite. |
| normalizeFolderEntry | src/main/data/domainStores.js | Normalizes one folder record. |
| normalizeFolderList | src/main/data/domainStores.js | Deduplicates and normalizes folder records. |
| normalizeNoteFolderId | src/main/data/domainStores.js | Validates note folder IDs against known folders. |
| normalizeNoteEntry | src/main/data/domainStores.js | Normalizes one note record. |
| normalizeChatEntry | src/main/data/domainStores.js | Normalizes one chat record. |
| noteSourceRecordingIdsEqual | src/main/data/domainStores.js | Compares linked recording ID lists on notes. |
| hasNoteMutableFieldChanges | src/main/data/domainStores.js | Checks whether note fields changed. |
| buildRecordingTitle | src/main/data/domainStores.js | Builds default recording titles from transcripts. |
| normalizeRecordingEntry | src/main/data/domainStores.js | Normalizes one recording record. |
| getSortedRecordings | src/main/data/domainStores.js | Sorts recordings by newest creation time. |
| buildLinkedNoteTextFromRecording | src/main/data/domainStores.js | Builds note text linked from a recording. |
| loadNotesData | src/main/data/domainStores.js | Loads and normalizes persisted notes and folders. |
| loadChatsData | src/main/data/domainStores.js | Loads and deduplicates persisted chats. |
| loadRecordingsData | src/main/data/domainStores.js | Loads and normalizes persisted recordings. |
| createDomainDataController | src/main/data/domainStores.js | Owns local notes, chats, recordings, persistence, and broadcasts. |

## Note Functions

| Function | Location | Use |
| --- | --- | --- |
| createFolder | src/main/ipc/notesIpc.js | Creates a note folder from renderer data. |
| renameFolder | src/main/ipc/notesIpc.js | Updates folder name, icon, and color metadata. |
| deleteFolder | src/main/ipc/notesIpc.js | Deletes a folder and clears linked item folder IDs. |
| deleteNote | src/main/ipc/notesIpc.js | Deletes a note and unlinks related recordings. |
| saveNoteDataFromInput | src/main/ipc/notesIpc.js | Saves note edits from sticky or dashboard input. |

## Settings Functions

| Function | Location | Use |
| --- | --- | --- |
| normalizeRecordingSummaryLanguageCode | src/main/data/settingsStore.js | Normalizes recording summary language settings. |
| resolveRecordingSummaryLanguage | src/main/data/settingsStore.js | Resolves the summary language code and label for prompts. |
| normalizeProLlmModelAlias | src/main/data/settingsStore.js | Normalizes managed Pro model aliases. |
| getProBrandedLlmModel | src/main/data/settingsStore.js | Looks up managed Pro model metadata. |
| normalizeThemePreference | src/main/data/settingsStore.js | Normalizes saved theme preferences. |
| resolveEffectiveTheme | src/main/data/settingsStore.js | Resolves system theme preferences to an active theme. |
| normalizeProcessingModes | src/main/data/settingsStore.js | Normalizes per-feature local/cloud processing modes. |
| buildProcessingModePatch | src/main/data/settingsStore.js | Builds validated processing mode updates. |
| normalizeAiEngineRoutingSettings | src/main/data/settingsStore.js | Normalizes AI provider, model, and STT routing settings. |
| normalizeShortcutSettings | src/main/data/settingsStore.js | Normalizes dictation, quick note, and record mode shortcut settings. |
| normalizePinnedSidebarItems | src/main/data/settingsStore.js | Normalizes pinned sidebar item settings. |
| createDefaultSettings | src/main/data/settingsStore.js | Builds default settings for the main process stores. |
| createUserSettingsSchema | src/main/data/settingsStore.js | Builds the user settings schema metadata. |
| createSettingsStateController | src/main/data/settingsStore.js | Creates bound settings load, merge, and sync helpers. |
| createSettingsPersistenceController | src/main/data/settingsStore.js | Creates bound settings persistence side effects. |
| mergeSettings | src/main/data/settingsStore.js | Normalizes persisted settings with current defaults. |
| loadUserSettings | src/main/data/settingsStore.js | Loads and normalizes saved user settings. |
| syncSettingsState | src/main/data/settingsStore.js | Persists normalized settings and selected UI state. |
| buildUiSettingsSnapshot | src/main/data/settingsStore.js | Builds renderer-facing settings snapshots. |
| isStrictPrivacyModeEnabled | src/main/data/settingsStore.js | Checks whether strict privacy mode is enabled. |

## BYOK Functions

| Function | Location | Use |
| --- | --- | --- |
| getKeyLast4 | src/main/data/byokStore.js | Gets the visible suffix for stored BYOK key metadata. |
| createEmptyByokKeyMeta | src/main/data/byokStore.js | Creates default BYOK key presence metadata. |
| createEmptyByokEncryptedKeyMap | src/main/data/byokStore.js | Creates default encrypted BYOK key storage fields. |
| normalizeByokMetaEntry | src/main/data/byokStore.js | Normalizes one BYOK key metadata entry. |
| normalizeByokMetaMap | src/main/data/byokStore.js | Normalizes BYOK key metadata for all providers. |
| normalizeByokEncryptedKeyMap | src/main/data/byokStore.js | Normalizes encrypted BYOK key values for all providers. |
| hasAnyByokEncryptedSecret | src/main/data/byokStore.js | Checks whether any encrypted BYOK secret is stored. |
| hasAnyByokKeyMetaPresent | src/main/data/byokStore.js | Checks whether any BYOK provider is marked present. |
| hasByokKeyPresent | src/main/data/byokStore.js | Checks whether a specific BYOK provider has a key. |
| getByokLlmModelOptions | src/main/data/byokStore.js | Returns available BYOK LLM models for a provider. |
| getDefaultByokLlmModel | src/main/data/byokStore.js | Returns the default BYOK LLM model for a provider. |
| normalizeByokLlmProvider | src/main/data/byokStore.js | Chooses a usable BYOK LLM provider from settings and key metadata. |
| normalizeLlmProviderId | src/main/data/byokStore.js | Normalizes provider IDs from settings and IPC payloads. |
| normalizeByokLlmModel | src/main/data/byokStore.js | Chooses a valid BYOK LLM model for a provider. |
| isSafeStorageUsable | src/main/data/byokStore.js | Checks whether Electron secure storage encryption is available. |
| getSafeStorageAvailabilityHint | src/main/data/byokStore.js | Reports the cached secure storage availability hint. |
| ensureSafeStorageAvailable | src/main/data/byokStore.js | Throws when secure storage cannot be used. |
| encryptSecretForStore | src/main/data/byokStore.js | Encrypts secrets before writing them to local state. |
| decryptSecretFromStore | src/main/data/byokStore.js | Decrypts secrets read from local state. |
| readByokSecretState | src/main/data/byokStore.js | Reads normalized encrypted BYOK secret state. |
| writeByokSecretState | src/main/data/byokStore.js | Writes normalized encrypted BYOK secret state. |
| warmByokApiKeyCache | src/main/data/byokStore.js | Decrypts BYOK keys into the in-memory cache. |
| getByokApiKey | src/main/data/byokStore.js | Reads a decrypted BYOK key for a provider. |
| listByokKeyStatus | src/main/data/byokStore.js | Lists BYOK provider key presence metadata. |
| setByokApiKey | src/main/data/byokStore.js | Encrypts and stores a BYOK provider key. |
| clearByokApiKey | src/main/data/byokStore.js | Clears a stored BYOK provider key. |
| syncByokKeyMetadataIntoSettings | src/main/data/byokStore.js | Syncs BYOK key metadata into AI settings. |
| migrateLegacyByokPlaintextKeys | src/main/data/byokStore.js | Migrates legacy plaintext BYOK keys into secure storage. |
| createByokSecretStore | src/main/data/byokStore.js | Creates bound BYOK secret persistence helpers. |

## Auth Functions

| Function | Location | Use |
| --- | --- | --- |
| decodeJwtPayload | src/main/data/authStore.js | Decodes JWT payloads for auth state checks. |
| isJwtExpiringSoon | src/main/data/authStore.js | Checks whether a JWT is expired or near expiry. |
| extractAuthPayloadFromDeepLink | src/main/data/authStore.js | Extracts auth tokens from Escribolt deep links. |
| findDeepLinkInArgv | src/main/data/authStore.js | Finds Escribolt deep links in process arguments. |
| buildAuthStateSnapshot | src/main/data/authStore.js | Builds renderer-safe auth state snapshots. |
| readAuthJwt | src/main/data/authStore.js | Reads and decrypts the stored auth access token. |
| hasStoredAuthJwt | src/main/data/authStore.js | Checks whether an encrypted auth token is stored. |
| writeAuthJwt | src/main/data/authStore.js | Encrypts and stores an auth access token. |
| migrateLegacyAuthSecrets | src/main/data/authStore.js | Migrates legacy plaintext auth tokens into secure storage. |
| clearAuthJwt | src/main/data/authStore.js | Clears stored auth tokens and profile state. |
| readStoredRefreshToken | src/main/data/authStore.js | Reads and decrypts the stored refresh token. |
| getStoredAuthProfile | src/main/data/authStore.js | Reads the stored auth profile and refresh token. |
| writeAuthProfile | src/main/data/authStore.js | Stores auth profile fields and refresh token. |
| getAuthState | src/main/data/authStore.js | Builds the current renderer-facing auth state. |
| createAuthSessionStore | src/main/data/authStore.js | Creates bound auth persistence helpers for the main process. |
| computeDeviceIdHash | src/main/ai/authAndBilling.js | Computes a salted device hash for auth requests. |
| getDeviceIdHash | src/main/ai/authAndBilling.js | Returns a valid device hash for auth flows. |
| createDeviceIdHashResolver | src/main/ai/authAndBilling.js | Creates cached device hash helpers. |
| handleCloudTrialExhausted | src/main/ai/authAndBilling.js | Handles cloud starter-credit exhaustion side effects. |
| fetchCurrentUsageSummary | src/main/ai/authAndBilling.js | Fetches current Pro usage information. |
| switchToLocalProcessingAfterAuthLoss | src/main/ai/authAndBilling.js | Switches settings back to local processing after auth loss. |
| applyCloudProcessingDefaultsForEligibleAccount | src/main/ai/authAndBilling.js | Applies cloud processing defaults for eligible Pro accounts. |
| proRequestWithAutoRefresh | src/main/ai/authAndBilling.js | Runs Pro API requests with token refresh retry handling. |
| refreshAuthToken | src/main/ai/authAndBilling.js | Refreshes the stored Pro access token. |
| readAuthJwtWithAutoRefresh | src/main/ai/authAndBilling.js | Reads a valid auth token and refreshes it when needed. |
| createAuthRefreshController | src/main/ai/authAndBilling.js | Creates bound auth refresh helpers. |
| createAuthAndBillingController | src/main/ai/authAndBilling.js | Creates bound auth, billing, and deep-link helpers. |
| broadcastAuthState | src/main/ai/authAndBilling.js | Sends auth state updates to the dashboard. |
| handleAuthDeepLink | src/main/ai/authAndBilling.js | Persists auth tokens from login deep links. |
| isTrialExhaustedResponseError | src/main/ai/authAndBilling.js | Detects trial or quota exhausted cloud errors. |
| meterHasRemainingQuota | src/main/ai/authAndBilling.js | Checks whether a cloud usage meter has quota left. |
| usageAllowsCloudQuota | src/main/ai/authAndBilling.js | Checks whether usage allows a cloud feature request. |
| buildLoginUrl | src/main/app/protocol.js | Builds the login URL for the auth flow. |
| buildBillingReturnUrl | src/main/app/protocol.js | Builds billing checkout return URLs. |
| registerAppProtocolClient | src/main/app/protocol.js | Registers the Escribolt deep-link protocol with the OS. |
| registerOpenUrlHandler | src/main/app/protocol.js | Registers macOS deep-link open-url handling. |
| registerExternalNavigationHandler | src/main/app/protocol.js | Opens external web navigation in the system browser. |
| handleSecondInstanceDeepLink | src/main/app/protocol.js | Handles deep links passed to an existing app instance. |
| consumePendingAuthDeepLink | src/main/app/protocol.js | Processes a queued auth deep link after startup. |
| handleStartupDeepLink | src/main/app/protocol.js | Handles deep links from startup process arguments. |
| createProtocolController | src/main/app/protocol.js | Owns pending auth deep-link queue and protocol handlers. |

## IPC Functions

| Function | Location | Use |
| --- | --- | --- |
| registerMainIpcHandlers | src/main/ipc/registerMainIpcHandlers.js | Registers all main-process IPC handler groups. |
| openLoginFlow | src/main/ipc/authIpc.js | Opens the hosted login flow from the renderer. |
| openBillingCheckout | src/main/ipc/authIpc.js | Opens a Pro billing checkout session. |
| openBillingPortal | src/main/ipc/authIpc.js | Opens the customer billing portal. |
| registerAuthIpc | src/main/ipc/authIpc.js | Registers auth and billing IPC handlers. |
| sendGlobalAsk | src/main/ipc/globalAskIpc.js | Handles Global Ask prompt requests from the renderer. |
| registerGlobalAskIpc | src/main/ipc/globalAskIpc.js | Registers Global Ask IPC handlers. |
| getProModelOptions | src/main/ipc/proModelsIpc.js | Builds renderer Pro model option responses. |
| registerProModelsIpc | src/main/ipc/proModelsIpc.js | Registers Pro model option IPC handlers. |
| getAuthStoragePrimed | src/main/ipc/byokIpc.js | Checks whether auth secure storage is already primed. |
| getByokSecureStorageStatus | src/main/ipc/byokIpc.js | Builds BYOK secure storage status responses. |
| primeByokSecureStorage | src/main/ipc/byokIpc.js | Primes secure storage for BYOK key encryption. |
| updateByokSettingsRouting | src/main/ipc/byokIpc.js | Updates settings after BYOK key changes. |
| setByokKey | src/main/ipc/byokIpc.js | Handles saving a BYOK provider key. |
| clearByokKey | src/main/ipc/byokIpc.js | Handles clearing a BYOK provider key. |
| registerByokIpc | src/main/ipc/byokIpc.js | Registers BYOK key management IPC handlers. |
| setProcessingModeFeature | src/main/ipc/settingsIpc.js | Handles per-feature local/cloud processing mode changes. |
| updateUiSettings | src/main/ipc/settingsIpc.js | Handles settings update IPC patches. |
| registerSettingsIpc | src/main/ipc/settingsIpc.js | Registers settings read IPC handlers. |
| registerChatsIpc | src/main/ipc/chatsIpc.js | Registers chat list, save, and delete IPC handlers. |
| registerNotesIpc | src/main/ipc/notesIpc.js | Registers notes and folders IPC handlers. |
| registerRecordingsIpc | src/main/ipc/recordingsIpc.js | Registers recording library IPC handlers. |
| registerRecordModeIpc | src/main/ipc/recordModeIpc.js | Registers record-mode support IPC handlers. |
| registerMeetingPromptIpc | src/main/ipc/meetingPromptIpc.js | Registers meeting prompt IPC handlers. |
| registerExportIpc | src/main/ipc/exportIpc.js | Registers note and recording export IPC handlers. |
| registerWindowIpc | src/main/ipc/windowIpc.js | Registers dashboard and window IPC handlers. |
| registerStickyNotesIpc | src/main/ipc/stickyNotesIpc.js | Registers sticky note window IPC handlers. |
| registerRuntimeIpc | src/main/ipc/runtimeIpc.js | Registers runtime status and routing IPC handlers. |
| registerShortcutsIpc | src/main/ipc/shortcutsIpc.js | Registers shortcut runtime IPC handlers. |
| registerPermissionsIpc | src/main/ipc/permissionsIpc.js | Registers microphone, accessibility, input, and screen permission IPC handlers. |
| registerVoiceIpc | src/main/ipc/voiceIpc.js | Registers voice recording control IPC handlers. |
| registerUpdatesIpc | src/main/ipc/updatesIpc.js | Registers update state, check, download, and install IPC handlers. |
| registerSyncIpc | src/main/ipc/syncIpc.js | Registers manual sync and sync conflict IPC handlers. |

## Window Functions

| Function | Location | Use |
| --- | --- | --- |
| getCenteredMainWidgetPosition | src/main/windows/mainWidget.js | Calculates the centered main widget position on a display. |
| clampMainWidgetBoundsToWorkArea | src/main/windows/mainWidget.js | Keeps main widget bounds inside a display work area. |
| createMainWidgetWindow | src/main/windows/mainWidget.js | Creates and configures the main widget BrowserWindow. |
| createWindow | src/main/windows/mainWidget.js | Creates and stores the main widget window. |
| createMainWidgetController | src/main/windows/mainWidget.js | Creates the stateful main widget visibility controller. |
| positionMainWidget | src/main/windows/mainWidget.js | Positions the main widget near the current display bottom. |
| clampMainWidgetBoundsToVisibleWorkArea | src/main/windows/mainWidget.js | Clamps main widget bounds to the current display. |
| shouldKeepMainWidgetWindowVisible | src/main/windows/mainWidget.js | Checks whether transient widget UI should remain visible. |
| hideMainWidgetWindowIfUnused | src/main/windows/mainWidget.js | Hides the main widget when no transient UI is active. |
| setPromoBannerPending | src/main/windows/mainWidget.js | Tracks pending promo or error banner display. |
| setPromoBannerRenderedState | src/main/windows/mainWidget.js | Tracks rendered promo or error banner visibility. |
| showMainWidgetErrorBanner | src/main/windows/mainWidget.js | Sends an error banner message to the main widget. |
| getDashboardWindowState | src/main/windows/dashboardWindow.js | Reads dashboard full-screen window state. |
| normalizeDashboardNavigationDestination | src/main/windows/dashboardWindow.js | Normalizes dashboard navigation targets. |
| buildDashboardWindowOptions | src/main/windows/dashboardWindow.js | Builds BrowserWindow options for the dashboard. |
| createDashboardBrowserWindow | src/main/windows/dashboardWindow.js | Creates and wires the dashboard BrowserWindow. |
| createDashboardWindowController | src/main/windows/dashboardWindow.js | Creates the stateful dashboard window controller. |
| emitDashboardWindowState | src/main/windows/dashboardWindow.js | Sends dashboard window state to the renderer. |
| createDashboardWindow | src/main/windows/dashboardWindow.js | Creates or shows the dashboard window. |
| revealDashboardWindow | src/main/windows/dashboardWindow.js | Shows and focuses the dashboard window. |
| openDashboardDestination | src/main/windows/dashboardWindow.js | Navigates the dashboard to a note, recording, chat, or settings. |
| openNoteInDashboard | src/main/windows/dashboardWindow.js | Opens a specific note in the dashboard. |
| sendDashboardMenuCommand | src/main/windows/dashboardWindow.js | Sends dashboard menu commands or queues them while loading. |
| getRecordModeProcessingWidgetState | src/main/widgets/recordModeWidget.js | Builds record-mode processing widget state. |
| normalizeRecordModeWidgetAudioPayload | src/main/widgets/recordModeWidget.js | Normalizes record-mode audio meter payloads. |
| clearPendingDashboardRecordModeCommandTimer | src/main/widgets/recordModeWidget.js | Clears pending record-mode dashboard command timers. |
| dispatchRecordModeCommandToDashboard | src/main/widgets/recordModeWidget.js | Sends record-mode commands to the dashboard. |
| flushPendingDashboardRecordModeCommand | src/main/widgets/recordModeWidget.js | Flushes queued record-mode dashboard commands. |
| queueRecordModeCommandForDashboard | src/main/widgets/recordModeWidget.js | Queues record-mode commands while the dashboard loads. |
| sendRecordModeCommandToDashboard | src/main/widgets/recordModeWidget.js | Sends or queues dashboard record-mode commands. |
| syncRecordProcessingWidget | src/main/widgets/recordModeWidget.js | Sends record processing state to the main widget. |
| syncRecordModeWidget | src/main/widgets/recordModeWidget.js | Syncs main widget record-mode status and sizing. |
| syncRecordModeWidgetAudio | src/main/widgets/recordModeWidget.js | Sends record-mode audio meter payloads to the widget. |
| createRecordModeWidgetController | src/main/widgets/recordModeWidget.js | Owns record-mode widget state and dashboard command queue. |
| consumePendingDashboardNavigation | src/main/ipc/windowIpc.js | Returns and clears pending dashboard navigation. |
| consumePendingNoteNavigation | src/main/ipc/windowIpc.js | Returns pending note navigation for the dashboard. |
| consumePendingMenuCommands | src/main/ipc/windowIpc.js | Returns and clears queued dashboard menu commands. |
| getDashboardWindowStateForSender | src/main/ipc/windowIpc.js | Resolves dashboard window state for an IPC sender. |
| closeApp | src/main/ipc/windowIpc.js | Handles dashboard app-close requests. |
| setRecordWidgetIgnoreMouseEvents | src/main/ipc/windowIpc.js | Updates main widget mouse passthrough mode. |
| handlePromoBannerIntent | src/main/ipc/windowIpc.js | Handles promo banner visibility intent events. |
| handlePromoBannerRenderedState | src/main/ipc/windowIpc.js | Handles promo banner rendered-state events. |
| moveWindow | src/main/ipc/windowIpc.js | Handles dragged window repositioning. |
| installApplicationMenu | src/main/windows/menu.js | Installs the macOS application menu. |

## Tray Functions

| Function | Location | Use |
| --- | --- | --- |
| getTrayTimestamp | src/main/windows/tray.js | Reads timestamps used to sort recent tray entries. |
| getChatTrayTimestamp | src/main/windows/tray.js | Resolves the most recent chat timestamp for tray recents. |
| getTrayTitle | src/main/windows/tray.js | Normalizes tray recent item titles. |
| truncateTrayTitle | src/main/windows/tray.js | Shortens tray recent item titles for menu labels. |
| getRecentTrayEntries | src/main/windows/tray.js | Builds sorted recent items for the tray menu. |
| buildRecentTrayMenuItems | src/main/windows/tray.js | Builds recent item tray menu entries. |
| buildTrayMenu | src/main/windows/tray.js | Builds and installs the tray context menu. |
| createTray | src/main/windows/tray.js | Creates the app tray and initializes its menu. |
| startRecordModeFromTray | src/main/windows/tray.js | Starts or stops record mode from the tray. |
| showMacOsNotificationFallback | src/main/windows/tray.js | Shows macOS fallback quick-note notifications. |
| showQuickNoteCreatedNotification | src/main/windows/tray.js | Shows quick-note created notifications. |
| createTrayController | src/main/windows/tray.js | Binds tray menu, tooltip, and quick-note actions. |

## Sticky Note Functions

| Function | Location | Use |
| --- | --- | --- |
| normalizeStickyBounds | src/main/windows/stickyWindows.js | Normalizes sticky note window bounds. |
| clampStickyBoundsToWorkArea | src/main/windows/stickyWindows.js | Keeps sticky note windows inside a display work area. |
| getStickyCornerPosition | src/main/windows/stickyWindows.js | Calculates the default sticky note corner position. |
| clampStickyBoundsToDisplayLayout | src/main/windows/stickyWindows.js | Keeps sticky note windows on the nearest display. |
| getDefaultStickyNoteColorId | src/main/windows/stickyWindows.js | Resolves the default sticky note color. |
| getStickyNoteIdForWindow | src/main/windows/stickyWindows.js | Finds the note ID for a sticky note window. |
| rememberStickyWindowBounds | src/main/windows/stickyWindows.js | Stores the latest sticky note window bounds. |
| showStickyWindowInActiveSpace | src/main/windows/stickyWindows.js | Shows a sticky note window in the active space. |
| closeStickyWindowAfterFinalSave | src/main/windows/stickyWindows.js | Requests a final sticky note save before closing. |
| cancelPendingStickyWindowClose | src/main/windows/stickyWindows.js | Cancels a pending sticky note final close. |
| closeOtherStickyWindowsExcept | src/main/windows/stickyWindows.js | Closes other sticky note windows before opening one. |
| createStickyNoteWindow | src/main/windows/stickyWindows.js | Creates and wires a sticky note BrowserWindow. |
| createStickyWindowsController | src/main/windows/stickyWindows.js | Owns sticky note windows, focus state, and bounds. |
| openStickyNote | src/main/ipc/stickyNotesIpc.js | Opens a sticky note window from IPC. |
| handleStickyReady | src/main/ipc/stickyNotesIpc.js | Sends note data to a ready sticky window. |
| closeStickyNote | src/main/ipc/stickyNotesIpc.js | Closes a sticky note window without deleting data. |
| focusStickyNote | src/main/ipc/stickyNotesIpc.js | Tracks the active sticky note ID. |
| blurStickyNote | src/main/ipc/stickyNotesIpc.js | Clears active sticky note tracking on blur. |

## Backend Functions

| Function | Location | Use |
| --- | --- | --- |
| isBackendConnectionError | src/main/backend/backendClient.js | Identifies backend connection failures that can trigger recovery. |
| resolveBackendHealthRedirectPath | src/main/backend/backendClient.js | Resolves safe backend health redirect paths. |
| requestBackendHealth | src/main/backend/backendClient.js | Requests local backend health with auth and redirects. |
| waitForBackendHealth | src/main/backend/backendClient.js | Polls until the local backend reports healthy. |
| requestBackendPostRaw | src/main/backend/backendClient.js | Sends authenticated raw POST requests to the backend. |
| postToBackendRawWithRecovery | src/main/backend/backendClient.js | Retries backend POSTs after connection recovery. |
| postToBackend | src/main/backend/backendClient.js | Sends backend POSTs with callback completion. |
| postToBackendAsync | src/main/backend/backendClient.js | Sends backend POSTs and parses JSON responses. |
| postToBackendVoid | src/main/backend/backendClient.js | Sends fire-and-forget backend POSTs. |
| runLocalStreamingPromptCompletion | src/main/backend/backendClient.js | Streams local prompt completion from the backend. |
| runLocalPromptCompletion | src/main/backend/backendClient.js | Runs local prompt completion and trims the response. |
| streamRecordingAsync | src/main/backend/backendClient.js | Streams recorded audio chunks from the backend. |
| enqueueDictationCaptureRequest | src/main/backend/backendClient.js | Queues backend dictation capture control requests. |
| armDictationCapture | src/main/backend/backendClient.js | Arms backend dictation capture before recording. |
| disarmDictationCapture | src/main/backend/backendClient.js | Disarms backend dictation capture after recording. |
| syncSettingsToBackend | src/main/backend/backendClient.js | Syncs selected local model settings to the backend. |
| createBackendClientController | src/main/backend/backendClient.js | Creates the stateful backend client and capture controller. |
| buildPythonBackendEnv | src/main/backend/backendProcess.js | Builds environment variables for the packaged backend. |
| findFreePort | src/main/backend/backendProcess.js | Finds an available local backend port. |
| getBackendAuthTokenPath | src/main/backend/backendProcess.js | Builds the backend auth token file path. |
| isValidBackendAuthToken | src/main/backend/backendProcess.js | Validates persisted backend auth tokens. |
| initializeBackendAuthToken | src/main/backend/backendProcess.js | Reads or creates the local backend auth token. |
| startPythonBackend | src/main/backend/backendProcess.js | Starts the packaged Python backend process. |
| stopPythonBackend | src/main/backend/backendProcess.js | Stops the packaged Python backend process. |
| ensureBackendReady | src/main/backend/backendProcess.js | Coordinates backend startup and health readiness. |
| createBackendProcessController | src/main/backend/backendProcess.js | Owns packaged backend process and readiness state. |

## Runtime Functions

| Function | Location | Use |
| --- | --- | --- |
| normalizeLocalSttRuntimeStatus | src/main/backend/runtimeStatus.js | Normalizes local STT runtime status responses. |
| getLocalSttUnavailableMessage | src/main/backend/runtimeStatus.js | Builds local STT unavailable messages. |
| shouldBlockVoiceActionForLocalSttStatus | src/main/backend/runtimeStatus.js | Checks whether local STT status should block voice actions. |
| isSttSessionPlanLocalRoute | src/main/backend/runtimeStatus.js | Checks whether an STT route plan uses local speech. |
| getLocalSpeechRuntimePayload | src/main/backend/runtimeStatus.js | Builds renderer payloads for local speech runtime state. |
| normalizeLocalLlmRuntimeStatus | src/main/backend/runtimeStatus.js | Normalizes local LLM runtime status responses. |
| getLocalAiRuntimePayload | src/main/backend/runtimeStatus.js | Builds renderer payloads for local AI runtime state. |
| updateLocalSttRuntimeStatus | src/main/backend/runtimeStatus.js | Updates normalized local STT runtime state. |
| updateLocalLlmRuntimeStatus | src/main/backend/runtimeStatus.js | Updates normalized local LLM runtime state. |
| createRuntimeStatusController | src/main/backend/runtimeStatus.js | Creates the stateful local runtime status controller. |
| checkLocalSttBlockForVoiceAction | src/main/backend/runtimeStatus.js | Blocks voice actions while local STT is unavailable. |
| buildLocalSpeechRuntimePayloadForCurrentRoute | src/main/backend/runtimeStatus.js | Builds local speech runtime payloads for current routing. |
| shouldStartLocalSttWarmupForStatus | src/main/backend/runtimeStatus.js | Checks whether local STT should warm after status. |
| isCurrentAiActionRouteLocal | src/main/backend/runtimeStatus.js | Checks whether AI actions route to local runtime. |
| shouldWarmLocalLlmRuntime | src/main/backend/runtimeStatus.js | Checks whether local LLM warmup is needed. |
| refreshLocalLlmRuntimeStatus | src/main/backend/runtimeStatus.js | Refreshes or warms local LLM runtime status. |
| refreshLocalSttRuntimeStatus | src/main/backend/runtimeStatus.js | Refreshes or warms local STT runtime status. |
| scheduleLocalSttStatusPoll | src/main/backend/runtimeStatus.js | Schedules local STT warmup status polling. |
| warmLocalSttRuntimeIfNeeded | src/main/backend/runtimeStatus.js | Starts local STT warmup when routing needs it. |
| warmLocalLlmRuntimeIfNeeded | src/main/backend/runtimeStatus.js | Starts local LLM warmup when routing needs it. |
| prewarmLocalModelsForStartup | src/main/backend/runtimeStatus.js | Starts local model warmups during app startup. |
| getLocalSttStatus | src/main/ipc/runtimeIpc.js | Handles local STT status requests. |
| warmLocalStt | src/main/ipc/runtimeIpc.js | Handles local STT warmup requests. |
| getLocalLlmStatus | src/main/ipc/runtimeIpc.js | Handles local LLM status requests. |
| warmLocalLlm | src/main/ipc/runtimeIpc.js | Handles local LLM warmup requests. |

## Recording Functions

| Function | Location | Use |
| --- | --- | --- |
| addRecordingEntry | src/main/data/domainStores.js | Adds a normalized recording to local state. |
| updateRecordingTranscript | src/main/data/domainStores.js | Updates a recording transcript and clears its summary. |
| updateRecordingMetadata | src/main/data/domainStores.js | Updates recording title, sync, and folder metadata. |
| updateRecordingSummary | src/main/data/domainStores.js | Saves a generated recording summary. |
| deleteRecording | src/main/data/domainStores.js | Deletes a recording and unlinks note references. |
| createLinkedNoteFromRecording | src/main/data/domainStores.js | Creates a note from a recording and links it. |
| linkRecordingToNote | src/main/data/domainStores.js | Links a recording to an existing note. |
| unlinkRecordingFromNote | src/main/data/domainStores.js | Removes a recording-to-note link. |
| getAllRecordings | src/main/ipc/recordingsIpc.js | Builds the recording library list response. |
| importAudioFile | src/main/ipc/recordingsIpc.js | Imports and transcribes a selected audio file. |
| updateRecordingMetadataHandler | src/main/ipc/recordingsIpc.js | Handles recording metadata updates from the renderer. |
| updateRecordingTranscriptHandler | src/main/ipc/recordingsIpc.js | Handles transcript edits for a recording. |
| createLinkedNoteHandler | src/main/ipc/recordingsIpc.js | Creates a note linked to a recording. |
| linkRecordingToNoteHandler | src/main/ipc/recordingsIpc.js | Links an existing note to a recording. |
| unlinkRecordingFromNoteHandler | src/main/ipc/recordingsIpc.js | Removes a recording's linked note relationship. |
| deleteRecordingHandler | src/main/ipc/recordingsIpc.js | Deletes a recording from the library. |
| generateRecordingSummary | src/main/ipc/recordingsIpc.js | Handles recording summary generation requests. |

## Record Mode Functions

| Function | Location | Use |
| --- | --- | --- |
| buildLabeledRecordModeTranscript | src/main/recordMode/recordModeSession.js | Builds labeled dual-track record-mode transcript text. |
| buildLabeledRecordModeRoute | src/main/recordMode/recordModeSession.js | Builds route metadata for dual-track record-mode transcripts. |
| createElectronRecordModeSession | src/main/recordMode/recordModeSession.js | Creates an Electron media recorder session. |
| handleNativeHelperStdoutLine | src/main/recordMode/recordModeSession.js | Handles native record helper stdout events. |
| appendRecordModeChunk | src/main/recordMode/recordModeSession.js | Appends audio chunks to an Electron record session. |
| closeRecordModeSessionStream | src/main/recordMode/recordModeSession.js | Closes an Electron record session write stream. |
| stopNativeHelperProcess | src/main/recordMode/recordModeSession.js | Stops a native record helper process. |
| transcribeRecordModeProcessedAudio | src/main/recordMode/recordModeSession.js | Transcribes processed record-mode audio. |
| transcribeImportedAudioFile | src/main/recordMode/recordModeSession.js | Processes and transcribes imported audio files. |
| cleanupRecordModeSessionFiles | src/main/recordMode/recordModeSession.js | Removes temporary files for a record-mode session. |
| stopRecordModeSession | src/main/recordMode/recordModeSession.js | Stops and finalizes a record-mode session. |
| abortRecordModeSession | src/main/recordMode/recordModeSession.js | Aborts and cleans up a record-mode session. |
| createRecordModeSessionController | src/main/recordMode/recordModeSession.js | Owns record-mode session state and native/audio dependencies. |
| fetchProTemporaryDeepgramCredential | src/main/recordMode/deepgramCredential.js | Fetches and caches temporary Pro Deepgram credentials. |
| createProDeepgramCredentialController | src/main/recordMode/deepgramCredential.js | Owns temporary Pro Deepgram credential cache. |
| fetchProTemporaryDeepgramKey | src/main/ipc/recordModeIpc.js | Handles temporary Pro Deepgram credential IPC requests. |
| startRecordModeSession | src/main/ipc/recordModeIpc.js | Handles record-mode session start requests. |
| appendRecordModeChunkHandler | src/main/ipc/recordModeIpc.js | Handles record-mode audio chunk append events. |
| stopRecordModeSessionHandler | src/main/ipc/recordModeIpc.js | Handles record-mode session stop requests. |
| canStartRecordMode | src/main/ipc/recordModeIpc.js | Checks record-mode conflicts before starting. |
| getRecordModeCapturePrereq | src/main/ipc/recordModeIpc.js | Builds record-mode capture prerequisite payloads. |
| handleRecordModeCommandListenerReady | src/main/ipc/recordModeIpc.js | Marks dashboard record-mode command listener readiness. |
| showRecordWidgetSpeechErrorBanner | src/main/ipc/recordModeIpc.js | Shows record-widget speech error banners. |
| stopRecordingFromRecordWidget | src/main/ipc/recordModeIpc.js | Sends stop commands from the record widget. |
| buildRecordModeRuntimeDiagnostics | src/main/recordMode/nativeMacAudio.js | Builds record-mode runtime diagnostics payloads. |

## Native Helper Functions

| Function | Location | Use |
| --- | --- | --- |
| getNativeMacLoopbackHelperCandidates | src/main/recordMode/nativeMacAudio.js | Builds candidate paths for the macOS loopback helper. |
| resolveNativeMacLoopbackHelperPath | src/main/recordMode/nativeMacAudio.js | Finds the available macOS loopback helper binary. |
| getScreenCapturePermissionStatus | src/main/recordMode/nativeMacAudio.js | Reads screen-capture permission status for record mode. |
| getNativeMacSystemAudioPermissionStatus | src/main/recordMode/nativeMacAudio.js | Builds system-audio permission status payloads. |
| runNativeMacSystemAudioPermissionProbe | src/main/recordMode/nativeMacAudio.js | Runs the macOS system-audio permission probe. |
| createNativeRecordModeSession | src/main/recordMode/nativeMacAudio.js | Starts a native macOS record-mode helper session. |
| initializeDisplayMediaLoopbackHandler | src/main/recordMode/nativeMacAudio.js | Registers Electron display-media loopback capture. |
| createNativeMacAudioController | src/main/recordMode/nativeMacAudio.js | Binds native audio helpers, diagnostics, and screen permission checks. |
| getNativeMacFnKeyHelperCandidates | src/main/shortcuts/fnKeyHelper.js | Builds candidate paths for the macOS Fn key helper. |
| resolveNativeMacFnKeyHelperPath | src/main/shortcuts/fnKeyHelper.js | Finds the available macOS Fn key helper binary. |
| runNativeFnKeyHelperPermissionCommand | src/main/shortcuts/fnKeyHelper.js | Runs the Fn helper permission probe command. |
| runNativeFnKeyHelperAvailabilityProbe | src/main/shortcuts/fnKeyHelper.js | Checks whether the Fn helper can capture key events. |
| stopFnKeyHelper | src/main/shortcuts/fnKeyHelper.js | Stops the Fn helper process and clears hold state. |
| handleFnKeyHelperJsonLine | src/main/shortcuts/fnKeyHelper.js | Handles JSON status and event lines from the Fn helper. |
| startFnKeyHelper | src/main/shortcuts/fnKeyHelper.js | Starts and monitors the Fn helper process. |
| createFnKeyHelperController | src/main/shortcuts/fnKeyHelper.js | Owns Fn helper process state and exposes helper operations. |

## Permission Functions

| Function | Location | Use |
| --- | --- | --- |
| normalizeMediaAccessStatus | src/main/ipc/permissionsIpc.js | Normalizes macOS media permission status strings. |
| openMacPrivacySettings | src/main/ipc/permissionsIpc.js | Opens macOS privacy settings panes. |
| getMicrophoneAccessStatus | src/main/ipc/permissionsIpc.js | Reads microphone permission status. |
| requestMicrophoneAccess | src/main/ipc/permissionsIpc.js | Requests microphone permission when available. |
| getAccessibilityAccessStatus | src/main/ipc/permissionsIpc.js | Reads accessibility permission status. |
| requestAccessibilityAccess | src/main/ipc/permissionsIpc.js | Requests accessibility permission when available. |
| getFnListenerAccessStatus | src/main/ipc/permissionsIpc.js | Reads Fn listener helper permission status. |
| getInputMonitoringAccessStatus | src/main/ipc/permissionsIpc.js | Reads input monitoring permission status. |
| requestInputMonitoringAccess | src/main/ipc/permissionsIpc.js | Requests input monitoring permission. |
| getScreenAccessStatus | src/main/ipc/permissionsIpc.js | Reads screen or system-audio permission status. |
| requestScreenAccess | src/main/ipc/permissionsIpc.js | Requests screen or system-audio permission. |

## Audio Processing Functions

| Function | Location | Use |
| --- | --- | --- |
| deleteFileIfExists | src/main/recordMode/audioProcessing.js | Removes temporary record-mode audio files when present. |
| getFileSizeIfExists | src/main/recordMode/audioProcessing.js | Reads captured audio file sizes when present. |
| parseClockToDurationMs | src/main/recordMode/audioProcessing.js | Converts ffmpeg clock timestamps into milliseconds. |
| extractAudioDurationMsFromFfmpegLog | src/main/recordMode/audioProcessing.js | Reads media duration from ffmpeg probe output. |
| probeAudioDurationMs | src/main/recordMode/audioProcessing.js | Probes an audio file duration with ffmpeg. |
| preprocessRecordModeAudio | src/main/recordMode/audioProcessing.js | Converts captured record-mode audio to processed WAV. |

## Voice Functions

| Function | Location | Use |
| --- | --- | --- |
| resolveDeepgramBatchLanguage | src/main/voice/sttConfig.js | Resolves the Deepgram batch transcription language. |
| normalizeSttKeyterms | src/main/voice/sttConfig.js | Normalizes STT keyterms and removes duplicates. |
| resolveKeytermsForStreaming | src/main/voice/sttConfig.js | Builds streaming STT keyterms from settings. |
| normalizeLegacyFluxLanguageHints | src/main/voice/sttConfig.js | Normalizes legacy Flux language hint settings. |
| normalizeLegacyFluxLanguageCode | src/main/voice/sttConfig.js | Normalizes one legacy Flux language code. |
| normalizeSttStreamingProfile | src/main/voice/sttConfig.js | Normalizes Deepgram streaming profile settings. |
| normalizeNova3LanguageCode | src/main/voice/sttConfig.js | Normalizes Nova 3 monolingual language codes. |
| resolveDefaultNova3Language | src/main/voice/sttConfig.js | Resolves the default Nova 3 language from locale. |
| resolveNova3StreamingConfigForSettings | src/main/voice/sttConfig.js | Resolves Deepgram streaming model and language config. |
| normalizeLocalSttLanguageMode | src/main/voice/sttConfig.js | Normalizes local STT language mode settings. |
| resolveLocalWhisperLanguageForSettings | src/main/voice/sttConfig.js | Resolves the local Whisper language from STT settings. |
| normalizeTempDeepgramResponse | src/main/voice/sttConfig.js | Normalizes temporary Deepgram key responses. |
| isCachedDeepgramCredentialValid | src/main/voice/sttConfig.js | Checks whether a cached Deepgram credential is usable. |
| normalizeVoiceActionMode | src/main/voice/voiceActionMessages.js | Normalizes voice action modes. |
| getVoiceActionLabel | src/main/voice/voiceActionMessages.js | Builds display labels for voice action modes. |
| normalizeVoiceActionStatusMode | src/main/voice/voiceActionMessages.js | Normalizes voice action status modes for renderer events. |
| getVoiceActionStopInstruction | src/main/voice/voiceActionMessages.js | Builds stop instructions for voice actions. |
| getRecordModeStopInstruction | src/main/voice/voiceActionMessages.js | Builds stop instructions for record mode. |
| getRecordModeBusyMessage | src/main/voice/voiceActionMessages.js | Builds record-mode busy messages. |
| getRecordModeConflictMessage | src/main/voice/voiceActionMessages.js | Builds record-mode conflict messages. |
| getActiveVoiceActionMode | src/main/voice/voiceActionMessages.js | Resolves the currently active voice action mode. |
| isVoiceActionProcessing | src/main/voice/voiceActionMessages.js | Checks whether a voice action is stopping or processing. |
| showDictationConflictBanner | src/main/voice/voiceActionMessages.js | Shows a recording conflict message for active dictation. |
| showDictationBusyBanner | src/main/voice/voiceActionMessages.js | Shows a busy message for active dictation. |
| createVoiceActionStatusController | src/main/voice/voiceActionMessages.js | Creates voice action status and busy-state helpers. |
| isRecordModeBusy | src/main/voice/voiceActionMessages.js | Checks whether record mode is active or processing. |
| isDictationBusy | src/main/voice/voiceActionMessages.js | Checks whether dictation is recording or processing. |
| showRecordModeBusyBanner | src/main/voice/voiceActionMessages.js | Shows a busy message for active record mode. |
| showRecordModeConflictBanner | src/main/voice/voiceActionMessages.js | Shows a record-mode conflict message. |
| emitVoiceActionStatus | src/main/voice/voiceActionMessages.js | Sends voice action status updates to the dashboard. |
| emitVoiceActionLifecycleStatus | src/main/voice/voiceActionMessages.js | Maps dictation lifecycle states to renderer status. |
| setDictationLifecycleState | src/main/voice/voiceActionMessages.js | Updates dictation lifecycle state and related UI state. |
| getDictationFailureBannerMessage | src/main/voice/voiceActionMessages.js | Builds the user-facing dictation failure message. |
| normalizeVoiceActionSource | src/main/voice/dictationLifecycle.js | Normalizes voice action activation sources. |
| normalizeActivationStartedAtMs | src/main/voice/dictationLifecycle.js | Normalizes voice action start timestamps. |
| getVoiceActionElapsedMs | src/main/voice/dictationLifecycle.js | Calculates elapsed time for active voice actions. |
| clearFnHoldTimer | src/main/voice/dictationLifecycle.js | Clears the pending Fn hold timer. |
| clearPendingVoiceActionStart | src/main/voice/dictationLifecycle.js | Clears pending delayed voice action startup. |
| resetFnShortcutState | src/main/voice/dictationLifecycle.js | Resets Fn shortcut interaction state. |
| startVoiceActionPipelineFromContext | src/main/voice/dictationLifecycle.js | Starts the voice action pipeline for an armed context. |
| startVoiceAction | src/main/voice/dictationLifecycle.js | Starts a dictation or quick-note voice action. |
| stopVoiceAction | src/main/voice/dictationLifecycle.js | Stops or cancels the active voice action. |
| createDictationLifecycleController | src/main/voice/dictationLifecycle.js | Owns voice action timers, context, and active mode state. |
| createExpectedDictationCancelError | src/main/voice/voiceActionPipeline.js | Creates expected dictation cancellation errors. |
| isExpectedDictationCancelError | src/main/voice/voiceActionPipeline.js | Checks for expected dictation cancellation errors. |
| getDictationFailureBannerMessage | src/main/voice/voiceActionPipeline.js | Builds user-facing dictation failure messages. |
| getFinalStreamingTranscript | src/main/voice/voiceActionPipeline.js | Selects the final streaming transcript text. |
| createDictationPasteController | src/main/voice/voiceActionPipeline.js | Owns saved transcript paste helpers and failure banners. |
| handleQuickNoteCompletion | src/main/voice/quickNoteCompletion.js | Saves quick-note transcript text into notes and sticky windows. |
| createQuickNoteCompletionController | src/main/voice/quickNoteCompletion.js | Binds quick-note completion to notes, sticky windows, and notifications. |
| transcribeAudioPathWithRouting | src/main/voice/voiceActionPipeline.js | Transcribes audio through local, Pro, or BYOK STT routes. |
| runStreamingDictationPipeline | src/main/voice/voiceActionPipeline.js | Runs streaming dictation capture and transcript handling. |
| runVoiceActionPipeline | src/main/voice/voiceActionPipeline.js | Orchestrates streaming and batch voice action completion. |
| createVoiceActionPipelineController | src/main/voice/voiceActionPipeline.js | Creates bound voice action pipeline helpers. |
| getCachedProStreamingToken | src/main/voice/speculativeStreaming.js | Reads a reusable Pro streaming token from cache state. |
| normalizeProStreamingTokenCacheEntry | src/main/voice/speculativeStreaming.js | Normalizes Pro streaming token cache metadata. |
| buildProStreamingTokenUrl | src/main/voice/speculativeStreaming.js | Builds the Pro streaming token request URL. |
| checkAndStartPacing | src/main/voice/speculativeStreaming.js | Starts paced streaming of speculative audio chunks. |
| flushSpeculativePacingQueue | src/main/voice/speculativeStreaming.js | Flushes queued speculative audio chunks. |
| waitForSpeculativeBatchFallbackAudio | src/main/voice/speculativeStreaming.js | Waits for captured audio when streaming falls back to batch. |
| teardownSpeculativeSession | src/main/voice/speculativeStreaming.js | Closes speculative streaming state and capture cleanup. |
| startSpeculativeSession | src/main/voice/speculativeStreaming.js | Starts speculative dictation capture and streaming. |
| createSpeculativeStreamingController | src/main/voice/speculativeStreaming.js | Owns speculative streaming session and Pro token cache state. |
| tokenizeTranscriptWords | src/main/voice/transcriptSanitizer.js | Tokenizes transcript text for repetition checks. |
| transcriptUnitsMatch | src/main/voice/transcriptSanitizer.js | Compares transcript token windows for repeated units. |
| findRepeatedTranscriptTail | src/main/voice/transcriptSanitizer.js | Detects repeated transcript tails. |
| getTranscriptRepetitionStats | src/main/voice/transcriptSanitizer.js | Computes repetition statistics for transcript tokens. |
| sanitizeVoiceActionTranscript | src/main/voice/transcriptSanitizer.js | Removes or blocks repetitive voice action transcripts. |
| stopRecording | src/main/ipc/voiceIpc.js | Handles renderer stop-recording events. |
| forceResetDictation | src/main/ipc/voiceIpc.js | Handles renderer dictation force-reset events. |

## Shortcut Functions

| Function | Location | Use |
| --- | --- | --- |
| prettyAccelerator | src/main/shortcuts/voiceShortcuts.js | Formats shortcut accelerators for display. |
| getPresetLabelById | src/main/shortcuts/voiceShortcuts.js | Looks up display labels for shortcut presets. |
| createVoiceShortcutsRuntimeState | src/main/shortcuts/voiceShortcuts.js | Creates the shortcut runtime status state. |
| getShortcutsRuntimePayload | src/main/shortcuts/voiceShortcuts.js | Builds shortcut runtime status payloads. |
| registerVoiceShortcuts | src/main/shortcuts/voiceShortcuts.js | Registers voice, quick note, and record mode shortcuts. |
| applyVoiceShortcutsWithRollback | src/main/shortcuts/voiceShortcuts.js | Applies shortcut settings and rolls back failed registrations. |
| handleFnShortcutEvent | src/main/shortcuts/voiceShortcuts.js | Handles Fn shortcut helper events. |
| triggerVoiceAction | src/main/shortcuts/voiceShortcuts.js | Starts or stops voice actions from shortcuts. |
| createVoiceShortcutsController | src/main/shortcuts/voiceShortcuts.js | Creates bound shortcut registration and Fn-event helpers. |
| getShortcutsRuntimeState | src/main/shortcuts/voiceShortcuts.js | Returns current shortcut runtime status state. |
| setShortcutsLastWorking | src/main/shortcuts/voiceShortcuts.js | Stores the last successfully registered shortcut settings. |

## Sync Functions

| Function | Location | Use |
| --- | --- | --- |
| normalizePendingDeleteList | src/main/data/syncEngine.js | Deduplicates pending sync delete records. |
| normalizeSyncCursor | src/main/data/syncEngine.js | Normalizes one sync cursor. |
| normalizeSyncCursorMap | src/main/data/syncEngine.js | Normalizes sync cursors for all entity types. |
| normalizeSyncOutbox | src/main/data/syncEngine.js | Normalizes sync outbox lists by entity type. |
| loadSyncState | src/main/data/syncEngine.js | Loads and normalizes persisted sync state. |
| persistSyncState | src/main/data/syncEngine.js | Persists the current sync state snapshot. |
| createSyncStateController | src/main/data/syncEngine.js | Creates the stateful sync store and conflict controller. |
| scheduleSyncRun | src/main/data/syncEngine.js | Schedules a delayed cloud sync run. |
| configureSyncInterval | src/main/data/syncEngine.js | Configures recurring cloud sync checks. |
| clearSyncTimers | src/main/data/syncEngine.js | Clears pending sync timers on shutdown. |
| addSyncOutboxItem | src/main/data/syncEngine.js | Queues a local sync item for upload. |
| removeSyncOutboxByIds | src/main/data/syncEngine.js | Removes uploaded or stale sync outbox items. |
| addPendingDelete | src/main/data/syncEngine.js | Queues a deleted entity for sync. |
| removePendingDeleteByIds | src/main/data/syncEngine.js | Clears synced pending delete records. |
| buildDeletedItem | src/main/data/syncEngine.js | Builds tombstone payloads for deleted sync items. |
| normalizeRemoteConflict | src/main/data/syncEngine.js | Normalizes remote sync conflict records. |
| buildSyncConflictKey | src/main/data/syncEngine.js | Builds stable sync conflict keys. |
| getPendingSyncConflicts | src/main/data/syncEngine.js | Returns pending sync conflicts sorted newest first. |
| upsertPendingSyncConflict | src/main/data/syncEngine.js | Adds or updates a pending sync conflict. |
| removePendingSyncConflict | src/main/data/syncEngine.js | Removes a resolved pending sync conflict. |
| replacePendingSyncConflicts | src/main/data/syncEngine.js | Replaces the pending sync conflict list. |
| normalizeSyncUpdatedAt | src/main/data/syncEngine.js | Resolves sync item update timestamps. |
| shouldQueueLocalSyncItem | src/main/data/syncEngine.js | Checks whether a local item should enter the sync outbox. |
| shouldRunSync | src/main/data/syncEngine.js | Checks whether cloud sync can run. |
| getSyncIntervalMs | src/main/data/syncEngine.js | Clamps the configured sync interval. |
| markRecordingsSyncPending | src/main/data/syncEngine.js | Marks synced recordings as pending. |
| markChatsSyncPending | src/main/data/syncEngine.js | Marks synced chats as pending. |
| markFoldersSyncPending | src/main/data/syncEngine.js | Marks synced folders as pending. |
| getSyncEntityItems | src/main/data/syncEngine.js | Selects local items for a sync entity type. |
| getLocalEntityItem | src/main/data/syncEngine.js | Finds one local sync entity item by ID. |
| getPendingDeleteMap | src/main/data/syncEngine.js | Builds a lookup for pending sync deletes. |
| buildSyncItemForOutbox | src/main/data/syncEngine.js | Builds one sync push item from outbox state. |
| refreshSyncOutboxFromLocalState | src/main/data/syncEngine.js | Queues local sync changes into the outbox. |
| buildSyncPushChunks | src/main/data/syncEngine.js | Builds bounded sync push payload chunks. |
| emptySyncPushPayload | src/main/data/syncEngine.js | Creates empty sync push payload shells. |
| getPayloadByteLength | src/main/data/syncEngine.js | Calculates sync payload byte size. |
| getResultIds | src/main/data/syncEngine.js | Extracts synced IDs from sync result groups. |
| getResultVersionMap | src/main/data/syncEngine.js | Extracts synced versions from sync result groups. |
| applyPushResultToLocalState | src/main/data/syncEngine.js | Applies sync push acknowledgements to local state. |
| resolveSyncConflict | src/main/data/syncEngine.js | Sends a sync conflict resolution to the backend. |
| promptAndResolveConflict | src/main/data/syncEngine.js | Prompts for and applies sync conflict resolution. |
| mergeRemoteRecordings | src/main/data/syncEngine.js | Merges pulled recording changes into local state. |
| detachItemsFromFolder | src/main/data/syncEngine.js | Clears deleted folder IDs from local items. |
| mergeRemoteFolders | src/main/data/syncEngine.js | Merges pulled folder changes into local state. |
| mergeRemoteNotes | src/main/data/syncEngine.js | Merges pulled note changes into local state. |
| mergeRemoteChats | src/main/data/syncEngine.js | Merges pulled chat changes into local state. |
| markSyncEntitiesSynced | src/main/data/syncEngine.js | Marks acknowledged local sync items as synced. |
| markSyncEntitiesFailed | src/main/data/syncEngine.js | Marks rejected local sync items as failed. |
| persistSyncEntityStores | src/main/data/syncEngine.js | Persists local stores changed by sync. |
| markAllCloudSyncItemsFailed | src/main/data/syncEngine.js | Marks cloud-backed local items failed after sync errors. |
| classifySyncError | src/main/data/syncEngine.js | Classifies sync failures for user-facing status. |
| getHeaderValue | src/main/data/syncEngine.js | Reads HTTP headers case-insensitively for sync. |
| parseRetryAfterMs | src/main/data/syncEngine.js | Parses sync retry delays from rate-limit responses. |
| scheduleSyncRateLimitRetry | src/main/data/syncEngine.js | Schedules sync retry after rate limiting. |
| runSyncCycle | src/main/data/syncEngine.js | Runs one cloud sync push and pull cycle. |
| createSyncOperationsController | src/main/data/syncEngine.js | Binds sync stores, auth, and conflict operations. |
| resolveSyncConflictHandler | src/main/ipc/syncIpc.js | Handles renderer sync conflict resolution requests. |

## AI Functions

| Function | Location | Use |
| --- | --- | --- |
| createJsonRequester | src/main/ai/httpClient.js | Creates JSON HTTP request helpers with injected callbacks. |
| splitAskSpeakableSentences | src/main/ai/globalAsk.js | Splits ask responses into speakable sentence chunks. |
| clampAskText | src/main/ai/globalAsk.js | Clips ask context text to a character limit. |
| truncateAskTurnText | src/main/ai/globalAsk.js | Preserves the head and tail of long ask turns. |
| tokenizeForRetrieval | src/main/ai/globalAsk.js | Tokenizes ask text for retrieval scoring. |
| computeTermFrequency | src/main/ai/globalAsk.js | Computes token frequency maps for ask retrieval. |
| cosineSimilarityFromMaps | src/main/ai/globalAsk.js | Scores similarity between retrieval vectors. |
| buildAskTurns | src/main/ai/globalAsk.js | Groups chat messages into user-led ask turns. |
| scoreTurns | src/main/ai/globalAsk.js | Scores ask turns against the current question. |
| formatAskTurnEntry | src/main/ai/globalAsk.js | Formats selected ask turns for prompt context. |
| selectAskContextTurns | src/main/ai/globalAsk.js | Selects recent and relevant turns for ask context. |
| buildFallbackAskContext | src/main/ai/globalAsk.js | Builds fallback recent-turn ask context. |
| resolveGlobalAskContextCharLimit | src/main/ai/globalAsk.js | Resolves global ask context size limits. |
| normalizeGlobalAskContextSelection | src/main/ai/globalAsk.js | Normalizes global ask context scope selections. |
| normalizeGlobalAskModelSelection | src/main/ai/globalAsk.js | Normalizes global ask model selections. |
| normalizeGlobalAskHistoryMessages | src/main/ai/globalAsk.js | Normalizes global ask conversation history. |
| buildGlobalAskPrompt | src/main/ai/globalAsk.js | Builds the global ask instruction prompt. |
| buildGlobalAskHistoryText | src/main/ai/globalAsk.js | Formats global ask history for prompts. |
| formatGlobalAskDate | src/main/ai/globalAsk.js | Formats dates used in global ask context. |
| buildGlobalAskRecordingSection | src/main/ai/globalAsk.js | Builds recording context sections for global ask. |
| buildGlobalAskNoteSection | src/main/ai/globalAsk.js | Builds note context sections for global ask. |
| buildGlobalAskContextBundle | src/main/ai/globalAsk.js | Builds scoped notes and recordings context for global ask. |
| buildGlobalAskSelectedText | src/main/ai/globalAsk.js | Combines context and history for global ask requests. |
| buildGlobalAskMessages | src/main/ai/globalAsk.js | Builds chat messages for global ask providers. |
| runByokGlobalAsk | src/main/ai/globalAsk.js | Runs Global Ask through a BYOK provider. |
| runProGlobalAsk | src/main/ai/globalAsk.js | Runs Global Ask through the Pro relay. |
| runLocalGlobalAsk | src/main/ai/globalAsk.js | Runs Global Ask against the local backend. |
| executeGlobalAsk | src/main/ai/globalAsk.js | Routes and executes Global Ask requests. |
| createGlobalAskController | src/main/ai/globalAsk.js | Binds Global Ask routing and provider dependencies. |
| buildRecordingSummaryPrompt | src/main/ai/recordingSummary.js | Builds the recording summary instruction prompt. |
| buildRecordingSummaryMessages | src/main/ai/recordingSummary.js | Builds provider messages for recording summaries. |
| takeSummaryStreamChunk | src/main/ai/recordingSummary.js | Splits summary stream text into readable chunks. |
| createSummaryChunkEmitter | src/main/ai/recordingSummary.js | Emits paced recording summary stream chunks. |
| runByokRecordingSummary | src/main/ai/recordingSummary.js | Runs recording summaries through a BYOK provider. |
| runProRecordingSummary | src/main/ai/recordingSummary.js | Runs recording summaries through the Pro relay. |
| runByokStreamingRecordingSummary | src/main/ai/recordingSummary.js | Streams BYOK recording summary output. |
| runProStreamingRecordingSummary | src/main/ai/recordingSummary.js | Streams Pro recording summary output. |
| runLocalRecordingSummary | src/main/ai/recordingSummary.js | Runs recording summaries against the local backend. |
| runLocalStreamingRecordingSummary | src/main/ai/recordingSummary.js | Streams local recording summary output. |
| executeRecordingSummary | src/main/ai/recordingSummary.js | Routes and executes recording summary requests. |
| createRecordingSummaryController | src/main/ai/recordingSummary.js | Binds recording summary routing and provider dependencies. |
| isSummaryIntent | src/main/ai/routing.js | Checks whether an AI request should use summary routing. |
| resolveByokLlmSelection | src/main/ai/routing.js | Selects the BYOK LLM provider and model. |
| resolveProLlmModelAlias | src/main/ai/routing.js | Selects the managed Pro LLM model alias. |
| getProcessingLocation | src/main/ai/routing.js | Resolves local or cloud processing location for a feature. |
| getByokProviderForProcessingFeature | src/main/ai/routing.js | Selects the BYOK provider for a processing feature. |
| getEffectiveProcessingMode | src/main/ai/routing.js | Resolves local, BYOK, or Pro processing mode. |
| isRoutePlanLocal | src/main/ai/routing.js | Checks whether a route plan targets local processing. |
| resolveGlobalAskRoute | src/main/ai/routing.js | Resolves the Global Ask processing route. |
| createAiRoutingController | src/main/ai/routing.js | Binds current settings to AI route selection. |
| createMainRoutingController | src/main/ai/routing.js | Binds current settings to route and UI helpers. |
| hasCloudProcessingCredential | src/main/ai/routing.js | Checks whether cloud processing has Pro or BYOK credentials. |
| getSttRoutingPreview | src/main/ai/routing.js | Builds the current STT route preview. |
| getLlmRoutingPreview | src/main/ai/routing.js | Builds the current LLM route preview. |
| isCurrentSttRouteLocal | src/main/ai/routing.js | Checks whether transcription routes locally. |
| isCurrentSummaryRouteLocal | src/main/ai/routing.js | Checks whether recording summaries route locally. |
| isCurrentAiActionRouteLocal | src/main/ai/routing.js | Checks whether AI actions route locally. |
| getUiSettings | src/main/ai/routing.js | Builds renderer-facing UI settings from current state. |
| runByokAnthropicCompletion | src/main/ai/providerCompletions.js | Runs Anthropic BYOK chat completions. |
| runByokGeminiCompletion | src/main/ai/providerCompletions.js | Runs Gemini BYOK chat completions. |
| extractMessageContent | src/main/ai/httpClient.js | Extracts text content from provider API responses. |
| extractApiErrorMessage | src/main/ai/httpClient.js | Extracts readable error messages from API responses. |

## Chat Functions

| Function | Location | Use |
| --- | --- | --- |
| saveChatSession | src/main/ipc/chatsIpc.js | Saves or updates a chat session from renderer data. |
| deleteChatSession | src/main/ipc/chatsIpc.js | Deletes a chat session and queues cloud deletes when needed. |
| compressChatHistory | src/main/ai/chatHandlers.js | Compresses prior chat turns for context. |
| localSearchSpace | src/main/ai/chatHandlers.js | Searches notes and recordings inside a space. |
| resolveChatWorkingMessage | src/main/ai/chatHandlers.js | Builds chat progress working messages. |
| sanitizeChatHistoryContent | src/main/ai/chatHandlers.js | Removes internal reasoning blocks from chat history. |
| formatSelectedContextForPrompt | src/main/ai/chatHandlers.js | Formats selected chat context for prompts. |
| buildFlatChatContextMarkdown | src/main/ai/chatHandlers.js | Combines chat context sections into markdown. |
| formatSpaceSearchSummary | src/main/ai/chatHandlers.js | Summarizes space search results for chat context. |
| getFallbackChatTitle | src/main/ai/chatHandlers.js | Builds fallback chat titles from first messages. |
| buildChatTitlePrompt | src/main/ai/chatHandlers.js | Builds the chat title generation prompt. |
| generateChatTitle | src/main/ai/chatHandlers.js | Handles chat title generation requests. |
| registerChatStreamIpc | src/main/ai/chatHandlers.js | Registers chat streaming and title IPC handlers. |

## Companion Functions

| Function | Location | Use |
| --- | --- | --- |
| writeJsonLine | src/main/companion/companionCliServer.js | Writes JSON-line responses to companion CLI sockets. |
| initializeCompanionCliServer | src/main/companion/companionCliServer.js | Starts the local companion CLI Unix socket server. |
| createCompanionCliServerController | src/main/companion/companionCliServer.js | Owns companion CLI token, socket path, and cleanup. |
| installAgentSkills | src/main/companion/agentSkills.js | Installs companion CLI skill files for supported agents. |

## Meeting Prompt Functions

| Function | Location | Use |
| --- | --- | --- |
| isMeetingPromptAutomationDeniedMessage | src/main/meeting/meetingPrompt.js | Detects macOS automation denial messages. |
| normalizeBrowserPermissionAppName | src/main/meeting/meetingPrompt.js | Normalizes browser names for permission messages. |
| isMeetingPromptBrowserApp | src/main/meeting/meetingPrompt.js | Checks whether an app supports meeting tab inspection. |
| buildMeetingPromptPayload | src/main/meeting/meetingPrompt.js | Builds renderer payloads for meeting prompts. |
| warnMeetingPromptBrowserPermission | src/main/meeting/meetingPrompt.js | Logs browser permission warnings once per browser state. |
| meetingPromptDebug | src/main/meeting/meetingPrompt.js | Logs meeting prompt debug messages when enabled. |
| logMeetingPromptPollDebug | src/main/meeting/meetingPrompt.js | Logs deduplicated meeting prompt poll snapshots. |
| handleMeetingPromptDetectionError | src/main/meeting/meetingPrompt.js | Handles meeting prompt permission and poll errors. |
| runBrowserTabSnapshot | src/main/meeting/meetingPrompt.js | Reads the active browser tab title and URL. |
| getWindowTitleForApp | src/main/meeting/meetingPrompt.js | Reads the foreground window title for an app. |
| runMeetingPromptAppleScript | src/main/meeting/meetingPrompt.js | Reads foreground app and meeting tab details. |
| requestMeetingPromptPermissions | src/main/meeting/meetingPrompt.js | Checks macOS permissions required for meeting prompts. |
| openMeetingPromptPermissionSettings | src/main/meeting/meetingPrompt.js | Opens macOS settings for meeting prompt permissions. |
| scheduleMeetingPromptPoll | src/main/meeting/meetingPrompt.js | Schedules the next meeting prompt detection poll. |
| pollMeetingPromptWatcher | src/main/meeting/meetingPrompt.js | Runs a meeting prompt detection poll. |
| startMeetingPromptWatcher | src/main/meeting/meetingPrompt.js | Starts meeting prompt polling when enabled. |
| stopMeetingPromptWatcher | src/main/meeting/meetingPrompt.js | Stops meeting prompt polling and optionally hides prompts. |
| applyMeetingPromptWatcherState | src/main/meeting/meetingPrompt.js | Starts or stops meeting prompt polling from settings state. |
| dismissMeetingPrompt | src/main/meeting/meetingPrompt.js | Dismisses the active meeting prompt. |
| startRecordingFromMeetingPrompt | src/main/meeting/meetingPrompt.js | Starts record mode from a meeting prompt. |
| createMeetingPromptController | src/main/meeting/meetingPrompt.js | Owns meeting prompt watcher state and widget sync. |
| handleMeetingPromptDismiss | src/main/ipc/meetingPromptIpc.js | Handles meeting prompt dismiss events. |
| handleMeetingPromptStartRecording | src/main/ipc/meetingPromptIpc.js | Handles meeting prompt start-recording events. |

## Export Functions

| Function | Location | Use |
| --- | --- | --- |
| escapeHtmlForNoteExport | src/main/exports/noteExport.js | Escapes note content for HTML exports. |
| renderInlineMarkdownForNoteExport | src/main/exports/noteExport.js | Renders simple inline markdown for note exports. |
| markdownToHtmlForNoteExport | src/main/exports/noteExport.js | Converts note markdown text to export HTML. |
| buildNoteHtmlDocument | src/main/exports/noteExport.js | Builds complete HTML documents for note exports. |
| getSafeExportName | src/main/exports/noteExport.js | Builds safe filenames for exported files. |
| escapeAppleScriptString | src/main/exports/noteExport.js | Escapes text for AppleScript Notes exports. |
| exportNoteMarkdown | src/main/exports/noteExport.js | Exports a note to a Markdown file. |
| exportNoteHtml | src/main/exports/noteExport.js | Exports a note to an HTML file. |
| exportNotePdf | src/main/exports/noteExport.js | Exports a note to a PDF file. |
| exportNoteAppleNotes | src/main/exports/noteExport.js | Exports a note to Apple Notes. |
| getRecordingForExport | src/main/exports/recordingExport.js | Finds a recording for export by ID. |
| buildRecordingMarkdownContent | src/main/exports/recordingExport.js | Builds Markdown content for recording exports. |
| buildRecordingAppleNotesBody | src/main/exports/recordingExport.js | Builds Apple Notes body text for recording exports. |
| exportRecordingMarkdown | src/main/exports/recordingExport.js | Exports a recording to a Markdown file. |
| exportRecordingAppleNotes | src/main/exports/recordingExport.js | Exports a recording to Apple Notes. |

## Update Functions

| Function | Location | Use |
| --- | --- | --- |
| isUpdaterSupported | src/main/app/updates.js | Checks whether auto-updates are available. |
| normalizeUpdateInfo | src/main/app/updates.js | Normalizes auto-update metadata. |
| getUpdateErrorMessage | src/main/app/updates.js | Extracts user-facing update error messages. |
| getUpdateStateSnapshot | src/main/app/updates.js | Builds renderer-safe auto-update state snapshots. |
| emitUpdateState | src/main/app/updates.js | Sends update state changes to the dashboard. |
| setUpdateState | src/main/app/updates.js | Applies update state patches and emits changes. |
| markUpdateError | src/main/app/updates.js | Stores user-facing update error state. |
| checkForUpdates | src/main/app/updates.js | Checks the update feed for available releases. |
| downloadAvailableUpdate | src/main/app/updates.js | Downloads the currently available update. |
| installDownloadedUpdate | src/main/app/updates.js | Installs a downloaded update and restarts. |
| initializeAutoUpdates | src/main/app/updates.js | Configures auto-updater events and scheduled checks. |
| createUpdateController | src/main/app/updates.js | Creates the stateful auto-update controller. |
| clearUpdatesCheckInterval | src/main/app/updates.js | Clears the scheduled update check interval. |
