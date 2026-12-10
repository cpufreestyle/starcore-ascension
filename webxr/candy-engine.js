/* 糖果 MR 规则引擎（纯逻辑，无 DOM / three 依赖）。
 * 数值真源：design/candy.shared.json —— 本文件只是它的执行器，语义逐条对齐
 * 2D 版 arcade/games/match3/game.js（行号见 shared.json 的 $src 标记）。
 * WebXR 原型（candy.html）与 Node 验证脚本（scripts/verify-candy-engine.mjs）共用此文件。
 */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CandyGame {
  constructor(shared, seed = 12345) {
    this.cfg = shared;
    this.size = shared.board.size;                       // 8
    this.types = shared.board.candyTypes;                // 6
    this.movesPerLevel = shared.rules.level.moves;       // 30
    this.targetScore = shared.rules.level.targetScore;   // 1000
    this.comboCap = shared.rules.comboMultiplier.cap;    // 50
    this.rand = mulberry32(seed);
    this.reset();
  }

  reset() {
    this.board = [];         // board[r][c] = null | {type, special}
    for (let r = 0; r < this.size; r++) {
      const row = [];
      for (let c = 0; c < this.size; c++) row.push({ type: (this.rand() * this.types) | 0, special: null });
      this.board.push(row);
    }
    this._removeInitialMatches();
    if (!this.hasValidMove()) this.shuffle();
    this.score = 0;
    this.moves = this.movesPerLevel;
    this.comboCount = 0;
    this.level = 1;
    this.over = false;
    this.won = false;
    this.events = [];        // 视觉层消费：{kind:'match'|'blast'|'combo'|'shuffle'|'invalid', cells, ...}
  }

  _removeInitialMatches() {
    let guard = 0;
    while (this._findAllMatches().length && guard++ < 100) {
      for (const m of this._findAllMatches())
        for (const [r, c] of m.cells) this.board[r][c] = { type: (this.rand() * this.types) | 0, special: null };
    }
  }

  at(r, c) { return (r < 0 || c < 0 || r >= this.size || c >= this.size) ? null : this.board[r][c]; }

  /* 水平/垂直 ≥3 连检测（2D game.js findAllMatches 同构） */
  _findAllMatches() {
    const out = [];
    for (let r = 0; r < this.size; r++) {
      let run = 1;
      for (let c = 1; c <= this.size; c++) {
        const cur = this.at(r, c), prev = this.at(r, c - 1);
        if (cur && prev && cur.type === prev.type && cur.type != null) run++;
        else { if (run >= 3) out.push(this._mkMatch(r, c - run, r, c - 1, 'h')); run = 1; }
      }
    }
    for (let c = 0; c < this.size; c++) {
      let run = 1;
      for (let r = 1; r <= this.size; r++) {
        const cur = this.at(r, c), prev = this.at(r - 1, c);
        if (cur && prev && cur.type === prev.type && cur.type != null) run++;
        else { if (run >= 3) out.push(this._mkMatch(r - run, c, r - 1, c, 'v')); run = 1; }
      }
    }
    return out;
  }
  _mkMatch(r0, c0, r1, c1, dir) {
    const cells = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push([r, c]);
    return { dir, cells, len: cells.length, type: this.board[r0][c0].type };
  }

  /* 特殊糖创建：4连条纹（横向 match→striped-v，game.js:819），5+→彩弹；L/T→wrapped/cross */
  _specialCreation(matches) {
    const out = [], used = new Set();
    for (const m of matches) {
      if (m.len < 4) continue;
      const mid = m.cells[(m.len / 2) | 0];
      const key = mid.join(',');
      if (used.has(key)) continue;
      used.add(key);
      if (m.len === 4) out.push({ r: mid[0], c: mid[1], special: m.dir === 'h' ? 'striped-v' : 'striped-h', type: m.type });
      else out.push({ r: mid[0], c: mid[1], special: 'color-bomb', type: m.type });
    }
    // L/T：同色横竖匹配交叉点
    const hs = matches.filter(m => m.dir === 'h'), vs = matches.filter(m => m.dir === 'v');
    for (const hm of hs) for (const vm of vs) {
      if (hm.type !== vm.type) continue;
      for (const [hr, hc] of hm.cells) for (const [vr, vc] of vm.cells) {
        if (hr === vr && hc === vc) {
          const key = `${hr},${hc}`;
          if (!used.has(key)) {
            used.add(key);
            const cross = hm.len >= 4 || vm.len >= 4;
            out.push({ r: hr, c: hc, special: cross ? 'cross' : 'wrapped', type: hm.type });
          }
        }
      }
    }
    return out;
  }

  /* 特殊糖爆炸半径 + 链式扩散 BFS（对齐 game.js:898-920） */
  _expandSpecials(seeds) {
    const remove = new Set(), queue = [...seeds], processed = new Set();
    const blastEvents = [];
    while (queue.length) {
      const key = queue.shift();
      if (processed.has(key)) continue;
      processed.add(key);
      const [r, c] = key.split(',').map(Number);
      const candy = this.at(r, c);
      if (!candy || !candy.special) continue;
      const blast = [];
      if (candy.special === 'striped-h') for (let cc = 0; cc < this.size; cc++) blast.push(`${r},${cc}`);
      else if (candy.special === 'striped-v') for (let rr = 0; rr < this.size; rr++) blast.push(`${rr},${c}`);
      else if (candy.special === 'cross') {
        for (let cc = 0; cc < this.size; cc++) blast.push(`${r},${cc}`);
        for (let rr = 0; rr < this.size; rr++) blast.push(`${rr},${c}`);
      } else if (candy.special === 'wrapped') {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr, nc = c + dc;
          if (this.at(nr, nc)) blast.push(`${nr},${nc}`);
        }
      } else if (candy.special === 'color-bomb') {
        // 单独被波及的彩弹：清全屏同色（activateColorBomb 语义）
        const t = candy.type;
        for (let rr = 0; rr < this.size; rr++) for (let cc = 0; cc < this.size; cc++)
          if (this.board[rr][cc] && this.board[rr][cc].type === t) blast.push(`${rr},${cc}`);
      }
      if (blast.length) blastEvents.push({ r, c, special: candy.special, cells: blast });
      for (const k of blast) if (!processed.has(k)) { remove.add(k); queue.push(k); }
    }
    return { remove, blastEvents };
  }

  /* 特殊组合（对齐 game.js:925-977 checkSpecialCombination/executeSpecialCombo） */
  _specialCombo(c1, c2) {
    if (!c1.special || !c2.special) return null;
    const s1 = c1.special, s2 = c2.special;
    const striped = s => s === 'striped-h' || s === 'striped-v';
    const wrapped = s => s === 'wrapped' || s === 'cross';
    if (s1 === 'color-bomb' && s2 === 'color-bomb') return { type: 'double-bomb' };
    if (s1 === 'color-bomb' && striped(s2)) return { type: 'bomb-striped', targetType: c2.type, dir: s2 };
    if (s2 === 'color-bomb' && striped(s1)) return { type: 'bomb-striped', targetType: c1.type, dir: s1 };
    if (s1 === 'color-bomb' || s2 === 'color-bomb') return { type: 'bomb-wrapped', targetType: (s1 === 'color-bomb' ? c2 : c1).type };
    if (striped(s1) && striped(s2)) return { type: 'double-striped', r1: 0, c1: 0, r2: 0, c2: 0 };
    if ((striped(s1) && wrapped(s2)) || (wrapped(s1) && striped(s2))) return { type: 'striped-wrapped' };
    if (wrapped(s1) && wrapped(s2)) return { type: 'double-wrapped' };
    return null;
  }

  /* 计分（game.js:1281-1285 / 1087）：len*30，4连 120，5+ 500；特殊消除 40/格；×combo */
  _waveScore(baseCells, blastCells) {
    let total = baseCells.length * 30;
    if (baseCells.length === 4) total = 120;
    if (baseCells.length >= 5) total = 500;
    total += blastCells.length * 40;
    const combo = Math.min(this.comboCount, this.comboCap);
    return total * combo;
  }

  /* 单波解析：找匹配 → 特殊创建 → 特殊爆炸 → 移除。返回本波得分或 0（无波）。 */
  _resolveWave() {
    const matches = this._findAllMatches();
    if (!matches.length) return 0;
    this.comboCount++;
    const removeSet = new Set();
    for (const m of matches) for (const [r, c] of m.cells) removeSet.add(`${r},${c}`);

    // 被消除位置里的特殊糖触发链式爆炸
    const { remove: chain, blastEvents } = this._expandSpecials([...removeSet].filter(k => this.at(...k.split(',').map(Number))?.special));
    for (const k of chain) removeSet.add(k);

    const specials = this._specialCreation(matches);
    for (const s of specials) removeSet.delete(`${s.r},${s.c}`); // 特殊糖落点保留

    const baseCells = [...removeSet].map(k => k.split(',').map(Number));
    const pts = this._waveScore(matches.flatMap(m => m.cells), chain.size ? [...chain].map(k => k.split(',').map(Number)) : []);
    this.score += pts;

    for (const k of removeSet) { const [r, c] = k.split(',').map(Number); this.board[r][c] = null; }
    for (const s of specials) this.board[s.r][s.c] = { type: s.type, special: s.special };

    this.events.push({ kind: 'wave', combo: this.comboCount, remove: baseCells, blast: blastEvents, points: pts,
      creates: specials.map(x => ({ r: x.r, c: x.c, key: x.special })), settle: this._gravity() });
    return pts;
  }

  /* 重力 + 顶部补糖果。返回本列的位移与新生（视觉层据此动画，避免 mesh 与格子错位） */
  _gravity() {
    const moves = [], spawns = [];
    for (let c = 0; c < this.size; c++) {
      const survivors = [];
      for (let r = this.size - 1; r >= 0; r--) if (this.board[r][c]) survivors.push({ cell: this.board[r][c], from: r });
      let write = this.size - 1;
      for (const s of survivors) {
        if (s.from !== write) moves.push({ from: [s.from, c], to: [write, c] });
        this.board[write][c] = s.cell;
        write--;
      }
      for (let r = write; r >= 0; r--) {
        const fresh = { type: (this.rand() * this.types) | 0, special: null };
        this.board[r][c] = fresh;
        // key 供视觉层使用：连锁的多波里，board 已是终局，不能回头查类型
        spawns.push({ to: [r, c], above: write - r + 1, key: String(fresh.type) });
      }
    }
    return { moves, spawns };
  }

  /* 合法交换：相邻 + 能成消或有特殊组合（2D game.js:559-599） */
  canSwap(r1, c1, r2, c2) {
    if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return false;
    const a = this.at(r1, c1), b = this.at(r2, c2);
    if (!a || !b) return false;
    if (this._specialCombo(a, b)) return true;
    if (a.special === 'color-bomb' || b.special === 'color-bomb') return true; // 彩弹交换必触发
    this.board[r1][c1] = b; this.board[r2][c2] = a;
    const ok = this._findAllMatches().length > 0;
    this.board[r1][c1] = a; this.board[r2][c2] = b;
    return ok;
  }

  /* 执行交换：返回 {valid, points}。非法交换不消耗步数（视觉层做回弹）。 */
  swap(r1, c1, r2, c2) {
    if (this.over || !this.canSwap(r1, c1, r2, c2)) return { valid: false, points: 0 };
    const a = this.at(r1, c1), b = this.at(r2, c2);
    this.board[r1][c1] = b; this.board[r2][c2] = a;
    this.moves--;
    this.comboCount = 0;
    this.events = [];   // 每步只保留本步事件，视觉层按序播放（也避免长跑累积）
    this.events.push({ kind: 'swap', r1, c1, r2, c2 });

    const combo = this._specialCombo(a, b);
    if (combo) { this._executeCombo(combo, r1, c1, r2, c2); this._resolveWave(); }
    else if (a.special === 'color-bomb' || b.special === 'color-bomb') {
      const bomb = a.special === 'color-bomb' ? a : b;
      const target = (a.special === 'color-bomb' ? b : a).type;
      const cells = [];
      for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++)
        if (this.board[r][c] && (this.board[r][c] === bomb || this.board[r][c].type === target)) cells.push([r, c]);
      this.comboCount = 1;
      this.score += cells.length * 40 * Math.min(this.comboCount, this.comboCap);
      for (const [r, c] of cells) this.board[r][c] = null;
      const settle = this._gravity();
      this.events.push({ kind: 'wave', combo: 1, remove: cells, blast: [{ r: bomb === a ? r1 : r2, c: bomb === a ? c1 : c2, special: 'color-bomb', cells: cells.map(x => x.join(',')) }], points: cells.length * 40, settle });
    }
    while (this._resolveWave()) { /* 连锁直到无匹配 */ }
    this._postTurn();
    return { valid: true, points: 0 };
  }

  _executeCombo(combo, r1, c1, r2, c2) {
    const remove = new Set();
    const all = (fn) => { for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++) if (this.board[r][c] && fn(this.board[r][c])) remove.add(`${r},${c}`); };
    const sameColor = t => cd => cd.type === t;
    switch (combo.type) {
      case 'double-bomb': all(() => true); break;
      case 'bomb-striped': all(sameColor(combo.targetType)); remove.add(`${r1},${c1}`); remove.add(`${r2},${c2}`); break;
      case 'bomb-wrapped': {
        const seed = new Set(); all(sameColor(combo.targetType)); seed.clear();
        for (const k of remove) { const [r, c] = k.split(',').map(Number); for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (this.at(r + dr, c + dc)) seed.add(`${r + dr},${c + dc}`); }
        for (const k of seed) remove.add(k);
        break;
      }
      case 'double-striped': {
        for (let cc = 0; cc < this.size; cc++) remove.add(`${r1},${cc}`);
        for (let rr = 0; rr < this.size; rr++) remove.add(`${rr},${c2}`);
        break;
      }
      case 'striped-wrapped': {
        for (let d = -2; d <= 2; d++) {
          if (this.at(r1 + d, c1)) remove.add(`${r1 + d},${c1}`);
          if (this.at(r1, c1 + d)) remove.add(`${r1},${c1 + d}`);
          if (this.at(r2 + d, c2)) remove.add(`${r2 + d},${c2}`);
          if (this.at(r2, c2 + d)) remove.add(`${r2},${c2 + d}`);
        }
        break;
      }
      case 'double-wrapped': {
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
          if (this.at(r1 + dr, c1 + dc)) remove.add(`${r1 + dr},${c1 + dc}`);
          if (this.at(r2 + dr, c2 + dc)) remove.add(`${r2 + dr},${c2 + dc}`);
        }
        break;
      }
    }
    // 波及的特殊糖继续链式爆炸
    const { remove: chain } = this._expandSpecials([...remove].filter(k => this.at(...k.split(',').map(Number))?.special));
    for (const k of chain) remove.add(k);
    this.comboCount = 1;
    const n = remove.size;
    this.score += n * 40 * Math.min(this.comboCount, this.comboCap);
    for (const k of remove) { const [r, c] = k.split(',').map(Number); this.board[r][c] = null; }
    const settle = this._gravity();
    this.events.push({ kind: 'wave', combo: 1, remove: [...remove].map(k => k.split(',').map(Number)), blast: [{ r: r1, c: c1, special: 'combo:' + combo.type, cells: [...remove] }], points: n * 40, settle });
  }

  /* 无可合对 → 洗牌（game.js:1969 附近语义；本文件保证洗后必有解且尽量不成即消） */
  shuffle() {
    const flat = [];
    for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++) if (this.board[r][c]) flat.push(this.board[r][c]);
    for (let attempt = 0; attempt < 50; attempt++) {
      for (let i = flat.length - 1; i > 0; i--) { const j = (this.rand() * (i + 1)) | 0; [flat[i], flat[j]] = [flat[j], flat[i]]; }
      let k = 0;
      for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++) this.board[r][c] = flat[k++] || null;
      if (this.hasValidMove() && !this._findAllMatches().length) { this.events.push({ kind: 'shuffle', rebuild: true }); return; }
    }
    // 兜底：接受有解但可能带即消（下一波会自动清）
    this.events.push({ kind: 'shuffle', rebuild: true });
  }

  /* 是否存在至少一个合法交换 */
  hasValidMove() {
    for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++) {
      if (c + 1 < this.size && this.canSwap(r, c, r, c + 1)) return true;
      if (r + 1 < this.size && this.canSwap(r, c, r + 1, c)) return true;
    }
    return false;
  }

  _postTurn() {
    if (!this.hasValidMove()) this.shuffle();
    if (this.score >= this.targetScore) { this.over = true; this.won = true; this.events.push({ kind: 'win' }); }
    else if (this.moves <= 0) { this.over = true; this.won = false; this.events.push({ kind: 'lose' }); }
  }

  /* 自动演示走一步（验证脚本 & 提示功能用）：随机挑一个合法交换 */
  autoMove() {
    const opts = [];
    for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++) {
      if (c + 1 < this.size && this.canSwap(r, c, r, c + 1)) opts.push([r, c, r, c + 1]);
      if (r + 1 < this.size && this.canSwap(r, c, r + 1, c)) opts.push([r, c, r + 1, c]);
    }
    if (!opts.length) return false;
    const m = opts[(this.rand() * opts.length) | 0];
    this.swap(...m);
    return true;
  }
}
