function prettyAccelerator(accelerator = '') {
  return String(accelerator || '')
    .replace(/Command/g, 'Cmd')
    .replace(/Control/g, 'Ctrl')
    .replace(/Option/g, 'Opt');
}

function getPresetLabelById(options = [], id = '') {
  const found = options.find((entry) => entry.id === id);
  return found ? found.label : id;
}

function getShortcutsRuntimePayload({
  platform = process.platform,
  shortcuts = {},
  runtimeState = {},
  fnKeyHelperAvailable = false,
  fnKeyHelperLastError = '',
  inputMonitoring = null,
  localSpeech = {},
  catalog = {},
} = {}) {
  const fnListenerEnabled = shortcuts.dictationHoldPreset === 'fn_hold'
    || shortcuts.dictationHandsFreePreset === 'fn_space_toggle'
    || shortcuts.quickNotePreset === 'fn_n_toggle'
    || shortcuts.recordModePreset === 'fn_r_toggle';
  const fnListenerSupported = platform === 'darwin';
  // The helper starts fine without Accessibility/Input Monitoring; macOS just never sends it keys.
  const inputMonitoringMissing = fnListenerSupported
    && fnListenerEnabled
    && Boolean(inputMonitoring && inputMonitoring.status === 'denied');
  const fnListenerAvailable = fnListenerEnabled && fnKeyHelperAvailable && !inputMonitoringMissing;
  const fnListenerReason = !fnListenerEnabled
    ? 'Disabled for current preset.'
    : (fnListenerAvailable
      ? ''
      : (inputMonitoringMissing
        ? `Needs Accessibility permission for ${inputMonitoring.hostApp || 'Escribolt'}.`
        : (fnKeyHelperLastError || 'Unavailable.')));
  const active = runtimeState.active || {};

  return {
    status: 'success',
    platform,
    catalog: {
      dictationHold: catalog.dictationHold || [],
      dictationHandsFree: catalog.dictationHandsFree || [],
      quickNote: catalog.quickNote || [],
      recordMode: catalog.recordMode || [],
    },
    active: {
      dictationHold: {
        ...active.dictationHold,
      },
      dictationHandsFree: {
        ...active.dictationHandsFree,
      },
      quickNote: {
        ...active.quickNote,
      },
      recordMode: {
        ...active.recordMode,
      },
      pasteLastTranscription: {
        ...active.pasteLastTranscription,
      },
    },
    warnings: Array.isArray(runtimeState.warnings) ? runtimeState.warnings.slice() : [],
    failures: Array.isArray(runtimeState.failures) ? runtimeState.failures.slice() : [],
    capability: {
      fnListenerSupported,
      fnListenerEnabled,
      fnListenerAvailable,
      fnListenerReason,
      inputMonitoring: fnListenerSupported && inputMonitoring ? { ...inputMonitoring } : null,
    },
    localSpeech,
  };
}

function registerVoiceShortcuts(rawShortcuts = {}, {
  normalizeShortcutSettings,
  prettyAccelerator: formatAccelerator = prettyAccelerator,
  getPresetLabelById: getLabel = getPresetLabelById,
  globalShortcut,
  stopFnKeyHelper = () => {},
  resetFnShortcutState = () => {},
  pasteLastTranscriptionAccelerator = '',
  pasteLastDictationTranscript = () => {},
  startFnKeyHelper = () => ({ ok: false, reason: 'Unavailable' }),
  triggerVoiceAction = () => {},
  startRecordModeFromTray = () => {},
  catalog = {},
  acceleratorMaps = {},
  runtimeState = {},
  setShortcutsLastWorking = () => {},
  refreshTrayUi = () => {},
} = {}) {
  const normalized = normalizeShortcutSettings(rawShortcuts);
  const warnings = [];
  const failures = [];
  const active = {
    dictationHold: {
      preset: normalized.dictationHoldPreset,
      display: '',
      mode: 'off',
    },
    dictationHandsFree: {
      preset: normalized.dictationHandsFreePreset,
      display: '',
      mode: 'accelerator',
      fallbackActive: false,
      accelerator: '',
    },
    quickNote: {
      preset: normalized.quickNotePreset,
      display: '',
      accelerator: '',
    },
    recordMode: {
      preset: normalized.recordModePreset,
      display: '',
      accelerator: '',
    },
    pasteLastTranscription: {
      display: formatAccelerator(pasteLastTranscriptionAccelerator),
      accelerator: pasteLastTranscriptionAccelerator,
      registered: false,
    },
  };

  globalShortcut.unregisterAll();
  stopFnKeyHelper();
  resetFnShortcutState();

  active.pasteLastTranscription.registered = globalShortcut.register(
    pasteLastTranscriptionAccelerator,
    () => {
      pasteLastDictationTranscript();
    },
  );
  if (!active.pasteLastTranscription.registered) {
    warnings.push(`Paste last transcription shortcut ${formatAccelerator(pasteLastTranscriptionAccelerator)} could not be registered.`);
  }

  const fnNeeded = normalized.dictationHoldPreset === 'fn_hold'
    || normalized.dictationHandsFreePreset === 'fn_space_toggle'
    || normalized.quickNotePreset === 'fn_n_toggle'
    || normalized.recordModePreset === 'fn_r_toggle';
  let fnHelperReady = false;
  if (fnNeeded) {
    const fnHelperResult = startFnKeyHelper();
    if (fnHelperResult.ok) {
      fnHelperReady = true;
    } else {
      warnings.push(`Fn/Globe listener unavailable (${fnHelperResult.reason}).`);
    }
  }

  if (normalized.dictationHoldPreset === 'fn_hold') {
    if (fnHelperReady) {
      active.dictationHold.mode = 'fn';
      active.dictationHold.display = getLabel(catalog.dictationHold || [], normalized.dictationHoldPreset);
    } else {
      active.dictationHold.mode = 'unavailable';
      active.dictationHold.display = 'Unavailable';
    }
  } else {
    active.dictationHold.mode = 'off';
    active.dictationHold.display = getLabel(catalog.dictationHold || [], normalized.dictationHoldPreset);
  }

  if (normalized.dictationHandsFreePreset === 'fn_space_toggle') {
    if (fnHelperReady) {
      active.dictationHandsFree.mode = 'fn';
      active.dictationHandsFree.display = getLabel(catalog.dictationHandsFree || [], normalized.dictationHandsFreePreset);
    } else {
      const fallbackAccelerator = acceleratorMaps.dictationHandsFree?.ctrl_space_toggle;
      const fallbackRegistered = globalShortcut.register(fallbackAccelerator, () => {
        triggerVoiceAction({ mode: 'transcription' });
      });
      if (fallbackRegistered) {
        active.dictationHandsFree.mode = 'accelerator';
        active.dictationHandsFree.display = formatAccelerator(fallbackAccelerator);
        active.dictationHandsFree.fallbackActive = true;
        active.dictationHandsFree.accelerator = fallbackAccelerator;
        warnings.push('Hands-free Fn+Space is unavailable without Fn listener. Using Control+Space fallback.');
      } else {
        failures.push('dictationHandsFreePreset');
        active.dictationHandsFree.display = 'Unavailable';
      }
    }
  } else {
    const dictationAccelerator = acceleratorMaps.dictationHandsFree?.[normalized.dictationHandsFreePreset];
    const registered = !!dictationAccelerator && globalShortcut.register(dictationAccelerator, () => {
      triggerVoiceAction({ mode: 'transcription' });
    });
    if (!registered) {
      failures.push('dictationHandsFreePreset');
      active.dictationHandsFree.display = 'Unavailable';
    } else {
      active.dictationHandsFree.display = formatAccelerator(dictationAccelerator);
      active.dictationHandsFree.accelerator = dictationAccelerator;
    }
  }

  if (normalized.quickNotePreset === 'fn_n_toggle') {
    if (fnHelperReady) {
      active.quickNote.mode = 'fn';
      active.quickNote.display = getLabel(catalog.quickNote || [], normalized.quickNotePreset);
    } else {
      const fallbackAccelerator = 'Command+Control+N';
      const fallbackRegistered = globalShortcut.register(fallbackAccelerator, () => {
        triggerVoiceAction({ mode: 'quick-note' });
      });
      if (fallbackRegistered) {
        active.quickNote.mode = 'accelerator';
        active.quickNote.display = formatAccelerator(fallbackAccelerator);
        active.quickNote.fallbackActive = true;
        active.quickNote.accelerator = fallbackAccelerator;
        warnings.push('Quick Note Fn+N is unavailable without Fn listener. Using Command+Control+N fallback.');
      } else {
        failures.push('quickNotePreset');
        active.quickNote.display = 'Unavailable';
      }
    }
  } else {
    const quickNoteAccelerator = acceleratorMaps.quickNote?.[normalized.quickNotePreset];
    const quickNoteRegistered = !!quickNoteAccelerator && globalShortcut.register(quickNoteAccelerator, () => {
      triggerVoiceAction({ mode: 'quick-note' });
    });
    if (!quickNoteRegistered) {
      failures.push('quickNotePreset');
      active.quickNote.display = 'Unavailable';
    } else {
      active.quickNote.display = formatAccelerator(quickNoteAccelerator);
      active.quickNote.accelerator = quickNoteAccelerator;
    }
  }

  if (normalized.recordModePreset === 'fn_r_toggle') {
    if (fnHelperReady) {
      active.recordMode.mode = 'fn';
      active.recordMode.display = getLabel(catalog.recordMode || [], normalized.recordModePreset);
    } else {
      const fallbackAccelerator = 'Command+Control+R';
      const fallbackRegistered = globalShortcut.register(fallbackAccelerator, () => {
        startRecordModeFromTray();
      });
      if (fallbackRegistered) {
        active.recordMode.mode = 'accelerator';
        active.recordMode.display = formatAccelerator(fallbackAccelerator);
        active.recordMode.fallbackActive = true;
        active.recordMode.accelerator = fallbackAccelerator;
        warnings.push('Record Mode Fn+R is unavailable without Fn listener. Using Command+Control+R fallback.');
      } else {
        failures.push('recordModePreset');
        active.recordMode.display = 'Unavailable';
      }
    }
  } else {
    const recordModeAccelerator = acceleratorMaps.recordMode?.[normalized.recordModePreset];
    const recordModeRegistered = !!recordModeAccelerator && globalShortcut.register(recordModeAccelerator, () => {
      startRecordModeFromTray();
    });
    if (!recordModeRegistered) {
      failures.push('recordModePreset');
      active.recordMode.display = 'Unavailable';
    } else {
      active.recordMode.display = formatAccelerator(recordModeAccelerator);
      active.recordMode.accelerator = recordModeAccelerator;
    }
  }

  runtimeState.active = active;
  runtimeState.warnings = warnings;
  runtimeState.failures = failures.slice();

  if (!failures.length) {
    setShortcutsLastWorking({ ...normalized });
  }

  refreshTrayUi();

  return {
    normalized,
    warnings,
    failures,
    active,
  };
}

function applyVoiceShortcutsWithRollback({
  persistRollback = false,
  settings = {},
  normalizeShortcutSettings,
  registerVoiceShortcuts,
  getShortcutsLastWorking = () => ({}),
  shortcutDefaults = {},
  setFnKeyHelperDisabledForSession = () => {},
  syncSettingsState = () => {},
  runtimeState = {},
} = {}) {
  const desired = normalizeShortcutSettings(settings && settings.shortcuts ? settings.shortcuts : {});
  const fnNeeded = desired.dictationHoldPreset === 'fn_hold'
    || desired.dictationHandsFreePreset === 'fn_space_toggle'
    || desired.quickNotePreset === 'fn_n_toggle'
    || desired.recordModePreset === 'fn_r_toggle';
  if (!fnNeeded) {
    setFnKeyHelperDisabledForSession(false);
  }
  settings.shortcuts = desired;
  const initialResult = registerVoiceShortcuts(desired);
  if (!initialResult.failures.length) {
    return {
      ...initialResult,
      rollbackApplied: false,
    };
  }

  const rollbackSettings = {
    ...desired,
  };
  const shortcutsLastWorking = getShortcutsLastWorking();
  initialResult.failures.forEach((key) => {
    rollbackSettings[key] = shortcutsLastWorking[key] || shortcutDefaults[key];
  });
  settings.shortcuts = normalizeShortcutSettings(rollbackSettings);
  const rollbackResult = registerVoiceShortcuts(settings.shortcuts);
  if (persistRollback) {
    syncSettingsState();
  }

  const failureLabels = initialResult.failures.map((key) => {
    if (key === 'dictationHoldPreset') return 'Dictation hold-to-talk';
    if (key === 'dictationHandsFreePreset') return 'Dictation hands-free';
    if (key === 'quickNotePreset') return 'Quick Note';
    if (key === 'recordModePreset') return 'Record Mode';
    return key;
  });
  runtimeState.warnings = [
    ...(Array.isArray(runtimeState.warnings) ? runtimeState.warnings : []),
    `Some shortcuts could not be registered and were reverted: ${failureLabels.join(', ')}.`,
  ];

  return {
    ...rollbackResult,
    rollbackApplied: true,
    revertedKeys: initialResult.failures.slice(),
  };
}

function handleFnShortcutEvent(eventType, payload = {}, {
  settings = {},
  normalizeShortcutSettings,
  fnShortcutState,
  clearFnHoldTimer = () => {},
  setFnHoldTimer = () => {},
  fnHoldGraceMs = 170,
  isRecordModeBusy = () => false,
  showRecordModeConflictBanner = () => {},
  getDictationLifecycleState = () => 'idle',
  dictationLifecycleStates = {},
  getIsRecording = () => false,
  showDictationBusyBanner = () => {},
  createSessionId = () => '',
  setActiveSessionId = () => {},
  getActiveSessionId = () => '',
  checkLocalSttBlockForVoiceAction = () => false,
  armDictationCapture = () => {},
  startVoiceAction = () => false,
  getActiveVoiceActionContext = () => null,
  stopVoiceAction = () => false,
  startRecordModeFromTray = () => {},
  isDictationBusy = () => false,
  disarmDictationCapture = () => {},
  logger = console,
} = {}) {
  if (!settings || !settings.shortcuts) {
    return;
  }
  const normalizedShortcuts = normalizeShortcutSettings(settings.shortcuts);
  const holdEnabled = normalizedShortcuts.dictationHoldPreset === 'fn_hold';
  const handsFreeFnEnabled = normalizedShortcuts.dictationHandsFreePreset === 'fn_space_toggle';
  const quickNoteFnEnabled = normalizedShortcuts.quickNotePreset === 'fn_n_toggle';
  const recordModeFnEnabled = normalizedShortcuts.recordModePreset === 'fn_r_toggle';
  if (!holdEnabled && !handsFreeFnEnabled && !quickNoteFnEnabled && !recordModeFnEnabled) {
    return;
  }

  if (eventType === 'fn_down') {
    fnShortcutState.isFnDown = true;
    fnShortcutState.fnDownStartedAtMs = Date.now();
    fnShortcutState.spaceUsedInPress = false;
    fnShortcutState.localSttBlockedOnFnDown = false;
    clearFnHoldTimer();
    if (!holdEnabled || fnShortcutState.toggleActive) {
      return;
    }
    if (isRecordModeBusy()) {
      const timer = setTimeout(() => {
        setFnHoldTimer(null);
        if (!fnShortcutState.isFnDown || fnShortcutState.spaceUsedInPress) {
          return;
        }
        showRecordModeConflictBanner('transcription');
      }, fnHoldGraceMs);
      setFnHoldTimer(timer);
      return;
    }
    if (getDictationLifecycleState() !== dictationLifecycleStates.IDLE || getIsRecording()) {
      const timer = setTimeout(() => {
        setFnHoldTimer(null);
        if (!fnShortcutState.isFnDown || fnShortcutState.spaceUsedInPress) {
          return;
        }
        showDictationBusyBanner('transcription');
      }, fnHoldGraceMs);
      setFnHoldTimer(timer);
      return;
    }
    const sessionId = createSessionId();
    setActiveSessionId(sessionId);
    const localSttBlocked = checkLocalSttBlockForVoiceAction('transcription', {
      source: 'fn-hold-preflight',
      showBanner: false,
    });
    fnShortcutState.localSttBlockedOnFnDown = localSttBlocked;
    if (!localSttBlocked) {
      armDictationCapture();
      fnShortcutState.capturePrearmed = true;
    }
    const timer = setTimeout(() => {
      if (sessionId !== getActiveSessionId()) return;
      setFnHoldTimer(null);
      if (!fnShortcutState.isFnDown || fnShortcutState.spaceUsedInPress || fnShortcutState.toggleActive) {
        return;
      }
      fnShortcutState.localSttBlockedOnFnDown = false;
      const started = startVoiceAction('transcription', {
        source: 'fn-hold',
        activationStartedAtMs: fnShortcutState.fnDownStartedAtMs || Date.now(),
        sessionId,
      });
      if (started) {
        fnShortcutState.holdStarted = true;
      }
    }, fnHoldGraceMs);
    setFnHoldTimer(timer);
    return;
  }

  if (eventType === 'space_down') {
    const fnPressed = payload && payload.fn === true;
    if (!handsFreeFnEnabled || !fnPressed) return;
    fnShortcutState.spaceUsedInPress = true;
    fnShortcutState.ignoreFnUpTap = true;
    fnShortcutState.localSttBlockedOnFnDown = false;
    clearFnHoldTimer();
    const lifecycleState = getDictationLifecycleState();
    if (lifecycleState === dictationLifecycleStates.STOPPING
      || lifecycleState === dictationLifecycleStates.PROCESSING) {
      showDictationBusyBanner('transcription');
      return;
    }
    const activeVoiceActionContext = getActiveVoiceActionContext();
    if ((lifecycleState === dictationLifecycleStates.RECORDING
      || lifecycleState === dictationLifecycleStates.ARMING)
      && activeVoiceActionContext
      && activeVoiceActionContext.actionMode !== 'transcription') {
      showDictationBusyBanner('transcription');
      return;
    }
    if (fnShortcutState.holdStarted) {
      fnShortcutState.holdStarted = false;
      fnShortcutState.toggleActive = true;
      if (activeVoiceActionContext) {
        activeVoiceActionContext.activationSource = 'hands-free-toggle';
      }
      logger.log('[dictation] transitioned Fn hold capture to hands-free mode');
      return;
    }
    if (fnShortcutState.toggleActive || getIsRecording()) {
      stopVoiceAction('fn-toggle-stop');
      fnShortcutState.toggleActive = false;
    } else {
      const prearmedSessionId = fnShortcutState.isFnDown ? getActiveSessionId() : null;
      const started = startVoiceAction('transcription', {
        source: 'hands-free-toggle',
        activationStartedAtMs: Date.now(),
        ...(prearmedSessionId ? { sessionId: prearmedSessionId } : {}),
      });
      fnShortcutState.toggleActive = started;
    }
    return;
  }

  if (eventType === 'n_down') {
    const fnPressed = payload && payload.fn === true;
    if (!quickNoteFnEnabled || !fnPressed) return;
    fnShortcutState.spaceUsedInPress = true;
    fnShortcutState.ignoreFnUpTap = true;
    fnShortcutState.localSttBlockedOnFnDown = false;
    clearFnHoldTimer();
    if (isDictationBusy()) {
      const lifecycleState = getDictationLifecycleState();
      const activeVoiceActionContext = getActiveVoiceActionContext();
      if ((lifecycleState === dictationLifecycleStates.RECORDING
        || lifecycleState === dictationLifecycleStates.ARMING)
        && activeVoiceActionContext
        && activeVoiceActionContext.actionMode === 'quick-note') {
        stopVoiceAction('fn-toggle-stop');
        fnShortcutState.toggleActive = false;
        return;
      }
      showDictationBusyBanner('quick-note');
      return;
    }
    const started = startVoiceAction('quick-note', {
      source: 'quick-note-shortcut',
      activationStartedAtMs: Date.now(),
    });
    fnShortcutState.toggleActive = started;
    return;
  }

  if (eventType === 'r_down') {
    const fnPressed = payload && payload.fn === true;
    if (!recordModeFnEnabled || !fnPressed) return;
    fnShortcutState.spaceUsedInPress = true;
    fnShortcutState.ignoreFnUpTap = true;
    fnShortcutState.localSttBlockedOnFnDown = false;
    clearFnHoldTimer();
    startRecordModeFromTray();
    return;
  }

  if (eventType === 'fn_up') {
    fnShortcutState.isFnDown = false;
    fnShortcutState.fnDownStartedAtMs = 0;
    clearFnHoldTimer();

    if (fnShortcutState.holdStarted) {
      stopVoiceAction('fn-hold-stop');
      fnShortcutState.holdStarted = false;
    } else if (handsFreeFnEnabled && fnShortcutState.toggleActive && !fnShortcutState.spaceUsedInPress && !fnShortcutState.ignoreFnUpTap) {
      stopVoiceAction('fn-tap-stop');
      fnShortcutState.toggleActive = false;
    } else if (fnShortcutState.localSttBlockedOnFnDown && !fnShortcutState.spaceUsedInPress && !fnShortcutState.ignoreFnUpTap) {
      checkLocalSttBlockForVoiceAction('transcription', {
        source: 'fn-tap',
        showBanner: true,
      });
    }

    fnShortcutState.spaceUsedInPress = false;
    fnShortcutState.ignoreFnUpTap = false;
    fnShortcutState.localSttBlockedOnFnDown = false;
    if (fnShortcutState.capturePrearmed && !getIsRecording() && getDictationLifecycleState() === dictationLifecycleStates.IDLE) {
      disarmDictationCapture();
    }
    fnShortcutState.capturePrearmed = false;
  }
}

function triggerVoiceAction({ mode } = {}, {
  getDictationLifecycleState = () => 'idle',
  dictationLifecycleStates = {},
  getActiveVoiceActionMode = () => 'transcription',
  showDictationBusyBanner = () => {},
  stopVoiceAction = () => {},
  startVoiceAction = () => false,
  logger = console,
} = {}) {
  const normalizedMode = mode === 'quick-note' ? 'quick-note' : 'transcription';
  const lifecycleState = getDictationLifecycleState();
  if (lifecycleState === dictationLifecycleStates.RECORDING
    || lifecycleState === dictationLifecycleStates.ARMING) {
    const activeActionMode = getActiveVoiceActionMode();
    if (normalizedMode !== activeActionMode) {
      logger.log(`[dictation] ${normalizedMode} start blocked while ${activeActionMode || 'voice action'} is active`);
      showDictationBusyBanner(normalizedMode);
      return;
    }
    logger.log('Hotkey pressed again — stopping recording');
    stopVoiceAction('toggle-shortcut-stop');
    return;
  }
  if (lifecycleState !== dictationLifecycleStates.IDLE) {
    logger.log(`[dictation] toggle ignored while state=${lifecycleState}`);
    showDictationBusyBanner(normalizedMode);
    return;
  }
  if (normalizedMode === 'quick-note') {
    startVoiceAction('quick-note', {
      source: 'quick-note-shortcut',
      activationStartedAtMs: Date.now(),
    });
    return;
  }
  startVoiceAction('transcription', {
    source: 'hands-free-toggle',
    activationStartedAtMs: Date.now(),
  });
}

function createVoiceShortcutsRuntimeState({
  platform = process.platform,
  pasteLastTranscriptionAccelerator = '',
} = {}) {
  return {
    active: {
      dictationHold: {
        preset: 'fn_hold',
        display: 'Fn/Globe hold',
        mode: 'fn',
      },
      dictationHandsFree: {
        preset: 'fn_space_toggle',
        display: 'Fn+Space toggle',
        mode: 'fn',
        fallbackActive: false,
        accelerator: '',
      },
      quickNote: {
        preset: 'ctrl_n',
        display: 'Control+N',
        accelerator: 'Control+N',
      },
      recordMode: {
        preset: 'cmd_ctrl_r',
        display: 'Command+Control+R',
        accelerator: 'Command+Control+R',
      },
      pasteLastTranscription: {
        display: platform === 'darwin' ? 'Cmd+Ctrl+V' : 'Ctrl+Alt+V',
        accelerator: pasteLastTranscriptionAccelerator,
        registered: false,
      },
    },
    warnings: [],
    failures: [],
  };
}

function createVoiceShortcutsController({
  platform = process.platform,
  normalizeShortcutSettings,
  prettyAccelerator: prettyAcceleratorFn = prettyAccelerator,
  getPresetLabelById: getPresetLabelByIdFn = getPresetLabelById,
  globalShortcut,
  stopFnKeyHelper = () => {},
  resetFnShortcutState = () => {},
  pasteLastTranscriptionAccelerator = '',
  pasteLastDictationTranscript = () => {},
  startFnKeyHelper = () => {},
  startRecordModeFromTray = () => {},
  catalog = {},
  acceleratorMaps = {},
  getTray = () => null,
  buildTrayMenu = () => {},
  updateTrayTooltip = () => {},
  getSettings = () => ({}),
  shortcutDefaults = {},
  setFnKeyHelperDisabledForSession = () => {},
  syncSettingsState = () => {},
  getFnKeyHelperAvailable = () => false,
  getFnKeyHelperLastError = () => '',
  getInputMonitoringState = () => null,
  buildLocalSpeechRuntimePayloadForCurrentRoute = () => ({}),
  fnShortcutState,
  clearFnHoldTimer = () => {},
  setFnHoldTimer = () => {},
  fnHoldGraceMs = 170,
  isRecordModeBusy = () => false,
  showRecordModeConflictBanner = () => {},
  getDictationLifecycleState = () => 'idle',
  dictationLifecycleStates = {},
  getIsRecording = () => false,
  showDictationBusyBanner = () => {},
  createSessionId = () => '',
  setActiveSessionId = () => {},
  getActiveSessionId = () => '',
  checkLocalSttBlockForVoiceAction = () => false,
  armDictationCapture = () => {},
  startVoiceAction = () => false,
  getActiveVoiceActionContext = () => null,
  stopVoiceAction = () => false,
  isDictationBusy = () => false,
  disarmDictationCapture = () => {},
  getActiveVoiceActionMode = () => 'transcription',
  logger = console,
} = {}) {
  const runtimeState = createVoiceShortcutsRuntimeState({
    platform,
    pasteLastTranscriptionAccelerator,
  });
  let shortcutsLastWorking = {
    ...shortcutDefaults,
  };

  function getShortcutsRuntimeState() {
    return runtimeState;
  }

  function setShortcutsLastWorking(nextLastWorking = {}) {
    shortcutsLastWorking = {
      ...nextLastWorking,
    };
  }

  function controllerTriggerVoiceAction({ mode } = {}) {
    return triggerVoiceAction({ mode }, {
      getDictationLifecycleState,
      dictationLifecycleStates,
      getActiveVoiceActionMode,
      showDictationBusyBanner,
      stopVoiceAction,
      startVoiceAction,
      logger,
    });
  }

  function controllerRegisterVoiceShortcuts(rawShortcuts = {}) {
    return registerVoiceShortcuts(rawShortcuts, {
      normalizeShortcutSettings,
      prettyAccelerator: prettyAcceleratorFn,
      getPresetLabelById: getPresetLabelByIdFn,
      globalShortcut,
      stopFnKeyHelper,
      resetFnShortcutState,
      pasteLastTranscriptionAccelerator,
      pasteLastDictationTranscript,
      startFnKeyHelper,
      triggerVoiceAction: controllerTriggerVoiceAction,
      startRecordModeFromTray,
      catalog,
      acceleratorMaps,
      runtimeState,
      setShortcutsLastWorking,
      refreshTrayUi: () => {
        const tray = getTray();
        if (tray && !tray.isDestroyed()) {
          buildTrayMenu();
          updateTrayTooltip();
        }
      },
    });
  }

  function controllerApplyVoiceShortcutsWithRollback({ persistRollback = false } = {}) {
    return applyVoiceShortcutsWithRollback({
      persistRollback,
      settings: getSettings(),
      normalizeShortcutSettings,
      registerVoiceShortcuts: controllerRegisterVoiceShortcuts,
      getShortcutsLastWorking: () => shortcutsLastWorking,
      shortcutDefaults,
      setFnKeyHelperDisabledForSession,
      syncSettingsState,
      runtimeState,
    });
  }

  function controllerGetShortcutsRuntimePayload() {
    const settings = getSettings() || {};
    const shortcuts = normalizeShortcutSettings(settings && settings.shortcuts ? settings.shortcuts : {});
    return getShortcutsRuntimePayload({
      platform,
      shortcuts,
      runtimeState,
      fnKeyHelperAvailable: getFnKeyHelperAvailable(),
      fnKeyHelperLastError: getFnKeyHelperLastError(),
      inputMonitoring: getInputMonitoringState(),
      catalog,
      localSpeech: buildLocalSpeechRuntimePayloadForCurrentRoute(),
    });
  }

  function controllerHandleFnShortcutEvent(eventType, payload = {}) {
    return handleFnShortcutEvent(eventType, payload, {
      settings: getSettings(),
      normalizeShortcutSettings,
      fnShortcutState,
      clearFnHoldTimer,
      setFnHoldTimer,
      fnHoldGraceMs,
      isRecordModeBusy,
      showRecordModeConflictBanner,
      getDictationLifecycleState,
      dictationLifecycleStates,
      getIsRecording,
      showDictationBusyBanner,
      createSessionId,
      setActiveSessionId,
      getActiveSessionId,
      checkLocalSttBlockForVoiceAction,
      armDictationCapture,
      startVoiceAction,
      getActiveVoiceActionContext,
      stopVoiceAction,
      startRecordModeFromTray,
      isDictationBusy,
      disarmDictationCapture,
      logger,
    });
  }

  return {
    applyVoiceShortcutsWithRollback: controllerApplyVoiceShortcutsWithRollback,
    getShortcutsRuntimePayload: controllerGetShortcutsRuntimePayload,
    getShortcutsRuntimeState,
    handleFnShortcutEvent: controllerHandleFnShortcutEvent,
    registerVoiceShortcuts: controllerRegisterVoiceShortcuts,
    setShortcutsLastWorking,
    triggerVoiceAction: controllerTriggerVoiceAction,
  };
}

module.exports = {
  applyVoiceShortcutsWithRollback,
  createVoiceShortcutsController,
  createVoiceShortcutsRuntimeState,
  getPresetLabelById,
  getShortcutsRuntimePayload,
  handleFnShortcutEvent,
  prettyAccelerator,
  registerVoiceShortcuts,
  triggerVoiceAction,
};
