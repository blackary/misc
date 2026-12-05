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
      <div class="actions"><input id="room" name="room" required maxlength="4" pattern="[A-HJ-NP-Za-hj-np-z2-9]{4}" autocapitalize="characters" autocomplete="off"><button name="mode" value="board">Open TV board</button></div>
    </form>
  `;
  status.textContent = message;
}

function answerTile(index, label, points, tag = 'div') {
  const tile = element(tag, '', 'answer');
  tile.append(element('span', index + 1, 'rank'), element('span', label), element('strong', points));
  return tile;
}

function normalizeRound({ answers, ...round }) {
  const total = answers.reduce((sum, [, votes]) => sum + votes, 0);
  const shares = answers.map(([label, votes], index) => ({
    label,
    index,
    points: Math.floor(votes * 100 / total),
    remainder: (votes * 100) % total,
  }));
  const remaining = 100 - shares.reduce((sum, answer) => sum + answer.points, 0);
  const ranked = [...shares].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  ranked.slice(0, remaining).forEach((answer) => { answer.points += 1; });
  return { ...round, answers: shares.map(({ label, points }) => [label, points]) };
}

async function hostGame() {
  const response = await fetch('questions.json');
  if (!response.ok) throw new Error('Questions unavailable');
  const rounds = (await response.json()).map(normalizeRound);
  const storageKey = 'christmas-feud-host-v1';
  const blankRound = () => ({ found: [], strikes: 0, review: false, winner: null, multiplier: 1 });
  const defaultState = {
    index: 0,
    names: ['Team 1', 'Team 2'],
    play: rounds.map(blankRound),
  };
  let game = JSON.parse(sessionStorage.getItem(storageKey)) ?? defaultState;
  const history = [];
  let room = JSON.parse(sessionStorage.getItem(storageKey + '-room'));
  let boardLink;
  useTemplate('host');

  function updatePairing() {
    byId('code').textContent = room?.code ?? '…';
    byId('copy').disabled = !room;
    byId('open').hidden = !room;
    if (!room) return;
    boardLink = new URL(`?mode=board&room=${room.code}`, location.href);
    byId('open').href = boardLink;
  }

  updatePairing();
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

  let needsPublish = false;
  let publishing = false;

  async function publish() {
    needsPublish = true;
    if (publishing) return;
    publishing = true;
    try {
      while (needsPublish) {
        needsPublish = false;
        const response = await fetch(room ? 'api/rooms/' + room.code : 'api/rooms', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(room ? { Authorization: 'Bearer ' + room.token } : {}),
          },
          body: JSON.stringify(snapshot()),
        });
        if (room && (response.status === 404 || response.status === 403)) {
          room = null;
          sessionStorage.removeItem(storageKey + '-room');
          updatePairing();
          needsPublish = true;
          continue;
        }
        if (!response.ok) throw new Error('Unable to update board');
        if (!room) {
          room = await response.json();
          sessionStorage.setItem(storageKey + '-room', JSON.stringify(room));
          updatePairing();
        }
        status.textContent = 'Game code ' + room.code;
      }
    } catch {
      status.textContent = 'Board sync interrupted · retrying';
      setTimeout(publish, 3000);
    } finally {
      publishing = false;
    }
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
    byId('source').textContent = round.source + ' · Board scaled to 100 points';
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
  render();
}

function setupFullscreen() {
  const button = byId('fullscreen');
  const presentation = () => document.body.classList.contains('presentation');
  button.hidden = false;

  function updateLabel() {
    button.textContent = document.fullscreenElement ? 'Exit fullscreen'
      : presentation() ? 'Exit presentation' : 'Fullscreen';
  }

  button.onclick = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (presentation()) {
      document.body.classList.remove('presentation');
    } else {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        document.body.classList.add('presentation');
      }
    }
    updateLabel();
  };
  document.addEventListener('fullscreenchange', updateLabel);
}

function keepBoardAwake() {
  if (!navigator.wakeLock) return;
  let lock;
  let requesting = false;

  async function acquire() {
    if (document.visibilityState !== 'visible' || requesting || (lock && !lock.released)) return;
    requesting = true;
    try {
      lock = await navigator.wakeLock.request('screen');
    } catch {
      // The browser or operating system can decline the request.
    } finally {
      requesting = false;
    }
  }

  document.addEventListener('visibilitychange', acquire);
  document.addEventListener('fullscreenchange', acquire);
  byId('fullscreen').addEventListener('click', acquire);
  acquire();
}

async function tvBoard(code) {
  document.body.classList.add('display');
  setupFullscreen();
  keepBoardAwake();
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
  let lastView;
  async function refresh() {
    let delay = 750;
    try {
      const response = await fetch('api/rooms/' + code, { cache: 'no-store' });
      if (response.status === 404) {
        status.textContent = 'Waiting for game · check the host code';
        delay = 2000;
      } else {
        if (!response.ok) throw new Error('Board unavailable');
        const data = await response.text();
        if (data !== lastView) {
          render(JSON.parse(data));
          lastView = data;
        }
        status.textContent = 'TV board';
      }
    } catch {
      status.textContent = 'Connection interrupted · retrying';
      delay = 2000;
    }
    setTimeout(refresh, delay);
  }
  refresh();
}

const code = params.get('room')?.toUpperCase();
if (mode === 'host') {
  hostGame().catch(() => showMenu('The question list could not load. Refresh the page to retry.'));
} else if (mode === 'board' && /^[A-HJ-NP-Z2-9]{4}$/.test(code)) {
  tvBoard(code);
} else {
  showMenu(mode === 'board' ? 'Enter the four-character game code.' : '');
}
