/**
 * Guandan (掼蛋) Game State Machine
 * Seats: 0 = South (Player), 1 = East (Opp), 2 = North (Partner), 3 = West (Opp)
 * Teams: NS (0 & 2) vs EW (1 & 3)
 * Features:
 * - Standard dealing (4 x 27 cards)
 * - Tribute / Return Tribute / Anti-Tribute (双大王抗贡)
 * - Jiefeng (接风: when a player finishes and everyone passes, partner leads!)
 * - Finish Order (头游, 二游, 三游, 末游) & Level-Up Progression (2 -> A)
 */
(function (root) {
  'use strict';

  const Guandan = (root.Guandan = root.Guandan || {});

  const SEAT_NAMES = ['你 (南)', '东家 (对手)', '对家 (北)', '西家 (对手)'];

  function teamOf(seat) {
    return seat % 2 === 0 ? 'NS' : 'EW';
  }

  function partnerOf(seat) {
    return (seat + 2) % 4;
  }

  function createMatch(options) {
    const opts = options || {};
    return {
      roundNumber: 0,
      teamLevels: { NS: opts.startLevel || 2, EW: opts.startLevel || 2 },
      dealerTeam: 'NS',
      levelRank: opts.startLevel || 2,
      difficulty: opts.difficulty || 'master',
      lastFinishOrder: null, // [1st, 2nd, 3rd, 4th] from previous round
      hands: [[], [], [], []],
      playedCards: [],
      turnSeat: 0,
      currentTrick: null,    // { seat, play, reason }
      lastActions: [null, null, null, null], // Per-seat display in current trick
      passCount: 0,
      finishedOrder: [],     // Seats that have emptied their hand
      jiefengPendingSeat: -1,// If a player just finished and nobody beats them, their partner gets Jiefeng!
      phase: 'IDLE',         // IDLE | TRIBUTE | PLAYING | ROUND_OVER | MATCH_OVER
      tributeInfo: null,     // { mode: 'DOUBLE'|'SINGLE'|'ANTI', events: [...], pendingHumanReturn: ... }
      roundResult: null,
      history: []
    };
  }

  function startRound(state, rng) {
    const R = Guandan.Rules;
    state.roundNumber += 1;
    state.levelRank = state.teamLevels[state.dealerTeam];
    const deck = R.shuffleDeck(R.createDeck(), rng);

    state.hands = [
      R.sortHandByPower(deck.slice(0, 27), state.levelRank),
      R.sortHandByPower(deck.slice(27, 54), state.levelRank),
      R.sortHandByPower(deck.slice(54, 81), state.levelRank),
      R.sortHandByPower(deck.slice(81, 108), state.levelRank)
    ];
    state.playedCards = [];
    state.currentTrick = null;
    state.lastActions = [null, null, null, null];
    state.passCount = 0;
    state.finishedOrder = [];
    state.jiefengPendingSeat = -1;
    state.roundResult = null;
    state.tributeInfo = null;

    // Handle Tribute from Round 2 onwards
    if (state.lastFinishOrder && state.lastFinishOrder.length === 4) {
      setupTribute(state);
    } else {
      state.phase = 'PLAYING';
      state.turnSeat = 0; // First round South leads
    }
    return state;
  }

  function countBigJokers(hand) {
    return hand.filter(c => c.rank === 16).length;
  }

  function setupTribute(state) {
    const R = Guandan.Rules;
    const AI = Guandan.AI;
    const [first, second, third, fourth] = state.lastFinishOrder;
    const isDoubleDown = teamOf(first) === teamOf(second);

    // Check Anti-Tribute (抗贡):
    // Double down: combined losers hold 2 Big Jokers
    // Single down: 4th place holds 2 Big Jokers
    if (isDoubleDown) {
      const bj = countBigJokers(state.hands[third]) + countBigJokers(state.hands[fourth]);
      if (bj >= 2) {
        state.tributeInfo = {
          mode: 'ANTI',
          message: `${SEAT_NAMES[third]}与${SEAT_NAMES[fourth]}共持双大王，触发抗贡！由上局头游 ${SEAT_NAMES[first]} 先出牌。`,
          events: []
        };
        state.turnSeat = first;
        state.phase = 'PLAYING';
        return;
      }
    } else {
      if (countBigJokers(state.hands[fourth]) >= 2) {
        state.tributeInfo = {
          mode: 'ANTI',
          message: `${SEAT_NAMES[fourth]} 手持双大王，触发抗贡！由上局头游 ${SEAT_NAMES[first]} 先出牌。`,
          events: []
        };
        state.turnSeat = first;
        state.phase = 'PLAYING';
        return;
      }
    }

    // Perform mandatory tribute cards
    const events = [];
    let leadSeat = fourth;
    let pendingHumanReturn = null;

    if (isDoubleDown) {
      const c3 = AI.getMandatoryTributeCard(state.hands[third], state.levelRank);
      const c4 = AI.getMandatoryTributeCard(state.hands[fourth], state.levelRank);
      state.hands[third] = R.removeCards(state.hands[third], [c3]);
      state.hands[fourth] = R.removeCards(state.hands[fourth], [c4]);

      // Bigger tribute goes to 1st place; smaller goes to 2nd place
      const p3 = R.cardPower(c3, state.levelRank);
      const p4 = R.cardPower(c4, state.levelRank);
      let toFirst, toSecond, giverFirst, giverSecond;
      if (p3 >= p4) {
        toFirst = c3; giverFirst = third;
        toSecond = c4; giverSecond = fourth;
      } else {
        toFirst = c4; giverFirst = fourth;
        toSecond = c3; giverSecond = third;
      }
      leadSeat = giverFirst; // Whoever paid the biggest tribute leads!

      state.hands[first] = R.sortHandByPower(state.hands[first].concat([toFirst]), state.levelRank);
      state.hands[second] = R.sortHandByPower(state.hands[second].concat([toSecond]), state.levelRank);

      events.push({ type: 'TRIBUTE', from: giverFirst, to: first, card: toFirst });
      events.push({ type: 'TRIBUTE', from: giverSecond, to: second, card: toSecond });

      // Process returns (auto for AI; if human is 1st or 2nd, can either prompt or auto-resolve in headless)
      const pairs = [
        { receiver: first, giver: giverFirst },
        { receiver: second, giver: giverSecond }
      ];
      for (const p of pairs) {
        if (p.receiver === 0) {
          pendingHumanReturn = { toSeat: p.giver, leadSeat };
        } else {
          const ret = AI.chooseTributeReturn(state.hands[p.receiver], state.levelRank);
          state.hands[p.receiver] = R.removeCards(state.hands[p.receiver], [ret]);
          state.hands[p.giver] = R.sortHandByPower(state.hands[p.giver].concat([ret]), state.levelRank);
          events.push({ type: 'RETURN', from: p.receiver, to: p.giver, card: ret });
        }
      }
    } else {
      // Single down: 4th tributes to 1st, 4th leads
      const c4 = AI.getMandatoryTributeCard(state.hands[fourth], state.levelRank);
      state.hands[fourth] = R.removeCards(state.hands[fourth], [c4]);
      state.hands[first] = R.sortHandByPower(state.hands[first].concat([c4]), state.levelRank);
      events.push({ type: 'TRIBUTE', from: fourth, to: first, card: c4 });
      leadSeat = fourth;

      if (first === 0) {
        pendingHumanReturn = { toSeat: fourth, leadSeat };
      } else {
        const ret = AI.chooseTributeReturn(state.hands[first], state.levelRank);
        state.hands[first] = R.removeCards(state.hands[first], [ret]);
        state.hands[fourth] = R.sortHandByPower(state.hands[fourth].concat([ret]), state.levelRank);
        events.push({ type: 'RETURN', from: first, to: fourth, card: ret });
      }
    }

    state.tributeInfo = {
      mode: isDoubleDown ? 'DOUBLE' : 'SINGLE',
      events,
      pendingHumanReturn,
      leadSeat
    };

    if (pendingHumanReturn) {
      state.phase = 'TRIBUTE';
      state.turnSeat = 0;
    } else {
      state.phase = 'PLAYING';
      state.turnSeat = leadSeat;
    }
  }

  function completeHumanReturn(state, cardId) {
    const R = Guandan.Rules;
    if (state.phase !== 'TRIBUTE' || !state.tributeInfo || !state.tributeInfo.pendingHumanReturn) {
      return { ok: false, error: '当前不在还贡阶段' };
    }
    const card = state.hands[0].find(c => c.id === cardId);
    if (!card) return { ok: false, error: '未找到该牌' };
    if (R.isWildcard(card, state.levelRank)) return { ok: false, error: '不能还逢人配(红桃级牌)' };
    const hasSmall = state.hands[0].some(c => c.rank <= 10 && !R.isWildcard(c, state.levelRank));
    if (hasSmall && card.rank > 10) {
      return { ok: false, error: '还贡必须选择 10 及以下的牌' };
    }

    const { toSeat, leadSeat } = state.tributeInfo.pendingHumanReturn;
    state.hands[0] = R.removeCards(state.hands[0], [card]);
    state.hands[toSeat] = R.sortHandByPower(state.hands[toSeat].concat([card]), state.levelRank);
    state.tributeInfo.events.push({ type: 'RETURN', from: 0, to: toSeat, card });
    state.tributeInfo.pendingHumanReturn = null;
    state.phase = 'PLAYING';
    state.turnSeat = leadSeat;
    return { ok: true };
  }

  function nextActiveSeat(state, fromSeat) {
    for (let step = 1; step <= 4; step++) {
      const s = (fromSeat + step) % 4;
      if (state.hands[s].length > 0) return s;
    }
    return -1;
  }

  function activePlayersCount(state) {
    let cnt = 0;
    for (let s = 0; s < 4; s++) {
      if (state.hands[s].length > 0) cnt++;
    }
    return cnt;
  }

  /**
   * Apply a move (`play` or null for PASS) for `seat`.
   * Validates legality strictly.
   */
  function applyMove(state, seat, play, reason) {
    const R = Guandan.Rules;
    if (state.phase !== 'PLAYING') {
      return { ok: false, error: '当前不在出牌阶段' };
    }
    if (seat !== state.turnSeat) {
      return { ok: false, error: '还没轮到该玩家出牌' };
    }

    // PASS
    if (!play) {
      if (!state.currentTrick) {
        return { ok: false, error: '领出方不能过牌' };
      }
      state.lastActions[seat] = { type: 'PASS', reason: reason || '过牌' };
      state.passCount += 1;

      // Determine if trick is over:
      // Active players who can still beat:
      // - If trickOwner is still active, trick ends when all OTHER active players passed (passCount >= activeCount - 1)
      // - If trickOwner already finished (jiefengPendingSeat >= 0), trick ends when ALL active players passed (passCount >= activeCount)
      const activeCnt = activePlayersCount(state);
      const ownerFinished = state.hands[state.currentTrick.seat].length === 0;
      const neededPasses = ownerFinished ? activeCnt : (activeCnt - 1);

      if (state.passCount >= neededPasses) {
        let nextLead;
        let isJiefeng = false;
        if (ownerFinished) {
          // JIEFENG (接风): Partner of the finished trick owner gets the lead!
          const p = partnerOf(state.currentTrick.seat);
          nextLead = state.hands[p].length > 0 ? p : nextActiveSeat(state, state.currentTrick.seat);
          isJiefeng = (nextLead === p);
        } else {
          nextLead = state.currentTrick.seat;
        }

        state.currentTrick = null;
        state.passCount = 0;
        state.jiefengPendingSeat = -1;
        state.lastActions = [null, null, null, null];
        state.turnSeat = nextLead;
        return { ok: true, trickCleared: true, jiefengSeat: isJiefeng ? nextLead : -1 };
      }

      state.turnSeat = nextActiveSeat(state, seat);
      return { ok: true, trickCleared: false, jiefengSeat: -1 };
    }

    // PLAY CARDS
    // Verify all cards belong to seat's hand
    const handIds = new Set(state.hands[seat].map(c => c.id));
    for (const c of play.cards) {
      if (!handIds.has(c.id)) {
        return { ok: false, error: '出了手中不存在的牌' };
      }
    }
    const targetPlay = state.currentTrick ? state.currentTrick.play : null;
    const verified = R.identifyPlay(play.cards, state.levelRank, targetPlay);
    if (!verified) {
      return { ok: false, error: targetPlay ? '所选牌型无法压过上家' : '不合法的牌型' };
    }

    // Remove cards & update state
    state.hands[seat] = R.removeCards(state.hands[seat], verified.cards);
    for (const c of verified.cards) state.playedCards.push(c);

    // Clear table visual if this was a fresh lead
    if (!state.currentTrick) {
      state.lastActions = [null, null, null, null];
    }

    state.currentTrick = { seat, play: verified, reason: reason || '' };
    state.lastActions[seat] = { type: 'PLAY', play: verified, reason: reason || '' };
    state.passCount = 0;

    // Check if seat just emptied their hand!
    if (state.hands[seat].length === 0) {
      state.finishedOrder.push(seat);

      // Check round end condition:
      // Round ends as soon as BOTH players of one team have finished (Double Down),
      // OR 3 players have finished (the 4th is automatically 末游).
      const teamNSFinished = state.hands[0].length === 0 && state.hands[2].length === 0;
      const teamEWFinished = state.hands[1].length === 0 && state.hands[3].length === 0;

      if (teamNSFinished || teamEWFinished || state.finishedOrder.length >= 3) {
        finalizeRound(state);
        return { ok: true, roundEnded: true, finishedSeat: seat };
      }

      // Otherwise continue; partner might get Jiefeng if everyone passes
      state.jiefengPendingSeat = partnerOf(seat);
    }

    state.turnSeat = nextActiveSeat(state, seat);
    return { ok: true, roundEnded: false, finishedSeat: state.hands[seat].length === 0 ? seat : -1 };
  }

  function finalizeRound(state) {
    // Fill remaining unfinished seats in order of fewer cards left
    const unfinished = [0, 1, 2, 3].filter(s => !state.finishedOrder.includes(s));
    unfinished.sort((a, b) => state.hands[a].length - state.hands[b].length);
    const order = state.finishedOrder.concat(unfinished);
    state.finishedOrder = order;
    state.lastFinishOrder = order.slice();

    const first = order[0];
    const winTeam = teamOf(first);
    const partnerRank = order.indexOf(partnerOf(first)) + 1; // 2, 3, or 4

    let levelGain = 1;
    let outcomeLabel = '头游+末游 (升1级)';
    if (partnerRank === 2) {
      levelGain = 3;
      outcomeLabel = '双下大胜 (升3级)';
    } else if (partnerRank === 3) {
      levelGain = 2;
      outcomeLabel = '单下获胜 (升2级)';
    }

    const oldLevel = state.teamLevels[winTeam];
    let newLevel = oldLevel;
    let matchWinner = null;

    if (oldLevel === 14) {
      // Playing A: must NOT have partner finish 4th to pass A and win the match!
      if (partnerRank <= 3) {
        matchWinner = winTeam;
        outcomeLabel = '成功过A，赢得整场冠军！';
      } else {
        outcomeLabel = '打A未过（对家末游），继续打A';
      }
    } else {
      newLevel = Math.min(14, oldLevel + levelGain);
      state.teamLevels[winTeam] = newLevel;
    }

    state.dealerTeam = winTeam;
    state.roundResult = {
      order,
      winTeam,
      partnerRank,
      levelGain: newLevel - oldLevel,
      oldLevel,
      newLevel,
      outcomeLabel,
      matchWinner
    };
    state.history.push(state.roundResult);
    state.phase = matchWinner ? 'MATCH_OVER' : 'ROUND_OVER';
  }

  Guandan.Game = {
    SEAT_NAMES,
    teamOf,
    partnerOf,
    createMatch,
    startRound,
    completeHumanReturn,
    applyMove
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
