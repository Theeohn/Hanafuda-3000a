// =============================================================================
//  Name: Hanafuda (Koi-Koi)
//  Author: Theeohn Megistus
//  License: MIT
//  Repository: https://github.com/Theeohn/Hanafuda-3000a
// =============================================================================
//  File: APP.JS (main, scene manager)
//  Description: Keeps only one scene (title, table or help) in RAM at a time
//  and owns the card art. All 48 cards live in CARDS.BIN as ready-to-draw
//  2bpp Espruino image strings (428 bytes each); a card is read from the SD
//  card at the moment it is drawn, so no card art is ever held in memory.
// =============================================================================

(function () {
  let scene = null; // Current scene
  let pending = null; // Next scene file queued
  let loadTimer = null; // Timer for the deferred scene switch
  let cards = null; // CARDS.BIN, opened on first draw
  let noArt = false; // CARDS.BIN missing: fall back to drawn placeholders

  const app = {
    scenes: { TITLE: 'TITLE.JS', GAME: 'GAME.JS', HELP: 'HELP.JS' },
    months: 6,

    go: function (file) {
      pending = file;
      if (!loadTimer) loadTimer = setTimeout(loadScene, 0);
    },

    card: function (id, x, y) {
      if (!cards && !noArt) {
        // statSync returns undefined for a missing file; it never throws.
        if (fs.statSync('HOLO/HANAFUDA/CARDS.BIN')) {
          cards = E.openFile('HOLO/HANAFUDA/CARDS.BIN', 'r');
        } else noArt = true;
      }
      if (cards) {
        cards.seek(id * 428);
        h.drawImage(cards.read(428), x, y);
      } else {
        // No art installed: a plain card showing its month number.
        h.setColor(0).fillRect(x, y, x + 33, y + 49);
        h.setColor(3)
          .drawRect(x, y, x + 33, y + 49)
          .setFontMonofonto23()
          .setFontAlign(0, 0)
          .drawString('' + ((id >> 2) + 1), x + 17, y + 25);
      }
      h.setColor(0).drawRect(x - 1, y - 1, x + 34, y + 50);
    },

    back: function (x, y, w, hh) {
      h.setColor(1)
        .fillRect(x, y, x + w - 1, y + hh - 1)
        .setColor(3)
        .drawRect(x, y, x + w - 1, y + hh - 1)
        .setColor(2)
        .drawRect(x + 3, y + 3, x + w - 4, y + hh - 4);
    },
  };

  /**
   * Shows a scene load failure instead of crashing.
   * @param file The scene file that could not be loaded.
   */
  function drawError(file) {
    h.clear(0);
    h.setColor(3)
      .setFontMonofonto23()
      .setFontAlign(0, 0)
      .drawString('UNABLE TO LOAD', 240, 140)
      .setColor(2)
      .setFontMonofonto16()
      .drawString('HOLO/HANAFUDA/' + file, 240, 172)
      .setColor(1)
      .setFontMonofonto14()
      .drawString('Try reinstalling the holotape.', 240, 204);
    h.flip();
    Pip.lastFlip = getTime();
  }

  /** Removes the current scene, collects garbage, then loads the next. */
  function loadScene() {
    loadTimer = null;
    const file = pending;
    pending = null;
    if (!file) return;
    if (scene) {
      scene.remove();
      scene = null;
    }
    process.memory(true);
    E.defrag();
    // A missing file gets a friendly screen; a script error inside a scene
    // reaches the OS error handler as usual.
    if (!fs.statSync('HOLO/HANAFUDA/' + file)) {
      drawError(file);
      return;
    }
    scene = eval(fs.readFileSync('HOLO/HANAFUDA/' + file))(app);
  }

  /** Tears down the scene, timers and the open card file. */
  function remove() {
    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = null;
    pending = null;
    if (scene) scene.remove();
    scene = null;
    if (cards) cards.close();
    cards = null;
    h.clear();
  }

  app.go(app.scenes.TITLE);

  return {
    id: 'HANAFUDA',
    notDefault: true,
    fullscreen: true,
    remove: remove,
  };
});
