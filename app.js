// Hanafuda (Koi-Koi) — Theeohn Megistus — MIT //

(function() {

  const SND_SCROLL = "SCROLL", SND_TAB = "TAB";

  const C = {
    W: 480,
    CARD_W: 37, CARD_H: 54,
    STRIP_W: 19, STRIP_H: 26, STRIP_GAP: 3, STRIP_X0: 122, STRIP_Y: 50,
    DECK_W: 22, DECK_H: 32, DECK_MAXLAYERS: 4,
    DECK_BASE_X: 116, DECK_BASE_Y: 150,
    FIELD_X0: 151, PLAY_R: 375,
    HAND_X0: 122, HAND_Y0: 216, HAND_LIFT: 8,
    PLAYER_PTS_Y: 276,
    YAKU_ARROW_X: 445, YAKU_ARROW_Y: 160,
    // type codes: 0 Hikari, 1 Tane, 2 Poetry ribbon, 3 Blue ribbon, 4 Red ribbon, 5 Kasu
    BOAR: 24, DEER: 36, BUTTERFLY: 20, SAKE: 32,
    LETTERS: ["L","S","PR","BR","RR","C"]
  };

  const TYPES = new Uint8Array([
    0,2,5,5,  1,2,5,5,  0,2,5,5,  1,4,5,5,
    1,4,5,5,  1,3,5,5,  1,4,5,5,  0,1,5,5,
    1,3,5,5,  1,3,5,5,  0,4,1,5,  0,5,5,5
  ]);

  // ---- Grouped mutable game state ----
  const G = {
    screen: 0,      // 0 title,1 table,2 koikoi prompt,3 round end,4 game end,5 yaku screen
    sub: 0,         // table sub-state: 0 hand-select,1 field-slot-choice,2 busy (thinking/animating)
    titleFocus: 0,  // 0 = PLAY, 1 = months row
    titleCol: 0,    // 0..2 within the months row
    months: 3,
    round: 1,
    turnStarter: 0, // who plays first this round
    turn: 0,
    plPts: 1000, cpuPts: 1000,
    deck: [], field: [], handP: [], handC: [], capP: [], capC: [],
    cursor: 0,
    yakuFocused: 0, // table screen, sub 0 only: 0 = hand focused, 1 = Yaku arrow focused
    // pending field-slot choice: which of two tied field matches to
    // capture with (the only remaining player choice on the field)
    pendingSlotIdxs: null, pendingCard: -1,
    pendingHandIdx: -1, pendingWho: 0, pendingFromArea: "", pendingFromIndex: -1,
    lastPromptP: 0, lastPromptC: 0,
    koikoiBy: -1,
    koikoiCursor: 0,
    yakuNow: null,
    msg: "",
    lastWinner: -1, lastList: [], lastPts: 0,
    finalWinner: -1
  };

  let frameTimer, busy;
  const imgCache = [];
  const imgLRU = []; // ids in order of use, oldest first
  const IMG_CACHE_MAX = 20; // bounded well under the 48-card maximum

  // ------------------------------------------------------------------
  // Card helpers
  // ------------------------------------------------------------------
  function monthOf(id) { return (id >> 2) + 1; }
  function slotOf(id) { return (id & 3) + 1; }

  function cardFileBase(id) {
    const m = monthOf(id);
    const mm = (m < 10 ? "0" + m : "" + m);
    return mm + "-" + slotOf(id) + "-" + C.LETTERS[TYPES[id]];
  }

  function cardValue(id) {
    const t = TYPES[id];
    if (t === 0) return 5;
    if (t === 1) return (id === C.BOAR || id === C.DEER || id === C.BUTTERFLY || id === C.SAKE) ? 4 : 3;
    if (t === 2 || t === 3) return 4;
    if (t === 4) return 2;
    return 1;
  }

  function loadCardImg(id) {
    if (imgCache[id] !== undefined) {
      const idx = imgLRU.indexOf(id);
      if (idx >= 0) imgLRU.splice(idx, 1);
      imgLRU.push(id);
      return imgCache[id];
    }
    let img = false;
    try {
      const raw = JSON.parse(require("fs").readFileSync("HOLO/HANAFUDA/card/" + cardFileBase(id) + ".json"));
      
      img = { 
        width: raw.width, 
        height: raw.height, 
        bpp: raw.bpp, 
        buffer: E.toArrayBuffer(atob(raw.buffer)) 
      };

      if (raw.transparent >= 0) {
        img.transparent = raw.transparent;
      }

      if (raw.palette) {
        img.palette = new Uint16Array(raw.palette.length);
        for (let i = 0; i < raw.palette.length; i++) {
          const color = raw.palette[i] / 255;
          img.palette[i] = h.toColor(color, color, color);
        }
      }
      
    } catch (e) { 
      img = false; 
    }
    
    imgCache[id] = img;
    imgLRU.push(id);
    if (imgLRU.length > IMG_CACHE_MAX) {
      const evictId = imgLRU.shift();
      imgCache[evictId] = undefined;
    }
    return img;
  }

  function buildDeck() {
    const d = [];
    for (let i = 0; i < 48; i++) d.push(i);
    for (let i = 47; i > 0; i--) {
      const j = Math.randInt(i + 1);
      const t = d[i]; d[i] = d[j]; d[j] = t;
    }
    return d;
  }

  function fieldHasBadMonth(field) {
    const cnt = [];
    for (let i = 0; i < field.length; i++) {
      const m = monthOf(field[i]);
      cnt[m] = (cnt[m] || 0) + 1;
      if (cnt[m] >= 4) return true;
    }
    return false;
  }

  function dealRound() {
    let tries = 0, deck, hp, hc, fl;
    do {
      deck = buildDeck();
      hp = deck.splice(0, 8);
      hc = deck.splice(0, 8);
      fl = deck.splice(0, 8);
      tries++;
    } while (fieldHasBadMonth(fl) && tries < 20);
    G.deck = deck; G.handP = hp; G.handC = hc; G.field = fl;
    G.capP = []; G.capC = [];
    G.lastPromptP = 0; G.lastPromptC = 0; G.koikoiBy = -1;
    G.turn = G.turnStarter;
  }

  // ------------------------------------------------------------------
  // Field slot helpers (fixed positions; -1 means the slot is empty)
  // ------------------------------------------------------------------
  function findFieldMatches(cardId) {
    const m = monthOf(cardId), out = [];
    for (let i = 0; i < G.field.length; i++) {
      if (G.field[i] >= 0 && monthOf(G.field[i]) === m) out.push(i);
    }
    return out;
  }

  function emptySlotIndices() {
    const out = [];
    for (let i = 0; i < G.field.length; i++) if (G.field[i] < 0) out.push(i);
    return out;
  }

  function ensureEmptySlot() {
    const empty = emptySlotIndices();
    if (empty.length > 0) return empty;
    G.field.push(-1);
    return [G.field.length - 1];
  }

  function captureCards(who, ids) {
    const pile = who === 0 ? G.capP : G.capC;
    for (let i = 0; i < ids.length; i++) pile.push(ids[i]);
  }

  // ------------------------------------------------------------------
  // Yaku evaluation
  // ------------------------------------------------------------------
  function evalYaku(cap) {
    let hikari = 0, hasRain = 0, tane = 0, poetry = 0, blue = 0, red = 0, kasu = 0;
    let hasBoar = 0, hasDeer = 0, hasButterfly = 0, hasMoon = 0, hasSake = 0, hasCherry = 0;
    for (let i = 0; i < cap.length; i++) {
      const id = cap[i], t = TYPES[id];
      if (t === 0) {
        hikari++;
        if (id === 40) hasRain = 1;
        if (id === 28) hasMoon = 1;
        if (id === 8) hasCherry = 1;
      } else if (t === 1) {
        tane++;
        if (id === C.BOAR) hasBoar = 1;
        if (id === C.DEER) hasDeer = 1;
        if (id === C.BUTTERFLY) hasButterfly = 1;
        if (id === C.SAKE) hasSake = 1;
      } else if (t === 2) poetry++;
      else if (t === 3) blue++;
      else if (t === 4) red++;
      else kasu++;
    }
    let total = 0;
    const list = [];
    if (kasu >= 10) { const p = 1 + (kasu - 10); total += p; list.push(["Chaffs", p]); }
    const ribbons = poetry + blue + red;
    if (ribbons >= 5) { const p = 1 + (ribbons - 5); total += p; list.push(["Ribbons", p]); }
    if (tane >= 5) { const p = 1 + (tane - 5); total += p; list.push(["Seeds", p]); }
    if (poetry === 3) { total += 5; list.push(["Poetry Ribbons", 5]); }
    if (blue === 3) { total += 5; list.push(["Blue Ribbons", 5]); }
    if (hasBoar && hasDeer && hasButterfly) { total += 5; list.push(["Boar-Deer-Butterfly", 5]); }
    if (hasMoon && hasSake) { total += 5; list.push(["Moon Viewing", 5]); }
    if (hasCherry && hasSake) { total += 5; list.push(["Cherry Blossom Viewing", 5]); }
    if (hikari === 5) { total += 10; list.push(["Five Lights", 10]); }
    else if (hikari === 4) {
      if (hasRain) { total += 7; list.push(["Rainy Four Lights", 7]); }
      else { total += 8; list.push(["Four Lights (no Rain Man)", 8]); }
    } else if (hikari === 3 && !hasRain) { total += 5; list.push(["Three Lights (no Rain Man)", 5]); }
    return { total: total, list: list };
  }

  function scoreForBank(base, revenge) {
    let p = base;
    if (p >= 7) p *= 2;
    if (revenge) p *= 2;
    return p;
  }

  // ------------------------------------------------------------------
  // CPU AI
  // ------------------------------------------------------------------
  function pickBetterFieldIdx(idxs) {
    let best = idxs[0], bv = cardValue(G.field[idxs[0]]);
    for (let i = 1; i < idxs.length; i++) {
      const v = cardValue(G.field[idxs[i]]);
      if (v > bv) { bv = v; best = idxs[i]; }
    }
    return best;
  }

  function cpuChooseHandCard() {
    let bestI = -1, bestV = -1;
    for (let i = 0; i < G.handC.length; i++) {
      const idxs = findFieldMatches(G.handC[i]);
      if (idxs.length > 0) {
        const v = cardValue(G.handC[i]) + cardValue(G.field[pickBetterFieldIdx(idxs)]);
        if (v > bestV) { bestV = v; bestI = i; }
      }
    }
    if (bestI >= 0) return bestI;
    let dumpI = 0, dumpV = 99;
    for (let i = 0; i < G.handC.length; i++) {
      const v = cardValue(G.handC[i]);
      if (v < dumpV) { dumpV = v; dumpI = i; }
    }
    return dumpI;
  }

  // ------------------------------------------------------------------
  // Layout helpers
  // ------------------------------------------------------------------
  function fieldLayout() {
    const count = G.field.length;
    const cols = count <= 8 ? 4 : (count <= 10 ? 5 : 6);
    const rows = Math.ceil(count / cols) || 1;
    const cw = C.CARD_W, ch = C.CARD_H;
    const x0 = C.FIELD_X0;
    const y0 = 88;
    const out = [];
    for (let i = 0; i < count; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      out.push({ x: x0 + col * (cw + 6), y: y0 + row * (ch + 6) });
    }
    return out;
  }

  function handPositions() {
    const n = G.handP.length;
    const dx = Math.max(2, Math.round(C.CARD_W * 0.8));
    const out = [];
    for (let i = 0; i < n; i++) {
      let x = C.HAND_X0 + i * dx, y = C.HAND_Y0;
      if (G.sub === 0 && !G.yakuFocused && i === G.cursor) y -= C.HAND_LIFT;
      out.push({ x: x, y: y });
    }
    return out;
  }

  // Deck fans up-and-right from a fixed base point to the left of the
  // field, vertically centered on the field's own height. Layer 0 is
  // the back of the pile (drawn first); the last layer is the front.
  function deckPositions() {
    const layers = Math.min(G.deck.length, C.DECK_MAXLAYERS);
    const out = [];
    for (let i = 0; i < layers; i++) {
      out.push({ x: C.DECK_BASE_X + i * 2, y: C.DECK_BASE_Y - i * 2 });
    }
    return out;
  }

  // ------------------------------------------------------------------
  // Drawing
  // ------------------------------------------------------------------
  function drawCardBox(id, x, y, faceDown) {  "ram";
    const w = C.CARD_W, hh = C.CARD_H;
    if (faceDown) {
      h.setColor(2).fillRect(x + 1, y + 1, x + w - 2, y + hh - 2);
      h.setColor(3).drawRect(x, y, x + w - 1, y + hh - 1);
      return;
    }
    const img = loadCardImg(id);
    h.setColor(3).drawRect(x, y, x + w - 1, y + hh - 1);
    if (img) {
      h.drawImage(img, x + 1, y + 1);
    } else {
      h.setColor(0).fillRect(x + 1, y + 1, x + w - 2, y + hh - 2);
      h.setColor(3).setFontMonofonto14().setFontAlign(0, 0);
      h.drawString("" + monthOf(id), x + w / 2, y + hh / 2 - 7);
      h.drawString(C.LETTERS[TYPES[id]], x + w / 2, y + hh / 2 + 7);
    }
  }

  function drawCursorFrame(x, y) {
    h.setColor(3).drawRect(x - 2, y - 2, x + C.CARD_W + 1, y + C.CARD_H + 1);
  }

  function drawEmptySlotFrame(x, y, focused) {
    h.setColor(focused ? 3 : 1).drawRect(x, y, x + C.CARD_W - 1, y + C.CARD_H - 1);
    if (focused) drawCursorFrame(x, y);
  }

  function flip() {
    h.flip();
    Pip.lastFlip = getTime();
  }

  function drawHeader() {
    h.clearRect(0, 20, C.W - 1, 40);
    h.setColor(3).setFontMonofonto16().setFontAlign(-1, -1);
    h.drawString("CPU: " + G.cpuPts, 21, 22);
    h.setFontAlign(0, -1).drawString("Round " + G.round + "/" + G.months, C.W / 2, 22);
  }

  function drawDeck(hideOne) {
    h.clearRect(0, 96, C.FIELD_X0 - 2, 190);
    h.setColor(3).setFontMonofonto14().setFontAlign(-1, -1);
    h.drawString("Deck", 116, 100);
    h.drawString("" + G.deck.length, 123, 116);
    const shown = hideOne ? Math.max(0, G.deck.length - 1) : G.deck.length;
    const lay = deckPositions();
    const n = Math.min(lay.length, Math.min(shown, C.DECK_MAXLAYERS));
    for (let i = 0; i < n; i++) {
      h.setColor(2).fillRect(lay[i].x + 1, lay[i].y + 1, lay[i].x + C.DECK_W - 2, lay[i].y + C.DECK_H - 2);
      h.setColor(3).drawRect(lay[i].x, lay[i].y, lay[i].x + C.DECK_W - 1, lay[i].y + C.DECK_H - 1);
    }
  }

  function drawCpuStrip(hideOne) {
    h.clearRect(0, 42, C.PLAY_R, 84);
    const n = Math.max(0, G.handC.length - (hideOne ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const x = C.STRIP_X0 + i * (C.STRIP_W + C.STRIP_GAP);
      h.setColor(2).fillRect(x + 1, C.STRIP_Y + 1, x + C.STRIP_W - 2, C.STRIP_Y + C.STRIP_H - 2);
      h.setColor(3).drawRect(x, C.STRIP_Y, x + C.STRIP_W - 1, C.STRIP_Y + C.STRIP_H - 1);
    }
  }

  function drawField() {
    h.clearRect(144, 82, C.PLAY_R, 124);
    h.setColor(2).drawLine(0, 86, C.PLAY_R, 86);
    const lay = fieldLayout();
    for (let i = 0; i < G.field.length; i++) {
      if (G.field[i] >= 0) {
        let fx = lay[i].x, fy = lay[i].y;
        if (G.sub === 0 && !G.yakuFocused && G.handP.length > 0) {
          const matches = findFieldMatches(G.handP[G.cursor]);
          if (matches.indexOf(i) >= 0) {
            fy -= C.HAND_LIFT;
          }
        }
        drawCardBox(G.field[i], fx, fy, false);
      } else {
        drawEmptySlotFrame(lay[i].x, lay[i].y, false);
      }
    }
    if (G.sub === 1) {
      for (let k = 0; k < G.pendingSlotIdxs.length; k++) {
        const fi = G.pendingSlotIdxs[k];
        let fy = lay[fi].y;
        if (k === G.cursor) fy -= C.HAND_LIFT;
        drawCardBox(G.field[fi], lay[fi].x, fy, false);
        drawCursorFrame(lay[fi].x, fy);
      }
    }
  }

  // Small nav control at the table screen's right edge: "Yaku" label
  // over a right-pointing arrow, brightened with a focus box while
  // yakuFocused (toggled by an otherwise-idle knob1 vertical move during
  // hand-select). Cheap vector shapes + text only -- no card art -- so
  // it's safe to redraw every frame, unlike the cascades it replaced.
  function drawYakuArrow() {
    h.clearRect(410, 108, C.W - 1, 202);
    const on = G.yakuFocused;
    h.setColor(on ? 3 : 2).setFontMonofonto14().setFontAlign(0, -1);
    h.drawString("Yaku", C.YAKU_ARROW_X, 114);
    h.setColor(on ? 3 : 2).drawPoly([
      C.YAKU_ARROW_X - 8, C.YAKU_ARROW_Y - 20,
      C.YAKU_ARROW_X - 8, C.YAKU_ARROW_Y + 20,
      C.YAKU_ARROW_X + 16, C.YAKU_ARROW_Y
    ], true);
    if (on) h.setColor(3).drawRect(412, 110, C.W - 3, 200);
  }

  function drawHand(hideIdx) {
    h.clearRect(0, 206, C.PLAY_R, 274);
    h.setColor(2).drawLine(0, 207, C.PLAY_R, 207);
    const lay = handPositions();
    for (let i = 0; i < G.handP.length; i++) {
      if (i === hideIdx) continue;
      if (i !== G.cursor || G.sub !== 0) drawCardBox(G.handP[i], lay[i].x, lay[i].y, false);
    }
    if (G.sub === 0 && G.cursor !== hideIdx && G.handP.length > 0) {
      const i = G.cursor;
      drawCardBox(G.handP[i], lay[i].x, lay[i].y, false);
      if (!G.yakuFocused) drawCursorFrame(lay[i].x, lay[i].y);
    }
  }

  function drawPlayerPoints() {
    h.clearRect(0, C.PLAYER_PTS_Y - 2, C.PLAY_R, C.PLAYER_PTS_Y + 18);
    h.setColor(3).setFontMonofonto16().setFontAlign(-1, -1);
    h.drawString("Player: " + G.plPts, C.HAND_X0, C.PLAYER_PTS_Y);
  }

  function fitMsg(msg) {
    const maxChars = 40;
    if (msg.length <= maxChars) return msg;
    return msg.slice(0, maxChars - 3) + "...";
  }

  function drawStatus() {
    // Safety clear is bounded to the centered play block only — it must
    // never reach into the Yaku nav arrow parked at the screen's edge.
    h.clearRect(0, 298, C.PLAY_R, 319);
    const msg = fitMsg(G.msg);
    const cx = C.W / 2;
    const charW = 7; // approx per-character width for Monofonto14
    const textW = msg.length * charW;
    const left = Math.max(0, Math.round(cx - textW / 2 - 6));
    const right = Math.min(C.PLAY_R, Math.round(cx + textW / 2 + 6));
    h.setColor(0).fillRect(left, 298, right, 319);
    h.setColor(3).setFontMonofonto14().setFontAlign(0, -1);
    h.drawString(msg, cx, 300);
  }

  function redrawTable(anim) {
    h.clear(0);
    drawHeader();
    drawDeck(anim && busy.hideArea === "deck");
    drawCpuStrip(anim && busy.hideArea === "cpustrip");
    drawField();
    drawYakuArrow();
    drawHand(anim && busy.hideArea === "hand" ? busy.hideIndex : -1);
    drawPlayerPoints();
    drawStatus();
    if (anim) {
      const t = Math.min(1, busy.ticks / busy.totalTicks);
      const x = busy.from.x + (busy.to.x - busy.from.x) * t;
      const y = busy.from.y + (busy.to.y - busy.from.y) * t;
      drawCardBox(busy.cardId, Math.round(x), Math.round(y), busy.faceDown);
    }
    flip();
  }

  function drawTitle() {
    h.clear(0);
    h.setColor(3).setFontMonofonto28().setFontAlign(0, -1);
    h.drawString("HANAFUDA", C.W / 2, 40);
    h.setColor(3).setFontMonofonto18().setFontAlign(0, -1);
    h.drawString("- KOI KOI -", C.W / 2, 78);

    const playY = 190, playW = 140, playH = 40, playX = (C.W - playW) / 2;
    const playFocused = (G.titleFocus === 0);
    h.setColor(playFocused ? 3 : 2).drawRect(playX, playY, playX + playW - 1, playY + playH - 1);
    if (playFocused) h.fillRect(playX + 2, playY + 2, playX + playW - 3, playY + playH - 3);
    h.setColor(playFocused ? 0 : 3).setFontMonofonto28().setFontAlign(0, 0);
    h.drawString("PLAY", C.W / 2, playY + playH / 2);

    const labels = ["3 Months", "6 Months", "12 Months"];
    const vals = [3, 6, 12];
    const boxW = 130, boxH = 34, gap = 12;
    const totalW = boxW * 3 + gap * 2;
    const x0 = (C.W - totalW) / 2, y0 = 250;
    for (let i = 0; i < 3; i++) {
      const bx = x0 + i * (boxW + gap);
      const chosen = (G.months === vals[i]);
      const focused = (G.titleFocus === 1 && G.titleCol === i);
      h.setColor(chosen ? 3 : 2).drawRect(bx, y0, bx + boxW - 1, y0 + boxH - 1);
      if (chosen) h.setColor(2).fillRect(bx + 2, y0 + 2, bx + boxW - 3, y0 + boxH - 3);
      if (focused) { h.setColor(3).drawRect(bx - 2, y0 - 2, bx + boxW + 1, y0 + boxH + 1); }
      h.setColor(3).setFontMonofonto16().setFontAlign(0, 0);
      h.drawString(labels[i], bx + boxW / 2, y0 + boxH / 2);
    }
    h.setColor(2).setFontMonofonto14().setFontAlign(0, -1);
    h.drawString("Knob1: Up/Down  Knob2: Left/Right  Press: Select", C.W / 2, 300);
    flip();
  }

  function drawKoikoiPrompt() {
    h.clear(0);
    h.setColor(3).setFontMonofonto18().setFontAlign(0, -1);
    h.drawString("YAKU FORMED!", C.W / 2, 30);
    h.setColor(3).setFontMonofonto14().setFontAlign(-1, -1);
    let y = 60;
    for (let i = 0; i < G.yakuNow.list.length; i++) {
      h.setFontAlign(-1, -1).drawString(G.yakuNow.list[i][0], 60, y);
      h.setFontAlign(1, -1).drawString("" + G.yakuNow.list[i][1], C.W - 60, y);
      y += 18;
    }
    h.setColor(3).setFontMonofonto16().setFontAlign(0, -1);
    h.drawString("Total: " + G.yakuNow.total + " pts", C.W / 2, y + 10);

    const opts = ["Koi-Koi (keep going)", "Agari (stop and score)"];
    const oy = 220;
    for (let i = 0; i < 2; i++) {
      const yy = oy + i * 36;
      if (G.koikoiCursor === i) { Pip.shadeBox(40, yy - 4, C.W - 40, yy + 26); h.setColor(3).drawRect(40, yy - 4, C.W - 40, yy + 26); }
      h.setColor(3).setFontMonofonto16().setFontAlign(0, 0);
      h.drawString(opts[i], C.W / 2, yy + 11);
    }
    flip();
  }

  function drawResultBlock(titleTxt) {
    h.setColor(3).setFontMonofonto28().setFontAlign(0, -1);
    h.drawString(titleTxt, C.W / 2, 14);
  }

  function drawScoreHeader(y) {
    h.setColor(3).setFontMonofonto18().setFontAlign(-1, -1);
    h.drawString("CPU: " + G.cpuPts, 20, y);
    h.setFontAlign(1, -1).drawString("Player: " + G.plPts, C.W - 20, y);
    h.setColor(2).setFontMonofonto14().setFontAlign(-1, -1);
    h.drawString(G.lastWinner === 1 ? "(WIN)" : (G.lastWinner === 0 ? "(LOSE)" : "(--)"), 20, y + 20);
    h.setFontAlign(1, -1).drawString(G.lastWinner === 0 ? "(WIN)" : (G.lastWinner === 1 ? "(LOSE)" : "(--)"), C.W - 20, y + 20);
  }

  function drawYakuList(y0) {
    let y = y0;
    if (G.lastList.length === 0) {
      h.setColor(2).setFontMonofonto16().setFontAlign(0, -1);
      h.drawString("No yaku - a draw. No points change.", C.W / 2, y);
      return y + 24;
    }
    h.setColor(3).setFontMonofonto16().setFontAlign(-1, -1);
    for (let i = 0; i < G.lastList.length; i++) {
      h.setFontAlign(-1, -1).drawString(G.lastList[i][0], 60, y);
      h.setFontAlign(1, -1).drawString("" + G.lastList[i][1], C.W - 60, y);
      y += 20;
    }
    h.setColor(3).setFontMonofonto18().setFontAlign(0, -1);
    h.drawString("Total scored: " + G.lastPts, C.W / 2, y + 10);
    return y + 34;
  }

  function drawRoundEnd() {
    h.clear(0);
    drawScoreHeader(10);
    h.setColor(3).setFontMonofonto18().setFontAlign(0, -1);
    h.drawString("Round " + G.round + " Results", C.W / 2, 70);
    drawYakuList(100);
    h.setColor(2).setFontMonofonto14().setFontAlign(0, -1);
    h.drawString("Press to Continue", C.W / 2, 300);
    flip();
  }

  function drawGameEnd() {
    h.clear(0);
    const win = (G.finalWinner === 0);
    drawResultBlock(win ? "YOU WIN!!!" : "YOU LOSE!");
    drawScoreHeader(70);
    drawYakuList(120);
    h.setColor(3).setFontMonofonto16().setFontAlign(0, -1);
    h.drawString("Press Left Wheel to Play Again", C.W / 2, 290);
    flip();
  }

  function groupCapByType(cap) {
    const groups = [[], [], [], []]; // Light, Ribbon, Seed, Chaff
    for (let i = 0; i < cap.length; i++) {
      const t = TYPES[cap[i]];
      if (t === 0) groups[0].push(cap[i]);
      else if (t === 1) groups[2].push(cap[i]);
      else if (t === 5) groups[3].push(cap[i]);
      else groups[1].push(cap[i]);
    }
    const labels = ["Light", "Ribbons", "Seeds", "Chaff"];
    const out = [];
    for (let i = 0; i < 4; i++) if (groups[i].length > 0) out.push({ label: labels[i], ids: groups[i] });
    return out;
  }

  function capRowH(n) {
    return n > 1 ? Math.min(67, 51 / (n - 1)) : 67;
  }

  function hCascadePositions(n) {
    const avail = 465 - 148 - C.CARD_W;
    const off = n <= 1 ? 0 : (n <= 3 ? 28 : Math.min(28, avail / (n - 1)));
    const out = [];
    for (let i = 0; i < n; i++) out.push({ x: 148 + i * Math.max(2, off) });
    return out;
  }

  function drawCaptureBlock(cap, blockY0) {
    const groups = groupCapByType(cap);
    const rowH = capRowH(groups.length);
    let y = blockY0;
    let clipped = false;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      h.setColor(2).setFontMonofonto14().setFontAlign(-1, -1);
      h.drawString(grp.label + ":" + grp.ids.length, 72, y + 2);
      const lay = hCascadePositions(grp.ids.length);
      const n = grp.ids.length;
      const cardY = y + 13;
      for (let i = 0; i < n; i++) {
        const x = lay[i].x;
        const visibleW = (i < n - 1) ? (lay[i + 1].x - x) : C.CARD_W;
        h.setClipRect(x, cardY, x + visibleW - 1, cardY + C.CARD_H - 1);
        clipped = true;
        drawCardBox(grp.ids[i], x, cardY, false);
      }
      y += rowH;
    }
    if (clipped) h.setClipRect(0, 0, C.W - 1, 319);
  }

  function drawYakuReturnArrow() {
    h.setColor(3).setFontMonofonto14().setFontAlign(0, -1);
    h.drawString("Return", 30, 114);
    h.setColor(3).drawPoly([42, 140, 42, 180, 18, 160], true);
    h.drawRect(2, 108, 68, 202);
  }

  function drawYakuScreen() {
    h.clear(0);
    h.setColor(3).setFontMonofonto18().setFontAlign(0, -1);
    h.drawString("YAKU", C.W / 2, 4);
    drawYakuReturnArrow();
    h.setColor(3).setFontMonofonto16().setFontAlign(-1, -1);
    h.drawString("CPU", 70, 24);
    drawCaptureBlock(G.capC, 42);
    h.drawString("Player", 70, 166);
    drawCaptureBlock(G.capP, 186);
    flip();
  }

  function drawScreen() {
    if (G.screen === 0) drawTitle();
    else if (G.screen === 1) redrawTable();
    else if (G.screen === 2) drawKoikoiPrompt();
    else if (G.screen === 3) drawRoundEnd();
    else if (G.screen === 4) drawGameEnd();
    else if (G.screen === 5) drawYakuScreen();
  }

  // ------------------------------------------------------------------
  // Busy state (drives both the CPU "thinking" pause and card-slide
  // animations off one shared 50ms frame-loop tick, per spec 3.7)
  // ------------------------------------------------------------------
  // Field's clear region reaches close to the deck's label, so any
  // targeted (non-full-screen) redraw of the field also refreshes the
  // deck right alongside it, rather than risking a stale/chipped label.
  function redrawFieldAndDeck() {
    drawDeck(false);
    drawField();
  }

  function finishBusy() {
    const done = busy.onDone;
    busy = null;
    done();
  }

  function onFrame() {
    if (busy) {
      busy.ticks++;
      if (busy.kind === "anim") redrawTable(true);
      if (busy.ticks >= busy.totalTicks) finishBusy();
    }
  }

  function skipBusy() {
    if (!busy) return;
    finishBusy();
  }

  function startThink(onDone) {
    busy = { kind: "think", ticks: 0, totalTicks: 9, onDone: onDone };
    G.sub = 2;
    G.msg = "CPUs turn";
    redrawTable();
  }

  function startAnim(cardId, faceDown, from, to, hideArea, hideIndex, onDone) {
    busy = {
      kind: "anim", ticks: 0, totalTicks: 3,
      cardId: cardId, faceDown: faceDown, from: from, to: to,
      hideArea: hideArea, hideIndex: hideIndex, onDone: onDone
    };
    G.sub = 2;
    redrawTable(true);
  }

  // ------------------------------------------------------------------
  // Turn engine
  // ------------------------------------------------------------------
  // Resolve a card played from fromArea ("hand" or "deck") for who,
  // animating its move, then mutating state and calling cb(). A
  // non-matching card always auto-places in the first empty slot; the
  // only remaining player choice is which of two tied field matches to
  // capture with.
  function playCard(card, who, fromArea, fromIndex, cb) {
    const idxs = findFieldMatches(card);
    const fromPos = (fromArea === "hand")
      ? handSourcePos(who, fromIndex)
      : deckSourcePos();

    if (idxs.length === 0) {
      const empty = ensureEmptySlot();
      placeAt(card, who, fromArea, fromIndex, empty[0], fromPos, cb);
    } else if (idxs.length === 1 || idxs.length >= 3) {
      captureAt(card, who, fromArea, fromIndex, idxs, fromPos, cb);
    } else { // exactly 2 matches -> a choice, but only for the human player
      if (who === 0) {
        G.pendingSlotIdxs = idxs;
        G.pendingCard = card; G.pendingWho = who;
        G.pendingFromArea = fromArea; G.pendingFromIndex = fromIndex;
        G._pendingCb = cb;
        G.sub = 1; G.cursor = 0;
        addMsg("Two matches - choose one.");
        redrawTable();
      } else {
        const pick = pickBetterFieldIdx(idxs);
        captureAt(card, who, fromArea, fromIndex, [pick], fromPos, cb);
      }
    }
  }

  function handSourcePos(who, idx) {
    if (who === 0) { const lay = handPositions(); return lay[idx] || { x: C.HAND_X0, y: C.HAND_Y0 }; }
    return { x: C.STRIP_X0 + idx * (C.STRIP_W + C.STRIP_GAP), y: C.STRIP_Y };
  }

  function deckSourcePos() {
    const lay = deckPositions();
    return lay.length > 0 ? lay[lay.length - 1] : { x: C.DECK_BASE_X, y: C.DECK_BASE_Y };
  }

  // Placement (no match): a single slide straight to the actual empty
  // field slot the card will occupy.
  function hideInfo(fromArea, who, fromIndex) {
    return {
      a: (fromArea === "hand") ? (who === 0 ? "hand" : "cpustrip") : "deck",
      i: (fromArea === "hand" && who === 0) ? fromIndex : -1
    };
  }

  function removeFromSource(fromArea, who, fromIndex) {
    if (fromArea === "hand") { if (who === 0) G.handP.splice(fromIndex, 1); else G.handC.splice(fromIndex, 1); }
    else G.deck.shift();
  }

  function placeAt(card, who, fromArea, fromIndex, slotIdx, fromPos, cb) {
    const lay = fieldLayout();
    const to = lay[slotIdx];
    const hi = hideInfo(fromArea, who, fromIndex);
    startAnim(card, false, fromPos, to, hi.a, hi.i, function() {
      removeFromSource(fromArea, who, fromIndex);
      G.field[slotIdx] = card;
      addMsg((who === 0 ? "You" : "CPU") + " placed on the field.");
      cb();
    });
  }

  function captureAt(card, who, fromArea, fromIndex, fieldIdxs, fromPos, cb) {
    const hi = hideInfo(fromArea, who, fromIndex);
    const meetPos = fieldLayout()[fieldIdxs[0]];
    startAnim(card, false, fromPos, meetPos, hi.a, hi.i, function() {
      const capTo = { x: C.YAKU_ARROW_X, y: who === 0 ? C.YAKU_ARROW_Y + 20 : C.YAKU_ARROW_Y - 20 };
      startAnim(card, false, meetPos, capTo, hi.a, hi.i, function() {
        removeFromSource(fromArea, who, fromIndex);
        const caught = [];
        for (let i = 0; i < fieldIdxs.length; i++) { caught.push(G.field[fieldIdxs[i]]); G.field[fieldIdxs[i]] = -1; }
        captureCards(who, [card].concat(caught));
        addMsg((who === 0 ? "You" : "CPU") + (fieldIdxs.length >= 3 ? " swept the field!" : " captured a match!"));
        cb();
      });
    });
  }

  function addMsg(txt) {
    G.msg = txt;
  }

  function confirmFieldSlotChoice() {
    const i = G.pendingSlotIdxs[G.cursor];
    const card = G.pendingCard, who = G.pendingWho;
    const fromArea = G.pendingFromArea, fromIndex = G.pendingFromIndex;
    const fromPos = (fromArea === "hand") ? handSourcePos(who, fromIndex) : deckSourcePos();
    const cb = G._pendingCb;
    G.pendingSlotIdxs = null; G.pendingCard = -1; G._pendingCb = null;
    G.sub = 2;
    Pip.playSound("SELECT");
    captureAt(card, who, fromArea, fromIndex, [i], fromPos, cb);
  }

  function doDeckDraw(who, cb) {
    if (G.deck.length === 0) { cb(); return; }
    const card = G.deck[0];
    playCard(card, who, "deck", -1, cb);
  }

  function afterTurn(who) {
    const cap = who === 0 ? G.capP : G.capC;
    const r = evalYaku(cap);
    const last = who === 0 ? G.lastPromptP : G.lastPromptC;
    if (r.total > last) {
      if (who === 0) {
        G.lastPromptP = r.total;
        G.yakuNow = r;
        G.screen = 2; G.koikoiCursor = 0;
        drawKoikoiPrompt();
        return;
      } else {
        G.lastPromptC = r.total;
        cpuDecide(r);
        return;
      }
    }
    finishTurn(who);
  }

  function cpuDecide(r) {
    const remaining = G.handC.length;
    const activeAgainstCpu = (G.koikoiBy === 0);
    if (r.total >= 6 || remaining <= 2 || activeAgainstCpu) {
      doAgari(1, r);
    } else {
      G.koikoiBy = 1;
      addMsg("CPU calls Koi-Koi!");
      finishTurn(1);
    }
  }

  function doAgari(who, r) {
    const revenge = (who === 0 && G.koikoiBy === 1) || (who === 1 && G.koikoiBy === 0);
    const pts = scoreForBank(r.total, revenge);
    applyRoundResult(who, r.list, pts);
  }

  function finishTurn(who) {
    if (G.handP.length === 0 && G.handC.length === 0) { endHand(); return; }
    if (who === 0) { beginCpuTurn(); } else { beginPlayerTurn(); }
  }

  function beginPlayerTurn() {
    G.turn = 0; G.sub = 0; G.cursor = 0; G.yakuFocused = 0;
    G.msg = "Your turn - choose a card.";
    redrawTable();
  }

  function beginCpuTurn() {
    G.turn = 1;
    startThink(function() {
      const idx = cpuChooseHandCard();
      const card = G.handC[idx];
      playCard(card, 1, "hand", idx, function() {
        startThink(function() {
          doDeckDraw(1, function() { afterTurn(1); });
        });
      });
    });
  }

  function endHand() {
    const rP = evalYaku(G.capP), rC = evalYaku(G.capC);
    if (rP.total > 0 && rP.total >= rC.total) {
      const revenge = (G.koikoiBy === 1);
      applyRoundResult(0, rP.list, scoreForBank(rP.total, revenge));
    } else if (rC.total > 0 && rC.total > rP.total) {
      const revenge = (G.koikoiBy === 0);
      applyRoundResult(1, rC.list, scoreForBank(rC.total, revenge));
    } else {
      showRoundEnd(-1, [], 0);
    }
  }

  function applyRoundResult(winner, list, pts) {
    if (winner === 0) { G.plPts += pts; G.cpuPts -= pts; }
    else { G.cpuPts += pts; G.plPts -= pts; }
    showRoundEnd(winner, list, pts);
  }

  function showRoundEnd(winner, list, pts) {
    G.lastWinner = winner; G.lastList = list; G.lastPts = pts;
    if (G.plPts <= 0) { G.finalWinner = 1; G.screen = 4; }
    else if (G.cpuPts <= 0) { G.finalWinner = 0; G.screen = 4; }
    else if (G.round >= G.months) { G.finalWinner = (G.plPts >= G.cpuPts) ? 0 : 1; G.screen = 4; }
    else { G.screen = 3; }
    drawScreen();
  }

  function startNextRound() {
    G.round++;
    G.turnStarter = 1 - G.turnStarter;
    dealRound();
    G.screen = 1;
    if (G.turnStarter === 0) beginPlayerTurn(); else beginCpuTurn();
  }

  function startGame() {
    G.round = 1; G.plPts = 1000; G.cpuPts = 1000; G.turnStarter = 0;
    dealRound();
    G.screen = 1;
    beginPlayerTurn();
  }

  function resetToTitle() {
    G.screen = 0; G.titleFocus = 0; G.titleCol = 0;
    drawScreen();
  }

  // ------------------------------------------------------------------
  // Input — Knob1 (vertical) and Knob2 (horizontal) share the same
  // confirm/press handling; each only drives the axis that makes sense
  // for its context (e.g. the hand is a horizontal row, so only Knob2
  // moves its cursor; the Koi-Koi prompt is a vertical list, so only
  // Knob1 moves its cursor).
  // ------------------------------------------------------------------
  function titleVertical(dir) {
    G.titleFocus = dir < 0 ? 0 : 1;
    Pip.playSound(SND_SCROLL);
    drawTitle();
  }

  function titleHorizontal(dir) {
    if (G.titleFocus !== 1) return;
    G.titleCol = (G.titleCol + dir + 3) % 3;
    Pip.playSound(SND_SCROLL);
    drawTitle();
  }

  function titlePress() {
    if (G.titleFocus === 1) {
      const vals = [3, 6, 12];
      G.months = vals[G.titleCol];
      Pip.playSound("HIGHLIGHT");
      drawTitle();
    } else {
      Pip.playSound(SND_TAB);
      startGame();
    }
  }

  function handMove(dir) {
    if (G.handP.length === 0) return;
    G.cursor = (G.cursor + dir + G.handP.length) % G.handP.length;
    Pip.playSound(SND_SCROLL);
    drawHand(-1);
    redrawFieldAndDeck();
    flip();
  }

  function handPress() {
    if (G.handP.length === 0) return;
    Pip.playSound(SND_TAB);
    const idx = G.cursor;
    const card = G.handP[idx];
    playCard(card, 0, "hand", idx, function() {
      doDeckDraw(0, function() { afterTurn(0); });
    });
  }

  function yakuFocusMove(dir) {
    G.yakuFocused = G.yakuFocused === 0 ? 1 : 0;
    Pip.playSound(SND_SCROLL);
    G.msg = G.yakuFocused ? "Press to view your Yaku." : "Your turn - choose a card.";
    drawHand(-1);
    redrawFieldAndDeck();
    drawYakuArrow();
    drawStatus();
    flip();
  }

  function enterYakuScreen() {
    Pip.playSound(SND_TAB);
    G.screen = 5;
    drawYakuScreen();
  }

  function exitYakuScreen() {
    Pip.playSound(SND_TAB);
    G.yakuFocused = 0;
    G.screen = 1;
    redrawTable();
  }

  function fieldSlotMove(dir) {
    G.cursor = (G.cursor + dir + G.pendingSlotIdxs.length) % G.pendingSlotIdxs.length;
    Pip.playSound(SND_SCROLL);
    redrawFieldAndDeck();
    flip();
  }

  function koikoiMove(dir) {
    G.koikoiCursor = G.koikoiCursor === 0 ? 1 : 0;
    Pip.playSound(SND_SCROLL);
    drawKoikoiPrompt();
  }

  function koikoiPress() {
    Pip.playSound(SND_TAB);
    if (G.koikoiCursor === 0) {
      G.koikoiBy = 0;
      G.msg = "You call Koi-Koi!";
      G.screen = 1;
      finishTurn(0);
    } else {
      doAgari(0, G.yakuNow);
    }
  }

  function roundEndPress() {
    Pip.playSound(SND_TAB);
    startNextRound();
  }

  function gameEndPress() {
    Pip.playSound(SND_TAB);
    resetToTitle();
  }

  function onConfirmPress() {
    if (G.screen === 0) titlePress();
    else if (G.screen === 1) {
      if (G.sub === 0) { if (G.yakuFocused) enterYakuScreen(); else handPress(); }
      else if (G.sub === 1) confirmFieldSlotChoice();
      else if (G.sub === 2) skipBusy();
    } else if (G.screen === 2) koikoiPress();
    else if (G.screen === 3) roundEndPress();
    else if (G.screen === 4) gameEndPress();
    else if (G.screen === 5) exitYakuScreen();
  }

  function onVerticalMove(dir) {
    if (G.screen === 0) titleVertical(dir);
    else if (G.screen === 1) {
      if (G.sub === 0) yakuFocusMove(dir);
      else if (G.sub === 1) fieldSlotMove(dir);
    }
    else if (G.screen === 2) koikoiMove(dir);
  }

  function onHorizontalMove(dir) {
    if (G.screen === 0) titleHorizontal(dir);
    else if (G.screen === 1) {
      if (G.sub === 0) handMove(dir);
      else if (G.sub === 1) fieldSlotMove(dir);
    }
  }

  function onKnob1(dir) {
    if (dir === 0) onConfirmPress(); else onVerticalMove(dir);
  }

  function onKnob2(dir) {
    if (dir === 0) onConfirmPress(); else onHorizontalMove(dir);
  }

  // ------------------------------------------------------------------
  // Init
  // ------------------------------------------------------------------
  Pip.audioStop();
  E.defrag();
  Pip.onExclusive("knob1", onKnob1);
  Pip.onExclusive("knob2", onKnob2);
  frameTimer = setInterval(onFrame, 50);
  drawTitle();

  return {
    id: "HANAFUDA",
    notDefault: true,
    fullscreen: true,
    remove: function() {
      if (frameTimer !== undefined) clearInterval(frameTimer);
      busy = undefined;
      Pip.removeListener("knob1", onKnob1);
      Pip.removeListener("knob2", onKnob2);
      Pip.audioStop();
      h.clear();
    }
  };
});