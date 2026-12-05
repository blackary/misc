const app = document.querySelector('#app');
const status = document.querySelector('#status');
const params = new URLSearchParams(location.search);
const mode = params.get('mode');
const byId = (id) => document.getElementById(id);
const useTemplate = (id) => app.replaceChildren(byId(id).content.cloneNode(true));

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showMenu(message = '') {
  app.innerHTML = `
    <h1>Christmas Family Feud</h1>
    <p>Start the game on your phone, then connect a separate TV board.</p>
    <p><a class="primary" href="?mode=host">Host game</a></p>
    <form>
      <label for="room">TV board · enter the code shown on the host phone</label>
      <div class="actions"><input id="room" name="room" required maxlength="8" pattern="[A-Fa-f0-9]{8}" autocapitalize="characters" autocomplete="off"><button name="mode" value="board">Open TV board</button></div>
    </form>
  `;
  status.textContent = message;
}

async function connectPeer(id, onStatus) {
  try {
    if (!window.Peer) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    const peer = id ? new window.Peer(id) : new window.Peer();
    peer.on('error', () => onStatus());
    peer.on('disconnected', () => {
      onStatus();
      if (!peer.destroyed) peer.reconnect();
    });
    addEventListener('pagehide', (event) => {
      if (!event.persisted) peer.destroy();
    });
    return peer;
  } catch {
    onStatus();
    return null;
  }
}

function answerTile(index, label, points, tag = 'div') {
  const tile = element(tag, '', 'answer');
  tile.append(element('span', index + 1, 'rank'), element('span', label), element('strong', points));
  return tile;
}

async function hostGame() {
  const response = await fetch('questions.json');
  if (!response.ok) throw new Error('Questions unavailable');
  const rounds = await response.json();
  const storageKey = 'christmas-feud-host-v1';
  const blankRound = () => ({ found: [], strikes: 0, review: false, winner: null, multiplier: 1 });
  const defaultState = {
    code: Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase(),
    index: 0,
    names: ['Team 1', 'Team 2'],
    play: rounds.map(blankRound),
  };
  let game = JSON.parse(sessionStorage.getItem(storageKey)) ?? defaultState;
  const history = [];
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('feud-' + game.code) : null;
  const viewers = new Set();
  let localBoard = false;
  function boardStatus() {
    status.textContent = (localBoard || viewers.size) ? 'TV board connected' : 'Waiting for TV board';
  }
  const boardLink = new URL(`?mode=board&room=${game.code}`, location.href);
  useTemplate('host');
  byId('code').textContent = game.code;
  byId('open').href = boardLink;
  byId('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(boardLink.href);
      byId('copy').textContent = 'Copied!';
    } catch {
      window.prompt('Copy this TV board link', boardLink.href);
    }
  };
  rounds.forEach((round, index) => {
    byId('round').add(new Option(`${index + 1}. ${round.question}`, index));
  });

  function snapshot() {
    const { index, play, names } = game;
    const { question, answers } = rounds[index];
    const { found, strikes, review, multiplier, winner } = play[index];
    const points = (number) => play[number].found.reduce((sum, rank) => sum + rounds[number].answers[rank][1], 0) * play[number].multiplier;
    const scores = [0, 0];
    play.forEach((entry, number) => {
      if (entry.winner !== null) scores[entry.winner] += points(number);
    });
    return {
      index, total: rounds.length, question, names, scores, strikes, multiplier, winner,
      bank: points(index),
      slots: answers.map((answer, rank) => found.includes(rank) ? { answer, guessed: true } : { answer: review ? answer : null, guessed: false }),
    };
  }

  function update(change) {
    history.push(JSON.stringify(game));
    change(game, game.play[game.index]);
    render();
  }

  function publish() {
    const view = snapshot();
    channel?.postMessage(view);
    viewers.forEach((connection) => {
      if (connection.open) connection.send(view);
    });
  }

  function render() {
    sessionStorage.setItem(storageKey, JSON.stringify(game));
    const view = snapshot();
    const round = rounds[game.index];
    const current = game.play[game.index];
    const locked = current.winner !== null;
    byId('round').value = game.index;
    byId('multiplier').value = current.multiplier;
    byId('multiplier').disabled = locked;
    byId('question').textContent = round.question;
    byId('source').textContent = round.source;
    byId('answers').replaceChildren(...round.answers.map(([label, points], rank) => {
      const tile = answerTile(rank, label, points, 'button');
      tile.setAttribute('aria-pressed', current.found.includes(rank));
      tile.disabled = locked || current.review;
      tile.onclick = () => {
        update((_, entry) => {
          entry.found = entry.found.includes(rank) ? entry.found.filter((value) => value !== rank) : [...entry.found, rank];
        });
        byId('answers').children[rank].focus();
      };
      return tile;
    }));
    byId('bank').textContent = `${view.bank} in the bank · ${current.strikes} of 3 strikes`;
    byId('strike').disabled = current.strikes >= 3 || locked;
    byId('clear').disabled = current.strikes === 0 || locked;
    byId('uncover').disabled = current.review;
    byId('undo').disabled = history.length === 0;
    byId('teams').replaceChildren(...game.names.map((name, team) => {
      const panel = element('div', '', 'team');
      const input = element('input', '');
      input.value = name;
      input.maxLength = 24;
      input.setAttribute('aria-label', 'Name for team ' + (team + 1));
      input.onchange = () => {
        game.names[team] = input.value.trim() || 'Team ' + (team + 1);
        input.value = game.names[team];
        sessionStorage.setItem(storageKey, JSON.stringify(game));
        publish();
      };
      const award = element('button', current.winner === team ? 'Awarded ✓' : 'Award bank');
      award.disabled = locked || view.bank === 0;
      award.onclick = () => update((_, entry) => { entry.winner = team; });
      panel.append(input, element('strong', view.scores[team]), award);
      return panel;
    }));
    publish();
  }

  byId('round').onchange = (event) => update((state) => { state.index = Number(event.target.value); });
  byId('multiplier').onchange = (event) => update((_, entry) => { entry.multiplier = Number(event.target.value); });
  byId('strike').onclick = () => update((_, entry) => { entry.strikes += 1; });
  byId('clear').onclick = () => update((_, entry) => { entry.strikes = 0; });
  byId('uncover').onclick = () => update((_, entry) => { entry.review = true; });
  byId('undo').onclick = () => {
    const names = game.names;
    game = JSON.parse(history.pop());
    game.names = names;
    render();
  };
  channel?.addEventListener('message', (event) => {
    if (event.data === 'sync') publish();
    if (event.data === 'local-board-ready') {
      localBoard = true;
      boardStatus();
    }
  });
  boardStatus();
  render();
  const peer = await connectPeer('blackary-feud-' + game.code, () => {
    if (!localBoard && !viewers.size) status.textContent = 'Remote board unavailable · same-browser board still works';
  });
  peer?.on('open', boardStatus);
  peer?.on('connection', (connection) => {
    connection.on('open', () => {
      viewers.add(connection);
      boardStatus();
      connection.send(snapshot());
    });
    const remove = () => {
      viewers.delete(connection);
      boardStatus();
    };
    connection.on('close', remove);
    connection.on('error', remove);
  });
}

async function tvBoard(code) {
  document.body.classList.add('display');
  app.replaceChildren(element('h1', 'Waiting for the host…'), element('p', `Game code ${code}`));
  status.textContent = 'Connecting';
  let started = false;
  function render(view) {
    if (!view || !Array.isArray(view.slots)) return;
    if (!started) useTemplate('board');
    started = true;
    status.textContent = 'TV board';
    byId('round-label').textContent = `Round ${view.index + 1} of ${view.total} · ${view.multiplier}×`;
    byId('bank').textContent = view.winner === null ? `Bank ${view.bank}` : `${view.names[view.winner]} wins ${view.bank}`;
    byId('question').textContent = view.question;
    byId('answers').style.setProperty('--rows', Math.ceil(view.slots.length / 2));
    byId('answers').replaceChildren(...view.slots.map(({ answer, guessed }, rank) => {
      const tile = answerTile(rank, answer?.[0] ?? '• • •', answer?.[1] ?? '');
      if (answer) tile.classList.add(guessed ? 'revealed' : 'review');
      return tile;
    }));
    byId('strikes').textContent = '✕'.repeat(view.strikes);
    byId('strikes').setAttribute('aria-label', `${view.strikes} strikes`);
    byId('teams').replaceChildren(...view.names.map((name, team) => {
      const panel = element('div', name, 'team');
      panel.append(element('strong', view.scores[team]));
      return panel;
    }));
  }
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('feud-' + code) : null;
  let localBoard = false;
  channel?.addEventListener('message', (event) => {
    if (!Array.isArray(event.data?.slots)) return;
    if (!localBoard) channel.postMessage('local-board-ready');
    localBoard = true;
    render(event.data);
  });
  channel?.postMessage('sync');
  const peer = await connectPeer(null, () => {
    if (!started) status.textContent = 'Waiting for host · check the code and Wi-Fi';
  });
  if (!peer) return;
  let retryTimer;
  function join() {
    if (localBoard || !peer.open) return;
    clearTimeout(retryTimer);
    const connection = peer.connect('blackary-feud-' + code, { reliable: true });
    const retry = () => {
      if (localBoard) return;
      status.textContent = 'Reconnecting · keep the host page open';
      clearTimeout(retryTimer);
      retryTimer = setTimeout(join, 3000);
    };
    const deadline = setTimeout(() => {
      connection.close();
      retry();
    }, 7000);
    connection.on('open', () => clearTimeout(deadline));
    connection.on('data', (view) => {
      if (!localBoard) render(view);
    });
    connection.on('close', () => {
      clearTimeout(deadline);
      retry();
    });
    connection.on('error', () => {
      clearTimeout(deadline);
      retry();
    });
  }
  peer.on('open', join);
}

const code = params.get('room')?.toUpperCase();
if (mode === 'host') {
  hostGame().catch(() => showMenu('The question list could not load. Refresh the page to retry.'));
} else if (mode === 'board' && /^[0-9A-F]{8}$/.test(code)) {
  tvBoard(code);
} else {
  showMenu(mode === 'board' ? 'Enter the eight-character game code.' : '');
}
