// =============================================================================
//  Name: Hanafuda (Koi-Koi)
//  File: GAME.JS (scene)
//  Description: One whole Koi-Koi match against the CPU. Cards are numbers
//  0-47 (month = id >> 2) kept in typed arrays; card art is streamed from
//  the SD card by app.card() only when a card is drawn. The screen is
//  redrawn in parts: moving the cursor touches two hand cards and a few
//  highlight frames, never the whole table.
//
//  Screen map (480x320, fullscreen):
//    y   0- 49  CPU score, month, CPU captures, CPU hand (face down)
//    y  52-171  deck (left) and the field: 2 rows x 9 columns
//    y 172-245  your hand
//    y 246-319  your score and captures, card info line, message line
//
//  Espruino scoping: every let/const is declared at the top of its function,
//  never inside a block or loop header. Espruino scopes let/const to the
//  function, and the minifier may give a block variable the same short name
//  as a function-level one; keeping them all at function level rules that out.
// =============================================================================

(function (app) {
  // Card type per id: 0 Hikari, 1 Tane, 2 poem ribbon, 3 blue ribbon,
  // 4 red ribbon, 5 Kasu. Ids run month by month in CARDS.BIN order.
  const TYPE = new Uint8Array([
    0, 2, 5, 5, 1, 2, 5, 5, 0, 2, 5, 5, 1, 4, 5, 5, 1, 4, 5, 5, 1, 3, 5, 5, 1,
    4, 5, 5, 0, 1, 5, 5, 1, 3, 5, 5, 1, 3, 5, 5, 0, 4, 1, 5, 0, 5, 5, 5,
  ]);
  const MON =
    'Pine,Plum,Cherry,Wisteria,Iris,Peony,Clover,Pampas,Mum,Maple,Willow,Paulownia'.split(
      ',',
    );
  const SPEC =
    'Crane,Warbler,Curtain,Cuckoo,Bridge,Butterflies,Boar,Moon,Sake Cup,Deer,Rain Man,Phoenix'.split(
      ',',
    );
  const YN =
    'Gokou,Shikou,Ame-Shikou,Sankou,Hanami-zake,Tsukimi-zake,Ino-Shika-Cho,Akatan,Aotan,Tane,Tanzaku,Kasu'.split(
      ',',
    );
  // Field slot order: fill from the middle columns outwards.
  const COL = new Uint8Array([4, 3, 5, 2, 6, 1, 7, 0, 8]);
  const D = 800; // ms between visible steps of a turn
  const STEPS = 12; // frames in a card slide
  const DX = 30; // deck x
  const PX = 363; // x where captured cards slide off to their owner's counts
  const YT = 'Your turn: play a card';
  const HY = 175; // y of the lifted hand card (others sit 8px lower)

  const deck = new Uint8Array(48);
  const field = new Int8Array(18); // -1 = empty slot
  const own = new Uint8Array(48); // 0 not captured, 1 you, 2 CPU
  const yp = new Uint8Array(12); // points per yaku from the last evalYaku()
  const pts = [1000, 1000]; // mon: [you, CPU]
  const koi = [0, 0]; // Koi-Koi calls this month: [you, CPU]
  const last = [0, 0]; // yaku total at the last Koi-Koi decision
  let hp = []; // your hand
  let hc = []; // CPU hand
  let dp = 0; // next deck index
  let round = 1;
  let oya = 0; // who leads this month: 0 you, 1 CPU
  // pick | pair | busy | koi | view | result | over
  let phase = 'busy';
  let cur = 0; // hand cursor
  let fcur = -1; // field inspect cursor (slot), -1 = off
  let opt = 0; // choice cursor for pair / koi prompts
  let pair = []; // the two field slots to choose between
  let pairCard = 0;
  let pairDone = null;
  let flash = []; // field slots framed while a capture is shown
  let msg = '';
  let T = null; // the one pending step timeout
  let next = null; // what T will run
  let pay = 0; // mon paid in the round just ended
  let winner = -1; // winner of the round just ended, -1 for a draw
  let vback = 'pick'; // phase the captures view returns to

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * @param s Slot index 0-17.
   * @returns Left x of that field slot.
   */
  function slotX(s) {
    return 76 + COL[s >> 1] * 38;
  }

  /**
   * @param s Slot index 0-17.
   * @returns Top y of that field slot.
   */
  function slotY(s) {
    return 58 + (s & 1) * 56;
  }

  /**
   * @param i Hand index.
   * @returns Left x of your hand card i.
   */
  function handX(i) {
    return 243 - hp.length * 20 + i * 40;
  }

  /**
   * Captured-card group of a card type, as the viewer and counts sort them.
   * @param t Card type 0-5.
   * @returns 0 Hikari, 1 Tane, 2 Tanzaku, 3 Kasu.
   */
  function group(t) {
    return t === 0 ? 0 : t === 1 ? 1 : t === 5 ? 3 : 2;
  }

  /**
   * @param id Card id.
   * @returns Short readable name, e.g. "3 Cherry - Curtain [Hikari]".
   */
  function cardName(id) {
    const t = TYPE[id];
    return (
      (id >> 2) +
      1 +
      ' ' +
      MON[id >> 2] +
      ' - ' +
      ((id & 3) === 0
        ? SPEC[id >> 2]
        : id === 29
          ? 'Geese'
          : id === 42
            ? 'Swallow'
            : id === 43
              ? 'Lightning'
              : t === 2
                ? 'Poem Ribbon'
                : t === 3
                  ? 'Blue Ribbon'
                  : t === 4
                    ? 'Red Ribbon'
                    : 'Plain') +
      ' [' +
      ['Hikari', 'Tane', 'Tanzaku', 'Kasu'][group(t)] +
      ']'
    );
  }

  /**
   * @param m Month 0-11.
   * @returns Field slots holding a card of that month.
   */
  function matches(m) {
    const out = [];
    let s;
    for (s = 0; s < 18; s++) {
      if (field[s] >= 0 && field[s] >> 2 === m) out.push(s);
    }
    return out;
  }

  /** @returns The first empty field slot (in centre-out order). */
  function emptySlot() {
    let e = 0;
    while (e < 17 && field[e] >= 0) e++;
    return e;
  }

  /**
   * Scores the cards `who` has captured, filling `yp` per yaku.
   * @param who 0 you, 1 CPU.
   * @returns Total points before multipliers.
   */
  function evalYaku(who) {
    const o = who + 1;
    let li = 0,
      rain = 0,
      ta = 0,
      po = 0,
      bl = 0,
      rb = 0,
      ka = 0,
      k,
      t;
    for (k = 0; k < 48; k++) {
      if (own[k] !== o) continue;
      t = TYPE[k];
      if (t === 0) {
        li++;
        if (k === 40) rain = 1;
      } else if (t === 1) ta++;
      else if (t === 5) ka++;
      else {
        rb++;
        if (t === 2) po++;
        if (t === 3) bl++;
      }
    }
    yp.fill(0);
    if (li === 5) yp[0] = 10;
    else if (li === 4) {
      if (rain) yp[2] = 7;
      else yp[1] = 8;
    } else if (li === 3 && !rain) yp[3] = 5;
    if (own[32] === o) {
      if (own[8] === o) yp[4] = 5;
      if (own[28] === o) yp[5] = 5;
    }
    if (own[24] === o && own[36] === o && own[20] === o) yp[6] = 5;
    if (po === 3) yp[7] = 5;
    if (bl === 3) yp[8] = 5;
    if (ta >= 5) yp[9] = ta - 4;
    if (rb >= 5) yp[10] = rb - 4;
    if (ka >= 10) yp[11] = ka - 9;
    return E.sum(yp);
  }

  /**
   * @param who 0 you, 1 CPU.
   * @returns Captured counts as "Hikari 1  Tane 2  Tan 0  Kasu 4".
   */
  function counts(who) {
    const c = [0, 0, 0, 0];
    let k;
    for (k = 0; k < 48; k++) if (own[k] === who + 1) c[group(TYPE[k])]++;
    return (
      'Hikari ' + c[0] + '  Tane ' + c[1] + '  Tan ' + c[2] + '  Kasu ' + c[3]
    );
  }

  // -------------------------------------------------------------------------
  // CPU
  // -------------------------------------------------------------------------

  /**
   * Base worth of a card to the CPU.
   * @param id Card id.
   * @returns Value score.
   */
  function val(id) {
    const t = TYPE[id];
    if (t === 0) return 20;
    if (t === 1) {
      return id === 20 || id === 24 || id === 32 || id === 36 ? 12 : 6;
    }
    if (t < 4) return 9;
    return t === 4 ? 5 : 1;
  }

  /**
   * How much `who` needs card `id` for a yaku already under way.
   * @param id Card id.
   * @param who 0 you, 1 CPU.
   * @returns Bonus score.
   */
  function want(id, who) {
    const o = who + 1,
      t = TYPE[id];
    let n = 0,
      b = 0,
      k;
    for (k = 0; k < 48; k++) if (own[k] === o && TYPE[k] === t) n++;
    if (t === 0) b = n * 6;
    if (t === 2 || t === 3) b = n * 5;
    if (id === 32 && (own[8] === o || own[28] === o)) b += 12;
    if ((id === 8 || id === 28) && own[32] === o) b += 12;
    if (id === 20 || id === 24 || id === 36) {
      if (own[20] === o) b += 5;
      if (own[24] === o) b += 5;
      if (own[36] === o) b += 5;
    }
    return b;
  }

  /**
   * @param s Field slot.
   * @returns What taking that field card is worth to the CPU.
   */
  function gain(s) {
    return val(field[s]) + want(field[s], 1) + want(field[s], 0) * 0.7;
  }

  /**
   * @param ss Two candidate field slots.
   * @returns The better slot for the CPU to take.
   */
  function bestSlot(ss) {
    return gain(ss[0]) >= gain(ss[1]) ? ss[0] : ss[1];
  }

  /** @returns Index into `hc` of the card the CPU plays. */
  function cpuPick() {
    let best = 0,
      bv = -999,
      i,
      j,
      k,
      c,
      ms,
      v,
      hidden;
    for (i = 0; i < hc.length; i++) {
      c = hc[i];
      ms = matches(c >> 2);
      if (ms.length) {
        v = 100 + val(c) + want(c, 1);
        if (ms.length === 2) v += gain(bestSlot(ms));
        else for (j = 0; j < ms.length; j++) v += gain(ms[j]);
      } else {
        // A discard: prefer cheap cards whose month you can no longer take.
        hidden = 0;
        for (k = c & ~3; k < (c & ~3) + 4; k++) {
          if (k !== c && !own[k] && hc.indexOf(k) < 0) hidden++;
        }
        v = -(val(c) + want(c, 1) * 0.5 + want(c, 0)) * (hidden ? 1 : 0.2);
      }
      if (v > bv) {
        bv = v;
        best = i;
      }
    }
    return best;
  }

  /** @returns True when you are one or two cards from a big yaku. */
  function threat() {
    let li = 0,
      po = 0,
      bl = 0,
      isc = 0,
      k;
    for (k = 0; k < 48; k++) {
      if (own[k] !== 1) continue;
      if (TYPE[k] === 0 && k !== 40) li++;
      if (TYPE[k] === 2) po++;
      if (TYPE[k] === 3) bl++;
      if (k === 20 || k === 24 || k === 36) isc++;
    }
    return li >= 2 || po >= 2 || bl >= 2 || isc >= 2;
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /** Pushes the frame buffer to the screen now. */
  function show() {
    h.flip();
    Pip.lastFlip = getTime();
  }

  /** CPU strip: score, month, captures, hand backs. */
  function drawTop() {
    let i;
    h.clearRect(0, 0, 479, 49);
    h.setColor(3)
      .setFontMonofonto18()
      .setFontAlign(-1, -1)
      .drawString('CPU ' + pts[1], 34, 6)
      .setFontAlign(0, -1)
      .drawString(
        'MONTH ' + round + '/' + app.months + '  ' + MON[(round - 1) % 12],
        240,
        6,
      );
    h.setColor(2)
      .setFontMonofonto14()
      .setFontAlign(1, -1)
      .drawString(counts(1), 446, 28);
    if (koi[1]) h.setColor(3).drawString('KOI-KOI!', 446, 8);
    for (i = 0; i < hc.length; i++) app.back(34 + i * 15, 27, 12, 18);
    h.setColor(1).drawLine(0, 49, 479, 49);
  }

  /** Frames field cards: matches for the hand cursor, pair options, etc. */
  function drawFrames() {
    const m = phase === 'pick' && fcur < 0 && hp.length ? hp[cur] >> 2 : -1;
    let s, x, y, c;
    // Neighbouring frames share edges, so clear them all first and draw the
    // lit ones after; otherwise a dark frame can cut a lit one's edge off.
    h.setColor(0);
    for (s = 0; s < 18; s++) {
      x = slotX(s);
      y = slotY(s);
      h.drawRect(x - 2, y - 2, x + 35, y + 51).drawRect(
        x - 3,
        y - 3,
        x + 36,
        y + 52,
      );
    }
    for (s = 0; s < 18; s++) {
      if (field[s] < 0) continue;
      x = slotX(s);
      y = slotY(s);
      c = 0;
      if (field[s] >> 2 === m || flash.indexOf(s) >= 0) c = 3;
      if (phase === 'pair' && pair.indexOf(s) >= 0) {
        c = pair[opt] === s ? 3 : 1;
      }
      if (s === fcur) c = 3;
      if (!c) continue;
      h.setColor(c).drawRect(x - 2, y - 2, x + 35, y + 51);
      // Outer line doubles the frame, except for an unselected pair option.
      if (c === 3) h.drawRect(x - 3, y - 3, x + 36, y + 52);
    }
  }

  /** Deck and field cards. */
  function drawField() {
    let s;
    h.clearRect(0, 52, 479, 171);
    if (dp < 48) {
      app.back(DX, 82, 34, 50);
      h.setColor(2)
        .setFontMonofonto14()
        .setFontAlign(0, -1)
        .drawString('' + (48 - dp), DX + 17, 136);
    }
    for (s = 0; s < 18; s++) {
      if (field[s] >= 0) app.card(field[s], slotX(s), slotY(s));
    }
    drawFrames();
  }

  /**
   * Draws one hand card, lifted and framed when it has the cursor.
   * @param i Hand index.
   */
  function drawHandCard(i) {
    const x = handX(i),
      on = phase === 'pick' && fcur < 0 && i === cur;
    h.clearRect(x - 3, 172, x + 36, 233);
    app.card(hp[i], x, on ? HY : HY + 8);
    if (on) {
      h.setColor(3)
        .drawRect(x - 2, HY - 2, x + 35, HY + 51)
        .drawRect(x - 3, HY - 3, x + 36, HY + 52);
    }
  }

  /** Your whole hand. */
  function drawHand() {
    let i;
    h.clearRect(0, 172, 479, 245);
    for (i = 0; i < hp.length; i++) drawHandCard(i);
    h.setColor(2)
      .setFontMonofonto14()
      .setFontAlign(0, -1)
      .drawString('HOLD LEFT KNOB TO VIEW CAPTURES', 240, 233);
  }

  /** Your score and captures, the card info line and the message line. */
  function drawBottom() {
    let info = '';
    h.clearRect(0, 246, 479, 319);
    h.setColor(1).drawLine(0, 247, 479, 247);
    h.setColor(3)
      .setFontMonofonto18()
      .setFontAlign(-1, -1)
      .drawString('YOU ' + pts[0], 34, 251);
    if (koi[0]) h.drawString('KOI-KOI!', 122, 251);
    h.setColor(2)
      .setFontMonofonto14()
      .setFontAlign(1, -1)
      .drawString(counts(0), 446, 253);
    if (phase === 'pick') {
      if (fcur >= 0) info = cardName(field[fcur]);
      else if (hp.length) info = cardName(hp[cur]);
    } else if (phase === 'pair') info = cardName(field[pair[opt]]);
    h.setColor(2)
      .setFontMonofonto16()
      .setFontAlign(0, -1)
      .drawString(info, 240, 270)
      .setColor(3)
      .drawString(msg, 240, 290);
  }

  /** Redraws the whole table. */
  function drawTable() {
    drawTop();
    drawField();
    drawHand();
    drawBottom();
    show();
  }

  /**
   * Redraws the screen bands a moving card passed over (no flip).
   * @param top Highest y touched.
   * @param bot Lowest y touched.
   */
  function repaint(top, bot) {
    if (top < 52) drawTop();
    if (top < 172 && bot >= 50) drawField();
    if (top < 246 && bot >= 172) drawHand();
    if (bot >= 246) drawBottom();
  }

  /**
   * Slides card art from one spot to another so you can see where a card
   * goes, in a straight line, then repaints what it passed over.
   * @param card Card id.
   * @param x0 Start x.
   * @param y0 Start y.
   * @param x1 End x.
   * @param y1 End y.
   * @param done Called after the slide.
   */
  function slide(card, x0, y0, x1, y1, done) {
    const img = app.img(card),
      top = Math.min(y0, y1) - 1,
      bot = Math.max(y0, y1) + 50;
    let k = 0,
      px = -1,
      py = 0;
    function frame() {
      if (px >= 0) h.clearRect(px - 1, py - 1, px + 34, py + 50);
      k++;
      if (k > STEPS) {
        repaint(top, bot);
        done();
        return;
      }
      px = Math.round(x0 + ((x1 - x0) * k) / STEPS);
      py = Math.round(y0 + ((y1 - y0) * k) / STEPS);
      if (img) h.setColor(3).drawImage(img, px, py);
      else app.card(card, px, py);
      h.setColor(3).drawRect(px - 1, py - 1, px + 34, py + 50);
      show();
      wait(frame, 35);
    }
    frame();
  }

  /** Your captures (bottom) and the CPU's (top), grouped by card type. */
  function drawView() {
    let w, g, k, n, i, y0, gx, gy, step;
    h.clear(0);
    for (w = 0; w < 2; w++) {
      y0 = w ? 2 : 158;
      h.setColor(3)
        .setFontMonofonto16()
        .setFontAlign(-1, -1)
        .drawString((w ? 'CPU' : 'YOU') + ' - yaku ' + evalYaku(w), 30, y0 + 2);
      for (g = 0; g < 4; g++) {
        // Groups: Hikari, Tane, Tanzaku, Kasu in a 2 x 2 grid.
        gx = (g & 1) * 224 + 30;
        gy = y0 + 22 + (g >> 1) * 64;
        n = 0;
        for (k = 0; k < 48; k++) {
          if (own[k] === w + 1 && group(TYPE[k]) === g) n++;
        }
        step = n > 1 ? Math.min(38, Math.floor(150 / (n - 1))) : 0;
        i = 0;
        for (k = 0; k < 48; k++) {
          if (own[k] === w + 1 && group(TYPE[k]) === g) {
            app.card(k, gx + i * step, gy + 14);
            i++;
          }
        }
        h.setColor(2)
          .setFontMonofonto14()
          .setFontAlign(-1, -1)
          .drawString(
            ['Hikari', 'Tane', 'Tanzaku', 'Kasu'][g] + ' ' + n,
            gx,
            gy,
          );
      }
    }
    h.setColor(1).drawLine(0, 155, 479, 155);
    h.setColor(2)
      .setFontMonofonto14()
      .setFontAlign(1, -1)
      .drawString('PRESS TO RETURN', 446, 160);
    show();
  }

  /** The Koi-Koi / Shobu prompt over the table. */
  function drawKoi() {
    const tot = evalYaku(0);
    let lines = 0,
      k,
      b,
      x,
      y;
    for (k = 0; k < 12; k++) if (yp[k]) lines++;
    const y1 = 150 - lines * 10 - 40,
      y2 = 150 + lines * 10 + 40;
    h.setColor(0).fillRect(70, y1, 410, y2);
    h.setColor(3)
      .drawRect(70, y1, 410, y2)
      .drawRect(73, y1 + 3, 407, y2 - 3)
      .setFontMonofonto18()
      .setFontAlign(0, -1)
      .drawString(
        'YAKU!  ' + tot + (tot === 1 ? ' point' : ' points'),
        240,
        y1 + 8,
      );
    y = y1 + 34;
    for (k = 0; k < 12; k++) {
      if (!yp[k]) continue;
      h.setColor(2)
        .setFontMonofonto16()
        .setFontAlign(-1, -1)
        .drawString(YN[k], 100, y)
        .setFontAlign(1, -1)
        .drawString('' + yp[k], 380, y);
      y += 20;
    }
    for (b = 0; b < 2; b++) {
      x = b ? 250 : 90;
      if (opt === b) h.setColor(3).fillRect(x, y2 - 34, x + 140, y2 - 10);
      h.setColor(opt === b ? 0 : 3)
        .setFontMonofonto16()
        .setFontAlign(0, 0)
        .drawString(b ? 'SHOBU (stop)' : 'KOI-KOI', x + 70, y2 - 21);
    }
    show();
  }

  /** Round result, or the final screen when the match is over. */
  function drawResult() {
    const over = phase === 'over';
    let y = 92,
      n = 0,
      i = 0,
      x0,
      x1,
      k;
    h.clear(0);
    h.setColor(3)
      .setFontMonofonto28()
      .setFontAlign(0, -1)
      .drawString(
        over
          ? pts[0] > pts[1]
            ? 'YOU WIN!'
            : pts[0] < pts[1]
              ? 'YOU LOSE'
              : 'DRAW GAME'
          : 'MONTH ' + round + ' - ' + MON[(round - 1) % 12],
        240,
        12,
      )
      .setFontMonofonto18()
      .setColor(2)
      .drawString(
        winner < 0
          ? 'No yaku. Nobody scores.'
          : (winner ? 'CPU' : 'You') + ' took ' + pay + ' mon',
        240,
        56,
      );
    if (winner >= 0) {
      // Up to five yaku in one column; more go in two so the list never
      // reaches the scores at y 240.
      for (k = 0; k < 12; k++) if (yp[k]) n++;
      for (k = 0; k < 12; k++) {
        if (!yp[k]) continue;
        x0 = n > 5 ? (i < Math.ceil(n / 2) ? 40 : 250) : 130;
        x1 = n > 5 ? x0 + 190 : 350;
        h.setColor(3)
          .setFontMonofonto16()
          .setFontAlign(-1, -1)
          .drawString(YN[k], x0, 92 + (n > 5 ? i % Math.ceil(n / 2) : i) * 20)
          .setFontAlign(1, -1)
          .drawString(
            '' + yp[k],
            x1,
            92 + (n > 5 ? i % Math.ceil(n / 2) : i) * 20,
          );
        i++;
      }
      y = 92 + (n > 5 ? Math.ceil(n / 2) : n) * 20;
      h.setColor(2).setFontAlign(0, -1);
      if (E.sum(yp) >= 7) {
        h.drawString('7+ points: x2', 240, y + 4);
        y += 20;
      }
      if (koi[1 - winner]) h.drawString('Beat a Koi-Koi: x2', 240, y + 4);
    }
    h.setColor(3)
      .setFontMonofonto23()
      .setFontAlign(-1, -1)
      .drawString('YOU ' + pts[0], 60, 240)
      .setFontAlign(1, -1)
      .drawString('CPU ' + pts[1], 420, 240)
      .setColor(2)
      .setFontMonofonto16()
      .setFontAlign(0, -1)
      .drawString(
        over ? 'Press to return to the title' : 'Press to deal the next month',
        240,
        284,
      );
    show();
  }

  // -------------------------------------------------------------------------
  // Turn engine
  // -------------------------------------------------------------------------

  /** Runs the pending step when its timer fires. */
  function step() {
    const f = next;
    if (T) clearTimeout(T);
    T = null;
    next = null;
    if (f) f();
  }

  /**
   * Runs `fn` after `ms`.
   * @param fn Next step.
   * @param ms Delay.
   */
  function wait(fn, ms) {
    next = fn;
    T = setTimeout(step, ms);
  }

  /**
   * Moves `card` onto the field card it captures, shows the capture, then
   * slides the cards off to their new owner.
   * @param who 0 you, 1 CPU.
   * @param card The played or drawn card.
   * @param fx Where the card starts, x.
   * @param fy Where the card starts, y.
   * @param ss Field slots captured.
   * @param done Called afterwards.
   */
  function take(who, card, fx, fy, ss, done) {
    const tx = slotX(ss[0]) + 8,
      ty = slotY(ss[0]) + 6;
    msg =
      (who ? 'CPU' : 'You') +
      (ss.length === 3 ? ' sweep ' : ' take ') +
      MON[card >> 2];
    drawBottom();
    slide(card, fx, fy, tx, ty, function () {
      flash = ss;
      drawFrames();
      app.card(card, tx, ty);
      show();
      wait(function () {
        let i;
        own[card] = who + 1;
        for (i = 0; i < ss.length; i++) {
          own[field[ss[i]]] = who + 1;
          field[ss[i]] = -1;
        }
        flash = [];
        drawField();
        slide(card, tx, ty, PX, who ? 10 : 235, function () {
          show();
          done();
        });
      }, D);
    });
  }

  /** The card waiting for you to choose which of two field cards it takes. */
  function drawPairCard() {
    app.card(pairCard, DX, HY);
    h.setColor(3)
      .drawRect(DX - 2, HY - 2, DX + 35, HY + 51)
      .drawRect(DX - 3, HY - 3, DX + 36, HY + 52);
  }

  /**
   * Plays `card` for `who` onto the field: place it, or capture.
   * @param who 0 you, 1 CPU.
   * @param card Card id (already removed from its hand or the deck).
   * @param fx Where the card starts, x.
   * @param fy Where the card starts, y.
   * @param target Field slot you aimed the card at, or -1.
   * @param done Called when the play has resolved.
   */
  function play(who, card, fx, fy, target, done) {
    const ms = matches(card >> 2);
    let s;
    if (!ms.length) {
      s = emptySlot();
      msg = (who ? 'CPU' : 'You') + ' leave ' + MON[card >> 2] + ' out';
      drawBottom();
      slide(card, fx, fy, slotX(s), slotY(s), function () {
        field[s] = card;
        flash = [s];
        app.card(card, slotX(s), slotY(s));
        drawFrames();
        show();
        wait(function () {
          flash = [];
          drawFrames();
          show();
          done();
        }, D);
      });
    } else if (ms.length === 2 && !who && ms.indexOf(target) < 0) {
      phase = 'pair';
      pair = ms;
      pairCard = card;
      pairDone = done;
      opt = 0;
      msg = 'Two ' + MON[card >> 2] + ' cards: take which?';
      drawPairCard();
      drawFrames();
      drawBottom();
      show();
    } else {
      take(
        who,
        card,
        fx,
        fy,
        ms.length === 2 ? [who ? bestSlot(ms) : target] : ms,
        done,
      );
    }
  }

  /**
   * Pays out a month and shows the result.
   * @param w Winner (0 you, 1 CPU) or -1 for no winner.
   * @param base Yaku total before multipliers (yp holds the breakdown).
   */
  function endRound(w, base) {
    winner = w;
    pay = 0;
    if (w >= 0) {
      pay = base * (base >= 7 ? 2 : 1) * (koi[1 - w] ? 2 : 1);
      // Nobody can pay more mon than they have left.
      if (pay > pts[1 - w]) pay = pts[1 - w];
      pts[w] += pay;
      pts[1 - w] -= pay;
      oya = w;
      Pip.playSound(w ? 'CANCELED' : 'TAB');
    }
    phase =
      pts[0] <= 0 || pts[1] <= 0 || round >= app.months ? 'over' : 'result';
    drawResult();
  }

  /**
   * Starts a turn, or ends the month when both hands are empty.
   * @param who 0 you, 1 CPU.
   */
  function turn(who) {
    if (!hp.length && !hc.length) {
      endRound(-1, 0);
      return;
    }
    if (!who && !hp.length) who = 1;
    if (who && !hc.length) who = 0;
    if (!who) {
      phase = 'pick';
      fcur = -1;
      if (cur >= hp.length) cur = hp.length - 1;
      if (cur < 0) cur = 0;
      msg = YT;
      drawTable();
      return;
    }
    phase = 'busy';
    msg = 'CPU is thinking...';
    drawTable();
    wait(function () {
      const i = cpuPick(),
        card = hc.splice(i, 1)[0];
      drawTop();
      play(1, card, 23 + i * 15, 11, -1, function () {
        drawStep(1);
      });
    }, D);
  }

  /**
   * The CPU's Koi-Koi or Shobu call (in msg), with the yaku it made.
   * @param tot The CPU's yaku total; yp holds the breakdown.
   */
  function drawCall(tot) {
    let lines = 0,
      k,
      y,
      y1,
      y2;
    for (k = 0; k < 12; k++) if (yp[k]) lines++;
    y1 = 150 - lines * 10 - 34;
    y2 = 150 + lines * 10 + 34;
    Pip.playSound('HIGHLIGHT');
    h.setColor(0).fillRect(70, y1, 410, y2);
    h.setColor(3)
      .drawRect(70, y1, 410, y2)
      .drawRect(73, y1 + 3, 407, y2 - 3)
      .setFontMonofonto18()
      .setFontAlign(0, -1)
      .drawString(msg, 240, y1 + 8);
    y = y1 + 34;
    for (k = 0; k < 12; k++) {
      if (!yp[k]) continue;
      h.setColor(2)
        .setFontMonofonto16()
        .setFontAlign(-1, -1)
        .drawString(YN[k], 100, y)
        .setFontAlign(1, -1)
        .drawString('' + yp[k], 380, y);
      y += 20;
    }
    h.setColor(3)
      .setFontMonofonto16()
      .setFontAlign(0, -1)
      .drawString(
        'CPU yaku: ' + tot + (tot === 1 ? ' point' : ' points'),
        240,
        y + 2,
      );
    show();
  }

  /**
   * End of a turn: check for a new or bigger yaku.
   * @param who 0 you, 1 CPU.
   */
  function after(who) {
    const tot = evalYaku(who),
      left = who ? hc.length : hp.length;
    if (tot <= last[who]) {
      turn(1 - who);
      return;
    }
    last[who] = tot;
    if (!who) {
      // With no cards left you must stop.
      if (!left) {
        endRound(0, tot);
        return;
      }
      phase = 'koi';
      opt = 0;
      Pip.playSound('HIGHLIGHT');
      drawKoi();
      return;
    }
    // The CPU stops unless a Koi-Koi looks safe and worth it. Either way it
    // says so, and shows the yaku it made.
    if (
      !left ||
      tot >= 6 ||
      koi[0] ||
      koi[1] ||
      left <= 2 ||
      (tot >= 3 && threat())
    ) {
      msg = 'CPU calls SHOBU!';
      drawCall(tot);
      wait(function () {
        endRound(1, tot);
      }, D * 3);
      return;
    }
    koi[1]++;
    msg = 'CPU calls KOI-KOI!';
    drawCall(tot);
    wait(function () {
      turn(0);
    }, D * 3);
  }

  /**
   * Turns over the top deck card and plays it for `who`.
   * @param who 0 you, 1 CPU.
   */
  function drawStep(who) {
    const card = deck[dp];
    if (dp >= 48) {
      after(who);
      return;
    }
    dp++;
    drawField();
    app.card(card, DX, 82);
    h.setColor(3).drawRect(DX - 1, 81, DX + 34, 132);
    msg = (who ? 'CPU' : 'You') + ' drew ' + MON[card >> 2];
    drawBottom();
    show();
    wait(function () {
      play(who, card, DX, 82, -1, function () {
        after(who);
      });
    }, D);
  }

  /** Shuffles and deals a month, then starts the first turn. */
  function deal() {
    const n = new Uint8Array(12);
    let bad = true,
      i,
      j,
      t;
    while (bad) {
      for (i = 0; i < 48; i++) deck[i] = i;
      for (i = 47; i > 0; i--) {
        j = Math.randInt(i + 1);
        t = deck[i];
        deck[i] = deck[j];
        deck[j] = t;
      }
      // Four of one month on the field cannot be played out: redeal.
      n.fill(0);
      bad = false;
      for (i = 16; i < 24; i++) if (++n[deck[i] >> 2] === 4) bad = true;
    }
    hp = [];
    hc = [];
    for (i = 0; i < 8; i++) {
      hp.push(deck[i]);
      hc.push(deck[i + 8]);
    }
    // Sort your hand by month, like holding real cards.
    hp.sort(function (a, b) {
      return a - b;
    });
    field.fill(-1);
    for (i = 0; i < 8; i++) field[i] = deck[16 + i];
    dp = 24;
    own.fill(0);
    koi[0] = koi[1] = last[0] = last[1] = 0;
    cur = 0;
    flash = [];
    turn(oya);
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  /**
   * Field slots holding a card in one row, left to right.
   * @param r 0 top row, 1 bottom row.
   * @returns Slot indexes.
   */
  function rowSlots(r) {
    const out = [];
    let s;
    for (s = r; s < 18; s += 2) if (field[s] >= 0) out.push(s);
    out.sort(function (a, b) {
      return slotX(a) - slotX(b);
    });
    return out;
  }

  /**
   * Moves the hand cursor, repainting only the two cards involved.
   * @param dir -1 or 1.
   */
  function moveHand(dir) {
    const old = cur;
    cur = (cur + dir + hp.length) % hp.length;
    drawHandCard(old);
    drawHandCard(cur);
  }

  /**
   * Left / right: along your hand, or along the field row the cursor is in.
   * @param dir -1 left, 1 right.
   */
  function moveLR(dir) {
    let list;
    if (fcur < 0) {
      if (!hp.length) return;
      moveHand(dir);
    } else {
      list = rowSlots(fcur & 1);
      fcur = list[(list.indexOf(fcur) + dir + list.length) % list.length];
    }
    msg = YT;
    drawFrames();
    drawBottom();
    show();
  }

  /**
   * Up / down between the field's top row, its bottom row and your hand,
   * landing on the card nearest the one you left. Empty rows are skipped.
   * @param dir -1 up, 1 down.
   */
  function moveUD(dir) {
    const row = fcur < 0 ? 2 : fcur & 1,
      x = fcur < 0 ? handX(cur) : slotX(fcur),
      was = fcur;
    let r = row + dir,
      dest = -2,
      list,
      i;
    while (dest === -2 && r >= 0 && r <= 2) {
      if (r === 2) {
        if (hp.length) dest = -1;
      } else {
        list = rowSlots(r);
        if (list.length) {
          dest = list[0];
          for (i = 1; i < list.length; i++) {
            if (Math.abs(slotX(list[i]) - x) < Math.abs(slotX(dest) - x)) {
              dest = list[i];
            }
          }
        }
      }
      r += dir;
    }
    if (dest === -2) return; // nothing further that way
    fcur = dest;
    if (dest === -1) {
      cur = Math.round((x - handX(0)) / 40);
      if (cur < 0) cur = 0;
      if (cur >= hp.length) cur = hp.length - 1;
    }
    // Lift or drop the hand card under the cursor.
    if (was < 0 || dest < 0) drawHandCard(cur);
    msg = YT;
    drawFrames();
    drawBottom();
    show();
  }

  /**
   * You play the hand card under the cursor.
   * @param target Field slot it was aimed at, or -1.
   */
  function playHand(target) {
    const x = handX(cur),
      card = hp.splice(cur, 1)[0];
    phase = 'busy';
    fcur = -1;
    if (cur >= hp.length) cur = hp.length - 1;
    if (cur < 0) cur = 0;
    drawHand();
    drawFrames();
    play(0, card, x, HY, target, function () {
      drawStep(0);
    });
  }

  /** Press on a field card: play your card of that month onto it. */
  function pressField() {
    const m = field[fcur] >> 2,
      mine = [];
    let i;
    for (i = 0; i < hp.length; i++) if (hp[i] >> 2 === m) mine.push(i);
    if (mine.length === 1) {
      cur = mine[0];
      playHand(fcur);
      return;
    }
    if (!mine.length) {
      msg = 'No ' + MON[m] + ' card in your hand';
    } else {
      // More than one: hop down to your first one and let you choose.
      fcur = -1;
      cur = mine[0];
      msg = 'Play which ' + MON[m] + '?';
      drawHand();
    }
    drawFrames();
    drawBottom();
    show();
  }

  /** Opens the captured-cards view from your turn or the Koi-Koi prompt. */
  function openView() {
    Pip.playSound('TAB');
    vback = phase;
    phase = 'view';
    drawView();
  }

  /** Leaves the captured-cards view for where it was opened from. */
  function closeView() {
    Pip.playSound('TAB');
    phase = vback;
    drawTable();
    if (phase === 'koi') drawKoi();
  }

  /** Select: what a press of the left knob does (nothing during a turn). */
  function press() {
    const done = pairDone;
    if (phase === 'pick') {
      Pip.playSound('TAB');
      if (fcur >= 0) pressField();
      else if (hp.length) playHand(-1);
    } else if (phase === 'view') {
      closeView();
    } else if (phase === 'pair' && done) {
      Pip.playSound('SELECT');
      phase = 'busy';
      pairDone = null;
      drawHand(); // clears the waiting card
      take(0, pairCard, DX, HY, [pair[opt]], done);
    } else if (phase === 'koi') {
      Pip.playSound('TAB');
      if (opt) {
        endRound(0, evalYaku(0));
      } else {
        koi[0]++;
        msg = 'You call KOI-KOI!';
        phase = 'busy';
        turn(1);
      }
    } else if (phase === 'result') {
      Pip.playSound('TAB');
      round++;
      deal();
    } else if (phase === 'over') {
      Pip.playSound('TAB');
      app.go(app.scenes.TITLE);
    }
  }

  /**
   * Shared turn handling: the left knob is up / down, the right knob is
   * left / right, like a D-pad.
   * @param dir -1 or 1.
   * @param ud True for the up / down knob.
   */
  function rotate(dir, ud) {
    if (phase === 'pick') {
      Pip.playSound('SCROLL');
      if (ud) moveUD(dir);
      else moveLR(dir);
    } else if (phase === 'pair') {
      Pip.playSound('SCROLL');
      opt = 1 - opt;
      drawFrames();
      drawBottom();
      show();
    } else if (phase === 'koi') {
      Pip.playSound('SCROLL');
      opt = 1 - opt;
      drawKoi();
    }
  }

  /**
   * Left knob: turn for up / down, press to select, hold to see the
   * captured cards.
   * @param dir Knob direction (1 down), 0 for a press.
   * @param long True for a long press.
   */
  function onKnob1(dir, long) {
    if (dir) rotate(dir, true);
    else if (!long) press();
    else if (phase === 'pick' || phase === 'koi') openView();
    else if (phase === 'view') closeView();
    // A long press anywhere else does nothing, so it never answers a prompt.
  }

  /**
   * Right knob: turn for left / right. It has no press.
   * @param dir Knob direction (1 right).
   */
  function onKnob2(dir) {
    if (dir) rotate(dir, false);
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------
  h.clear(0);
  Pip.onExclusive('knob1', onKnob1);
  Pip.onExclusive('knob2', onKnob2);
  deal();

  return {
    remove: function () {
      if (T) clearTimeout(T);
      T = null;
      next = null;
      Pip.removeListener('knob1', onKnob1);
      Pip.removeListener('knob2', onKnob2);
    },
  };
});
