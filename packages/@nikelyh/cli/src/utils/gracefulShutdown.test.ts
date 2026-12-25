import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerGracefulShutdown, type ShutdownProcess, type ShutdownSignal } from './gracefulShutdown';

function fakeProcess() {
  const emitter = new EventEmitter();
  const exits: number[] = [];
  const proc: ShutdownProcess = {
    on: (event, listener) => emitter.on(event, listener),
    removeListener: (event, listener) => emitter.removeListener(event, listener),
    exit: (code) => {
      exits.push(code);
    },
  };
  return { proc, exits, emit: (signal: ShutdownSignal) => emitter.emit(signal) };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('registerGracefulShutdown', () => {
  it('runs cleanup once and exits 130 on SIGINT', async () => {
    const { proc, exits, emit } = fakeProcess();
    const signals: string[] = [];
    registerGracefulShutdown(async (signal) => {
      signals.push(signal);
    }, { proc });

    emit('SIGINT');
    await tick();
    assert.deepEqual(signals, ['SIGINT']);
    assert.deepEqual(exits, [130]);
  });

  it('exits 143 on SIGTERM', async () => {
    const { proc, exits, emit } = fakeProcess();
    registerGracefulShutdown(() => {}, { proc });

    emit('SIGTERM');
    await tick();
    assert.deepEqual(exits, [143]);
  });

  it('a second signal during cleanup exits immediately without re-running cleanup', async () => {
    const { proc, exits, emit } = fakeProcess();
    let calls = 0;
    registerGracefulShutdown(() => {
      calls += 1;
      return new Promise(() => {}); // never resolves
    }, { proc });

    emit('SIGINT');
    await tick(); // cleanup is now in flight and will never resolve
    emit('SIGINT');
    assert.equal(calls, 1);
    assert.deepEqual(exits, [130]);
  });

  it('still exits when cleanup rejects', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { proc, exits, emit } = fakeProcess();
    registerGracefulShutdown(async () => {
      throw new Error('teardown broke');
    }, { proc });

    emit('SIGINT');
    await tick();
    assert.deepEqual(exits, [130]);
  });

  it('force-exits when cleanup exceeds the timeout', async () => {
    const { proc, exits, emit } = fakeProcess();
    registerGracefulShutdown(() => new Promise(() => {}), { proc, timeoutMs: 20 });

    emit('SIGINT');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(exits, [130]);
  });

  it('the disposer removes both signal listeners', async () => {
    const { proc, exits, emit } = fakeProcess();
    let calls = 0;
    const unregister = registerGracefulShutdown(() => {
      calls += 1;
    }, { proc });

    unregister();
    emit('SIGINT');
    emit('SIGTERM');
    await tick();
    assert.equal(calls, 0);
    assert.deepEqual(exits, []);
  });
});
