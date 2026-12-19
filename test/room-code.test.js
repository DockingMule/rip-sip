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

test('hosts can change the room code, keeping current players and locking out old codes', async (context) => {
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
  const outsider = connect(url);
  context.after(() => {
    host.disconnect();
    guest.disconnect();
    outsider.disconnect();
    for (const room of rooms.values()) clearTimeout(room.timer);
    rooms.clear();
    io.close();
    database.close();
  });
  await Promise.all([host, guest, outsider].map((socket) => new Promise((resolve) => socket.on('connect', resolve))));

  const created = await emit(host, 'room:create', { auctionName: 'Code Test' });
  const oldCode = created.code;
  const room = rooms.get(oldCode);
  const guestJoined = await emit(guest, 'room:join', { name: 'Guest', code: oldCode });
  const guestUpdate = new Promise((resolve) => guest.once('room:update', resolve));

  assert.match((await new Promise((resolve) => guest.emit('room:regenerate-code', resolve))).error, /only the signed-in host/i);

  const response = await new Promise((resolve) => host.emit('room:regenerate-code', resolve));
  assert.equal(response.ok, true);
  const newCode = response.code;
  assert.notEqual(newCode, oldCode);
  assert.equal(room.code, newCode);
  assert.equal(rooms.has(oldCode), false);
  assert.equal(rooms.get(newCode), room);
  assert.equal((await guestUpdate).code, newCode);
  assert.equal(room.players.has(guestJoined.playerId), true);

  assert.match((await emit(outsider, 'room:join', { name: 'Late', code: oldCode })).error, /room not found/i);
  const returning = connect(url);
  context.after(() => returning.disconnect());
  await new Promise((resolve) => returning.on('connect', resolve));
  const reconnect = await emit(returning, 'room:join', { code: oldCode, playerId: guestJoined.playerId, rejoinToken: guestJoined.rejoinToken });
  assert.equal(reconnect.ok, true);
  assert.equal(reconnect.code, newCode);
  assert.equal((await emit(outsider, 'room:join', { name: 'Late', code: newCode })).ok, true);
});
