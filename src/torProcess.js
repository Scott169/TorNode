const { spawn } = require('child_process');
const fs = require('fs');

let child = null;
let listeners = [];
let logPoller = null;
let logPath = null;
let logOffset = 0;

function onLog(fn) {
  listeners.push(fn);
}

function emit(line) {
  for (const fn of listeners) fn(line);
}

function isRunning() {
  return !!child && !child.killed;
}

function readNewLogData() {
  if (!logPath) return;

  try {
    const stat = fs.statSync(logPath);
    // Tor may truncate/recreate the file when it starts. In that case, start
    // reading from the beginning of the new file.
    if (stat.size < logOffset) logOffset = 0;
    if (stat.size === logOffset) return;

    const fd = fs.openSync(logPath, 'r');
    try {
      const buffer = Buffer.alloc(stat.size - logOffset);
      fs.readSync(fd, buffer, 0, buffer.length, logOffset);
      logOffset = stat.size;
      if (buffer.length) emit(buffer.toString('utf8'));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // The file may not exist until Tor has initialized its logging subsystem.
  }
}

function startLogTail(pathToLog) {
  stopLogTail();
  logPath = pathToLog;
  try {
    // Ignore entries from a previous Tor run, but include everything appended
    // by this run, including notices emitted before the renderer reaches the
    // dashboard.
    logOffset = fs.statSync(logPath).size;
  } catch {
    logOffset = 0;
  }
  logPoller = setInterval(readNewLogData, 150);
  readNewLogData();
}

function stopLogTail() {
  if (logPoller) clearInterval(logPoller);
  logPoller = null;
  logPath = null;
  logOffset = 0;
}

function start(torPath, torrcPath, noticesPath) {
  if (isRunning()) return;
  startLogTail(noticesPath);
  child = spawn(torPath, ['-f', torrcPath], { windowsHide: true });
  child.stdout.on('data', (d) => emit(d.toString()));
  child.stderr.on('data', (d) => emit(d.toString()));
  child.on('exit', (code) => {
    readNewLogData();
    emit(`\n[tor process exited with code ${code}]\n`);
    stopLogTail();
    child = null;
  });
}

function stop() {
  if (!isRunning()) return;
  child.kill();
  stopLogTail();
  child = null;
}

module.exports = { start, stop, isRunning, onLog };
