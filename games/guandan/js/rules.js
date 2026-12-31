/**
 * Guandan (掼蛋) Complete Rules Engine
 * Supports 2 decks (108 cards), dynamic level rank, Red Heart Wildcards (逢人配),
 * all 11 standard play types (Single, Pair, Triple, Full House, Straight, Tube, Plate,
 * 4..10-card Bombs, Straight Flush, Four Kings), comparison, and move generation.
 */
(function (root) {
  'use strict';

  const Guandan = (root.Guandan = root.Guandan || {});

  const SUITS = ['S', 'H', 'C', 'D']; // Spade, Heart, Club, Diamond; Jokers use 'J'
  const SUIT_SYMBOLS = { S: '♠', H: '♥', C: '♣', D: '♦', J: '' };
  const RANK_LABELS = {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
    11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '小王', 16: '大王'
  };

  const PLAY_TYPES = {
    SINGLE: 'SINGLE',
    PAIR: 'PAIR',
    TRIPLE: 'TRIPLE',
    FULL_HOUSE: 'FULL_HOUSE',
    STRAIGHT: 'STRAIGHT',
    TUBE: 'TUBE',             // 木板 / 3连对
    PLATE: 'PLATE',           // 钢板 / 2连三张
    BOMB: 'BOMB',             // 4~10张炸弹
    STRAIGHT_FLUSH: 'STRAIGHT_FLUSH', // 同花顺 (介于5炸与6炸之间)
    FOUR_KINGS: 'FOUR_KINGS'  // 天王炸 (4王)
  };

  const PLAY_TYPE_NAMES = {
    SINGLE: '单张',
    PAIR: '对子',
    TRIPLE: '三同张',
    FULL_HOUSE: '三带二',
    STRAIGHT: '顺子',
    TUBE: '木板(三连对)',
    PLATE: '钢板(二连三)',
    BOMB: '炸弹',
    STRAIGHT_FLUSH: '同花顺',
    FOUR_KINGS: '天王炸'
  };

  // All valid 5-card straight sequences (natural ranks, A=14 can act as 1)
  const STRAIGHT_SEQS = [
    [14, 2, 3, 4, 5],
    [2, 3, 4, 5, 6],
    [3, 4, 5, 6, 7],
    [4, 5, 6, 7, 8],
    [5, 6, 7, 8, 9],
    [6, 7, 8, 9, 10],
    [7, 8, 9, 10, 11],
    [8, 9, 10, 11, 12],
    [9, 10, 11, 12, 13],
    [10, 11, 12, 13, 14]
  ];

  // All valid 3-consecutive-pair sequences (Tube / 木板)
  const TUBE_SEQS = [
    [14, 2, 3],
    [2, 3, 4],
    [3, 4, 5],
    [4, 5, 6],
    [5, 6, 7],
    [6, 7, 8],
    [7, 8, 9],
    [8, 9, 10],
    [9, 10, 11],
    [10, 11, 12],
    [11, 12, 13],
    [12, 13, 14]
  ];

  // All valid 2-consecutive-triple sequences (Plate / 钢板)
  const PLATE_SEQS = [
    [14, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 8],
    [8, 9],
    [9, 10],
    [10, 11],
    [11, 12],
    [12, 13],
    [13, 14]
  ];

  function createDeck() {
    const deck = [];
    let id = 1;
    for (let copy = 0; copy < 2; copy++) {
      for (const suit of SUITS) {
        for (let rank = 2; rank <= 14; rank++) {
          deck.push({ id: id++, suit, rank, copy });
        }
      }
      deck.push({ id: id++, suit: 'J', rank: 15, copy }); // Small Joker
      deck.push({ id: id++, suit: 'J', rank: 16, copy }); // Big Joker
    }
    return deck;
  }

  function shuffleDeck(deck, rng) {
    const rand = rng || Math.random;
    const arr = deck.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function isWildcard(card, levelRank) {
    return card.suit === 'H' && card.rank === levelRank;
  }

  function isJoker(card) {
    return card.rank === 15 || card.rank === 16;
  }

  /**
   * Power of a single rank under the current levelRank:
   * BigJoker(17) > SmallJoker(16) > LevelRank(15) > A(14) > K(13) > ... > 2(2)
   */
  function rankPower(rank, levelRank) {
    if (rank === 16) return 17;
    if (rank === 15) return 16;
    if (rank === levelRank) return 15;
    return rank;
  }

  function cardPower(card, levelRank) {
    return rankPower(card.rank, levelRank);
  }

  function sortHandByPower(hand, levelRank) {
    const suitOrder = { H: 4, S: 3, D: 2, C: 1, J: 5 };
    return hand.slice().sort((a, b) => {
      const wa = isWildcard(a, levelRank) ? 1 : 0;
      const wb = isWildcard(b, levelRank) ? 1 : 0;
      const pa = cardPower(a, levelRank);
      const pb = cardPower(b, levelRank);
      if (pa !== pb) return pb - pa;
      if (wa !== wb) return wb - wa;
      if (suitOrder[a.suit] !== suitOrder[b.suit]) return suitOrder[b.suit] - suitOrder[a.suit];
      return a.id - b.id;
    });
  }

  function getBombTier(type, length) {
    if (type === PLAY_TYPES.FOUR_KINGS) return 200;
    if (type === PLAY_TYPES.STRAIGHT_FLUSH) return 55;
    if (type === PLAY_TYPES.BOMB) {
      if (length === 4) return 40;
      if (length === 5) return 50;
      return length * 10; // 6->60, 7->70, 8->80, 9->90, 10->100
    }
    return 0;
  }

  function isBombPlay(play) {
    return play && getBombTier(play.type, play.length) > 0;
  }

  function makePlay(type, mainPower, cards, extra) {
    const length = cards.length;
    const bombTier = getBombTier(type, length);
    return Object.assign({
      type,
      mainPower,
      length,
      bombTier,
      cards: cards.slice()
    }, extra || {});
  }

  /**
   * Compare two plays of the same type or bomb tiers.
   * Returns true iff `candidate` strictly beats `target`.
   */
  function canBeat(candidate, target) {
    if (!candidate) return false;
    if (!target) return true;
    if (candidate.bombTier > 0 || target.bombTier > 0) {
      if (candidate.bombTier !== target.bombTier) {
        return candidate.bombTier > target.bombTier;
      }
      return candidate.mainPower > target.mainPower;
    }
    if (candidate.type !== target.type) return false;
    if (candidate.length !== target.length) return false;
    return candidate.mainPower > target.mainPower;
  }

  /**
   * Identify ALL valid interpretations of `cards` (considering Red Heart Wildcards).
   * Returns array of Play objects sorted from strongest to weakest.
   */
  function identifyAllPlays(cards, levelRank) {
    if (!cards || cards.length === 0) return [];
    const n = cards.length;
    const wilds = [];
    const normals = [];
    for (const c of cards) {
      if (isWildcard(c, levelRank)) wilds.push(c);
      else normals.push(c);
    }
    const w = wilds.length;
    const results = [];

    // Helper: rank counts of non-wild cards
    const rankCounts = new Map();
    let hasJoker = false;
    for (const c of normals) {
      if (isJoker(c)) hasJoker = true;
      rankCounts.set(c.rank, (rankCounts.get(c.rank) || 0) + 1);
    }
    const distinctRanks = Array.from(rankCounts.keys());

    // 1. SINGLE (1)
    if (n === 1) {
      const c = cards[0];
      results.push(makePlay(PLAY_TYPES.SINGLE, cardPower(c, levelRank), cards, {
        mainRank: c.rank
      }));
      return results;
    }

    // 2. PAIR (2)
    if (n === 2) {
      if (w === 2) {
        results.push(makePlay(PLAY_TYPES.PAIR, rankPower(levelRank, levelRank), cards, { mainRank: levelRank }));
      } else if (w === 1) {
        // Wildcard cannot pair with Jokers
        if (!hasJoker) {
          const r = normals[0].rank;
          results.push(makePlay(PLAY_TYPES.PAIR, rankPower(r, levelRank), cards, { mainRank: r }));
        }
      } else {
        if (distinctRanks.length === 1) {
          const r = distinctRanks[0];
          results.push(makePlay(PLAY_TYPES.PAIR, rankPower(r, levelRank), cards, { mainRank: r }));
        }
      }
      return results;
    }

    // 3. TRIPLE (3)
    if (n === 3) {
      if (!hasJoker) {
        if (distinctRanks.length === 1) {
          const r = distinctRanks[0];
          results.push(makePlay(PLAY_TYPES.TRIPLE, rankPower(r, levelRank), cards, { mainRank: r }));
        } else if (distinctRanks.length === 0) {
          // Impossible with 2 wildcards max, but safe
          results.push(makePlay(PLAY_TYPES.TRIPLE, rankPower(levelRank, levelRank), cards, { mainRank: levelRank }));
        }
      }
      return results;
    }

    // 4. FOUR_KINGS (4)
    if (n === 4 && w === 0) {
      const sj = rankCounts.get(15) || 0;
      const bj = rankCounts.get(16) || 0;
      if (sj === 2 && bj === 2) {
        results.push(makePlay(PLAY_TYPES.FOUR_KINGS, 100, cards));
        return results;
      }
    }

    // 5. BOMB (4..10 of a kind, no jokers)
    if (n >= 4 && !hasJoker) {
      if (distinctRanks.length === 1) {
        const r = distinctRanks[0];
        results.push(makePlay(PLAY_TYPES.BOMB, rankPower(r, levelRank), cards, { mainRank: r }));
      }
    }

    // 6. Length 5: STRAIGHT_FLUSH, STRAIGHT, FULL_HOUSE
    if (n === 5) {
      // 6a. FULL_HOUSE (3 + 2, no jokers — wait: in Guandan, pair of Jokers CANNOT be in a full house?
      // Standard Guandan rules: Jokers can NEVER be part of a Full House, Triple, Straight, Tube, Plate!)
      if (!hasJoker && distinctRanks.length <= 2) {
        const bestFH = matchFullHouse(normals, w, levelRank);
        if (bestFH) {
          results.push(makePlay(PLAY_TYPES.FULL_HOUSE, rankPower(bestFH.tripleRank, levelRank), cards, {
            mainRank: bestFH.tripleRank,
            pairRank: bestFH.pairRank
          }));
        }
      }

      // 6b. STRAIGHT_FLUSH & STRAIGHT (no jokers, all normal ranks distinct)
      if (!hasJoker && distinctRanks.length === normals.length) {
        // Check if all normals share one suit (for Straight Flush)
        let sameSuit = true;
        const baseSuit = normals.length > 0 ? normals[0].suit : 'H';
        for (let i = 1; i < normals.length; i++) {
          if (normals[i].suit !== baseSuit) {
            sameSuit = false;
            break;
          }
        }

        // Find highest matching sequence
        let bestSeqIndex = -1;
        for (let i = STRAIGHT_SEQS.length - 1; i >= 0; i--) {
          const seq = STRAIGHT_SEQS[i];
          let ok = true;
          for (const r of distinctRanks) {
            if (!seq.includes(r)) {
              ok = false;
              break;
            }
          }
          if (ok) {
            bestSeqIndex = i;
            break;
          }
        }

        if (bestSeqIndex >= 0) {
          const highPower = bestSeqIndex + 5; // 5 (A2345) .. 14 (10JQKA)
          if (sameSuit) {
            results.push(makePlay(PLAY_TYPES.STRAIGHT_FLUSH, highPower, cards, {
              seqIndex: bestSeqIndex,
              suit: baseSuit
            }));
          } else {
            results.push(makePlay(PLAY_TYPES.STRAIGHT, highPower, cards, {
              seqIndex: bestSeqIndex
            }));
          }
        }
      }
    }

    // 7. Length 6: TUBE (3 consecutive pairs) & PLATE (2 consecutive triples)
    if (n === 6 && !hasJoker) {
      // 7a. PLATE (2 consecutive triples)
      if (distinctRanks.length <= 2) {
        for (let i = PLATE_SEQS.length - 1; i >= 0; i--) {
          const seq = PLATE_SEQS[i];
          let ok = true;
          let need = 0;
          for (const r of distinctRanks) {
            if (!seq.includes(r)) { ok = false; break; }
          }
          if (!ok) continue;
          for (const r of seq) {
            const cnt = rankCounts.get(r) || 0;
            if (cnt > 3) { ok = false; break; }
            need += (3 - cnt);
          }
          if (ok && need === w) {
            results.push(makePlay(PLAY_TYPES.PLATE, i + 2, cards, { seqIndex: i }));
            break;
          }
        }
      }

      // 7b. TUBE (3 consecutive pairs)
      if (distinctRanks.length <= 3) {
        for (let i = TUBE_SEQS.length - 1; i >= 0; i--) {
          const seq = TUBE_SEQS[i];
          let ok = true;
          let need = 0;
          for (const r of distinctRanks) {
            if (!seq.includes(r)) { ok = false; break; }
          }
          if (!ok) continue;
          for (const r of seq) {
            const cnt = rankCounts.get(r) || 0;
            if (cnt > 2) { ok = false; break; }
            need += (2 - cnt);
          }
          if (ok && need === w) {
            results.push(makePlay(PLAY_TYPES.TUBE, i + 3, cards, { seqIndex: i }));
            break;
          }
        }
      }
    }

    // Sort strongest interpretation first (bombs highest, then mainPower)
    results.sort((a, b) => {
      if (a.bombTier !== b.bombTier) return b.bombTier - a.bombTier;
      return b.mainPower - a.mainPower;
    });
    return results;
  }

  function matchFullHouse(normals, w, levelRank) {
    const counts = new Map();
    for (const c of normals) counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
    const ranks = Array.from(counts.keys());
    if (ranks.length === 0 || ranks.length > 2) return null;

    if (ranks.length === 1) {
      // Only possible if w===2 and normals has 3 of same rank? Wait: 3 + 2 wilds is a 5-bomb,
      // and can also be interpreted as Full House (triple=r, pair=levelRank) if needed,
      // or if normals has 3 of r and 2 wilds -> triple r, pair levelRank.
      const r = ranks[0];
      if (counts.get(r) === 3 && w === 2) {
        return { tripleRank: r, pairRank: levelRank };
      }
      return null;
    }

    // ranks.length === 2
    const [r1, r2] = ranks;
    const c1 = counts.get(r1);
    const c2 = counts.get(r2);
    const options = [];
    // Option A: r1 is triple, r2 is pair
    if (c1 <= 3 && c2 <= 2 && (3 - c1) + (2 - c2) === w) {
      options.push({ tripleRank: r1, pairRank: r2, power: rankPower(r1, levelRank) });
    }
    // Option B: r2 is triple, r1 is pair
    if (c2 <= 3 && c1 <= 2 && (3 - c2) + (2 - c1) === w) {
      options.push({ tripleRank: r2, pairRank: r1, power: rankPower(r2, levelRank) });
    }
    if (options.length === 0) return null;
    options.sort((a, b) => b.power - a.power);
    return options[0];
  }

  /**
   * Identify the best play for `cards`, optionally constrained to beat `targetPlay`.
   */
  function identifyPlay(cards, levelRank, targetPlay) {
    const all = identifyAllPlays(cards, levelRank);
    if (all.length === 0) return null;
    if (!targetPlay) return all[0];
    for (const p of all) {
      if (canBeat(p, targetPlay)) return p;
    }
    return null;
  }

  /**
   * Group hand into normal cards by rank, wildcards, and by suit.
   */
  function groupHand(hand, levelRank) {
    const wilds = [];
    const byRank = new Map();
    const bySuitRank = new Map(); // suit -> Map(rank -> cards[])

    for (const s of SUITS) bySuitRank.set(s, new Map());

    for (const c of hand) {
      if (isWildcard(c, levelRank)) {
        wilds.push(c);
      } else {
        if (!byRank.has(c.rank)) byRank.set(c.rank, []);
        byRank.get(c.rank).push(c);
        if (c.suit !== 'J') {
          const sm = bySuitRank.get(c.suit);
          if (!sm.has(c.rank)) sm.set(c.rank, []);
          sm.get(c.rank).push(c);
        }
      }
    }
    return { wilds, byRank, bySuitRank };
  }

  /**
   * Generate all distinct bomb plays (4..10 bombs, Straight Flushes, Four Kings) from `hand`.
   */
  function generateBombs(hand, levelRank) {
    const { wilds, byRank, bySuitRank } = groupHand(hand, levelRank);
    const wCount = wilds.length;
    const moves = [];

    // 1. Four Kings
    const sjs = byRank.get(15) || [];
    const bjs = byRank.get(16) || [];
    if (sjs.length === 2 && bjs.length === 2) {
      moves.push(makePlay(PLAY_TYPES.FOUR_KINGS, 100, [...sjs, ...bjs]));
    }

    // 2. N-of-a-kind Bombs (4..10)
    for (const [rank, cards] of byRank.entries()) {
      if (rank >= 15) continue;
      const cLen = cards.length;
      for (let useW = 0; useW <= wCount; useW++) {
        const total = cLen + useW;
        if (total >= 4) {
          // Also allow exact sizes 4..total (e.g., if you have 5 natural cards, you could play 4 or 5)
          const minNat = Math.max(1, 4 - useW);
          for (let nat = minNat; nat <= cLen; nat++) {
            const sz = nat + useW;
            if (sz >= 4) {
              const chosen = cards.slice(0, nat).concat(wilds.slice(0, useW));
              moves.push(makePlay(PLAY_TYPES.BOMB, rankPower(rank, levelRank), chosen, {
                mainRank: rank,
                wildUsed: useW
              }));
            }
          }
        }
      }
    }

    // 3. Straight Flushes (5 consecutive same suit, with 0..wCount wilds)
    for (const suit of SUITS) {
      const sm = bySuitRank.get(suit);
      for (let i = 0; i < STRAIGHT_SEQS.length; i++) {
        const seq = STRAIGHT_SEQS[i];
        const present = [];
        let missing = 0;
        for (const r of seq) {
          const list = sm.get(r);
          if (list && list.length > 0) present.push(list[0]);
          else missing++;
        }
        if (missing <= wCount && present.length >= 3) {
          const chosen = present.concat(wilds.slice(0, missing));
          moves.push(makePlay(PLAY_TYPES.STRAIGHT_FLUSH, i + 5, chosen, {
            seqIndex: i,
            suit,
            wildUsed: missing
          }));
        }
      }
    }

    return deduplicatePlays(moves);
  }

  /**
   * Generate non-bomb plays of a specific `type` (optionally with minPower filter).
   */
  function generatePlaysOfType(hand, type, levelRank, minPower) {
    const threshold = minPower !== undefined ? minPower : -1;
    const { wilds, byRank } = groupHand(hand, levelRank);
    const wCount = wilds.length;
    const moves = [];

    if (type === PLAY_TYPES.SINGLE) {
      for (const [rank, cards] of byRank.entries()) {
        const p = rankPower(rank, levelRank);
        if (p > threshold) {
          moves.push(makePlay(PLAY_TYPES.SINGLE, p, [cards[0]], { mainRank: rank, wildUsed: 0 }));
        }
      }
      if (wCount > 0) {
        const p = rankPower(levelRank, levelRank);
        if (p > threshold) {
          moves.push(makePlay(PLAY_TYPES.SINGLE, p, [wilds[0]], { mainRank: levelRank, wildUsed: 1 }));
        }
      }
    } else if (type === PLAY_TYPES.PAIR) {
      for (const [rank, cards] of byRank.entries()) {
        const p = rankPower(rank, levelRank);
        if (p <= threshold) continue;
        if (cards.length >= 2) {
          moves.push(makePlay(PLAY_TYPES.PAIR, p, cards.slice(0, 2), { mainRank: rank, wildUsed: 0 }));
        } else if (cards.length === 1 && wCount >= 1 && rank < 15) {
          moves.push(makePlay(PLAY_TYPES.PAIR, p, [cards[0], wilds[0]], { mainRank: rank, wildUsed: 1 }));
        }
      }
      if (wCount >= 2) {
        const p = rankPower(levelRank, levelRank);
        if (p > threshold) {
          moves.push(makePlay(PLAY_TYPES.PAIR, p, wilds.slice(0, 2), { mainRank: levelRank, wildUsed: 2 }));
        }
      }
    } else if (type === PLAY_TYPES.TRIPLE) {
      for (const [rank, cards] of byRank.entries()) {
        if (rank >= 15) continue;
        const p = rankPower(rank, levelRank);
        if (p <= threshold) continue;
        if (cards.length >= 3) {
          moves.push(makePlay(PLAY_TYPES.TRIPLE, p, cards.slice(0, 3), { mainRank: rank, wildUsed: 0 }));
        } else if (cards.length + wCount >= 3) {
          const needW = 3 - cards.length;
          moves.push(makePlay(PLAY_TYPES.TRIPLE, p, cards.concat(wilds.slice(0, needW)), { mainRank: rank, wildUsed: needW }));
        }
      }
    } else if (type === PLAY_TYPES.FULL_HOUSE) {
      // Build triples first, then pair with smallest/cleanest available pairs
      const tripleOpts = [];
      for (const [rank, cards] of byRank.entries()) {
        if (rank >= 15) continue;
        const p = rankPower(rank, levelRank);
        if (p <= threshold) continue;
        if (cards.length >= 3) {
          tripleOpts.push({ rank, p, cards: cards.slice(0, 3), wildUsed: 0 });
        } else if (cards.length + wCount >= 3) {
          const needW = 3 - cards.length;
          tripleOpts.push({ rank, p, cards: cards.slice().concat(wilds.slice(0, needW)), wildUsed: needW });
        }
      }
      // Build pair options (prefer natural pairs of size 2, then 3, then 1+wild; limit to best few pairs per triple to avoid explosion)
      const pairRanks = [];
      for (const [rank, cards] of byRank.entries()) {
        if (rank >= 15) continue;
        pairRanks.push({ rank, cards, p: rankPower(rank, levelRank) });
      }
      pairRanks.sort((a, b) => {
        // Prefer exact pairs (len 2) and low power
        const sa = a.cards.length === 2 ? 0 : (a.cards.length === 3 ? 1 : 2);
        const sb = b.cards.length === 2 ? 0 : (b.cards.length === 3 ? 1 : 2);
        if (sa !== sb) return sa - sb;
        return a.p - b.p;
      });

      for (const t of tripleOpts) {
        const remW = wCount - t.wildUsed;
        let addedForTriple = 0;
        for (const pr of pairRanks) {
          if (pr.rank === t.rank) continue;
          if (pr.cards.length >= 2) {
            moves.push(makePlay(PLAY_TYPES.FULL_HOUSE, t.p, t.cards.concat(pr.cards.slice(0, 2)), {
              mainRank: t.rank,
              pairRank: pr.rank,
              wildUsed: t.wildUsed
            }));
            addedForTriple++;
          } else if (pr.cards.length === 1 && remW >= 1) {
            moves.push(makePlay(PLAY_TYPES.FULL_HOUSE, t.p, t.cards.concat([pr.cards[0], wilds[t.wildUsed]]), {
              mainRank: t.rank,
              pairRank: pr.rank,
              wildUsed: t.wildUsed + 1
            }));
            addedForTriple++;
          }
          if (addedForTriple >= 4) break;
        }
      }
    } else if (type === PLAY_TYPES.STRAIGHT) {
      for (let i = 0; i < STRAIGHT_SEQS.length; i++) {
        const highP = i + 5;
        if (highP <= threshold) continue;
        const seq = STRAIGHT_SEQS[i];
        const chosen = [];
        let missing = 0;
        for (const r of seq) {
          const list = byRank.get(r);
          if (list && list.length > 0) chosen.push(list[0]);
          else missing++;
        }
        if (missing <= wCount && chosen.length >= 3) {
          const full = chosen.concat(wilds.slice(0, missing));
          // Avoid duplicating a straight flush as a plain straight if all same suit
          const suits = new Set(chosen.map(c => c.suit));
          if (suits.size === 1) {
            // Try picking an alternative suit for one card if available to make non-flush straight
            let madeNonFlush = false;
            for (let k = 0; k < seq.length; k++) {
              const list = byRank.get(seq[k]);
              if (list && list.length > 1) {
                const alt = list.find(c => c.suit !== chosen[0].suit);
                if (alt) {
                  const idx = chosen.findIndex(c => c.rank === seq[k]);
                  if (idx >= 0) {
                    const copy = chosen.slice();
                    copy[idx] = alt;
                    moves.push(makePlay(PLAY_TYPES.STRAIGHT, highP, copy.concat(wilds.slice(0, missing)), {
                      seqIndex: i,
                      wildUsed: missing
                    }));
                    madeNonFlush = true;
                    break;
                  }
                }
              }
            }
            if (!madeNonFlush) continue; // It's strictly a straight flush, handled in generateBombs
          } else {
            moves.push(makePlay(PLAY_TYPES.STRAIGHT, highP, full, { seqIndex: i, wildUsed: missing }));
          }
        }
      }
    } else if (type === PLAY_TYPES.TUBE) {
      for (let i = 0; i < TUBE_SEQS.length; i++) {
        const highP = i + 3;
        if (highP <= threshold) continue;
        const seq = TUBE_SEQS[i];
        const chosen = [];
        let missing = 0;
        for (const r of seq) {
          const list = byRank.get(r) || [];
          const take = Math.min(2, list.length);
          for (let k = 0; k < take; k++) chosen.push(list[k]);
          missing += (2 - take);
        }
        if (missing <= wCount) {
          moves.push(makePlay(PLAY_TYPES.TUBE, highP, chosen.concat(wilds.slice(0, missing)), {
            seqIndex: i,
            wildUsed: missing
          }));
        }
      }
    } else if (type === PLAY_TYPES.PLATE) {
      for (let i = 0; i < PLATE_SEQS.length; i++) {
        const highP = i + 2;
        if (highP <= threshold) continue;
        const seq = PLATE_SEQS[i];
        const chosen = [];
        let missing = 0;
        for (const r of seq) {
          const list = byRank.get(r) || [];
          const take = Math.min(3, list.length);
          for (let k = 0; k < take; k++) chosen.push(list[k]);
          missing += (3 - take);
        }
        if (missing <= wCount) {
          moves.push(makePlay(PLAY_TYPES.PLATE, highP, chosen.concat(wilds.slice(0, missing)), {
            seqIndex: i,
            wildUsed: missing
          }));
        }
      }
    }

    return deduplicatePlays(moves);
  }

  function deduplicatePlays(plays) {
    const seen = new Set();
    const out = [];
    for (const p of plays) {
      const key = p.type + '|' + p.length + '|' + p.mainPower + '|' + (p.wildUsed || 0) + '|' +
        p.cards.map(c => c.id).sort((a, b) => a - b).join(',');
      if (!seen.has(key)) {
        seen.add(key);
        out.push(p);
      }
    }
    return out;
  }

  /**
   * Generate all legal plays from `hand` that strictly beat `targetPlay`.
   */
  function findBeatingMoves(hand, targetPlay, levelRank) {
    if (!targetPlay) return generateLeadCandidates(hand, levelRank);
    const results = [];

    // 1. Same non-bomb type with higher mainPower
    if (targetPlay.bombTier === 0) {
      const sameType = generatePlaysOfType(hand, targetPlay.type, levelRank, targetPlay.mainPower);
      for (const m of sameType) results.push(m);
    }

    // 2. Bombs that beat targetPlay
    const bombs = generateBombs(hand, levelRank);
    for (const b of bombs) {
      if (canBeat(b, targetPlay)) results.push(b);
    }

    return deduplicatePlays(results);
  }

  /**
   * Generate candidate plays when leading a trick.
   */
  function generateLeadCandidates(hand, levelRank) {
    const all = [];
    const types = [
      PLAY_TYPES.SINGLE,
      PLAY_TYPES.PAIR,
      PLAY_TYPES.TRIPLE,
      PLAY_TYPES.FULL_HOUSE,
      PLAY_TYPES.STRAIGHT,
      PLAY_TYPES.TUBE,
      PLAY_TYPES.PLATE
    ];
    for (const t of types) {
      const ms = generatePlaysOfType(hand, t, levelRank, -1);
      for (const m of ms) all.push(m);
    }
    const bombs = generateBombs(hand, levelRank);
    for (const b of bombs) all.push(b);
    return deduplicatePlays(all);
  }

  function removeCards(hand, playedCards) {
    const ids = new Set(playedCards.map(c => c.id));
    return hand.filter(c => !ids.has(c.id));
  }

  function formatCard(card) {
    if (card.rank === 15) return '小王';
    if (card.rank === 16) return '大王';
    return SUIT_SYMBOLS[card.suit] + RANK_LABELS[card.rank];
  }

  function formatPlay(play, levelRank) {
    if (!play) return '过牌';
    const name = PLAY_TYPE_NAMES[play.type] || play.type;
    if (play.type === PLAY_TYPES.BOMB) {
      return `${play.length}张${RANK_LABELS[play.mainRank] || ''}炸`;
    }
    if (play.type === PLAY_TYPES.FOUR_KINGS) return '天王炸';
    if (play.type === PLAY_TYPES.STRAIGHT_FLUSH) return `同花顺`;
    return `${name}`;
  }

  Guandan.Rules = {
    SUITS,
    SUIT_SYMBOLS,
    RANK_LABELS,
    PLAY_TYPES,
    PLAY_TYPE_NAMES,
    STRAIGHT_SEQS,
    TUBE_SEQS,
    PLATE_SEQS,
    createDeck,
    shuffleDeck,
    isWildcard,
    isJoker,
    rankPower,
    cardPower,
    sortHandByPower,
    getBombTier,
    isBombPlay,
    canBeat,
    identifyAllPlays,
    identifyPlay,
    groupHand,
    generateBombs,
    generatePlaysOfType,
    findBeatingMoves,
    generateLeadCandidates,
    removeCards,
    formatCard,
    formatPlay
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
