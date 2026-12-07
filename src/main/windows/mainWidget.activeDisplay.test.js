const test = require('node:test');
const assert = require('node:assert/strict');
const { createMainWidgetController } = require('./mainWidget');

const LAPTOP = { id: 1, workArea: { x: 0, y: 0, width: 1512, height: 982 } };
const EXTERNAL = { id: 2, workArea: { x: 1512, y: 0, width: 1920, height: 1080 } };
const displayFor = (point) => (point.x >= 1512 ? EXTERNAL : LAPTOP);

function createHarness({ cursor, bounds, recordVisible = false, lifecycle = 'idle' }) {
  const moves = [];
  const win = {
    isDestroyed: () => false,
    getBounds: () => bounds,
    setPosition: (x, y) => moves.push({ x, y }),
  };
  const controller = createMainWidgetController({
    getMainWindow: () => win,
    getCursorScreenPoint: () => cursor,
    getDisplayNearestPoint: displayFor,
    getRecordModeWidgetVisible: () => recordVisible,
    getDictationLifecycleState: () => lifecycle,
    idleLifecycleState: 'idle',
  });
  return { controller, moves };
}

const ON_LAPTOP = { x: 556, y: 700, width: 400, height: 220 };

test('moves the widget to the display with the cursor when it is on another one', () => {
  const { controller, moves } = createHarness({ cursor: { x: 2400, y: 500 }, bounds: ON_LAPTOP });
  assert.equal(controller.moveMainWidgetToActiveDisplay(), true);
  assert.equal(moves.length, 1);
  assert.ok(moves[0].x >= 1512);
});

test('keeps the widget where the user left it when it is already on the active display', () => {
  const { controller, moves } = createHarness({ cursor: { x: 300, y: 300 }, bounds: ON_LAPTOP });
  assert.equal(controller.moveMainWidgetToActiveDisplay(), false);
  assert.equal(moves.length, 0);
});

test('does not move the widget while recording or dictating', () => {
  const recording = createHarness({ cursor: { x: 2400, y: 500 }, bounds: ON_LAPTOP, recordVisible: true });
  assert.equal(recording.controller.moveMainWidgetToActiveDisplay(), false);
  const dictating = createHarness({ cursor: { x: 2400, y: 500 }, bounds: ON_LAPTOP, lifecycle: 'recording' });
  assert.equal(dictating.controller.moveMainWidgetToActiveDisplay(), false);
  assert.equal(recording.moves.length + dictating.moves.length, 0);
});
