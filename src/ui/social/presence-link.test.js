import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';

if (isMainThread) {
  for (const enabled of [false, true]) {
    test('presence negotiation and withdrawal with SOCIAL_MENU ' + (enabled ? 'on' : 'off'), async () => {
      const worker = new Worker(new URL(import.meta.url), { workerData: enabled });
      const [result] = await once(worker, 'message');
      assert.equal(result, 'passed');
    });
  }
} else {
  globalThis.location = new URL(workerData ? 'http://localhost/?social=1' : 'http://localhost/');
  const { createLink } = await import('../../net/link.js');
  let socket;
  class Socket {
    constructor() { socket = this; }
    readyState = 1;
    send(line) { this.last = JSON.parse(line); }
    close() {}
    deliver(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
  }
  const link = createLink({ url: 'ws://localhost/ws', WS: Socket });
  try {
    link.connect(); socket.onopen();
    assert.equal(Object.hasOwn(socket.last, 'showWhisperTargets'), workerData);
    if (workerData) assert.equal(socket.last.showWhisperTargets, true);
    socket.deliver({ t: 'welcome', id: 10, features: { pm: true, stream: true } });
    const join = { t: 'join', id: 11, name: 'Quiet Owl' }, address = 'w_' + 'a'.repeat(24);
    socket.deliver({ ...join, whisperTarget: address });
    const player = link.players.get(11);
    assert.equal(Object.hasOwn(player, 'whisperTarget'), workerData);
    if (workerData) {
      assert.equal(player.whisperTarget, address);
      assert.ok(link.chat.pm(address, 'Hello'));
      assert.deepEqual(socket.last, { t: 'pm', whisperTarget: address, text: 'Hello' });
    }
    socket.deliver(join);
    assert.equal(link.players.get(11), player);
    assert.equal(Object.hasOwn(player, 'whisperTarget'), false);
    socket.deliver({ ...join, whisperTarget: 'not-an-address' });
    assert.equal(Object.hasOwn(player, 'whisperTarget'), false);
  } finally { link.close(); }
  parentPort.postMessage('passed');
}
