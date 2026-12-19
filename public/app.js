const socket = io();
const $ = (selector) => document.querySelector(selector);
const welcome = $('#welcome');
const game = $('#game');
const entryForm = $('#entry-form');
const authForm = $('#auth-form');
const hostCreateForm = $('#host-create-form');
const lotForm = $('#lot-form');
const savedKey = 'going-once-player';
let mode = new URLSearchParams(location.search).get('host') === '1' ? 'create' : 'join';
let authMode = 'login';
let authUser = null;
let identity = null;
let room = null;
let timerInterval;
let editingLot = false;
let lastResult = null;
let lastImageDefault = null;
const playerPictures = new Map();
let uploadVersion = 0;
let uploadingImage = false;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const stockImages = [
  { name: 'Camera', photo: 'photo-1516035069371-29a1b244cc32' },
  { name: 'Sports card', photo: 'photo-1607310073276-9f48dec47340' },
  { name: 'Watch', photo: 'photo-1523170335258-f5ed11844a49' },
  { name: 'Chair', photo: 'photo-1503602642458-232111445657' },
  { name: 'Guitar', photo: 'photo-1510915361894-db8b60106cb1' },
  { name: 'Artwork', photo: 'photo-1579783902614-a3fb3927b6a5' },
  { name: 'Sneakers', photo: 'photo-1542291026-7eec264c27ff' }
];
const stockOptions = [
  { name: 'No stock image', url: '', thumb: '' },
  ...stockImages.map(({ name, photo }) => ({
    name,
    url: `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=1200&q=85`,
    thumb: `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=300&q=75`
  }))
];

try { identity = JSON.parse(localStorage.getItem(savedKey)); } catch { localStorage.removeItem(savedKey); }

function icons() {
  if (window.lucide) window.lucide.createIcons();
}

function errorAt(selector, message = '') {
  $(selector).textContent = message;
}

function saveIdentity(data) {
  identity = { code: data.code, playerId: data.playerId, rejoinToken: data.rejoinToken };
  localStorage.setItem(savedKey, JSON.stringify(identity));
  render();
}

function resetRoom() {
  identity = null;
  room = null;
  playerPictures.clear();
  editingLot = false;
  lastResult = null;
  lastImageDefault = null;
  cancelImageUpload();
  lotForm.reset();
  syncAutoEndOptions();
  syncStockSelection();
  updateImagePreview();
  if ($('#result-dialog').open) $('#result-dialog').close();
  if ($('#leave-dialog').open) $('#leave-dialog').close();
  localStorage.removeItem(savedKey);
  clearInterval(timerInterval);
  welcome.hidden = false;
  game.hidden = true;
  $('#room-code').value = '';
}

function updateConnection(connected) {
  $('.connection').classList.toggle('offline', !connected);
  $('#connection-label').textContent = connected ? 'Online' : 'Reconnecting';
}

function updateEntryMode() {
  const hostMode = mode === 'create';
  entryForm.hidden = hostMode;
  $('#host-auth').hidden = !hostMode || !!authUser;
  $('#host-account-panel').hidden = !hostMode || !authUser;
  if (authUser) $('#host-account-label').textContent = `Signed in as ${authUser.email}`;
}

async function updateHostLink() {
  const link = $('#host-profile-link');
  const avatar = $('#host-profile-avatar');
  const user = authUser;
  link.hidden = !user;
  avatar.replaceChildren();
  if (!user) return;
  try {
    const response = await fetch('/api/host/profile');
    if (!response.ok) throw new Error('Could not load host profile.');
    const profile = await response.json();
    if (authUser !== user) return;
    const fallback = profile.displayName.trim().slice(0, 1).toUpperCase() || user.email.slice(0, 1).toUpperCase();
    if (!profile.hasAvatar) {
      avatar.textContent = fallback;
      return;
    }
    const image = document.createElement('img');
    image.alt = '';
    image.src = '/api/host/profile/avatar';
    image.onerror = () => { avatar.textContent = fallback; };
    avatar.append(image);
  } catch {
    if (authUser === user) avatar.textContent = user.email.slice(0, 1).toUpperCase();
  }
}

fetch('/api/auth/session')
  .then((response) => response.ok ? response.json() : Promise.reject(new Error('Could not check the sign-in status.')))
  .then(({ user }) => {
    authUser = user;
    updateEntryMode();
    updateHostLink();
  })
  .catch(() => {
    authUser = null;
    updateEntryMode();
    updateHostLink();
  });

socket.on('connect', () => {
  updateConnection(true);
  if (identity) {
    socket.emit('room:join', identity, (response) => {
      if (response.error) {
        resetRoom();
        errorAt('#entry-error', response.error);
      } else saveIdentity(response);
    });
  }
});
socket.on('disconnect', () => updateConnection(false));
socket.on('room:closed', () => {
  resetRoom();
  errorAt('#entry-error', 'The host closed the room because no invited host was available to take over.');
});
socket.on('room:kicked', () => {
  resetRoom();
  errorAt('#entry-error', 'The host removed you from the room.');
});
socket.on('room:update', (data) => {
  const previous = room;
  if (identity && identity.code !== data.code && data.players.some((player) => player.id === identity.playerId)) {
    saveIdentity({ code: data.code, playerId: identity.playerId, rejoinToken: identity.rejoinToken });
  }
  room = data;
  render();
  announceChanges(previous, data);
});

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
  mode = tab.dataset.mode;
  document.querySelectorAll('.tab').forEach((item) => {
    item.classList.toggle('active', item === tab);
    item.setAttribute('aria-selected', String(item === tab));
  });
  updateEntryMode();
  errorAt('#entry-error');
  errorAt('#auth-error');
  errorAt('#host-entry-error');
}));
if (mode === 'create') document.querySelector('.tab[data-mode="create"]').click();

entryForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!socket.connected) return errorAt('#entry-error', 'Connecting to the server. Please try again.');
  errorAt('#entry-error');
  const button = entryForm.querySelector('button[type="submit"]');
  button.disabled = true;
  const payload = { name: $('#player-name').value.trim(), code: $('#room-code').value.trim() };
  socket.timeout(5000).emit('room:join', payload, (error, response) => {
    button.disabled = false;
    if (error) return errorAt('#entry-error', 'Could not reach the server. Please try again.');
    if (response.error) return errorAt('#entry-error', response.error);
    saveIdentity(response);
  });
});

function setAuthMode(nextMode) {
  authMode = nextMode;
  const registering = authMode === 'register';
  const resetting = authMode === 'reset';
  const newPassword = registering || resetting;
  $('#auth-login-mode').classList.toggle('active', authMode === 'login');
  $('#auth-register-mode').classList.toggle('active', registering);
  $('#auth-password').autocomplete = newPassword ? 'new-password' : 'current-password';
  $('#auth-password').minLength = newPassword ? 12 : 0;
  $('#auth-invite-wrap').hidden = !registering;
  $('#auth-invite-code').required = registering;
  if (!registering) $('#auth-invite-code').value = '';
  $('#auth-reset-wrap').hidden = !resetting;
  $('#auth-reset-code').required = resetting;
  if (!resetting) $('#auth-reset-code').value = '';
  $('#auth-forgot').hidden = resetting;
  $('#auth-submit').firstChild.textContent = { login: 'Sign in ', register: 'Create invited account ', reset: 'Reset password ' }[authMode];
  errorAt('#auth-error');
}

$('#auth-login-mode').addEventListener('click', () => setAuthMode('login'));
$('#auth-register-mode').addEventListener('click', () => setAuthMode('register'));
$('#auth-forgot').addEventListener('click', () => setAuthMode('reset'));

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#auth-submit');
  button.disabled = true;
  errorAt('#auth-error');
  const email = $('#auth-email').value.trim();
  try {
    if (authMode === 'reset') {
      const response = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: $('#auth-password').value, resetCode: $('#auth-reset-code').value.trim() })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return errorAt('#auth-error', result.error || 'Could not reset your password. Please try again.');
      setAuthMode('login');
      authForm.reset();
      $('#auth-email').value = email;
      errorAt('#auth-error', 'Password reset. Sign in with your new password.');
      return;
    }
    const response = await fetch(`/api/auth/${authMode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: $('#auth-password').value,
        ...(authMode === 'register' ? { invitationCode: $('#auth-invite-code').value.trim() } : {})
      })
    });
    const result = await response.json();
    if (!response.ok) return errorAt('#auth-error', result.error || 'Could not sign in. Please try again.');
    authUser = result.user;
    authForm.reset();
    updateEntryMode();
    updateHostLink();
    socket.disconnect();
    socket.connect();
  } catch {
    errorAt('#auth-error', 'Could not reach the server. Please try again.');
  } finally {
    button.disabled = false;
  }
});

$('#auth-logout').addEventListener('click', async () => {
  errorAt('#auth-error');
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) return errorAt('#auth-error', 'Could not sign out. Please try again.');
    authUser = null;
    updateEntryMode();
    updateHostLink();
    socket.disconnect();
    socket.connect();
  } catch {
    errorAt('#auth-error', 'Could not reach the server. Please try again.');
  }
});

hostCreateForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!socket.connected) return errorAt('#host-entry-error', 'Connecting to the server. Please try again.');
  errorAt('#host-entry-error');
  const button = hostCreateForm.querySelector('button[type="submit"]');
  button.disabled = true;
  socket.timeout(5000).emit('room:create', { auctionName: $('#auction-name').value.trim() }, (error, response) => {
    button.disabled = false;
    if (error) return errorAt('#host-entry-error', 'Could not reach the server. Please try again.');
    if (response.error) return errorAt('#host-entry-error', response.error);
    saveIdentity(response);
  });
});

lotForm.addEventListener('submit', (event) => {
  event.preventDefault();
  errorAt('#host-error');
  if (!socket.connected) return errorAt('#host-error', 'Not connected to the server. Please try again.');
  const button = $('#prepare-button');
  button.disabled = true;
  socket.timeout(5000).emit('round:prepare', { name: $('#item-name').value, description: $('#item-description').value, image: $('#item-image').value, startingBid: $('#starting-bid').value, increment: $('#bid-step').value, autoEnd: $('#auto-end').checked, startSeconds: Number($('#start-seconds').value), addSeconds: Number($('#add-seconds').value) }, (error, response) => {
    button.disabled = false;
    if (error) return errorAt('#host-error', 'The server did not respond. Refresh the page and try again.');
    if (response.error) return errorAt('#host-error', response.error);
    editingLot = false;
    render();
  });
});

$('#start-auction-button').addEventListener('click', () => {
  errorAt('#start-error');
  socket.emit('round:start', (response) => {
    if (response.error) return errorAt('#start-error', response.error);
    editingLot = false;
    cancelImageUpload();
  });
});

$('#edit-lot-button').addEventListener('click', () => {
  editingLot = true;
  $('#item-name').value = room.lot.name;
  $('#item-description').value = room.lot.description;
  fillLotSettings(room.lot);
  render();
});

function fillLotSettings(lot) {
  $('#item-image').value = lot.image;
  $('#starting-bid').value = lot.startingBid;
  $('#bid-step').value = lot.increment;
  $('#auto-end').checked = lot.autoEnd;
  $('#start-seconds').value = lot.startSeconds;
  $('#add-seconds').value = lot.addSeconds;
  $('#item-upload').value = '';
  syncAutoEndOptions();
  syncStockSelection();
  updateImagePreview();
}

$('#auto-end').addEventListener('change', syncAutoEndOptions);

function syncAutoEndOptions() {
  $('#auto-end-times').hidden = !$('#auto-end').checked;
}

$('#end-button').addEventListener('click', () => {
  errorAt('#end-error');
  socket.emit('round:end', (response) => {
    if (response.error) errorAt('#end-error', response.error);
  });
});

$('#restart-button').addEventListener('click', () => {
  errorAt('#restart-error');
  const message = room.phase === 'result'
    ? 'Reopen this lot? The sale is cancelled, the winner is removed from this lot, and the item goes back to ready.'
    : 'Restart this auction? All bids will be cleared and the item will go back to ready. Players stay in the room.';
  if (!window.confirm(message)) return;
  socket.emit('round:restart', (response) => {
    if (response.error) errorAt('#restart-error', response.error);
  });
});

$('#regenerate-code').addEventListener('click', () => {
  errorAt('#code-error');
  if (!window.confirm('Change the room code? Everyone already in the room stays. The old code stops working, so anyone you want to keep out cannot rejoin with it.')) return;
  socket.emit('room:regenerate-code', (response) => {
    if (response.error) errorAt('#code-error', response.error);
  });
});

$('#bid-button').addEventListener('click', () => {
  errorAt('#bid-error');
  socket.emit('bid:place', { amount: $('#bid-input').value }, (response) => {
    if (response.error) errorAt('#bid-error', response.error);
  });
});

$('#copy-code').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(room.code);
    $('#copy-feedback').textContent = 'Code copied!';
  } catch {
    $('#copy-feedback').textContent = 'Share the code shown above';
  }
});

function confirmLeave() {
  errorAt('#leave-error');
  const isHost = room?.hostId === identity?.playerId;
  $('#leave-detail').textContent = isHost && room.players.length > 1
    ? 'An invited host can take over; otherwise, leaving will close the room.'
    : isHost ? 'The lobby will close when you leave.' : 'You will leave this lobby.';
  if (!$('#leave-dialog').open) $('#leave-dialog').showModal();
}

$('.brand').addEventListener('click', (event) => {
  if (!identity) return;
  event.preventDefault();
  confirmLeave();
});

$('#leave-button').addEventListener('click', confirmLeave);
$('#cancel-leave').addEventListener('click', () => $('#leave-dialog').close());
$('#confirm-leave').addEventListener('click', () => {
  errorAt('#leave-error');
  if (!socket.connected) return errorAt('#leave-error', 'Not connected. Please reconnect before leaving.');
  const button = $('#confirm-leave');
  button.disabled = true;
  socket.timeout(5000).emit('room:leave', (error, response) => {
    button.disabled = false;
    if (error) return errorAt('#leave-error', 'Could not leave the lobby. Please try again.');
    if (response.error) return errorAt('#leave-error', response.error);
    resetRoom();
  });
});

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function syncStockSelection() {
  const url = $('#item-image').value.trim();
  const index = Math.max(0, stockOptions.findIndex((option) => option.url === url));
  const option = stockOptions[index];
  $('#stock-current').style.backgroundImage = option.url ? `url("${option.thumb}")` : '';
  $('#stock-current').classList.toggle('none', !option.url);
  $('#stock-current-name').textContent = option.url ? option.name : 'Choose a stock image';
  $('#stock-list').querySelectorAll('li').forEach((item, i) => item.setAttribute('aria-selected', String(i === index)));
}

function updateImagePreview() {
  const preview = $('#image-preview');
  const url = $('#item-image').value.trim();
  preview.hidden = true;
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/api/images/')) {
    preview.removeAttribute('src');
    return;
  }
  preview.onload = () => { preview.hidden = false; };
  preview.onerror = () => { preview.hidden = true; };
  if (preview.getAttribute('src') === url && preview.complete && preview.naturalWidth) preview.hidden = false;
  else preview.src = url;
}

function cancelImageUpload() {
  uploadVersion += 1;
  if (uploadingImage) $('#prepare-button').disabled = false;
  uploadingImage = false;
  $('#upload-status').textContent = '';
}

const stockButton = $('#stock-button');
const stockList = $('#stock-list');
let stockActive = 0;

function setStockActive(index) {
  stockActive = index;
  [...stockList.children].forEach((item, i) => item.classList.toggle('active', i === index));
  stockButton.setAttribute('aria-activedescendant', stockList.children[index].id);
  stockList.children[index].scrollIntoView({ block: 'nearest' });
}

function openStock() {
  stockList.hidden = false;
  stockButton.setAttribute('aria-expanded', 'true');
  setStockActive(Math.max(0, stockOptions.findIndex((option) => option.url === $('#item-image').value.trim())));
}

function closeStock() {
  stockList.hidden = true;
  stockButton.setAttribute('aria-expanded', 'false');
  stockButton.removeAttribute('aria-activedescendant');
}

function chooseStock(index) {
  cancelImageUpload();
  $('#item-upload').value = '';
  $('#item-image').value = stockOptions[index].url;
  syncStockSelection();
  updateImagePreview();
  closeStock();
  stockButton.focus();
}

stockOptions.forEach((option, index) => {
  const item = element('li');
  item.id = `stock-option-${index}`;
  item.setAttribute('role', 'option');
  const thumb = element('span', option.url ? 'stock-thumb' : 'stock-thumb none');
  if (option.url) thumb.style.backgroundImage = `url("${option.thumb}")`;
  item.append(thumb, element('span', '', option.name));
  item.addEventListener('mousedown', (event) => event.preventDefault());
  item.addEventListener('mouseenter', () => setStockActive(index));
  item.addEventListener('click', () => chooseStock(index));
  stockList.append(item);
});

stockButton.addEventListener('click', () => (stockList.hidden ? openStock() : closeStock()));
stockButton.addEventListener('keydown', (event) => {
  const open = !stockList.hidden;
  const last = stockList.children.length - 1;
  if (event.key === 'Tab') closeStock();
  else if (event.key === 'Escape' && open) { event.preventDefault(); closeStock(); }
  else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (open) chooseStock(stockActive); else openStock(); }
  else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    if (!open) openStock();
    else setStockActive(event.key === 'ArrowDown' ? Math.min(last, stockActive + 1) : event.key === 'ArrowUp' ? Math.max(0, stockActive - 1) : event.key === 'Home' ? 0 : last);
  }
});
// Space activates buttons on keyup in some browsers, which would reopen the list we just closed.
stockButton.addEventListener('keyup', (event) => { if (event.key === ' ') event.preventDefault(); });
document.addEventListener('click', (event) => { if (!event.target.closest('.stock-dropdown')) closeStock(); });
$('#item-image').addEventListener('input', () => {
  cancelImageUpload();
  $('#item-upload').value = '';
  syncStockSelection();
});
$('#item-image').addEventListener('change', updateImagePreview);

$('#item-upload').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  cancelImageUpload();
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return errorAt('#upload-status', 'Choose an image no larger than 5 MB.');
  if (!socket.connected) return errorAt('#upload-status', 'Not connected. Please reconnect before uploading.');
  const version = uploadVersion;
  uploadingImage = true;
  $('#prepare-button').disabled = true;
  $('#upload-status').textContent = 'Uploading image...';
  try {
    const data = await file.arrayBuffer();
    if (version !== uploadVersion) return;
    socket.timeout(15000).emit('image:upload', { data }, (error, response) => {
      if (version !== uploadVersion) return;
      uploadingImage = false;
      $('#prepare-button').disabled = false;
      if (error) return errorAt('#upload-status', 'Upload failed. Please try again.');
      if (response.error) return errorAt('#upload-status', response.error);
      $('#item-image').value = response.url;
      $('#upload-status').textContent = `Uploaded: ${file.name}`;
      syncStockSelection();
      updateImagePreview();
    });
  } catch {
    if (version !== uploadVersion) return;
    uploadingImage = false;
    $('#prepare-button').disabled = false;
    errorAt('#upload-status', 'Could not read the image. Please try again.');
  }
});

function renderPlayers() {
  const list = $('#players-list');
  list.replaceChildren();
  const playerIds = new Set(room.players.map((player) => player.id));
  for (const id of playerPictures.keys()) {
    if (!playerIds.has(id)) playerPictures.delete(id);
  }
  $('#player-count').textContent = room.players.length;
  room.players.forEach((player) => {
    const row = element('div', 'player-row');
    const avatar = element('div', 'player-avatar', player.name.slice(0, 1).toUpperCase());
    if (player.avatarUrl) {
      let picture = playerPictures.get(player.id);
      if (!picture || picture.url !== player.avatarUrl) {
        const image = element('img');
        image.alt = '';
        picture = { url: player.avatarUrl, image, failed: false };
        image.onerror = () => {
          picture.failed = true;
          image.remove();
        };
        image.src = player.avatarUrl;
        playerPictures.set(player.id, picture);
      }
      if (!picture.failed) avatar.append(picture.image);
    } else {
      playerPictures.delete(player.id);
    }
    const info = element('div', 'player-info');
    info.append(element('div', 'player-name', player.name + (player.id === identity.playerId ? ' (you)' : '')));
    const roles = [];
    if (player.id === room.hostId) roles.push('Host');
    if (!player.connected) roles.push('Away');
    roles.push(`${player.wins} ${player.wins === 1 ? 'win' : 'wins'}`);
    info.append(element('div', 'player-role', roles.join(' · ')));
    const status = element('span', `player-status${player.connected ? '' : ' away'}`);
    status.title = player.connected ? 'Online' : 'Away';
    row.append(avatar, info, status);
    if (room.hostId === identity.playerId && player.id !== room.hostId) {
      const kick = element('button', 'player-kick', 'Kick');
      kick.type = 'button';
      kick.setAttribute('aria-label', `Kick ${player.name} from the room`);
      kick.addEventListener('click', () => kickPlayer(player));
      row.append(kick);
    }
    list.append(row);
  });
}

function kickPlayer(player) {
  const restartNote = room.phase === 'live' ? ' The auction will restart and all bids will be cleared.' : '';
  if (!window.confirm(`Kick ${player.name} from the room? They can rejoin with the room code.${restartNote}`)) return;
  socket.timeout(5000).emit('player:kick', { playerId: player.id }, (error, response) => {
    if (error) return window.alert('Could not remove that player. Please try again.');
    if (response.error) window.alert(response.error);
  });
}

function csvCell(value) {
  let text = String(value ?? '');
  // Stop spreadsheets from running user-entered text as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

$('#download-csv').addEventListener('click', () => {
  const rows = [['Item', 'Description', 'Starting bid', 'Bid increment', 'Winner', 'Winning bid']];
  [...room.history].reverse().forEach(({ lot, amount, winner }) => {
    rows.push([lot.name, lot.description, lot.startingBid.toFixed(2), lot.increment.toFixed(2), winner ?? 'No bids', winner ? amount.toFixed(2) : '']);
  });
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = `going-once-${room.code}-lots.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

function renderHistory() {
  const list = $('#history-list');
  list.replaceChildren();
  if (!room.history.length) {
    list.append(element('p', 'empty-history', 'The good stuff is still to come.'));
    return;
  }
  room.history.slice(0, 10).forEach((entry) => {
    const item = element('div', 'history-item');
    const details = element('div');
    details.append(element('strong', '', entry.lot.name), element('small', '', entry.winner ? `Won by ${entry.winner}` : 'No bids'));
    item.append(details, element('span', 'history-amount', entry.winner ? money.format(entry.amount) : '—'));
    list.append(item);
  });
  if (room.history.length > 10) list.append(element('p', 'empty-history', `Showing the latest 10 of ${room.history.length} lots.`));
}

function updateTimer() {
  const msLeft = Math.max(0, room.endsAt - Date.now());
  const resetMs = room.lot.addSeconds * 1000;
  $('#timer span').textContent = `00:${String(Math.ceil(msLeft / 1000)).padStart(2, '0')}`;
  $('#timer').classList.toggle('critical', msLeft < resetMs);
  $('#timer').classList.toggle('warning', msLeft >= resetMs && msLeft < 10000);
  $('#auction-view').classList.toggle('critical', msLeft < resetMs);
}

function retrigger(node, className) {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

function announceChanges(previous, current) {
  if (!previous || previous.code !== current.code || previous.round !== current.round || previous.phase !== 'live' || current.phase !== 'live') return;
  if (previous.bid === current.bid && previous.leaderId === current.leaderId) return;
  const mine = current.leaderId === identity.playerId;
  const outbid = previous.leaderId === identity.playerId && !mine;
  const banner = $('#bid-banner');
  banner.textContent = mine ? `You bid ${money.format(current.bid)}` : outbid ? `${current.leaderName} outbid you at ${money.format(current.bid)}` : `${current.leaderName} bid ${money.format(current.bid)}`;
  banner.classList.toggle('mine', mine);
  banner.classList.toggle('outbid', outbid);
  retrigger(banner, 'show');
  retrigger($('#bid-amount'), 'bump');
  retrigger($('.bid-area'), 'flash');
  const addedMs = (current.endsAt ?? 0) - (previous.endsAt ?? 0);
  if (addedMs >= 100) {
    $('#time-added').textContent = `+${addedMs >= 1000 ? Math.round(addedMs / 1000) : (addedMs / 1000).toFixed(1)}s`;
    retrigger($('#time-added'), 'show');
    retrigger($('#timer'), 'boost');
  }
}

let confetti = null;

function stopConfetti() {
  if (confetti) cancelAnimationFrame(confetti.frame);
  confetti = null;
  const canvas = $('#confetti');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

function startConfetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  stopConfetti();
  const canvas = $('#confetti');
  const ctx = canvas.getContext('2d');
  const ratio = window.devicePixelRatio || 1;
  const width = innerWidth;
  const height = innerHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);
  const colors = ['#c9ef74', '#eb7951', '#f2c94c', '#8eaf43', '#27342c', '#ffffff'];
  let pieces = [];
  const piece = (x, y, vx, vy) => ({ x, y, vx, vy, w: 6 + Math.random() * 6, h: 5 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, color: colors[Math.floor(Math.random() * colors.length)] });
  const burst = (x, angle) => {
    for (let i = 0; i < 70; i += 1) {
      const direction = angle + (Math.random() - 0.5) * 0.9;
      const speed = 9 + Math.random() * 10;
      pieces.push(piece(x, height, Math.cos(direction) * speed, Math.sin(direction) * speed));
    }
  };
  burst(0, -Math.PI / 3);
  burst(width, (-2 * Math.PI) / 3);
  const start = performance.now();
  let last = start;
  let secondBurst = false;
  const frame = (now) => {
    const step = Math.min(32, now - last) / 16.7;
    last = now;
    const elapsed = now - start;
    if (!secondBurst && elapsed > 900) {
      secondBurst = true;
      burst(0, -Math.PI / 3);
      burst(width, (-2 * Math.PI) / 3);
    }
    if (elapsed < 2600) for (let i = 0; i < 2; i += 1) pieces.push(piece(Math.random() * width, -10, (Math.random() - 0.5) * 2, 2 + Math.random() * 3));
    ctx.clearRect(0, 0, width, height);
    pieces = pieces.filter((p) => p.y < height + 20);
    pieces.forEach((p) => {
      p.vy += 0.35 * step;
      p.vx *= 0.992;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.rot += p.vr * step;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.cos(p.rot * 2));
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    if (pieces.length || elapsed < 2600) confetti.frame = requestAnimationFrame(frame);
    else stopConfetti();
  };
  confetti = { frame: requestAnimationFrame(frame) };
}

// The close event fires asynchronously, so skip it if the dialog was reopened meanwhile.
$('#result-dialog').addEventListener('close', () => {
  if (!$('#result-dialog').open) stopConfetti();
});

function showResult() {
  const dialog = $('#result-dialog');
  if (room.phase !== 'result') {
    lastResult = null;
    if (dialog.open) dialog.close();
    return;
  }
  const key = `${room.code}:${room.round}`;
  if (lastResult === key) return;
  const result = room.history[0];
  if (!result) return;
  if (dialog.open) dialog.close();
  const venmo = $('#result-venmo');
  venmo.hidden = !result.winner || room.leaderId !== identity.playerId || !room.venmoLink;
  if (venmo.hidden) venmo.removeAttribute('href');
  else venmo.href = room.venmoLink;
  if (!result.winner) {
    dialog.dataset.outcome = 'none';
    $('#result-title').textContent = 'No bids this time';
    $('#result-detail').textContent = `${result.lot.name} ended without a winner.`;
  } else if (room.leaderId === identity.playerId) {
    dialog.dataset.outcome = 'win';
    $('#result-title').textContent = 'You won!';
    $('#result-detail').textContent = `You won ${result.lot.name} for ${money.format(result.amount)}.`;
  } else {
    dialog.dataset.outcome = 'lose';
    $('#result-title').textContent = "You didn't win";
    $('#result-detail').textContent = `${result.winner} won ${result.lot.name} for ${money.format(result.amount)}.`;
  }
  lastResult = key;
  dialog.showModal();
  if (dialog.dataset.outcome === 'win') startConfetti();
}

function render() {
  if (!room || !identity || room.code !== identity.code) return;
  const me = room.players.find((player) => player.id === identity.playerId);
  if (!me) return;
  const host = me.id === room.hostId;
  const resultKey = `${room.code}:${room.round}`;
  if (host && room.phase === 'result' && lastImageDefault !== resultKey) {
    fillLotSettings(room.lot);
    $('#item-name').value = '';
    $('#item-description').value = '';
    lastImageDefault = resultKey;
  }
  welcome.hidden = true;
  game.hidden = false;
  $('#display-code').textContent = room.code;
  $('#regenerate-code').hidden = !host;
  $('#display-auction-name').textContent = room.auctionName;
  $('#host-panel').hidden = !host || room.phase === 'live' || (room.phase === 'ready' && !editingLot);
  $('#ready-host-actions').hidden = !host || room.phase !== 'ready' || editingLot;
  $('#ready-note').hidden = room.phase !== 'ready' || host;
  $('#live-host-actions').hidden = !host || (room.phase !== 'live' && room.phase !== 'result');
  $('#end-button').hidden = room.phase !== 'live';
  $('#restart-label').textContent = room.phase === 'result' ? 'Restart this lot' : 'Restart auction';
  $('#host-heading').textContent = room.phase === 'ready' ? 'Edit the item' : room.phase === 'result' ? 'Ready for another?' : 'Put something up for bid';
  $('#lobby-message').textContent = host ? 'Get your friends in the room, then put the first item up for bid.' : 'Your host is getting the first item ready. Grab your friends and settle in.';
  $('#lobby-view').hidden = room.phase !== 'lobby';
  $('#auction-view').hidden = room.phase === 'lobby';
  const phaseLabel = $('#phase-label');
  phaseLabel.classList.toggle('live', room.phase === 'live');
  phaseLabel.lastChild.textContent = room.phase === 'live' ? ' LIVE AUCTION' : room.phase === 'result' ? ' AUCTION CLOSED' : ' WAITING ROOM';
  renderPlayers();
  renderHistory();
  $('#download-csv').hidden = !host || !room.history.length;
  clearInterval(timerInterval);
  if (room.phase !== 'lobby') {
    $('#lot-number').textContent = `LOT ${String(room.round + (room.phase === 'ready' ? 1 : 0)).padStart(2, '0')}`;
    $('#lot-name').textContent = room.lot.name;
    $('#lot-description').textContent = room.lot.description;
    const image = $('#lot-image');
    const placeholder = $('#image-placeholder');
    image.hidden = !room.lot.image;
    placeholder.hidden = !!room.lot.image;
    image.onerror = () => { image.hidden = true; placeholder.hidden = false; };
    if (room.lot.image && image.getAttribute('src') !== room.lot.image) image.src = room.lot.image;
    $('#timer').hidden = room.phase !== 'live' || room.endsAt === null;
    $('#timer').classList.remove('warning', 'critical');
    $('#auction-view').classList.remove('critical');
    if (room.phase === 'live' && room.endsAt !== null) { updateTimer(); timerInterval = setInterval(updateTimer, 250); }
    const leader = room.players.find((player) => player.id === room.leaderId);
    const leaderName = room.leaderName || leader?.name;
    $('#bid-label').textContent = room.leaderId ? 'CURRENT BID' : 'STARTING BID';
    $('#bid-amount').textContent = money.format(room.bid);
    $('#bid-leader').textContent = room.phase === 'ready' ? 'Bidding has not started yet.' : leaderName ? `${leaderName} ${room.leaderId === me.id ? '(you) ' : !leader ? '(left the room) ' : ''}is in the lead.` : 'Be the first to make a move.';
    $('#bid-increment').textContent = `Bid increment: ${money.format(room.lot.increment)}`;
    $('#bid-controls').hidden = room.phase !== 'live';
    const minimum = (Math.round(room.bid * 100) + (room.leaderId ? Math.round(room.lot.increment * 100) : 0)) / 100;
    const bidInput = $('#bid-input');
    bidInput.min = minimum;
    bidInput.step = room.lot.increment;
    if (document.activeElement !== bidInput || Number(bidInput.value) < minimum) bidInput.value = minimum;
    $('#bid-button').disabled = room.leaderId === me.id;
    $('#bid-button').title = room.leaderId === me.id ? 'You are already in the lead' : 'Place bid';
    $('#result-message').hidden = room.phase !== 'result';
    if (room.phase === 'result') $('#result-message').textContent = room.history[0]?.winner ? `Sold to ${room.history[0].winner} for ${money.format(room.history[0].amount)}!` : 'No bids this time. On to the next find.';
    errorAt('#bid-error');
  }
  icons();
  showResult();
}

icons();