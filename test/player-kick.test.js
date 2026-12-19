const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
process.env.HOST_INVITE_EMAILS = 'host@example.com';
process.env.DATABASE_PATH = ':memory:';
delete process.env.SITE_ADMIN_EMAIL;
const { server, io, rooms, database, updateHostAccess } = require('../server');

function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('hosts can remove players, who are notified and cannot rejoin with old credentials', async (context) => {
  await new Promise((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}`;
  const code = updateHostAccess('host@example.com', true).code;
  const registered = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url },
    body: JSON.stringify({ email: 'host@example.com', password: 'a-sufficiently-long-password', invitationCode: code })
  });
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  await fetch(`${url}/api/host/profile`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: url, Cookie: cookie },
    body: JSON.stringify({ displayName: 'Host', venmoLink: '' })
  });

  const host = connect(url, { extraHeaders: { Cookie: cookie } });
  const guest = connect(url);
  const bidder = connect(url);
  context.after(() => {
    host.disconnect();
    guest.disconnect();
    bidder.disconnect();
    for (const room of rooms.values()) clearTimeout(room.timer);
    rooms.clear();
    io.close();
    database.close();
  });
  await Promise.all([host, guest, bidder].map((socket) => new Promise((resolve) => socket.on('connect', resolve))));

  const created = await emit(host, 'room:create', { auctionName: 'Kick Test' });
  const room = rooms.get(created.code);
  const joined = await emit(guest, 'room:join', { name: 'Guest', code: created.code });
  const bidderJoined = await emit(bidder, 'room:join', { name: 'Bidder', code: created.code });
  const kicked = new Promise((resolve) => guest.once('room:kicked', resolve));

  assert.match((await emit(guest, 'player:kick', { playerId: created.playerId })).error, /only the signed-in host/i);
  assert.match((await emit(host, 'player:kick', { playerId: created.playerId })).error, /leave the room/i);
  assert.match((await emit(host, 'player:kick', { playerId: 'missing' })).error, /no longer in the room/i);

  assert.equal((await emit(host, 'round:prepare', { name: 'Lamp', startingBid: 1, autoEnd: false })).ok, true);
  assert.equal((await new Promise((resolve) => host.emit('round:start', resolve))).ok, true);
  assert.equal((await emit(bidder, 'bid:place', { amount: 1 })).ok, true);
  const bidderKicked = new Promise((resolve) => bidder.once('room:kicked', resolve));
  assert.equal((await emit(host, 'player:kick', { playerId: bidderJoined.playerId })).ok, true);
  await bidderKicked;
  assert.equal(room.players.has(bidderJoined.playerId), false);
  assert.equal(room.phase, 'ready');
  assert.equal(room.leaderId, null);
  assert.equal(room.bid, 1);
  assert.equal(room.round, 0);
  assert.match((await new Promise((resolve) => host.emit('round:restart', resolve))).error, /no live auction/i);

  assert.equal((await new Promise((resolve) => host.emit('round:start', resolve))).ok, true);
  assert.equal((await emit(guest, 'bid:place', { amount: 2 })).ok, true);
  assert.equal((await new Promise((resolve) => host.emit('round:restart', resolve))).ok, true);
  assert.equal(room.phase, 'ready');
  assert.equal(room.leaderId, null);
  assert.equal(room.bid, 1);
  assert.equal(room.round, 0);
  assert.equal(room.players.has(joined.playerId), true);

  assert.equal((await new Promise((resolve) => host.emit('round:start', resolve))).ok, true);
  assert.equal((await emit(guest, 'bid:place', { amount: 2 })).ok, true);
  const winnerBefore = room.players.get(joined.playerId).wins;
  const historyBefore = room.history.length;
  const savedBefore = database.prepare('SELECT COUNT(*) AS n FROM host_lots WHERE room_id = ?').get(room.id).n;
  assert.equal((await new Promise((resolve) => host.emit('round:end', resolve))).ok, true);
  assert.equal(room.players.get(joined.playerId).wins, winnerBefore + 1);
  assert.equal((await new Promise((resolve) => host.emit('round:restart', resolve))).ok, true);
  assert.equal(room.phase, 'ready');
  assert.equal(room.history.length, historyBefore);
  assert.equal(room.players.get(joined.playerId).wins, winnerBefore);
  assert.equal(room.leaderId, null);
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM host_lots WHERE room_id = ?').get(room.id).n, savedBefore);

  assert.equal((await new Promise((resolve) => host.emit('round:start', resolve))).ok, true);
  assert.equal((await new Promise((resolve) => host.emit('round:end', resolve))).ok, true);

  assert.equal((await emit(host, 'player:kick', { playerId: joined.playerId })).ok, true);
  await kicked;
  assert.equal(room.players.has(joined.playerId), false);

  const staleRejoin = await emit(guest, 'room:join', { code: created.code, playerId: joined.playerId, rejoinToken: joined.rejoinToken });
  assert.equal(staleRejoin.ok, undefined);
  assert.equal(room.players.has(joined.playerId), false);
  const rejoinAsNew = await emit(guest, 'room:join', { name: 'Guest', code: created.code });
  assert.equal(rejoinAsNew.ok, true);
  assert.notEqual(rejoinAsNew.playerId, joined.playerId);
});
