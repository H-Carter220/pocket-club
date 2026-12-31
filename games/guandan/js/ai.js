/**
 * Master-Level Guandan (掼蛋) AI Engine
 * Features:
 * 1. Optimal Hand Decomposition & Wildcard (逢人配) Value Allocation
 * 2. Global Card Counting & Unbeatable Boss-Card Detection
 * 3. Endgame 1-Turn Finish & 2-Turn Guaranteed Lock Solver
 * 4. Team Coordination (顺对家 / 送对家 / 抢权送走)
 * 5. Positional Tactics (顶下家 / 卡上家 / 防报单报双)
 * 6. Disciplined Bomb Timing & Smart Tribute Return
 */
(function (root) {
  'use strict';

  const Guandan = (root.Guandan = root.Guandan || {});

  function getRules() {
    return Guandan.Rules;
  }

  /**
   * Build a card-counting tracker from the player's perspective.
   */
  function buildTracker(gameState, seat) {
    const R = getRules();
    const levelRank = gameState.levelRank;
    // Start with full 2-deck counts: ranks 2..14 have 8 cards each, 15 has 2, 16 has 2
    const unseen = new Map();
    for (let r = 2; r <= 14; r++) unseen.set(r, 8);
    unseen.set(15, 2);
    unseen.set(16, 2);
    let unseenWilds = 2;

    const markSeen = (card) => {
      unseen.set(card.rank, Math.max(0, (unseen.get(card.rank) || 0) - 1));
      if (R.isWildcard(card, levelRank)) unseenWilds = Math.max(0, unseenWilds - 1);
    };

    // Subtract own hand
    for (const c of gameState.hands[seat]) markSeen(c);
    // Subtract all played cards in current round
    for (const c of gameState.playedCards) markSeen(c);

    // Highest unseen non-bomb powers
    let maxUnseenSinglePower = 0;
    let maxUnseenPairPower = 0;
    let maxUnseenTriplePower = 0;

    for (let r = 2; r <= 16; r++) {
      const cnt = unseen.get(r) || 0;
      const p = R.rankPower(r, levelRank);
      if (cnt >= 1 && p > maxUnseenSinglePower) maxUnseenSinglePower = p;
      const effPair = r < 15 ? cnt + unseenWilds : cnt;
      if (effPair >= 2 && cnt >= 1 && p > maxUnseenPairPower) maxUnseenPairPower = p;
      if (r < 15 && cnt + unseenWilds >= 3 && cnt >= 1 && p > maxUnseenTriplePower) maxUnseenTriplePower = p;
    }

    return {
      unseen,
      unseenWilds,
      maxUnseenSinglePower,
      maxUnseenPairPower,
      maxUnseenTriplePower,
      isBossNonBomb(play) {
        if (!play || play.bombTier > 0) return false;
        if (play.type === R.PLAY_TYPES.SINGLE) return play.mainPower >= maxUnseenSinglePower;
        if (play.type === R.PLAY_TYPES.PAIR) return play.mainPower >= maxUnseenPairPower;
        if (play.type === R.PLAY_TYPES.TRIPLE || play.type === R.PLAY_TYPES.FULL_HOUSE) {
          return play.mainPower >= maxUnseenTriplePower;
        }
        if (play.type === R.PLAY_TYPES.STRAIGHT) return play.mainPower >= 14;
        if (play.type === R.PLAY_TYPES.TUBE) return play.mainPower >= 14;
        if (play.type === R.PLAY_TYPES.PLATE) return play.mainPower >= 14;
        return false;
      }
    };
  }

  /**
   * Fast, high-accuracy Hand Decomposition & Evaluator.
   * Evaluates how few turns a hand needs to go out and how strong its control/bombs are.
   */
  function evaluateHand(hand, levelRank, tracker) {
    const R = getRules();
    if (!hand || hand.length === 0) {
      return { score: 200, turns: 0, bombs: 0, controlCount: 0, singletons: 0 };
    }

    // Quick 1-turn check
    const wholePlay = R.identifyPlay(hand, levelRank);
    if (wholePlay) {
      const bombBonus = wholePlay.bombTier > 0 ? 25 + wholePlay.bombTier * 0.4 : 0;
      return {
        score: 120 + bombBonus + wholePlay.mainPower * 0.5,
        turns: 1,
        bombs: wholePlay.bombTier > 0 ? 1 : 0,
        controlCount: 1,
        singletons: wholePlay.type === R.PLAY_TYPES.SINGLE ? 1 : 0
      };
    }

    // Extract best wildcard + bomb/structure plans (branch over top wildcard allocations)
    const { wilds, byRank, bySuitRank } = R.groupHand(hand, levelRank);
    const wCount = wilds.length;

    // Candidate pre-extractions (e.g., Straight Flush using 0..wCount wilds, or Four Kings)
    const branches = [];
    // Branch 0: no straight-flush pre-extraction
    branches.push({ extracted: [], remHand: hand });

    // Check if any Straight Flush exists (huge value in Guandan: > 5-bomb!)
    for (const suit of R.SUITS) {
      const sm = bySuitRank.get(suit);
      for (let i = R.STRAIGHT_SEQS.length - 1; i >= 0; i--) {
        const seq = R.STRAIGHT_SEQS[i];
        const present = [];
        let missing = 0;
        for (const r of seq) {
          const list = sm.get(r);
          if (list && list.length > 0) present.push(list[0]);
          else missing++;
        }
        if (missing <= wCount && present.length >= 3) {
          const used = present.concat(wilds.slice(0, missing));
          const rem = R.removeCards(hand, used);
          branches.push({
            extracted: [{ type: R.PLAY_TYPES.STRAIGHT_FLUSH, bombTier: 55, mainPower: i + 5, cards: used }],
            remHand: rem
          });
          if (branches.length >= 4) break;
        }
      }
      if (branches.length >= 4) break;
    }

    let bestEval = null;
    for (const br of branches) {
      const res = scoreRemainingHand(br.remHand, br.extracted, levelRank, tracker);
      if (!bestEval || res.score > bestEval.score) {
        bestEval = res;
      }
    }
    return bestEval;
  }

  function scoreRemainingHand(hand, extracted, levelRank, tracker) {
    const R = getRules();
    const { wilds, byRank } = R.groupHand(hand, levelRank);
    let remWilds = wilds.length;

    // Clone rank counts (natural non-wild cards)
    const counts = new Map();
    for (const [r, list] of byRank.entries()) {
      counts.set(r, list.length);
    }

    let turns = extracted.length;
    let bombs = extracted.filter(e => e.bombTier > 0).length;
    let score = 0;
    let controlCount = bombs;

    for (const e of extracted) {
      if (e.type === R.PLAY_TYPES.STRAIGHT_FLUSH) {
        score += 38 + (e.mainPower - 5) * 0.6;
      }
    }

    // 1. Four Kings
    if ((counts.get(15) || 0) === 2 && (counts.get(16) || 0) === 2) {
      counts.set(15, 0);
      counts.set(16, 0);
      turns += 1;
      bombs += 1;
      controlCount += 1;
      score += 58;
    }

    // 2. Natural Bombs (4+ of a kind)
    const bombRanks = [];
    for (const [r, cnt] of counts.entries()) {
      if (r < 15 && cnt >= 4) {
        bombRanks.push({ r, cnt, p: R.rankPower(r, levelRank) });
      }
    }
    // Consider upgrading a natural 4-bomb or 3-of-a-kind with wildcards
    bombRanks.sort((a, b) => b.cnt - a.cnt || b.p - a.p);
    for (const b of bombRanks) {
      let sz = b.cnt;
      // If we have a 5-bomb + 1 wild -> 6-bomb (beats straight flush!)
      if (sz === 5 && remWilds >= 1) {
        sz += 1;
        remWilds -= 1;
      }
      counts.set(b.r, 0);
      turns += 1;
      bombs += 1;
      controlCount += 1;
      const tierScore = sz === 4 ? 22 : (sz === 5 ? 31 : (sz === 6 ? 44 : 52 + (sz - 7) * 6));
      score += tierScore + (b.p - 8) * 0.45;
    }

    // If we have a high triple (or any triple) and wildcards left, upgrading to a 4-bomb is usually strong
    if (remWilds >= 1) {
      const triples = [];
      for (const [r, cnt] of counts.entries()) {
        if (r < 15 && cnt === 3) triples.push({ r, p: R.rankPower(r, levelRank) });
      }
      triples.sort((a, b) => b.p - a.p);
      while (remWilds >= 1 && triples.length > 0) {
        const top = triples.shift();
        counts.set(top.r, 0);
        remWilds -= 1;
        turns += 1;
        bombs += 1;
        controlCount += 1;
        score += 22 + (top.p - 8) * 0.45;
      }
    }

    // 3. Plates (钢板: 2 consecutive triples)
    for (let i = R.PLATE_SEQS.length - 1; i >= 0; i--) {
      const [r1, r2] = R.PLATE_SEQS[i];
      if ((counts.get(r1) || 0) === 3 && (counts.get(r2) || 0) === 3) {
        counts.set(r1, 0);
        counts.set(r2, 0);
        turns += 1;
        score += 11 + i * 0.45;
        if (i >= 11) controlCount += 1;
      }
    }

    // 4. Tubes (木板: 3 consecutive pairs)
    for (let i = R.TUBE_SEQS.length - 1; i >= 0; i--) {
      const [r1, r2, r3] = R.TUBE_SEQS[i];
      if ((counts.get(r1) || 0) === 2 && (counts.get(r2) || 0) === 2 && (counts.get(r3) || 0) === 2) {
        counts.set(r1, 0);
        counts.set(r2, 0);
        counts.set(r3, 0);
        turns += 1;
        score += 10 + i * 0.4;
        if (i >= 10) controlCount += 1;
      }
    }

    // 5. Straights (顺子: prioritize using singletons to shed 5 cards in 1 turn!)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = R.STRAIGHT_SEQS.length - 1; i >= 0; i--) {
        const seq = R.STRAIGHT_SEQS[i];
        let ok = true;
        let singleHits = 0;
        let breaksTriple = false;
        for (const r of seq) {
          const c = counts.get(r) || 0;
          if (c < 1) { ok = false; break; }
          if (c === 1) singleHits++;
          if (c === 3) breaksTriple = true;
        }
        // Only form straight if it genuinely cleans up singletons/pairs without wrecking triples
        if (ok && singleHits >= 3 && !breaksTriple) {
          for (const r of seq) counts.set(r, counts.get(r) - 1);
          turns += 1;
          score += 8 + i * 0.4;
          if (i === R.STRAIGHT_SEQS.length - 1) controlCount += 1;
        }
      }
    }

    // 6. Collect remaining triples, pairs, and singletons
    const remTriples = [];
    const remPairs = [];
    const remSingles = [];

    for (const [r, cnt] of counts.entries()) {
      if (cnt <= 0) continue;
      const p = R.rankPower(r, levelRank);
      if (cnt === 3) remTriples.push({ r, p });
      else if (cnt === 2) remPairs.push({ r, p });
      else if (cnt === 1) remSingles.push({ r, p });
    }

    // Use remaining wildcards smartly: pair up a low singleton or upgrade a high pair to triple
    remPairs.sort((a, b) => a.p - b.p);
    remSingles.sort((a, b) => a.p - b.p);
    while (remWilds > 0) {
      // If we have a triple needing a pair, and a singleton -> turn singleton into pair!
      if (remTriples.length > remPairs.length && remSingles.length > 0 && remSingles[0].r < 15) {
        const s = remSingles.shift();
        remPairs.push(s);
        remWilds--;
        score += 4;
      } else if (remSingles.length > 0) {
        // Pair up the highest non-joker singleton or save as high single
        const nonJokerIdx = remSingles.findIndex(x => x.r < 15);
        if (nonJokerIdx >= 0) {
          const s = remSingles.splice(nonJokerIdx, 1)[0];
          remPairs.push(s);
          remWilds--;
          score += 5;
        } else {
          // Only jokers left; wildcard acts as level card single
          remSingles.push({ r: levelRank, p: 15 });
          remWilds--;
        }
      } else if (remPairs.length > 0 && remPairs[remPairs.length - 1].r < 15) {
        const p = remPairs.pop();
        remTriples.push(p);
        remWilds--;
        score += 4;
      } else {
        remSingles.push({ r: levelRank, p: 15 });
        remWilds--;
      }
    }

    // 7. Match Triples with smallest non-joker Pairs to form Full Houses (三带二 saves 1 turn per match!)
    remTriples.sort((a, b) => a.p - b.p);
    remPairs.sort((a, b) => a.p - b.p);

    const usedPairIndices = new Set();
    for (const t of remTriples) {
      let matched = false;
      for (let i = 0; i < remPairs.length; i++) {
        if (usedPairIndices.has(i)) continue;
        if (remPairs[i].r >= 15) continue; // Jokers cannot be in Full House
        // Don't waste a huge pair (like Level card pair) on a low triple unless few cards remain
        if (remPairs[i].p >= 15 && hand.length > 10) continue;
        usedPairIndices.add(i);
        matched = true;
        break;
      }
      turns += 1;
      if (matched) {
        score += 4 + (t.p - 8) * 0.5;
      } else {
        score += (t.p - 9) * 0.45;
      }
      if (tracker && t.p >= tracker.maxUnseenTriplePower) {
        controlCount += 1;
        score += 7;
      } else if (t.p >= 14) {
        score += 4;
      }
    }

    // 8. Remaining Pairs
    for (let i = 0; i < remPairs.length; i++) {
      if (usedPairIndices.has(i)) continue;
      const pr = remPairs[i];
      turns += 1;
      if (tracker && pr.p >= tracker.maxUnseenPairPower) {
        controlCount += 1;
        score += 8;
      } else if (pr.p >= 15) {
        controlCount += 1;
        score += 7;
      } else if (pr.p >= 13) {
        score += 2.5;
      } else if (pr.p <= 7) {
        score -= (8 - pr.p) * 0.7;
      }
    }

    // 9. Remaining Singletons
    let weakSingletons = 0;
    for (const s of remSingles) {
      turns += 1;
      if (tracker && s.p >= tracker.maxUnseenSinglePower) {
        controlCount += 1;
        score += 9;
      } else if (s.p >= 16) { // Small/Big Joker
        controlCount += 1;
        score += 8.5;
      } else if (s.p === 15) { // Level card
        score += 5.5;
      } else if (s.p === 14) { // Ace
        score += 2.5;
      } else if (s.p <= 9) {
        weakSingletons += 1;
        score -= (10 - s.p) * 1.1;
      }
    }

    // Core objective: fewer turns to empty hand is king!
    score -= turns * 17.5;
    // Bonus for having enough control cards relative to turns
    if (controlCount >= turns - 1 && turns <= 4) {
      score += 18;
    }

    return {
      score,
      turns,
      bombs,
      controlCount,
      singletons: remSingles.length,
      weakSingletons
    };
  }

  /**
   * Check for 1-turn finish or guaranteed 2-turn lock.
   */
  function findEndgameKillerMove(hand, targetPlay, levelRank, tracker) {
    const R = getRules();

    // 1. Can finish in 1 turn right now?
    const whole = R.identifyPlay(hand, levelRank, targetPlay);
    if (whole) {
      return { play: whole, reason: '冲刺收尾' };
    }

    // 2. If leading and hand size <= 12: check 2-turn guaranteed lock
    //    (Lead a bomb or unbeatable boss play, leaving a hand playable in 1 turn!)
    if (!targetPlay && hand.length <= 12) {
      const leads = R.generateLeadCandidates(hand, levelRank);
      let bestLock = null;
      for (const m of leads) {
        const rem = R.removeCards(hand, m.cards);
        if (rem.length === 0) return { play: m, reason: '冲刺收尾' };
        const remPlay = R.identifyPlay(rem, levelRank);
        if (!remPlay) continue;
        // Is `m` unbeatable (boss or bomb)?
        const isBoss = m.bombTier > 0 || tracker.isBossNonBomb(m);
        if (isBoss) {
          // Prefer leading non-bomb boss over bomb (or smaller bomb over larger bomb) to save firepower
          const priority = m.bombTier === 0 ? 1000 - m.mainPower : 500 - m.bombTier;
          if (!bestLock || priority > bestLock.priority) {
            bestLock = { play: m, priority, reason: m.bombTier > 0 ? '炸弹锁胜' : '大牌锁局' };
          }
        }
      }
      if (bestLock) return { play: bestLock.play, reason: bestLock.reason };
    }

    // 3. If following and hand size <= 12: check if a legal beating play leaves a 1-turn finish!
    if (targetPlay && hand.length <= 12) {
      const beats = R.findBeatingMoves(hand, targetPlay, levelRank);
      let bestFinishSetup = null;
      for (const m of beats) {
        const rem = R.removeCards(hand, m.cards);
        if (rem.length === 0) return { play: m, reason: '冲刺收尾' };
        const remPlay = R.identifyPlay(rem, levelRank);
        if (remPlay) {
          // Prefer non-bomb over bomb, or smaller bomb over larger bomb
          const priority = (m.bombTier === 0 ? 1000 : 600 - m.bombTier) + (remPlay.bombTier > 0 ? 50 : 0);
          if (!bestFinishSetup || priority > bestFinishSetup.priority) {
            bestFinishSetup = {
              play: m,
              priority,
              reason: m.bombTier > 0 ? '亮炸必走' : '接牌听胜'
            };
          }
        }
      }
      if (bestFinishSetup) return { play: bestFinishSetup.play, reason: bestFinishSetup.reason };
    }

    return null;
  }

  /**
   * Main AI Decision Entry Point.
   * Returns { play: Play | null, reason: string }
   */
  function chooseMove(gameState, seat, difficulty) {
    const level = difficulty || 'master';
    if (level === 'naive') {
      return chooseNaiveMove(gameState, seat);
    }

    const R = getRules();
    const hand = gameState.hands[seat];
    const levelRank = gameState.levelRank;
    const targetPlay = gameState.currentTrick ? gameState.currentTrick.play : null;
    const trickOwner = gameState.currentTrick ? gameState.currentTrick.seat : -1;

    const partner = (seat + 2) % 4;
    const nextOpp = (seat + 1) % 4;
    const prevOpp = (seat + 3) % 4;

    const myCount = hand.length;
    const partnerCount = gameState.hands[partner].length;
    const nextOppCount = gameState.hands[nextOpp].length;
    const prevOppCount = gameState.hands[prevOpp].length;
    const minOppCount = Math.min(
      nextOppCount > 0 ? nextOppCount : 99,
      prevOppCount > 0 ? prevOppCount : 99
    );

    const tracker = buildTracker(gameState, seat);

    // Step 1: Endgame killer solver (1-turn win or 2-turn lock)
    const killer = findEndgameKillerMove(hand, targetPlay, levelRank, tracker);
    if (killer) return killer;

    const beforeEval = evaluateHand(hand, levelRank, tracker);
    const isPartnerActive = partnerCount > 0;
    const partnerAlmostOut = isPartnerActive && partnerCount <= 4;
    const assistPartnerMode = isPartnerActive && (
      partnerCount <= 3 ||
      (partnerCount <= 6 && myCount >= partnerCount + 5 && beforeEval.turns >= 4)
    );

    // =========================================================================
    // CASE A: LEADING A NEW TRICK (targetPlay === null)
    // =========================================================================
    if (!targetPlay) {
      const candidates = R.generateLeadCandidates(hand, levelRank);
      if (candidates.length === 0) return { play: null, reason: '无牌可出' };

      let bestMove = null;
      let bestScore = -Infinity;
      let bestReason = '顺出牌型';

      for (const m of candidates) {
        const rem = R.removeCards(hand, m.cards);
        const afterEval = evaluateHand(rem, levelRank, tracker);
        const delta = afterEval.score - beforeEval.score;

        let tactical = 0;
        let reason = '优化牌型';

        // 1. Strongly avoid leading bombs unless we are near endgame (<= 2 turns left)
        if (m.bombTier > 0) {
          if (afterEval.turns <= 2 && afterEval.controlCount >= 1) {
            tactical += 5;
            reason = '炸弹抢攻';
          } else {
            tactical -= (38 + m.bombTier * 0.5);
            reason = '强行出炸';
          }
        } else {
          // 2. Prefer shedding multi-card structures (Full House, Tube, Plate, Straight) early/mid-game
          if (m.type === R.PLAY_TYPES.PLATE || m.type === R.PLAY_TYPES.TUBE) {
            tactical += 11;
            reason = '先走连牌';
          } else if (m.type === R.PLAY_TYPES.STRAIGHT || m.type === R.PLAY_TYPES.FULL_HOUSE) {
            tactical += 8;
            reason = '顺出结构牌';
          } else if (m.type === R.PLAY_TYPES.TRIPLE) {
            tactical += 3;
          } else if (m.type === R.PLAY_TYPES.PAIR) {
            tactical += 2;
          }

          // Prefer leading lower/medium cards over burning top control cards (unless locking)
          if (m.mainPower <= 10) {
            tactical += (11 - m.mainPower) * 0.7;
          } else if (m.mainPower >= 15 && afterEval.turns > 2) {
            tactical -= (m.mainPower - 13) * 3.5;
          }
        }

        // 3. Wildcard discipline: don't burn wildcards on ordinary low leads
        if ((m.wildUsed || 0) > 0 && m.bombTier === 0 && afterEval.turns > 2) {
          tactical -= 14 * m.wildUsed;
        }

        // 4. Partner Assist Mode (送对家走牌!)
        if (assistPartnerMode && m.bombTier === 0) {
          if (partnerCount === 1 && m.type === R.PLAY_TYPES.SINGLE && m.mainPower <= 12) {
            tactical += 26 - m.mainPower * 0.8;
            reason = '送对家单张';
          } else if (partnerCount === 2 && m.type === R.PLAY_TYPES.PAIR && m.mainPower <= 12) {
            tactical += 26 - m.mainPower * 0.8;
            reason = '送对家对子';
          } else if (partnerCount === 3 && (m.type === R.PLAY_TYPES.TRIPLE || m.type === R.PLAY_TYPES.PAIR) && m.mainPower <= 12) {
            tactical += 18;
            reason = '送对家走牌';
          } else if (partnerCount === 5 && (m.type === R.PLAY_TYPES.FULL_HOUSE || m.type === R.PLAY_TYPES.STRAIGHT) && m.mainPower <= 12) {
            tactical += 18;
            reason = '送对家结构牌';
          }
        }

        // 5. Opponent Danger Guard (防下家报单/报双!)
        if (nextOppCount === 1) {
          if (m.type === R.PLAY_TYPES.SINGLE) {
            if (tracker.isBossNonBomb(m)) {
              tactical += 6;
              reason = '大单顶下家';
            } else {
              tactical -= 34; // Never feed a small single to a 1-card next opponent!
            }
          } else if (m.bombTier === 0) {
            tactical += 10;
            reason = '出连牌防下家';
          }
        } else if (nextOppCount === 2) {
          if (m.type === R.PLAY_TYPES.PAIR && !tracker.isBossNonBomb(m) && m.mainPower < 14) {
            tactical -= 24;
          }
        }

        // Pro difficulty adds slight noise so Master is noticeably sharper
        const noise = level === 'pro' ? (Math.random() - 0.5) * 6 : 0;
        const total = delta + tactical + noise;

        if (total > bestScore) {
          bestScore = total;
          bestMove = m;
          bestReason = reason;
        }
      }

      return { play: bestMove, reason: bestReason };
    }

    // =========================================================================
    // CASE B: FOLLOWING AN EXISTING PLAY (targetPlay !== null)
    // =========================================================================
    const beatingMoves = R.findBeatingMoves(hand, targetPlay, levelRank);
    if (beatingMoves.length === 0) {
      return { play: null, reason: '要不起' };
    }

    const partnerOwnsTrick = (trickOwner === partner);
    const oppOwnsTrick = !partnerOwnsTrick;

    // 1. Respect Partner's Trick (顺对家原则 — Guandan's golden rule!)
    if (partnerOwnsTrick) {
      // If partner played a bomb, high card, or partner is close to winning -> ALWAYS PASS!
      if (targetPlay.bombTier > 0 || partnerCount <= 8) {
        return { play: null, reason: '让对家控场' };
      }
      const isStrongPartnerPlay =
        (targetPlay.type === R.PLAY_TYPES.SINGLE && targetPlay.mainPower >= 12) ||
        (targetPlay.type === R.PLAY_TYPES.PAIR && targetPlay.mainPower >= 10) ||
        (targetPlay.type === R.PLAY_TYPES.TRIPLE && targetPlay.mainPower >= 9) ||
        (targetPlay.type === R.PLAY_TYPES.FULL_HOUSE && targetPlay.mainPower >= 9) ||
        (targetPlay.type === R.PLAY_TYPES.STRAIGHT && targetPlay.mainPower >= 10) ||
        (targetPlay.type === R.PLAY_TYPES.TUBE && targetPlay.mainPower >= 8) ||
        (targetPlay.type === R.PLAY_TYPES.PLATE && targetPlay.mainPower >= 8);

      if (isStrongPartnerPlay) {
        return { play: null, reason: '让对家控场' };
      }

      // Partner played a small card: only overtake if nextOpp is dangerous OR I am way faster
      const shouldTakeOver = (nextOppCount <= 5) || (myCount <= 7 && partnerCount >= 12);
      if (!shouldTakeOver) {
        return { play: null, reason: '顺对家过牌' };
      }
    }

    // 2. Compute urgency of stopping opponents
    const ownerCount = trickOwner >= 0 ? gameState.hands[trickOwner].length : 27;
    let urgency = 0;
    if (oppOwnsTrick) {
      if (ownerCount <= 2) urgency = 48;
      else if (ownerCount <= 4) urgency = 32;
      else if (ownerCount <= 6) urgency = 18;
      else if (minOppCount <= 4) urgency = 22;
      else if (targetPlay.length >= 5) urgency = 10; // Don't let opponent freely dump 5-6 card structures
      else urgency = 5;
    }

    // Baseline score for PASSING
    // Passing keeps hand intact (delta = 0), but loses tempo when opponent is dangerous
    let passScore = 0;
    if (oppOwnsTrick) {
      passScore -= urgency;
      // If partner is next after me (i.e. prevOpp played? No: seat order is 0->1->2->3->0.
      // Next player after `seat` is `nextOpp`. `partner` is 2 seats away!)
      // If `trickOwner === nextOpp` and `partner` already passed, only I can stop `nextOpp`!
      if (trickOwner === nextOpp) {
        passScore -= 8;
      }
      // If I am very close to winning myself, giving up lead hurts
      if (beforeEval.turns <= 3) {
        passScore -= 12;
      }
    } else {
      // Partner owns trick and we are considering overtaking: high bar to pass
      passScore = 10;
    }

    let bestMove = null;
    let bestScore = passScore;
    let bestReason = partnerOwnsTrick ? '顺对家过牌' : '留力过牌';

    for (const m of beatingMoves) {
      // Never bomb partner's card (1-turn win already handled above)
      if (partnerOwnsTrick && m.bombTier > 0) continue;

      const rem = R.removeCards(hand, m.cards);
      const afterEval = evaluateHand(rem, levelRank, tracker);
      const delta = afterEval.score - beforeEval.score;

      let tactical = 0;
      let reason = '压制对手';

      // Value of seizing the lead
      const tempoGain = 11 + (beforeEval.turns <= 4 ? 7 : 0) + (partnerAlmostOut ? 12 : 0);
      tactical += tempoGain;

      // Bomb discipline
      if (m.bombTier > 0) {
        // Base cost of spending a bomb
        const bombCost = 26 + (m.bombTier - 40) * 0.45;
        tactical -= bombCost;
        reason = '果断亮炸';

        // Justified bomb scenarios:
        if (ownerCount <= 4) {
          tactical += 26;
          reason = '亮炸拦头游';
        } else if (afterEval.turns <= 2) {
          tactical += 24;
          reason = '亮炸冲刺';
        } else if (partnerAlmostOut && partnerCount <= 2) {
          tactical += 18;
          reason = '抢权送对家';
        } else if (targetPlay.bombTier > 0 && m.bombTier <= targetPlay.bombTier + 15 && ownerCount <= 10) {
          tactical += 16;
          reason = '反炸压制';
        }
      } else {
        // Non-bomb follow tactics
        // Wildcard conservation
        if ((m.wildUsed || 0) > 0 && urgency < 25 && afterEval.turns > 2) {
          tactical -= 16 * m.wildUsed;
        }

        // Positional: 顶下家 (when nextOpp is strong/dangerous, prefer a moderately high card over a tiny beat)
        if (nextOppCount <= 5 && m.type === R.PLAY_TYPES.SINGLE) {
          if (m.mainPower >= 13) {
            tactical += 6;
            reason = '顶住下家';
          } else if (nextOppCount === 1 && !tracker.isBossNonBomb(m)) {
            tactical -= 14;
          }
        } else if (partnerOwnsTrick) {
          reason = '接牌顶下家';
        } else {
          // Normally prefer winning cleanly without over-spending a Joker/Level card on a tiny card
          const overSpend = m.mainPower - targetPlay.mainPower;
          if (m.mainPower >= 15 && targetPlay.mainPower <= 10 && urgency < 18) {
            tactical -= overSpend * 0.9;
          }
        }

        // Bonus for playing a Boss card (guarantees regaining control!)
        if (tracker.isBossNonBomb(m)) {
          tactical += 5;
        }
      }

      const noise = level === 'pro' ? (Math.random() - 0.5) * 6 : 0;
      const total = delta + tactical + noise;

      if (total > bestScore) {
        bestScore = total;
        bestMove = m;
        bestReason = reason;
      }
    }

    return { play: bestMove, reason: bestReason };
  }

  /**
   * Naive baseline AI (strictly for automated strength benchmarking).
   * Always plays smallest legal single/move, or passes if only bombs remain early.
   */
  function chooseNaiveMove(gameState, seat) {
    const R = getRules();
    const hand = gameState.hands[seat];
    const levelRank = gameState.levelRank;
    const targetPlay = gameState.currentTrick ? gameState.currentTrick.play : null;

    if (!targetPlay) {
      const leads = R.generateLeadCandidates(hand, levelRank);
      // Naive: sort by non-bomb first, then smallest mainPower
      leads.sort((a, b) => {
        if ((a.bombTier > 0) !== (b.bombTier > 0)) return a.bombTier - b.bombTier;
        return a.mainPower - b.mainPower;
      });
      return { play: leads[0] || null, reason: '基础出牌' };
    }

    const beats = R.findBeatingMoves(hand, targetPlay, levelRank);
    if (beats.length === 0) return { play: null, reason: '过牌' };
    beats.sort((a, b) => {
      if ((a.bombTier > 0) !== (b.bombTier > 0)) return a.bombTier - b.bombTier;
      return a.mainPower - b.mainPower;
    });
    // Naive skips bomb unless hand <= 6
    if (beats[0].bombTier > 0 && hand.length > 6) {
      return { play: null, reason: '过牌' };
    }
    return { play: beats[0], reason: '基础压牌' };
  }

  /**
   * Smart Tribute Return (还贡):
   * Must return a card with natural rank <= 10 (and not a wildcard/joker).
   * Picks the card whose removal maximizes remaining hand evaluation,
   * while slightly avoiding giving away 5 or 10 (prime straight connectors).
   */
  function chooseTributeReturn(hand, levelRank) {
    const R = getRules();
    const legal = hand.filter(c => c.rank <= 10 && !R.isWildcard(c, levelRank));
    const pool = legal.length > 0 ? legal : hand.filter(c => !R.isWildcard(c, levelRank));
    if (pool.length === 0) return hand[0];

    let bestCard = pool[0];
    let bestScore = -Infinity;
    for (const c of pool) {
      const rem = R.removeCards(hand, [c]);
      const ev = evaluateHand(rem, levelRank, null);
      // Slightly avoid giving away 5 or 10 (most useful for opponent straights)
      const straightTax = (c.rank === 5 || c.rank === 10) ? -2.5 : 0;
      const sc = ev.score + straightTax;
      if (sc > bestScore) {
        bestScore = sc;
        bestCard = c;
      }
    }
    return bestCard;
  }

  /**
   * Find the mandatory tribute card (进贡):
   * Largest non-wildcard card in hand (by rankPower).
   */
  function getMandatoryTributeCard(hand, levelRank) {
    const R = getRules();
    const eligible = hand.filter(c => !R.isWildcard(c, levelRank));
    const sorted = R.sortHandByPower(eligible.length > 0 ? eligible : hand, levelRank);
    return sorted[0];
  }

  Guandan.AI = {
    buildTracker,
    evaluateHand,
    chooseMove,
    chooseTributeReturn,
    getMandatoryTributeCard
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
