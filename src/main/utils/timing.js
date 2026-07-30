function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitMs(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function createOperationTimeoutError(label, timeoutMs) {
  const seconds = Math.max(1, Math.round(Number(timeoutMs || 0) / 1000));
  const error = new Error(`${label || 'Operation'} timed out after ${seconds}s`);
  error.code = 'DICTATION_OPERATION_TIMEOUT';
  return error;
}

function runWithTimeout(task, { timeoutMs, label }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(createOperationTimeoutError(label, timeoutMs));
    }, timeoutMs);

    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

module.exports = {
  createOperationTimeoutError,
  delay,
  runWithTimeout,
  waitMs,
};
