const assert = require('assert');
const { EventEmitter } = require('events');
const { installOutputGuard, safeWriteLine } = require('../src/utils/safe-output');

const stream = new EventEmitter();
stream.writable = true;
stream.destroyed = false;
stream.write = value => value.endsWith('\n');
installOutputGuard(stream);
assert.strictEqual(safeWriteLine(stream, 'ok'), true);
assert.doesNotThrow(() => stream.emit('error', Object.assign(new Error('broken pipe'), { code: 'EPIPE' })));

const broken = { writable: true, destroyed: false, write() { throw Object.assign(new Error('broken pipe'), { code: 'EPIPE' }); } };
assert.strictEqual(safeWriteLine(broken, 'ignored'), false);
assert.strictEqual(safeWriteLine({ writable: false }, 'ignored'), false);
console.log('safe-output tests passed');
