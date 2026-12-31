/**
 * Guandan Table UI Controller
 * Connects Guandan.Game + Guandan.Rules + Guandan.AI to the interactive DOM table.
 */
(function (root) {
  'use strict';

  const R = root.Guandan.Rules;
  const AI = root.Guandan.AI;
  const G = root.Guandan.Game;

  let state = null;
  let selectedIds = new Set();
  let sortMode = 'power'; // 'power' | 'group'
  let showThoughts = true;
  let aiTimer = null;
  let hintCycleIndex = 0;
  let cachedHints = null;
  let bannerTimer = null;

  // DOM References
  const el = {};

  function initDOM() {
    const ids = [
      'level-ns', 'level-ew', 'score-ns', 'score-ew', 'round-num', 'wild-indicator',
      'difficulty-select', 'btn-toggle-thoughts', 'btn-toggle-counter', 'btn-new-match',
      'event-banner', 'turn-indicator', 'counter-drawer', 'counter-grid', 'btn-close-counter',
      'btn-sort-power', 'btn-sort-group', 'selection-preview',
      'btn-pass', 'btn-hint', 'btn-play', 'btn-clear-sel', 'btn-rules',
      'hand-tray', 'round-modal', 'modal-eyebrow', 'modal-title', 'modal-subtitle',
      'modal-ranking', 'btn-next-round', 'rules-modal', 'btn-close-rules'
    ];
    for (const id of ids) el[id] = document.getElementById(id);

    // Event bindings
    el['difficulty-select'].addEventListener('change', (e) => {
      if (state) state.difficulty = e.target.value;
      persistGuandanProgress(false);
      showBanner(`AI 水平已切换为：${e.target.value === 'master' ? '大师级' : '进阶级'}`);
    });

    el['btn-toggle-thoughts'].addEventListener('click', () => {
      showThoughts = !showThoughts;
      el['btn-toggle-thoughts'].classList.toggle('active', showThoughts);
      renderPlayedZones();
    });

    el['btn-toggle-counter'].addEventListener('click', () => {
      el['counter-drawer'].classList.toggle('hidden');
      el['btn-toggle-counter'].classList.toggle('active', !el['counter-drawer'].classList.contains('hidden'));
      renderCounter();
    });

    el['btn-close-counter'].addEventListener('click', () => {
      el['counter-drawer'].classList.add('hidden');
      el['btn-toggle-counter'].classList.remove('active');
    });

    el['btn-new-match'].addEventListener('click', () => startNewMatch(true));
    el['btn-next-round'].addEventListener('click', () => {
      el['round-modal'].classList.add('hidden');
      if (state.phase === 'MATCH_OVER') {
        startNewMatch();
      } else {
        beginRound();
      }
    });

    el['btn-sort-power'].addEventListener('click', () => {
      sortMode = 'power';
      el['btn-sort-power'].classList.add('active');
      el['btn-sort-group'].classList.remove('active');
      renderHand();
    });

    el['btn-sort-group'].addEventListener('click', () => {
      sortMode = 'group';
      el['btn-sort-group'].classList.add('active');
      el['btn-sort-power'].classList.remove('active');
      renderHand();
    });

    el['btn-clear-sel'].addEventListener('click', () => {
      selectedIds.clear();
      renderHand();
      updateActionButtons();
    });

    el['btn-play'].addEventListener('click', handleHumanPlay);
    el['btn-pass'].addEventListener('click', handleHumanPass);
    el['btn-hint'].addEventListener('click', handleHumanHint);

    el['btn-rules'].addEventListener('click', () => el['rules-modal'].classList.remove('hidden'));
    el['btn-close-rules'].addEventListener('click', () => el['rules-modal'].classList.add('hidden'));
    el['rules-modal'].addEventListener('click', (e) => {
      if (e.target === el['rules-modal']) el['rules-modal'].classList.add('hidden');
    });
  }

  const SAVE_KEY = 'club_guandan_save_v1';

  function persistGuandanProgress(didWinRound) {
    if (!state) return;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      const payload = {
        roundNumber: state.roundNumber || 1,
        levelNS: state.teamLevels.NS,
        levelEW: state.teamLevels.EW,
        dealerTeam: state.dealerTeam,
        difficulty: state.difficulty,
        lastFinishOrder: state.lastFinishOrder || null,
        winsNS: (Number(prev.winsNS) || 0) + (didWinRound ? 1 : 0),
        roundsPlayed: (Number(prev.roundsPlayed) || 0) + (state.phase === 'ROUND_OVER' || state.phase === 'MATCH_OVER' ? 1 : 0)
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  function startNewMatch(forceReset) {
    clearTimeout(aiTimer);
    let restored = null;
    if (!forceReset) {
      try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (raw) restored = JSON.parse(raw);
      } catch (_) {}
    }

    if (forceReset) {
      try {
        const raw = localStorage.getItem(SAVE_KEY);
        const prev = raw ? JSON.parse(raw) : {};
        localStorage.setItem(SAVE_KEY, JSON.stringify({
          roundNumber: 1,
          levelNS: 2,
          levelEW: 2,
          dealerTeam: 'NS',
          difficulty: el['difficulty-select'].value || 'master',
          lastFinishOrder: null,
          winsNS: Number(prev.winsNS) || 0,
          roundsPlayed: Number(prev.roundsPlayed) || 0
        }));
      } catch (_) {}
    }

    state = G.createMatch({
      startLevel: 2,
      difficulty: (restored && restored.difficulty) || el['difficulty-select'].value || 'master'
    });

    if (restored && (restored.levelNS > 2 || restored.levelEW > 2 || restored.roundNumber > 1)) {
      state.teamLevels.NS = restored.levelNS || 2;
      state.teamLevels.EW = restored.levelEW || 2;
      state.dealerTeam = restored.dealerTeam || 'NS';
      state.roundNumber = Math.max(0, (Number(restored.roundNumber) || 1) - 1);
      state.lastFinishOrder = Array.isArray(restored.lastFinishOrder) ? restored.lastFinishOrder : null;
      el['difficulty-select'].value = state.difficulty;
    }

    el['round-modal'].classList.add('hidden');
    beginRound();
  }

  function beginRound() {
    clearTimeout(aiTimer);
    selectedIds.clear();
    cachedHints = null;
    hintCycleIndex = 0;

    G.startRound(state);
    persistGuandanProgress(false);
    renderAll();

    if (state.tributeInfo) {
      if (state.tributeInfo.mode === 'ANTI') {
        showBanner(state.tributeInfo.message, 4500);
      } else if (state.phase === 'TRIBUTE') {
        const toSeat = state.tributeInfo.pendingHumanReturn.toSeat;
        showBanner(`进贡完成！请选择一张 10 及以下的牌还贡给 ${G.SEAT_NAMES[toSeat]}`, 6000);
      } else {
        const summary = state.tributeInfo.events
          .filter(e => e.type === 'TRIBUTE')
          .map(e => `${G.SEAT_NAMES[e.from]}进贡${R.formatCard(e.card)}`)
          .join('，');
        showBanner(`本局进还贡完成（${summary}），由 ${G.SEAT_NAMES[state.turnSeat]} 先出`, 4500);
      }
    }

    scheduleNextTurn();
  }

  function showBanner(text, duration) {
    clearTimeout(bannerTimer);
    el['event-banner'].textContent = text;
    el['event-banner'].classList.remove('hidden');
    bannerTimer = setTimeout(() => {
      el['event-banner'].classList.add('hidden');
    }, duration || 3200);
  }

  function scheduleNextTurn() {
    clearTimeout(aiTimer);
    if (!state) return;

    if (state.phase === 'ROUND_OVER' || state.phase === 'MATCH_OVER') {
      showRoundModal();
      return;
    }
    if (state.phase !== 'PLAYING') return;

    if (state.turnSeat === 0) {
      // Human turn
      cachedHints = null;
      hintCycleIndex = 0;
      renderAll();
      return;
    }

    // AI turn with natural pacing (520ms)
    aiTimer = setTimeout(() => {
      const seat = state.turnSeat;
      const decision = AI.chooseMove(state, seat, state.difficulty);
      const res = G.applyMove(state, seat, decision.play, decision.reason);
      if (res.jiefengSeat >= 0) {
        showBanner(`✨ ${G.SEAT_NAMES[res.jiefengSeat]} 接风！获得新一轮领出权`, 3200);
      } else if (res.finishedSeat >= 0) {
        const rankIdx = state.finishedOrder.indexOf(res.finishedSeat);
        const titles = ['头游', '二游', '三游', '末游'];
        showBanner(`🎉 ${G.SEAT_NAMES[res.finishedSeat]} 跑完手牌，拿下${titles[rankIdx]}！`, 2800);
      }
      renderAll();
      scheduleNextTurn();
    }, 520);
  }

  function handleHumanPlay() {
    if (!state) return;

    // Tribute Return mode
    if (state.phase === 'TRIBUTE') {
      if (selectedIds.size !== 1) return;
      const cardId = Array.from(selectedIds)[0];
      const res = G.completeHumanReturn(state, cardId);
      if (!res.ok) {
        showBanner(res.error, 2600);
        return;
      }
      selectedIds.clear();
      showBanner(`还贡完成！由 ${G.SEAT_NAMES[state.turnSeat]} 领出`, 2800);
      renderAll();
      scheduleNextTurn();
      return;
    }

    if (state.phase !== 'PLAYING' || state.turnSeat !== 0) return;
    const chosenCards = state.hands[0].filter(c => selectedIds.has(c.id));
    if (chosenCards.length === 0) return;

    const target = state.currentTrick ? state.currentTrick.play : null;
    const play = R.identifyPlay(chosenCards, state.levelRank, target);
    if (!play) {
      showBanner(target ? '所选牌型无法压过当前桌面牌' : '所选牌不能组成合法牌型', 2200);
      return;
    }

    const res = G.applyMove(state, 0, play, '');
    if (!res.ok) {
      showBanner(res.error, 2200);
      return;
    }
    selectedIds.clear();
    if (res.finishedSeat === 0) {
      const rankIdx = state.finishedOrder.indexOf(0);
      const titles = ['头游', '二游', '三游', '末游'];
      showBanner(`🎉 你已跑完手牌，拿下${titles[rankIdx]}！`, 2800);
    }
    renderAll();
    scheduleNextTurn();
  }

  function handleHumanPass() {
    if (!state || state.phase !== 'PLAYING' || state.turnSeat !== 0 || !state.currentTrick) return;
    const res = G.applyMove(state, 0, null, '过牌');
    if (!res.ok) return;
    selectedIds.clear();
    if (res.jiefengSeat >= 0) {
      showBanner(`✨ ${G.SEAT_NAMES[res.jiefengSeat]} 接风！获得领出权`, 3200);
    }
    renderAll();
    scheduleNextTurn();
  }

  function handleHumanHint() {
    if (!state) return;

    // Tribute Return hint
    if (state.phase === 'TRIBUTE') {
      const rec = AI.chooseTributeReturn(state.hands[0], state.levelRank);
      if (rec) {
        selectedIds = new Set([rec.id]);
        showBanner(`大师建议还贡：${R.formatCard(rec)}（不拆核心结构）`, 2600);
        renderHand();
        updateActionButtons();
      }
      return;
    }

    if (state.phase !== 'PLAYING' || state.turnSeat !== 0) return;

    if (!cachedHints) {
      const masterRec = AI.chooseMove(state, 0, 'master');
      const target = state.currentTrick ? state.currentTrick.play : null;
      const others = target
        ? R.findBeatingMoves(state.hands[0], target, state.levelRank)
        : R.generateLeadCandidates(state.hands[0], state.levelRank);

      cachedHints = [];
      if (masterRec.play) {
        cachedHints.push({ play: masterRec.play, reason: `大师推荐：${masterRec.reason}` });
      }
      for (const m of others) {
        if (masterRec.play && m.cards.length === masterRec.play.cards.length &&
            m.cards.every((c, idx) => c.id === masterRec.play.cards[idx].id)) {
          continue;
        }
        cachedHints.push({ play: m, reason: `备选：${R.formatPlay(m, state.levelRank)}` });
        if (cachedHints.length >= 8) break;
      }
      hintCycleIndex = 0;
    }

    if (cachedHints.length === 0) {
      showBanner('当前没有能压过桌面的牌，建议过牌', 2200);
      return;
    }

    const pick = cachedHints[hintCycleIndex % cachedHints.length];
    hintCycleIndex++;
    selectedIds = new Set(pick.play.cards.map(c => c.id));
    showBanner(pick.reason, 2400);
    renderHand();
    updateActionButtons();
  }

  // ==================== RENDERING ====================

  function renderAll() {
    renderHeader();
    renderSeats();
    renderPlayedZones();
    renderHand();
    updateActionButtons();
    renderCounter();
  }

  function renderHeader() {
    el['level-ns'].textContent = '打 ' + R.RANK_LABELS[state.teamLevels.NS];
    el['level-ew'].textContent = '打 ' + R.RANK_LABELS[state.teamLevels.EW];
    el['score-ns'].classList.toggle('dealer', state.dealerTeam === 'NS');
    el['score-ew'].classList.toggle('dealer', state.dealerTeam === 'EW');
    el['round-num'].textContent = `第 ${state.roundNumber} 局`;
    el['wild-indicator'].textContent = `逢人配 ♥${R.RANK_LABELS[state.levelRank]}`;

    if (state.phase === 'TRIBUTE') {
      el['turn-indicator'].textContent = '还贡阶段：请选择一张 ≤10 的牌还贡';
    } else if (state.phase === 'PLAYING') {
      const leadText = state.currentTrick ? '跟牌中' : '自由领出';
      el['turn-indicator'].textContent = `轮到：${G.SEAT_NAMES[state.turnSeat]}（${leadText}）`;
    } else {
      el['turn-indicator'].textContent = '本局已结束';
    }
  }

  function renderSeats() {
    const medals = ['头游', '二游', '三游', '末游'];
    for (let s = 0; s < 4; s++) {
      const cnt = state.hands[s].length;
      const countEl = document.getElementById(`count-${s}`);
      countEl.textContent = cnt > 0 ? `${cnt} 张` : '已出完';
      countEl.classList.remove('warn', 'danger');
      if (cnt > 0 && cnt <= 3) countEl.classList.add('danger');
      else if (cnt > 0 && cnt <= 10) countEl.classList.add('warn');

      const seatBox = s === 0
        ? document.getElementById('seat-0')
        : document.querySelector(`#seat-${s} .seat-card`);
      seatBox.classList.toggle('active-turn', state.phase === 'PLAYING' && state.turnSeat === s);

      const medalEl = document.getElementById(`medal-${s}`);
      const finIdx = state.finishedOrder.indexOf(s);
      if (finIdx >= 0) {
        medalEl.textContent = medals[finIdx];
        medalEl.classList.remove('hidden');
      } else {
        medalEl.classList.add('hidden');
      }
    }
  }

  function renderPlayedZones() {
    for (let s = 0; s < 4; s++) {
      const zone = document.getElementById(`played-${s}`);
      zone.innerHTML = '';
      const act = state.lastActions[s];
      if (!act) continue;

      if (act.type === 'PASS') {
        const pill = document.createElement('div');
        pill.className = 'pass-pill';
        pill.textContent = '不要';
        zone.appendChild(pill);
      } else if (act.type === 'PLAY') {
        const row = document.createElement('div');
        row.className = 'played-cards-row';
        const sortedCards = R.sortHandByPower(act.play.cards, state.levelRank);
        for (const c of sortedCards) {
          row.appendChild(createCardEl(c, false));
        }
        zone.appendChild(row);
      }

      // Show play type & AI tactical thought bubble
      const tags = [];
      if (act.type === 'PLAY') {
        tags.push(R.formatPlay(act.play, state.levelRank));
      }
      if (showThoughts && s !== 0 && act.reason) {
        tags.push(act.reason);
      }
      if (tags.length > 0) {
        const tag = document.createElement('div');
        tag.className = 'thought-tag';
        if (act.type === 'PLAY' && act.play.bombTier > 0) {
          tag.classList.add('bomb-tag');
        }
        tag.textContent = tags.join(' · ');
        zone.appendChild(tag);
      }
    }
  }

  /**
   * Group human hand into vertical columns (same-rank stacked vertically).
   * Wildcards (红桃级牌) get their own dedicated golden column so they are effortless to spot & pick.
   */
  function getHumanHandColumns() {
    const hand = state.hands[0];
    const wilds = hand.filter(c => R.isWildcard(c, state.levelRank));
    const normals = hand.filter(c => !R.isWildcard(c, state.levelRank));

    const map = new Map();
    for (const c of normals) {
      if (!map.has(c.rank)) map.set(c.rank, []);
      map.get(c.rank).push(c);
    }

    const columns = Array.from(map.entries()).map(([rank, cards]) => ({
      key: 'r-' + rank,
      rank,
      isWildCol: false,
      cards: R.sortHandByPower(cards, state.levelRank),
      len: cards.length,
      power: R.rankPower(rank, state.levelRank)
    }));

    if (wilds.length > 0) {
      columns.push({
        key: 'wild',
        rank: state.levelRank,
        isWildCol: true,
        cards: wilds.slice(),
        len: wilds.length,
        power: 15.5 // Right between Small Joker (16) and non-heart Level Cards (15)
      });
    }

    if (sortMode === 'power') {
      // Standard power order: BigJoker > SmallJoker > Wild > Level > A > K ... > 2
      columns.sort((a, b) => b.power - a.power);
      return columns.map(col => Object.assign({}, col, { groupBreak: false }));
    }

    // Group mode: Wildcards -> Bombs (4+) -> Triples (3) -> Pairs (2) -> Singles (1)
    const bucketOf = (col) => {
      if (col.isWildCol) return 5;
      if (col.len >= 4) return 4;
      return col.len;
    };

    columns.sort((a, b) => {
      const ba = bucketOf(a);
      const bb = bucketOf(b);
      if (ba !== bb) return bb - ba;
      if (a.len !== b.len) return b.len - a.len;
      return b.power - a.power;
    });

    let prevBucket = -1;
    return columns.map((col, idx) => {
      const b = bucketOf(col);
      const groupBreak = idx > 0 && b !== prevBucket;
      prevBucket = b;
      return Object.assign({}, col, { groupBreak });
    });
  }

  function renderHand() {
    const tray = el['hand-tray'];
    tray.innerHTML = '';
    const columns = getHumanHandColumns();

    for (const col of columns) {
      const colEl = document.createElement('div');
      colEl.className = 'hand-col' + (col.groupBreak ? ' group-break' : '') + (col.isWildCol ? ' wild-col' : '');

      const stackEl = document.createElement('div');
      stackEl.className = 'col-stack' +
        (col.cards.length >= 6 ? ' ultra-dense' : (col.cards.length === 5 ? ' dense' : ''));

      col.cards.forEach((c, idx) => {
        const cardEl = createCardEl(c, true, true);
        if (selectedIds.has(c.id)) cardEl.classList.add('selected');
        cardEl.style.zIndex = String(idx + 1);

        cardEl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.phase === 'TRIBUTE') {
            selectedIds = new Set([c.id]);
          } else {
            if (selectedIds.has(c.id)) selectedIds.delete(c.id);
            else selectedIds.add(c.id);
          }
          renderHand();
          updateActionButtons();
        });
        stackEl.appendChild(cardEl);
      });

      colEl.appendChild(stackEl);

      // Column footer quick-select pill (click to select/deselect whole column when >1 card)
      const allSelected = col.cards.every(c => selectedIds.has(c.id));
      const footerBtn = document.createElement('button');
      footerBtn.type = 'button';
      footerBtn.className = 'col-badge' +
        (col.len >= 4 && !col.isWildCol ? ' is-bomb' : '') +
        (col.isWildCol ? ' is-wild' : '') +
        (allSelected ? ' all-selected' : '');

      if (col.isWildCol) {
        footerBtn.textContent = `配×${col.len}`;
        footerBtn.title = '点击全选/取消全部逢人配';
      } else if (col.len >= 4) {
        footerBtn.textContent = `${col.len}炸`;
        footerBtn.title = '点击全选/取消整列炸弹';
      } else if (col.len > 1) {
        footerBtn.textContent = `×${col.len}`;
        footerBtn.title = '点击全选/取消整列';
      } else {
        footerBtn.textContent = '1';
        footerBtn.title = '点击选中/取消';
      }

      footerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.phase === 'TRIBUTE') {
          selectedIds = new Set([col.cards[col.cards.length - 1].id]);
        } else if (allSelected) {
          for (const c of col.cards) selectedIds.delete(c.id);
        } else {
          for (const c of col.cards) selectedIds.add(c.id);
        }
        renderHand();
        updateActionButtons();
      });

      colEl.appendChild(footerBtn);
      tray.appendChild(colEl);
    }
  }

  function createCardEl(card, interactive, isVerticalStack) {
    const div = document.createElement('div');
    const isRed = card.suit === 'H' || card.suit === 'D' || card.rank === 16;
    const isWild = R.isWildcard(card, state.levelRank);
    const isLvl = card.rank === state.levelRank;

    div.className = `card ${isRed ? 'red' : 'black'}${isWild ? ' is-wild' : ''}${isLvl ? ' is-level' : ''}${isVerticalStack ? ' stacked-card' : ''}`;
    if (!interactive) div.style.pointerEvents = 'none';

    if (isVerticalStack) {
      // Compact horizontal top strip so every stacked card's rank, suit & badge remain 100% readable
      const topStrip = document.createElement('div');
      topStrip.className = 'card-top-strip';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'strip-left';

      const rankEl = document.createElement('span');
      rankEl.className = 'c-rank' + (card.rank >= 15 ? ' joker-inline' : '');
      rankEl.textContent = R.RANK_LABELS[card.rank];
      leftGroup.appendChild(rankEl);

      if (card.suit !== 'J') {
        const suitEl = document.createElement('span');
        suitEl.className = 'c-suit';
        suitEl.textContent = R.SUIT_SYMBOLS[card.suit];
        leftGroup.appendChild(suitEl);
      }
      topStrip.appendChild(leftGroup);

      const rightGroup = document.createElement('div');
      rightGroup.className = 'strip-right';
      if (isWild) {
        const badge = document.createElement('span');
        badge.className = 'card-badge-inline wild';
        badge.textContent = '配';
        rightGroup.appendChild(badge);
      } else if (isLvl) {
        const badge = document.createElement('span');
        badge.className = 'card-badge-inline level';
        badge.textContent = '级';
        rightGroup.appendChild(badge);
      }
      const checkEl = document.createElement('span');
      checkEl.className = 'sel-check';
      checkEl.textContent = '✓';
      rightGroup.appendChild(checkEl);

      topStrip.appendChild(rightGroup);
      div.appendChild(topStrip);

      const center = document.createElement('div');
      center.className = 'c-center';
      center.textContent = card.suit === 'J' ? (card.rank === 16 ? '★' : '☆') : R.SUIT_SYMBOLS[card.suit];
      div.appendChild(center);
      return div;
    }

    const corner = document.createElement('div');
    corner.className = 'card-corner';

    const rankEl = document.createElement('span');
    rankEl.className = 'c-rank' + (card.rank >= 15 ? ' joker-text' : '');
    rankEl.textContent = R.RANK_LABELS[card.rank];
    corner.appendChild(rankEl);

    if (card.suit !== 'J') {
      const suitEl = document.createElement('span');
      suitEl.className = 'c-suit';
      suitEl.textContent = R.SUIT_SYMBOLS[card.suit];
      corner.appendChild(suitEl);
    }
    div.appendChild(corner);

    const center = document.createElement('div');
    center.className = 'c-center';
    center.textContent = card.suit === 'J' ? (card.rank === 16 ? '★' : '☆') : R.SUIT_SYMBOLS[card.suit];
    div.appendChild(center);

    if (isWild) {
      const badge = document.createElement('span');
      badge.className = 'card-badge wild';
      badge.textContent = '配';
      div.appendChild(badge);
    } else if (isLvl) {
      const badge = document.createElement('span');
      badge.className = 'card-badge level';
      badge.textContent = '级';
      div.appendChild(badge);
    }

    return div;
  }

  function updateActionButtons() {
    const preview = el['selection-preview'];
    preview.classList.remove('invalid');

    if (state.phase === 'TRIBUTE') {
      el['btn-pass'].disabled = true;
      el['btn-hint'].disabled = false;
      el['btn-hint'].textContent = '推荐还贡';
      el['btn-play'].textContent = '确认还贡';
      if (selectedIds.size === 1) {
        const c = state.hands[0].find(x => selectedIds.has(x.id));
        const valid = c && !R.isWildcard(c, state.levelRank) && (c.rank <= 10 || !state.hands[0].some(x => x.rank <= 10 && !R.isWildcard(x, state.levelRank)));
        el['btn-play'].disabled = !valid;
        preview.textContent = valid ? `还贡：${R.formatCard(c)}` : '需选 ≤10 非红桃级牌';
        if (!valid) preview.classList.add('invalid');
      } else {
        el['btn-play'].disabled = true;
        preview.textContent = '请选择 1 张还贡牌';
      }
      return;
    }

    el['btn-hint'].textContent = '大师提示';
    el['btn-play'].textContent = '出牌';

    const myTurn = state.phase === 'PLAYING' && state.turnSeat === 0;
    const target = state.currentTrick ? state.currentTrick.play : null;

    el['btn-pass'].disabled = !myTurn || !target;
    el['btn-hint'].disabled = !myTurn;

    if (!myTurn) {
      el['btn-play'].disabled = true;
      preview.textContent = state.phase === 'PLAYING' ? '等待其他玩家…' : '';
      return;
    }

    // Check if player has ANY beating move
    if (target) {
      const anyBeats = R.findBeatingMoves(state.hands[0], target, state.levelRank);
      el['btn-pass'].textContent = anyBeats.length === 0 ? '要不起' : '过牌';
    } else {
      el['btn-pass'].textContent = '过牌';
    }

    const chosen = state.hands[0].filter(c => selectedIds.has(c.id));
    if (chosen.length === 0) {
      el['btn-play'].disabled = true;
      preview.textContent = target ? '请选牌压制或过牌' : '请自由领出';
      return;
    }

    const validPlay = R.identifyPlay(chosen, state.levelRank, target);
    if (validPlay) {
      el['btn-play'].disabled = false;
      preview.textContent = R.formatPlay(validPlay, state.levelRank);
    } else {
      el['btn-play'].disabled = true;
      preview.textContent = target ? '无法压过' : '非合法牌型';
      preview.classList.add('invalid');
    }
  }

  function renderCounter() {
    if (el['counter-drawer'].classList.contains('hidden')) return;
    const tracker = AI.buildTracker(state, 0);
    const grid = el['counter-grid'];
    grid.innerHTML = '';

    // Display order: BigJoker, SmallJoker, LevelRank, then A..2
    const order = [16, 15, state.levelRank];
    for (let r = 14; r >= 2; r--) {
      if (r !== state.levelRank) order.push(r);
    }

    for (const r of order) {
      const cnt = tracker.unseen.get(r) || 0;
      const cell = document.createElement('div');
      cell.className = 'counter-cell' + (r === state.levelRank ? ' is-level' : '') + (cnt === 0 ? ' zero' : '');
      cell.innerHTML = `<span class="r">${R.RANK_LABELS[r]}</span><span class="n">${cnt}</span>`;
      grid.appendChild(cell);
    }
  }

  function showRoundModal() {
    const res = state.roundResult;
    if (!res) return;
    const weWon = res.winTeam === 'NS';
    persistGuandanProgress(weWon);

    el['modal-eyebrow'].textContent = state.phase === 'MATCH_OVER' ? '整场冠军诞生' : `第 ${state.roundNumber} 局结算`;
    el['modal-title'].textContent = weWon ? `我方胜出 · ${res.outcomeLabel}` : `对方胜出 · ${res.outcomeLabel}`;
    el['modal-subtitle'].textContent = `当前比分：我方打 ${R.RANK_LABELS[state.teamLevels.NS]}  vs  对方打 ${R.RANK_LABELS[state.teamLevels.EW]}`;

    const posLabels = ['头游 🥇', '二游 🥈', '三游 🥉', '末游'];
    el['modal-ranking'].innerHTML = '';
    res.order.forEach((seat, idx) => {
      const row = document.createElement('div');
      row.className = `rank-row ${G.teamOf(seat) === 'NS' ? 'ns' : 'ew'}`;
      row.innerHTML = `<span class="pos">${posLabels[idx]}</span><span>${G.SEAT_NAMES[seat]}</span>`;
      el['modal-ranking'].appendChild(row);
    });

    el['btn-next-round'].textContent = state.phase === 'MATCH_OVER' ? '开启新一轮比赛' : '进入下一局（含进还贡）';
    el['round-modal'].classList.remove('hidden');
  }

  window.addEventListener('DOMContentLoaded', () => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('../../sw.js', { scope: '../../' }).catch(() => {});
    }
    initDOM();
    startNewMatch(false);
  });
})(window);
