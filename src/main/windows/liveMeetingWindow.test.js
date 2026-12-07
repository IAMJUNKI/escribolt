const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildLiveMeetingWindowOptions,
  createLiveMeetingWindowController: createController,
  resolveFollowPosition,
  resolveLiveMeetingWindowBounds,
} = require('./liveMeetingWindow');

// No real timers in tests.
const createLiveMeetingWindowController = (options) => createController({
  setIntervalFn: () => 1,
  clearIntervalFn: () => {},
  ...options,
});

function fakeBrowserWindowClass() {
  const created = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.sent = [];
      this.destroyed = false;
      this.shown = null;
      this.listeners = {};
      this.webContents = {
        loading: true,
        isLoading: () => this.webContents.loading,
        send: (channel, payload) => this.sent.push([channel, payload]),
        once: (event, handler) => { this.listeners[event] = handler; },
      };
      created.push(this);
    }
    setAlwaysOnTop(flag, level) { this.alwaysOnTop = [flag, level]; }
    isVisible() { return true; }
    getBounds() { return this.bounds || { x: 1016, y: 130, width: 400, height: 640 }; }
    setPosition(x, y) { this.bounds = { ...this.getBounds(), x, y }; }
    setVisibleOnAllWorkspaces() {}
    loadURL(url) { this.url = url; return Promise.resolve(); }
    on(event, handler) { this.listeners[`on:${event}`] = handler; }
    isDestroyed() { return this.destroyed; }
    show() { this.shown = 'focus'; }
    showInactive() { this.shown = 'inactive'; }
    close() { this.destroyed = true; this.listeners['on:closed'] && this.listeners['on:closed'](); }
    finishLoad() { this.webContents.loading = false; this.listeners['did-finish-load'](); }
  }
  FakeWindow.created = created;
  return FakeWindow;
}

test('the window uses its own sandboxed surface and opens at the right edge', () => {
  const options = buildLiveMeetingWindowOptions({ preloadPath: '/p.js' });
  assert.deepEqual(options.webPreferences.additionalArguments, ['--escribolt-surface=meeting']);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(buildLiveMeetingWindowOptions({ platform: 'darwin' }).type, 'panel', 'shows on every desktop like the widget');
  // 80% of the screen's height, within 480-1000 px.
  assert.deepEqual(resolveLiveMeetingWindowBounds({ x: 0, y: 0, width: 1440, height: 900 }), { x: 1016, y: 90, width: 400, height: 720 });
  assert.equal(resolveLiveMeetingWindowBounds({ x: 0, y: 0, width: 2560, height: 1415 }).height, 1000, 'capped on big screens');
  assert.equal(resolveLiveMeetingWindowBounds({ x: 0, y: 0, width: 1280, height: 560 }).height, 480, 'never shorter than 480');
});

test('a live meeting opens the window without taking focus and streams updates into it', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const controller = createLiveMeetingWindowController({ BrowserWindow, isDev: true });
  controller.start({ recordingId: 'r1', title: 'Meeting 10-11-2026 09:30', startedAt: 1000 });
  const [win] = BrowserWindow.created;
  assert.equal(win.url, 'http://localhost:3000#live-meeting');
  assert.deepEqual(win.alwaysOnTop, [true, 'screen-saver']);
  win.finishLoad();
  assert.equal(win.shown, 'inactive', 'the call app keeps focus');
  assert.equal(win.sent[0][0], 'live-meeting:state');
  assert.equal(win.sent[0][1].title, 'Meeting 10-11-2026 09:30');

  controller.pushUpdate({ recordingId: 'r1', state: 'live', paragraphs: [{ label: 'You', text: 'Hi' }] });
  controller.pushUpdate({ recordingId: 'other', state: 'live', paragraphs: [] });
  assert.equal(win.sent.filter(([channel]) => channel === 'record-mode:live-transcript').length, 1);
  assert.equal(controller.getState().update.paragraphs[0].text, 'Hi');
  assert.equal(controller.hasLiveMeeting(), true);
});

test('a closed window reopens with the latest state, and saving switches it to Open meeting', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const controller = createLiveMeetingWindowController({ BrowserWindow });
  controller.start({ recordingId: 'r1', title: 'Standup', startedAt: 1 });
  BrowserWindow.created[0].close();
  assert.equal(controller.isOpen(), false);

  controller.pushUpdate({ recordingId: 'r1', state: 'live', paragraphs: [{ label: null, text: 'Later words' }] });
  assert.equal(controller.open({ focus: true }), true);
  const reopened = BrowserWindow.created[1];
  reopened.finishLoad();
  assert.equal(reopened.shown, 'focus');
  assert.equal(reopened.sent[0][1].update.paragraphs[0].text, 'Later words');

  controller.finish({ recordingId: 'r1', outcome: 'saved' });
  assert.equal(controller.getState().phase, 'saved');
  assert.equal(controller.hasLiveMeeting(), false);
  assert.equal(controller.isOpen(), true, 'stays open to offer Open meeting');
});

test('a discarded meeting closes the window; nothing opens without a meeting', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const controller = createLiveMeetingWindowController({ BrowserWindow });
  assert.equal(controller.open(), false);
  controller.start({ recordingId: 'r1' });
  controller.finish({ recordingId: 'r1', outcome: 'discarded' });
  assert.equal(controller.isOpen(), false);
  assert.equal(controller.getState(), null);
});

test('moving to another screen keeps the same spot from the top-right corner', () => {
  const laptop = { x: 0, y: 0, width: 1440, height: 900 };
  const monitor = { x: 1440, y: -200, width: 2560, height: 1440 };
  const bounds = { x: 1016, y: 130, width: 400, height: 640 };
  assert.deepEqual(resolveFollowPosition(bounds, laptop, monitor), { x: 3576, y: -70 });
  // A screen too small keeps the window inside it.
  assert.deepEqual(resolveFollowPosition({ ...bounds, y: 600 }, laptop, { x: 0, y: 0, width: 800, height: 700 }), { x: 376, y: 60 });
});

test('the window follows the cursor to another screen', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  let cursorDisplay = { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } };
  const displays = {
    1: { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    2: { id: 2, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } },
  };
  const controller = createLiveMeetingWindowController({
    BrowserWindow,
    getCursorDisplay: () => cursorDisplay,
    getDisplayForBounds: (b) => (b.x >= 1440 ? displays[2] : displays[1]),
  });
  controller.start({ recordingId: 'r1' });
  const [win] = BrowserWindow.created;
  controller.followCursorDisplay();
  assert.equal(win.bounds, undefined, 'same screen: stays put');
  cursorDisplay = displays[2];
  controller.followCursorDisplay();
  assert.deepEqual({ x: win.bounds.x, y: win.bounds.y }, { x: 2936, y: 130 });
});

test('the meeting chat mirrored from the dashboard reaches the window, and survives a resume', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const controller = createLiveMeetingWindowController({ BrowserWindow });
  controller.start({ recordingId: 'r1' });
  BrowserWindow.created[0].finishLoad();
  controller.pushChat({ recordingId: 'other', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(controller.getState().chat, null);
  controller.pushChat({ recordingId: 'r1', isLoading: true, messages: [{ role: 'user', content: 'What did I miss?' }, { role: 'assistant', content: '' }] });
  assert.equal(controller.getState().chat.messages.length, 2);
  assert.equal(controller.getState().chat.isLoading, true);
  controller.finish({ recordingId: 'r1', outcome: 'saved' });
  controller.start({ recordingId: 'r1', startedAt: 5 });
  assert.equal(controller.getState().phase, 'live');
  assert.equal(controller.getState().chat.messages.length, 2, 'resuming keeps the conversation');
});

test('the window stays on the widget\'s screen and only moves when the widget does', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const displays = {
    1: { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    2: { id: 2, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } },
  };
  let widgetBounds = { x: 500, y: 800, width: 400, height: 80 };
  const controller = createLiveMeetingWindowController({
    BrowserWindow,
    // The cursor is on the other screen; the widget decides.
    getCursorDisplay: () => displays[2],
    getDisplayForBounds: (b) => (b.x >= 1440 ? displays[2] : displays[1]),
    getWidgetBounds: () => widgetBounds,
  });
  controller.start({ recordingId: 'r1' });
  const [win] = BrowserWindow.created;
  assert.deepEqual({ x: win.options.x, y: win.options.y, height: win.options.height }, { x: 1016, y: 90, height: 720 }, 'opens on the widget\'s screen');
  controller.tick();
  assert.equal(win.bounds, undefined, 'cursor elsewhere: stays with the widget');
  widgetBounds = { x: 2000, y: 900, width: 400, height: 80 };
  controller.tick();
  assert.deepEqual({ x: win.bounds.x, y: win.bounds.y }, { x: 2936, y: 130 });
});

test('after the meeting, closing the widget closes the window', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  let widgetBounds = { x: 500, y: 800, width: 400, height: 80 };
  const controller = createLiveMeetingWindowController({
    BrowserWindow,
    getDisplayForBounds: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getWidgetBounds: () => widgetBounds,
  });
  controller.start({ recordingId: 'r1' });
  const [win] = BrowserWindow.created;
  widgetBounds = null;
  controller.tick();
  assert.equal(win.destroyed, false, 'a live meeting keeps its window even without the widget');
  widgetBounds = { x: 500, y: 800, width: 400, height: 80 };
  controller.finish({ recordingId: 'r1', outcome: 'saved' });
  controller.tick();
  assert.equal(win.destroyed, false, 'the widget still shows the finished meeting');
  widgetBounds = null;
  controller.tick();
  assert.equal(win.destroyed, true);
  assert.equal(controller.getState(), null);
});

test('dragging the window to another screen brings the widget, and is never undone mid-drag', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const displays = {
    1: { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    2: { id: 2, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } },
  };
  let widgetBounds = { x: 500, y: 800, width: 400, height: 80 };
  const moved = [];
  const timers = [];
  const controller = createLiveMeetingWindowController({
    BrowserWindow,
    getDisplayForBounds: (b) => (b.x >= 1440 ? displays[2] : displays[1]),
    getWidgetBounds: () => widgetBounds,
    moveWidgetToDisplay: (display) => { moved.push(display.id); widgetBounds = { ...widgetBounds, x: 2200 }; },
    setTimeoutFn: (fn) => { const timer = { fn, cleared: false }; timers.push(timer); return timer; },
    clearTimeoutFn: (timer) => { if (timer) timer.cleared = true; },
  });
  controller.start({ recordingId: 'r1' });
  const [win] = BrowserWindow.created;
  // The user drags it onto screen 2; a follow tick in the middle must not pull it back.
  win.bounds = { x: 2000, y: 100, width: 400, height: 720 };
  controller.handleMove();
  controller.tick();
  assert.equal(win.bounds.x, 2000);
  // Drag settles: the widget follows to screen 2.
  timers.filter((t) => !t.cleared).forEach((t) => t.fn());
  assert.deepEqual(moved, [2]);
  controller.tick();
  assert.equal(win.bounds.x, 2000, 'both on screen 2 now: nothing moves');
});

test('our own moves (following the widget) are not mistaken for a drag', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const displays = {
    1: { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    2: { id: 2, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } },
  };
  const moved = [];
  const timers = [];
  const controller = createLiveMeetingWindowController({
    BrowserWindow,
    getDisplayForBounds: (b) => (b.x >= 1440 ? displays[2] : displays[1]),
    getWidgetBounds: () => ({ x: 2000, y: 900, width: 400, height: 80 }),
    moveWidgetToDisplay: (display) => moved.push(display.id),
    setTimeoutFn: (fn) => { timers.push(fn); return fn; },
    clearTimeoutFn: () => {},
  });
  controller.start({ recordingId: 'r1' });
  controller.tick(); // follows the widget to screen 2
  controller.handleMove(); // the 'move' event from that
  assert.equal(timers.length, 0);
  assert.deepEqual(moved, []);
});

test('opening and closing the window is reported (so the widget can take over)', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const changes = [];
  const controller = createLiveMeetingWindowController({ BrowserWindow, onOpenChange: (open) => changes.push(open) });
  controller.start({ recordingId: 'r1' });
  BrowserWindow.created[0].close();
  assert.deepEqual(changes, [true, false]);
  assert.equal(controller.isOpen(), false);
});

test('the window knows whether the meeting is new or resumed', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const controller = createLiveMeetingWindowController({ BrowserWindow });
  controller.start({ recordingId: 'r1', startedAt: 5 });
  assert.equal(controller.getState().resumed, false);
  controller.finish({ recordingId: 'r1' });
  controller.start({ recordingId: 'r1', startedAt: 9, resumed: true });
  assert.equal(controller.getState().resumed, true);
});

test('closing the window (e.g. after "Open in Escribolt") keeps the meeting so it can be reopened', () => {
  const BrowserWindow = fakeBrowserWindowClass();
  const changes = [];
  const controller = createLiveMeetingWindowController({ BrowserWindow, onOpenChange: (open) => changes.push(open) });
  controller.start({ recordingId: 'r1' });
  controller.close();
  assert.equal(controller.isOpen(), false);
  assert.equal(controller.hasLiveMeeting(), true);
  assert.deepEqual(changes, [true, false]);
  controller.open({ focus: true });
  assert.equal(BrowserWindow.created.length, 2);
  assert.equal(controller.isOpen(), true);
});
