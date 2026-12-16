// NetDriver on a phone: the page is hidden while the phone is locked, the socket dies without a
// close, and the network drops and returns. The driver must notice and reconnect at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NetDriver } from '../src/index.ts';

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Array<{ t: string }> = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  constructor(url: string) { this.url = url; FakeSocket.all.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code: 1006 }); }
  open() { this.readyState = 1; this.onopen?.(); }
  say(msg: object) { this.onmessage?.({ data: JSON.stringify(msg) }); }
}

function setup() {
  FakeSocket.all = [];
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const statuses: string[] = [];
  const d = new NetDriver({ url: 'ws://x/ws', room: 'ROOM', token: () => 'tok', WebSocket: FakeSocket as unknown as typeof WebSocket, wake: { win, doc } });
  d.onStatus = s => statuses.push(s);
  return { d, win, doc, statuses };
}
const tick = () => new Promise(r => setImmediate(r));

test('the network coming back skips the backoff wait and reconnects at once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { d, win } = setup();
  d.start(); await tick();
  FakeSocket.all[0].open();
  FakeSocket.all[0].close();                      // signal lost: a reconnect is scheduled after a wait
  assert.equal(FakeSocket.all.length, 1);
  win.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(FakeSocket.all.length, 2, 'a new socket opens without waiting');
  d.close();
});

test('a phone unlocked after a while pings, and drops a socket that does not answer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { d, doc } = setup();
  d.start(); await tick();
  const ws = FakeSocket.all[0];
  ws.open();
  t.mock.timers.tick(10000);                      // locked for 10 s: nothing heard
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(ws.sent.at(-1)?.t, 'ping', 'asks the server at once');
  t.mock.timers.tick(4100);                       // no pong
  assert.equal(ws.readyState, 3, 'the dead socket is closed');
  t.mock.timers.tick(1100);                       // first backoff step
  await tick();
  assert.equal(FakeSocket.all.length, 2, 'and a new one is opened');
  d.close();
});

test('a socket that answers the ping is kept', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { d, doc } = setup();
  d.start(); await tick();
  const ws = FakeSocket.all[0];
  ws.open();
  t.mock.timers.tick(10000);
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(500);
  ws.say({ t: 'pong' });
  t.mock.timers.tick(4000);
  assert.equal(ws.readyState, 1);
  assert.equal(FakeSocket.all.length, 1);
  d.close();
});

test('a socket silent past the ping limit is dropped even while the page stays open', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { d } = setup();
  d.start(); await tick();
  const ws = FakeSocket.all[0];
  ws.open();
  t.mock.timers.tick(45000);                      // three pings, no answers
  assert.equal(ws.readyState, 3);
  d.close();
});

test('closing the driver stops listening to the page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { d, win } = setup();
  d.start(); await tick();
  FakeSocket.all[0].open();
  d.close();
  win.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(FakeSocket.all.length, 1);
});
