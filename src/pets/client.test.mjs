// The companion pet wire client: nothing goes out before pet_cfg, and the state it keeps matches the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GIVE_UP_MS, REQ_LEN, RESEND_MS, createPetClient, makeReq, petErrorText,
} from './client.js';
import { PET_REQ_RE } from '../../shared/pets.js';

function fakeNet({ state = 'online' } = {}) {
  const ls = { message: new Set(), state: new Set(), leave: new Set(), auth: new Set() };
  const net = {
    state,
    sent: [],
    sendExt(obj) {
      if (net.state !== 'online') return false;
      net.sent.push(JSON.parse(JSON.stringify(obj)));
      return true;
    },
    on(ev, fn) {
      (ls[ev] ||= new Set()).add(fn);
      return () => ls[ev].delete(fn);
    },
    emit(ev, v) { for (const fn of [...(ls[ev] || [])]) fn(v); },
    deliver(m) { net.emit('message', m); },
    go(st) { net.state = st; net.emit('state', st); },
  };
  return net;
}

function clock() {
  let t = 1_000_000;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer(fn, ms) {
      const id = ++seq;
      timers.set(id, { at: t + Math.max(0, ms), fn });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
    pass(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next.at)) next = { id, ...x };
        if (!next) break;
        timers.delete(next.id);
        t = next.at;
        next.fn();
      }
      t = end;
    },
  };
}

const CFG_ON = { t: 'pet_cfg', on: true, v: 1 };
const STATE = {
  t: 'pet_state', ok: true,
  active: { kind: 'pet.wolf-pup', species: 'wolf-pup', name: 'Luna', xp: 200, level: 3 },
  owned: { 'pet.wolf-pup': { name: 'Luna', xp: 200, level: 3 } },
  dailyXp: 40, dailyCap: 300, atStall: false,
};

function setup() {
  const net = fakeNet();
  const ck = clock();
  const client = createPetClient(net, { now: ck.now, setTimer: ck.setTimer, clearTimer: ck.clearTimer });
  return { net, ck, client };
}

function ready() {
  const x = setup();
  x.net.deliver(CFG_ON);
  x.net.deliver(STATE);
  x.net.sent.length = 0;
  return x;
}

const types = (net) => net.sent.map((m) => m.t);

test('a request id matches the server rule and two ids differ', () => {
  const a = makeReq();
  const b = makeReq();
  assert.equal(a.length, REQ_LEN);
  assert.match(a, PET_REQ_RE);
  assert.match(b, PET_REQ_RE);
  assert.notEqual(a, b);
});

test('no pet frame goes out until pet_cfg says on, and that cfg sends pet_hello', () => {
  const { net, client } = setup();
  assert.equal(client.cfg.on, false);
  assert.equal(client.state, null);
  assert.equal(client.hello(), false);
  assert.equal(client.buy('pet.wolf-pup'), null);
  assert.equal(client.summon(4), null);
  assert.equal(client.dismiss(), null);
  assert.equal(client.rename('pet.wolf-pup', 'Luna'), null);
  net.deliver(STATE);
  assert.equal(client.state, null, 'a state before cfg is not shown');
  assert.deepEqual(net.sent, []);
  net.deliver(CFG_ON);
  assert.equal(client.cfg.on, true);
  assert.deepEqual(types(net), ['pet_hello']);
  assert.equal(net.sent[0].req, undefined);
  net.deliver(CFG_ON);
  assert.deepEqual(types(net), ['pet_hello'], 'a second cfg while already on does not hello again');
});

test('pet_state, pet_near, pet_levelup and pet_result', () => {
  const { net, client } = setup();
  const seen = { state: 0, near: 0, fx: [], level: 0, result: null };
  client.on('state', () => seen.state++);
  client.on('near', () => seen.near++);
  client.on('nearFx', (id) => seen.fx.push(id));
  client.on('levelup', () => seen.level++);
  client.on('result', (res) => { seen.result = res; });
  net.deliver(CFG_ON);
  net.deliver(STATE);
  assert.equal(seen.state, 1);
  assert.equal(client.state.active.name, 'Luna');
  assert.equal(client.state.active.level, 3);
  assert.equal(client.state.dailyXp, 40);
  assert.equal(client.state.dailyCap, 300);
  assert.equal(client.state.atStall, false);
  assert.equal(client.state.owned['pet.wolf-pup'].name, 'Luna');

  net.deliver({ t: 'pet_near', entries: [
    { id: 7, sp: 'raven', lv: 2, name: 'Ink', fx: 1 },
    { id: 8, sp: 'wolf-pup', lv: 1, name: 'Pip' },
  ] });
  assert.equal(seen.near, 1);
  assert.deepEqual(seen.fx, [7]);
  assert.deepEqual(client.near.get(7), { id: 7, species: 'raven', name: 'Ink', level: 2 });
  assert.equal(client.near.get(8).name, 'Pip');

  net.deliver({ t: 'pet_near', entries: [{ id: 7, sp: null }] });
  assert.equal(client.near.has(7), false);
  assert.equal(client.near.has(8), true);

  net.emit('leave', { id: 8 });
  assert.equal(client.near.has(8), false);

  net.deliver({ t: 'pet_levelup', kind: 'pet.wolf-pup', species: 'wolf-pup', name: 'Luna', level: 4, wbBonus: 1, xpBonusPct: 4 });
  assert.equal(seen.level, 1);
  assert.equal(client.state.active.level, 4);
  assert.ok(client.state.active.xp >= 310);

  const req = client.buy('pet.jackrabbit');
  assert.match(req, PET_REQ_RE);
  net.deliver({ t: 'pet_result', req: 'other-req-1', ok: false, code: 'rate' });
  assert.equal(client.isBusy('buy:pet.jackrabbit'), true, 'a result for another req does not free this one');
  assert.equal(seen.result, null);
  net.deliver({ t: 'pet_result', req, ok: false, code: 'not_enough_silver' });
  assert.equal(client.isBusy('buy:pet.jackrabbit'), false);
  assert.equal(seen.result.ok, false);
  assert.equal(seen.result.code, 'not_enough_silver');
  assert.equal(petErrorText(seen.result), 'Not enough Wolf Bucks.');
  assert.equal(petErrorText({ ok: true }), '');
});

test('one busy key sends one req, a retry reuses it, and a timeout gives up', () => {
  const { net, ck, client } = ready();
  const results = [];
  client.on('result', (res) => results.push(res));
  const req = client.buy('pet.wolf-pup');
  assert.equal(client.buy('pet.wolf-pup'), null);
  assert.equal(client.isBusy('buy:pet.wolf-pup'), true);
  assert.equal(net.sent.filter((m) => m.t === 'pet_buy').length, 1);
  const summon = client.summon(9, { mode: 'summon' });
  assert.ok(summon);
  assert.notEqual(summon, req);
  assert.equal(net.sent.filter((m) => m.t === 'pet_summon').length, 1);
  assert.equal(net.sent.find((m) => m.t === 'pet_buy').kind, 'pet.wolf-pup');
  ck.pass(RESEND_MS);
  const buys = net.sent.filter((m) => m.t === 'pet_buy');
  assert.equal(buys.length, 2);
  assert.equal(buys[1].req, req);
  ck.pass(GIVE_UP_MS - RESEND_MS);
  assert.equal(client.isBusy('buy:pet.wolf-pup'), false);
  assert.equal(client.isBusy('summon:9'), false);
  // Buy and summon were armed together, so both give up in this window. The buy's timeout keeps the original req
  // even when the summon's timeout is the later result.
  const buyGaveUp = results.find((r) => r.req === req);
  const summonGaveUp = results.find((r) => r.req === summon);
  assert.equal(buyGaveUp?.code, 'timeout');
  assert.equal(buyGaveUp?.req, req);
  assert.equal(summonGaveUp?.code, 'timeout');
  assert.notEqual(summonGaveUp?.req, req);
  assert.ok(types(net).includes('pet_hello'));
});

test('pet_state keeps the raw custom name, and pet_levelup does not replace it with the shown name', () => {
  const { net, client } = setup();
  net.deliver(CFG_ON);
  net.deliver({
    t: 'pet_state', ok: true,
    active: { kind: 'pet.wolf-pup', species: 'wolf-pup', name: '', display: 'Wolf Pup', xp: 0, level: 1 },
    owned: { 'pet.wolf-pup': { name: '', xp: 0, level: 1 } },
    dailyXp: 0, dailyCap: 300, atStall: false,
  });
  assert.equal(client.state.active.name, '');
  assert.equal(client.state.active.display, 'Wolf Pup');
  assert.equal(client.state.owned['pet.wolf-pup'].name, '');
  net.deliver({
    t: 'pet_levelup', kind: 'pet.wolf-pup', species: 'wolf-pup', name: 'Wolf Pup', level: 2, wbBonus: 1, xpBonusPct: 2,
  });
  assert.equal(client.state.active.name, '', 'the rename field still sees the unset custom name');
  assert.equal(client.state.active.display, 'Wolf Pup');
  assert.equal(client.state.owned['pet.wolf-pup'].name, '');
  assert.equal(client.state.active.level, 2);
});

test('summon, dismiss and rename frames', () => {
  const { net, client } = ready();
  const summon = client.summon(12, { unseal: true, mode: 'summon' });
  assert.deepEqual({ ...net.sent[0], req: summon }, { t: 'pet_summon', req: summon, itemId: 12, unseal: true, mode: 'summon' });
  net.deliver({ t: 'pet_result', req: summon, ok: true, act: 'summon' });
  const dismiss = client.dismiss();
  assert.equal(net.sent.at(-1).t, 'pet_dismiss');
  assert.equal(net.sent.at(-1).req, dismiss);
  net.deliver({ t: 'pet_result', req: dismiss, ok: true, act: 'dismiss' });
  const rename = client.rename('pet.wolf-pup', 'Luna');
  assert.deepEqual(
    { t: net.sent.at(-1).t, kind: net.sent.at(-1).kind, name: net.sent.at(-1).name },
    { t: 'pet_rename', kind: 'pet.wolf-pup', name: 'Luna' },
  );
  assert.match(rename, PET_REQ_RE);
  assert.equal(client.rename('pet.wolf-pup', 'Other'), null);
});

test('disconnect and pet_cfg off drop holder state and send nothing until the next on', () => {
  const { net, client } = ready();
  net.deliver({ t: 'pet_near', entries: [{ id: 3, sp: 'raven', lv: 1, name: 'Ink' }] });
  const holders = [];
  client.on('holder', (why) => holders.push(why));
  net.go('offline');
  assert.equal(client.state, null);
  assert.equal(client.near.size, 0);
  assert.equal(client.cfg.on, false);
  assert.ok(holders.includes('offline'));
  net.sent.length = 0;
  assert.equal(client.hello(), false);
  assert.equal(client.buy('pet.wolf-pup'), null);
  assert.deepEqual(net.sent, []);
  net.go('online');
  assert.deepEqual(net.sent, [], 'coming back online does not speak before the next pet_cfg');
  net.deliver(CFG_ON);
  assert.deepEqual(types(net), ['pet_hello']);

  net.deliver(STATE);
  net.deliver({ t: 'pet_near', entries: [{ id: 3, sp: 'raven', lv: 1, name: 'Ink' }] });
  net.sent.length = 0;
  holders.length = 0;
  net.deliver({ t: 'pet_cfg', on: false, v: 1 });
  assert.equal(client.cfg.on, false);
  assert.equal(client.state, null);
  assert.equal(client.near.size, 0);
  assert.ok(holders.includes('off'));
  assert.equal(client.dismiss(), null);
  assert.deepEqual(net.sent, []);
});
