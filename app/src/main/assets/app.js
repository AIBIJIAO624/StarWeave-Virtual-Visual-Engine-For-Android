/* StarWeave Virtual for Android — UI, game loader and player. */
(function () {
  'use strict';

  var N = window.StarWeaveNative || null;
  var $ = function (id) { return document.getElementById(id); };
  var LS = window.localStorage;

  var SPEEDS = [45, 22, 10, 0];
  var SPEED_NAMES = ['慢', '中', '快', '瞬间'];
  var FONT_SIZES = [15, 17, 20, 24];
  var FONT_NAMES = ['小', '中', '大', '特大'];
  var IMG_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg'];
  var AUDIO_EXTS = ['ogg', 'mp3', 'wav', 'flac', 'opus', 'm4a'];
  var POSITIONS = ['farleft', 'left', 'center', 'right', 'farright'];
  var SLOTS = [1, 2, 3, 4, 5, 6];

  var settings = loadSettings();
  var games = [];
  var current = null;
  var panelKind = null; // 'menu' | 'save' | 'load' | 'history' | 'settings' | 'about'
  var panelFromMenu = false;

  /* ---------------- helpers ---------------- */

  function showScreen(id) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) screens[i].classList.toggle('active', screens[i].id === id);
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, ms || 2200);
  }

  function b64ToBytes(b64) {
    if (!b64) return new Uint8Array(0);
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function fromUtf8(bytes) { return new TextDecoder().decode(bytes); }
  function baseName(p) { var i = p.lastIndexOf('/'); return i < 0 ? p : p.slice(i + 1); }
  function extOf(p) {
    var b = baseName(p), i = b.lastIndexOf('.');
    return i < 0 ? '' : b.slice(i + 1).toLowerCase();
  }
  function mimeOf(ext) {
    var map = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
      bmp: 'image/bmp', gif: 'image/gif', svg: 'image/svg+xml',
      ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac',
      opus: 'audio/ogg', m4a: 'audio/mp4'
    };
    return map[ext] || 'application/octet-stream';
  }
  function fmtTime(ts) {
    try {
      var d = new Date(ts);
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) { return ''; }
  }
  function validId(id) { return typeof id === 'string' && /^[A-Za-z0-9_.-]+$/.test(id); }

  function loadSettings() {
    try {
      var s = JSON.parse(LS.getItem('sw_settings') || '{}');
      if (typeof s.speed !== 'number' || s.speed < 0 || s.speed > 3) s.speed = 1;
      if (typeof s.fontSize !== 'number' || s.fontSize < 0 || s.fontSize > 3) s.fontSize = 1;
      return s;
    } catch (e) { return { speed: 1, fontSize: 1 }; }
  }
  function saveSettings() {
    try { LS.setItem('sw_settings', JSON.stringify(settings)); } catch (e) {}
    applySettings();
  }
  function applySettings() {
    document.documentElement.style.setProperty('--fs', FONT_SIZES[settings.fontSize] + 'px');
  }

  /* ---------------- game data / asset resolver ---------------- */

  function GameData(id, meta, program, opts) {
    this.id = id;
    this.meta = meta || {};
    this.program = program;
    this.swp = opts.swp || null;
    this.files = opts.files || [];
    this.cache = {};
    this.lists = { backgrounds: [], sprites: [], music: [], sound: [] };

    var i, rel, base, ext, noExt;
    if (this.swp) {
      var names = this.swp.names();
      for (i = 0; i < names.length; i++) {
        if (names[i].indexOf('assets/') !== 0) continue;
        this.addAsset(names[i].slice(7));
      }
    } else {
      for (i = 0; i < this.files.length; i++) {
        if (this.files[i].indexOf('game/assets/') !== 0) continue;
        this.addAsset(this.files[i].slice('game/assets/'.length));
      }
    }
  }
  GameData.prototype.addAsset = function (rel) {
    rel = rel.replace(/\\/g, '/');
    var base = baseName(rel), ext = extOf(rel);
    var noExt = ext ? rel.slice(0, rel.length - ext.length - 1) : rel;
    var item = { rel: rel, base: base, ext: ext, noExt: noExt, lowBase: base.toLowerCase(), lowNoExt: noExt.toLowerCase() };
    var kind = null;
    if (rel.indexOf('backgrounds/') === 0) kind = 'backgrounds';
    else if (rel.indexOf('sprites/') === 0) kind = 'sprites';
    else if (rel.indexOf('audio/music/') === 0) kind = 'music';
    else if (rel.indexOf('audio/sound/') === 0) kind = 'sound';
    if (kind) this.lists[kind].push(item);
  };
  GameData.prototype.asset = async function (kind, name) {
    if (!name) return null;
    var key = kind + ':' + name;
    if (Object.prototype.hasOwnProperty.call(this.cache, key)) return this.cache[key];
    var list = this.lists[kind] || [];
    var n = String(name).replace(/\\/g, '/').trim();
    var low = n.toLowerCase();
    var exts = (kind === 'music' || kind === 'sound') ? AUDIO_EXTS : IMG_EXTS;
    var matches = [], i, j, it;
    for (i = 0; i < list.length; i++) {
      it = list[i];
      if (it.base === n || it.noExt === n || it.base.toLowerCase() === low || it.noExt.toLowerCase() === low ||
          it.noExt === n || it.noExt.toLowerCase() === low || it.rel === n || it.rel.toLowerCase() === low) {
        matches.push(it);
      }
    }
    if (!matches.length) {
      for (i = 0; i < list.length; i++) {
        it = list[i];
        for (j = 0; j < exts.length; j++) {
          if (it.base.toLowerCase() === (low + '.' + exts[j]) || it.noExt.toLowerCase() === low) { matches.push(it); break; }
        }
      }
    }
    if (!matches.length) { this.cache[key] = null; return null; }
    // prefer exact file-name match, then shortest relative path
    matches.sort(function (a, b) {
      var ae = a.base.toLowerCase() === low ? 0 : 1, be = b.base.toLowerCase() === low ? 0 : 1;
      if (ae !== be) return ae - be;
      return a.rel.length - b.rel.length;
    });
    it = matches[0];
    var url = null;
    try {
      if (this.swp) {
        var bytes = await this.swp.read('assets/' + it.rel);
        url = URL.createObjectURL(new Blob([bytes], { type: mimeOf(it.ext) }));
      } else {
        var b64 = N.readBase64(this.id, 'game/assets/' + it.rel);
        if (b64) url = 'data:' + mimeOf(it.ext) + ';base64,' + b64;
      }
    } catch (e) { console.warn('asset load failed', kind, name, e); url = null; }
    var res = url ? { url: url, path: it.rel } : null;
    this.cache[key] = res;
    return res;
  };

  async function buildGame(id) {
    if (!N) throw new Error('请在 StarWeave 应用内打开游戏');
    var files = [];
    try { files = JSON.parse(N.listFiles(id) || '[]'); } catch (e) { files = []; }
    var meta = {};
    if (files.indexOf('.swproj') >= 0) {
      try {
        var mtxt = fromUtf8(b64ToBytes(N.readBase64(id, '.swproj')));
        meta = JSON.parse(SW.stripHeaderText(mtxt));
      } catch (e) { meta = {}; }
    }
    var swpFiles = files.filter(function (f) { return /^game\/[^/]+\.swp$/i.test(f); }).sort();
    if (swpFiles.length) {
      var raw = b64ToBytes(N.readBase64(id, swpFiles[0]));
      var arc = await SW.readSwp(raw.buffer);
      var progRaw = await arc.read('scripts/compiled.swc');
      var s = fromUtf8(progRaw);
      var program = SW.programFromDict(JSON.parse(SW.stripHeaderText(s)));
      var m = {};
      if (arc.meta && arc.meta.project) m = arc.meta.project;
      var merged = {};
      for (var k in meta) merged[k] = meta[k];
      for (var k2 in m) merged[k2] = m[k2];
      if (!merged.title) merged.title = merged.name || id;
      return new GameData(id, merged, program, { swp: arc, files: files });
    }
    var swvFiles = files.filter(function (f) { return /^game\/scripts\/.*\.swv$/i.test(f); }).sort();
    var compiledPath = 'game/scripts/compiled.swc';
    var program2 = null;
    if (!swvFiles.length && files.indexOf(compiledPath) >= 0) {
      var ct = fromUtf8(b64ToBytes(N.readBase64(id, compiledPath)));
      program2 = SW.programFromDict(JSON.parse(SW.stripHeaderText(ct)));
    } else if (swvFiles.length) {
      var sources = [];
      for (var fi = 0; fi < swvFiles.length; fi++) {
        var rel = swvFiles[fi].replace(/^game\/scripts\//, '');
        var source = fromUtf8(b64ToBytes(N.readBase64(id, swvFiles[fi])));
        sources.push({ name: rel, source: source });
      }
      program2 = SW.compileScripts(sources);
    } else {
      throw new Error('没有找到脚本：需要 game/scripts/*.swv 或 game/*.swp');
    }
    if (!meta.title) meta.title = meta.name || id;
    return new GameData(id, meta, program2, { swp: null, files: files });
  }

  /* ---------------- game session ---------------- */

  function GameSession(data) {
    this.data = data;
    this.id = data.id;
    this.meta = data.meta || {};
    this.title = this.meta.title || this.meta.name || data.id;
    this.entry = this.meta.entry || 'start';
    this.persistent = {};
    try {
      var p = JSON.parse(LS.getItem('sw_persist_' + this.id) || '{}');
      if (p && typeof p === 'object') this.persistent = p;
    } catch (e) {}
    this.vm = new SW.VM(data.program, this.entry, this.persistent);
    this.renderSeq = 0;
    this.typeTimer = null;
    this.typing = false;
    this.fullText = '';
    this.autoTimer = null;
    this.skipTimer = null;
    this.auto = false;
    this.skip = false;
    this.bgAudio = null;
    this.sndAudio = null;
    this.lastMusicRef = undefined;
    this.lastSoundRef = undefined;
    this.shownScene = undefined;
    this.shownSprites = {};
    this.closed = false;
  }

  GameSession.prototype.savePersistent = function () {
    try { LS.setItem('sw_persist_' + this.id, JSON.stringify(this.vm.persistent || {})); } catch (e) {}
  };
  GameSession.prototype.saveKey = function (slot) { return 'sw_save_' + this.id + '_' + slot; };

  GameSession.prototype.start = async function () {
    $('gameTitle').textContent = this.title;
    this.vm.step();
    await this.render(true);
    this.savePersistent();
  };

  GameSession.prototype.afterVmChange = async function () {
    this.savePersistent();
    await this.render();
  };

  GameSession.prototype.render = async function (force) {
    if (this.closed) return;
    var seq = ++this.renderSeq;
    var vm = this.vm;
    await this.updateVisuals(!!force);
    if (seq !== this.renderSeq || this.closed) return;

    var choicesEl = $('choices');
    $('endOverlay').classList.add('hidden');
    choicesEl.innerHTML = '';
    choicesEl.classList.add('hidden');
    this.stopTyping();

    if (vm.state === 'say') {
      $('textWrap').classList.remove('hidden');
      var spk = vm.say && vm.say.speaker;
      var sp = $('speaker');
      sp.textContent = spk || '';
      sp.classList.toggle('hidden', !spk);
      this.startTypewriter((vm.say && vm.say.text) || '');
    } else if (vm.state === 'choice') {
      $('textWrap').classList.add('hidden');
      this.stopAuto();
      this.stopSkip();
      this.showChoices(vm.choices || []);
    } else if (vm.state === 'ended') {
      $('textWrap').classList.add('hidden');
      this.stopAuto();
      this.stopSkip();
      var stats = $('endStats');
      if (stats) stats.textContent = '已读 ' + (vm.dialogueLog ? vm.dialogueLog.length : 0) + ' 句 · 可返回标题重新开始';
      $('endOverlay').classList.remove('hidden');
    } else {
      $('textWrap').classList.add('hidden');
    }
    this.updateModeButtons();
  };

  GameSession.prototype.updateVisuals = async function (force) {
    var vm = this.vm;
    var bg = $('bgLayer');
    var sceneName = vm.scene || null;
    if (force || sceneName !== this.shownScene) {
      this.shownScene = sceneName;
      if (!sceneName) {
        bg.style.backgroundImage = 'none';
      } else {
        var res = await this.data.asset('backgrounds', sceneName);
        if (this.closed) return;
        if (this.shownScene === sceneName) {
          if (res) {
            bg.style.backgroundImage = 'url("' + res.url + '")';
            bg.classList.remove('fade'); void bg.offsetWidth; bg.classList.add('fade');
          } else {
            bg.style.backgroundImage = this.fallbackBg(sceneName);
          }
        }
      }
    }

    var layer = $('spriteLayer');
    if (force) { layer.innerHTML = ''; this.shownSprites = {}; }
    var name;
    for (name in this.shownSprites) {
      if (!Object.prototype.hasOwnProperty.call(vm.sprites, name)) {
        if (this.shownSprites[name] && this.shownSprites[name].parentNode) this.shownSprites[name].parentNode.removeChild(this.shownSprites[name]);
        delete this.shownSprites[name];
      }
    }
    var names = Object.keys(vm.sprites);
    for (var i = 0; i < names.length; i++) {
      name = names[i];
      var pos = vm.sprites[name] || 'center';
      var img = this.shownSprites[name];
      if (!img) {
        var sres = await this.data.asset('sprites', name);
        if (this.closed) return;
        if (!sres || !Object.prototype.hasOwnProperty.call(this.vm.sprites, name)) continue;
        img = document.createElement('img');
        img.className = 'sp pos-center';
        img.alt = name;
        img.src = sres.url;
        layer.appendChild(img);
        this.shownSprites[name] = img;
      }
      img.className = 'sp pos-' + (POSITIONS.indexOf(pos) >= 0 ? pos : 'center');
    }

    if (force || this.lastMusicRef !== vm.music) {
      var music = vm.music;
      this.lastMusicRef = music;
      if (this.bgAudio) { try { this.bgAudio.pause(); } catch (e) {} this.bgAudio = null; }
      if (music && music.name) {
        var mres = await this.data.asset('music', music.name);
        if (!this.closed && this.lastMusicRef === music && mres) {
          var a = new Audio(mres.url);
          a.loop = !!music.loop;
          a.volume = 0.55;
          this.bgAudio = a;
          try { a.play().catch(function () {}); } catch (e) {}
        }
      }
    }

    if (force || this.lastSoundRef !== vm.sound) {
      var sound = vm.sound;
      this.lastSoundRef = sound;
      if (this.sndAudio) { try { this.sndAudio.pause(); } catch (e) {} this.sndAudio = null; }
      if (sound && sound.name) {
        var eres = await this.data.asset('sound', sound.name);
        if (!this.closed && this.lastSoundRef === sound && eres) {
          var sa = new Audio(eres.url);
          sa.loop = !!sound.loop;
          sa.volume = 0.7;
          this.sndAudio = sa;
          try { sa.play().catch(function () {}); } catch (e) {}
        }
      }
    }
  };

  GameSession.prototype.fallbackBg = function (name) {
    var h = 0;
    for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    var a = h % 360, b = (a + 60) % 360;
    return 'linear-gradient(135deg, hsl(' + a + ',45%,22%), hsl(' + b + ',55%,12%))';
  };

  GameSession.prototype.stopTyping = function () {
    if (this.typeTimer) { clearInterval(this.typeTimer); this.typeTimer = null; }
    this.typing = false;
  };

  GameSession.prototype.startTypewriter = function (text) {
    this.stopTyping();
    clearTimeout(this.autoTimer);
    var el = $('text');
    this.fullText = text || '';
    el.textContent = '';
    $('nextHint').classList.add('hidden');
    var speed = SPEEDS[settings.speed];
    if (!speed) {
      el.textContent = this.fullText;
      this.finishTyping();
      return;
    }
    this.typing = true;
    var self = this, i = 0;
    this.typeTimer = setInterval(function () {
      if (self.closed) { self.stopTyping(); return; }
      i++;
      el.textContent = self.fullText.slice(0, i);
      if (i >= self.fullText.length) self.finishTyping();
    }, speed);
  };

  GameSession.prototype.finishTyping = function () {
    var self = this;
    this.stopTyping();
    $('text').textContent = this.fullText;
    if (this.vm.state === 'say') $('nextHint').classList.remove('hidden');
    this.scheduleAuto();
  };

  GameSession.prototype.showChoices = function (choices) {
    var el = $('choices');
    el.innerHTML = '';
    var self = this;
    for (var i = 0; i < choices.length; i++) {
      (function (idx, text) {
        var b = document.createElement('button');
        b.className = 'choice-btn';
        b.textContent = text;
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          self.choose(idx);
        });
        el.appendChild(b);
      })(i, choices[i].text);
    }
    el.classList.remove('hidden');
  };

  GameSession.prototype.advance = function () {
    if (this.closed || panelKind) return;
    var st = this.vm.state;
    if (st !== 'say') return;
    if (this.typing) { this.finishTyping(); return; }
    clearTimeout(this.autoTimer);
    try {
      this.vm.advance();
      this.afterVmChange();
    } catch (e) { showRuntimeError(e); }
  };

  GameSession.prototype.choose = function (idx) {
    if (this.closed || panelKind) return;
    try {
      this.vm.choose(idx);
      this.auto = false;
      this.stopSkip();
      this.afterVmChange();
    } catch (e) { showRuntimeError(e); }
  };

  GameSession.prototype.rollback = function () {
    if (this.closed || panelKind) return;
    clearTimeout(this.autoTimer);
    try {
      if (this.vm.rollback()) {
        this.savePersistent();
        this.render(true);
        toast('已回退一句');
      } else {
        toast('没有可回退的内容');
      }
    } catch (e) { showRuntimeError(e); }
  };

  GameSession.prototype.scheduleAuto = function () {
    var self = this;
    clearTimeout(this.autoTimer);
    if (!this.auto || this.vm.state !== 'say' || panelKind || this.closed) return;
    var text = (this.vm.say && this.vm.say.text) || '';
    var delay = Math.min(6500, 900 + text.length * 45);
    this.autoTimer = setTimeout(function () {
      if (self.auto && self.vm.state === 'say' && !panelKind && !self.closed) self.advance();
    }, delay);
  };

  GameSession.prototype.stopAuto = function () {
    clearTimeout(this.autoTimer);
    this.auto = false;
    this.updateModeButtons();
  };

  GameSession.prototype.toggleAuto = function () {
    this.auto = !this.auto;
    if (this.auto) {
      this.skip = false;
      this.stopSkip(true);
      if (this.typing) this.finishTyping(); else this.scheduleAuto();
    } else {
      clearTimeout(this.autoTimer);
    }
    this.updateModeButtons();
  };

  GameSession.prototype.stopSkip = function (keepFlag) {
    if (this.skipTimer) { clearInterval(this.skipTimer); this.skipTimer = null; }
    if (!keepFlag) this.skip = false;
    this.updateModeButtons();
  };

  GameSession.prototype.toggleSkip = function () {
    this.skip = !this.skip;
    if (this.skip) {
      this.auto = false;
      clearTimeout(this.autoTimer);
      var self = this;
      if (this.skipTimer) clearInterval(this.skipTimer);
      this.skipTimer = setInterval(function () {
        if (!self.skip || panelKind || self.closed) return;
        if (self.vm.state === 'say') {
          if (self.typing) self.finishTyping(); else self.advance();
        } else if (self.vm.state === 'choice' || self.vm.state === 'ended') {
          self.skip = false;
          self.stopSkip();
        }
      }, 70);
    } else {
      this.stopSkip();
    }
    this.updateModeButtons();
  };

  GameSession.prototype.updateModeButtons = function () {
    $('btnAuto').classList.toggle('on', !!this.auto);
    $('btnSkip').classList.toggle('on', !!this.skip);
  };

  /* ---------------- panel / saves ---------------- */

  function openPanel(kind, fromMenu) {
    panelKind = kind;
    panelFromMenu = !!fromMenu;
    renderPanel();
    $('panelOverlay').classList.remove('hidden');
  }
  function closePanel() {
    panelKind = null;
    panelFromMenu = false;
    $('panelOverlay').classList.add('hidden');
    if (current) {
      if (current.vm.state === 'say' && !current.typing) current.scheduleAuto();
    }
  }

  function renderPanel() {
    var panel = $('panel');
    if (!panel) return;
    if (panelKind === 'about') {
      panel.innerHTML =
        '<h2>关于 / 引擎信息 <button class="ghost-btn" data-act="close">✕</button></h2>' +
        '<p><b>StarWeave Virtual For Android v0.9.0</b> 是织星自研视觉小说引擎的安卓虚拟运行时。</p>' +
        '<p>体积小但功能完整：直接解析并以 JavaScript 运行自研 <b>.swv</b> 脚本语言和 <b>.swp</b> 加密资源包（不是把游戏转成别的引擎，也不依赖网络或 Python 运行时）。</p>' +
        '<p><b>已实现的功能：</b></p>' +
        '<p>· label / say / scene / show / hide / choice / jump / call / return / set / persist / if-else / end<br>' +
        '· play music / sound（循环、ogg/mp3/wav/flac）<br>' +
        '· 背景图（png/jpg/webp/bmp/svg）、立绘位置（farleft/left/center/right/farright）<br>' +
        '· 打字机文字、自动播放、快进、回退、对话历史<br>' +
        '· 6 个存档槽 + 快速存档/读档、跨存档持久变量<br>' +
        '· 设置：文字速度（慢/中/快/瞬间）、字号（小/中/大/特大）<br>' +
        '· 打开 .swp 游戏包、打开包含 .swproj / game/ 的项目文件夹、内置示例游戏</p>' +
        '<p class="muted">脚本语言、VM、存档格式与桌面版 StarWeave 保持一致；.swp 解密算法（SHA-256 密钥流 + zlib）与 VFS 完全兼容。</p>';
      return;
    }
    if (!current) return;
    var vm = current.vm, h = '';
    if (panelKind === 'menu') {
      h += '<h2>系统菜单 <button class="ghost-btn" data-act="close">✕</button></h2>';
      h += '<button class="panel-btn" data-act="resume">▶ 继续游戏</button>';
      h += '<button class="panel-btn" data-act="save">💾 存档</button>';
      h += '<button class="panel-btn" data-act="load">📂 读档</button>';
      h += '<button class="panel-btn" data-act="history">📜 对话历史</button>';
      h += '<button class="panel-btn" data-act="settings">⚙ 设置</button>';
      h += '<button class="panel-btn" data-act="replay">↺ 从头开始</button>';
      h += '<button class="panel-btn danger" data-act="title">🏠 返回标题</button>';
    } else if (panelKind === 'save' || panelKind === 'load') {
      var isSave = panelKind === 'save';
      h += '<h2>' + (isSave ? '存档' : '读档') + ' <button class="ghost-btn" data-act="' + (panelFromMenu ? 'back' : 'close') + '">✕</button></h2>';
      h += '<div class="row" style="margin-bottom:10px">' +
           '<button class="btn small" data-act="quick-save">⚡ 快速存档</button>' +
           '<button class="btn small" data-act="quick-load">⚡ 快速读档</button></div>';
      var slots = ['quick'].concat(SLOTS);
      for (var i = 0; i < slots.length; i++) {
        var slot = slots[i];
        var snap = null;
        try { snap = JSON.parse(LS.getItem(current.saveKey(slot)) || 'null'); } catch (e) {}
        var label = slot === 'quick' ? '快速存档' : ('存档槽 ' + slot);
        if (snap) {
          h += '<button class="slot" data-act="slot" data-arg="' + slot + '">' +
               '<div class="slot-title">' + label + '</div>' +
               '<div class="slot-preview">' + escapeHtml(snap.preview || '（无预览）') + '</div>' +
               '<div class="slot-meta"><span>' + escapeHtml(fmtTime(snap.time)) + '</span><span>' + escapeHtml(snap.title || current.title) + '</span></div>' +
               '</button>';
        } else {
          h += '<button class="slot empty" data-act="slot" data-arg="' + slot + '">' +
               '<div class="slot-title">' + label + '</div>' +
               '<div class="slot-preview">空</div></button>';
        }
      }
      if (isSave) h += '<p class="muted">点击存档槽即可保存当前进度；持久变量会在跨存档中保留。</p>';
    } else if (panelKind === 'history') {
      h += '<h2>对话历史 <button class="ghost-btn" data-act="' + (panelFromMenu ? 'back' : 'close') + '">✕</button></h2>';
      var log = vm.dialogueLog || [];
      if (!log.length) h += '<p class="muted">还没有对话记录。</p>';
      for (var j = 0; j < log.length; j++) {
        h += '<div class="hist-item">' + (log[j].speaker ? '<div class="hist-spk">' + escapeHtml(log[j].speaker) + '</div>' : '') +
             '<div class="hist-txt">' + escapeHtml(log[j].text || '') + '</div></div>';
      }
    } else if (panelKind === 'settings') {
      h += '<h2>设置 <button class="ghost-btn" data-act="' + (panelFromMenu ? 'back' : 'close') + '">✕</button></h2>';
      h += '<p><b>文字速度</b></p><div class="opt-row">';
      for (var s = 0; s < SPEED_NAMES.length; s++) {
        h += '<button class="opt' + (settings.speed === s ? ' on' : '') + '" data-act="speed" data-arg="' + s + '">' + SPEED_NAMES[s] + '</button>';
      }
      h += '</div><p><b>字号</b></p><div class="opt-row">';
      for (var f = 0; f < FONT_NAMES.length; f++) {
        h += '<button class="opt' + (settings.fontSize === f ? ' on' : '') + '" data-act="font" data-arg="' + f + '">' + FONT_NAMES[f] + '</button>';
      }
      h += '</div><p class="muted">设置会自动保存，下次打开仍然生效。</p>';
    }
    panel.innerHTML = h;
    var acts = panel.querySelectorAll('[data-act]');
    for (var a = 0; a < acts.length; a++) {
      (function (el) {
        el.addEventListener('click', function (ev) {
          ev.stopPropagation();
          onPanelAction(el.getAttribute('data-act'), el.getAttribute('data-arg'));
        });
      })(acts[a]);
    }
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function onPanelAction(act, arg) {
    if (act === 'close') { closePanel(); return; }
    if (act === 'back') { openPanel('menu', true); return; }
    if (!current) return;
    if (act === 'resume') { closePanel(); return; }
    if (act === 'save') { openPanel('save', true); return; }
    if (act === 'load') { openPanel('load', true); return; }
    if (act === 'history') { openPanel('history', true); return; }
    if (act === 'settings') { openPanel('settings', true); return; }
    if (act === 'replay') { closePanel(); startGame(current.id); return; }
    if (act === 'title') { closePanel(); goHome(); return; }
    if (act === 'speed') { settings.speed = parseInt(arg, 10) || 0; saveSettings(); renderPanel(); return; }
    if (act === 'font') { settings.fontSize = parseInt(arg, 10) || 0; saveSettings(); renderPanel(); return; }
    if (act === 'quick-save') { saveSlot('quick'); renderPanel(); return; }
    if (act === 'quick-load') { loadSlot('quick'); return; }
    if (act === 'slot') {
      if (panelKind === 'save') { saveSlot(arg); renderPanel(); }
      else if (panelKind === 'load') { loadSlot(arg); }
    }
  }

  function saveSlot(slot) {
    if (!current) return;
    var vm = current.vm;
    var preview = '';
    if (vm.say && vm.say.text) preview = (vm.say.speaker ? vm.say.speaker + '：' : '') + vm.say.text;
    else if (vm.dialogueLog && vm.dialogueLog.length) {
      var last = vm.dialogueLog[vm.dialogueLog.length - 1];
      preview = (last.speaker ? last.speaker + '：' : '') + last.text;
    }
    var snap = {
      time: Date.now(),
      title: current.title,
      preview: preview.slice(0, 80),
      state: vm.toDict(),
      persistent: SW.clone(vm.persistent || {})
    };
    try {
      LS.setItem(current.saveKey(slot), JSON.stringify(snap));
      toast(slot === 'quick' ? '已快速存档' : '已保存到存档槽 ' + slot);
    } catch (e) { toast('存档失败：' + e.message); }
  }

  function loadSlot(slot) {
    if (!current) return;
    var snap = null;
    try { snap = JSON.parse(LS.getItem(current.saveKey(slot)) || 'null'); } catch (e) {}
    if (!snap || !snap.state) { toast('该存档槽为空'); return; }
    try {
      current.vm.loadDict(snap.state);
      current.vm.persistent = SW.clone(snap.persistent || {});
      current.savePersistent();
      current.lastMusicRef = undefined;
      current.lastSoundRef = undefined;
      current.shownScene = undefined;
      current.shownSprites = {};
      current.auto = false;
      current.stopSkip();
      closePanel();
      current.render(true);
      toast(slot === 'quick' ? '已快速读档' : '已读取存档槽 ' + slot);
    } catch (e) { showRuntimeError(e); }
  }

  /* ---------------- game lifecycle ---------------- */

  function stopCurrent() {
    if (!current) return;
    var c = current;
    current = null;
    c.closed = true;
    c.stopTyping();
    clearTimeout(c.autoTimer);
    if (c.skipTimer) clearInterval(c.skipTimer);
    if (c.bgAudio) { try { c.bgAudio.pause(); } catch (e) {} }
    if (c.sndAudio) { try { c.sndAudio.pause(); } catch (e) {} }
    $('bgLayer').style.backgroundImage = 'none';
    $('spriteLayer').innerHTML = '';
    $('choices').innerHTML = '';
    $('endOverlay').classList.add('hidden');
  }

  function showRuntimeError(e) {
    var msg = (e && e.message) ? e.message : String(e);
    console.error(e);
    toast('运行出错：' + msg, 4000);
  }

  async function startGame(id) {
    closePanel();
    stopCurrent();
    var text = $('loadingText');
    if (text) text.textContent = '正在加载游戏…';
    showScreen('loading');
    try {
      var data = await buildGame(id);
      var session = new GameSession(data);
      current = session;
      showScreen('game');
      await session.start();
    } catch (e) {
      console.error(e);
      stopCurrent();
      showScreen('home');
      toast('无法打开游戏：' + ((e && e.message) ? e.message : e), 4500);
    }
  }

  function goHome() {
    closePanel();
    stopCurrent();
    showScreen('home');
    refreshGames();
  }

  /* ---------------- home list ---------------- */

  async function refreshGames() {
    var listEl = $('gameList');
    if (!listEl) return;
    games = [];
    if (N) {
      try { games = JSON.parse(N.listGames() || '[]'); } catch (e) { games = []; }
    }
    games.sort(function (a, b) {
      if (a.id === 'demo' && b.id !== 'demo') return -1;
      if (b.id === 'demo' && a.id !== 'demo') return 1;
      return String(a.title || a.id).localeCompare(String(b.title || b.id));
    });
    if (!games.length) {
      listEl.innerHTML = '<div class="game-empty">还没有游戏。<br>点击上面的「打开 .swp 游戏包」或「打开游戏文件夹」导入你的 StarWeave 作品。</div>';
      return;
    }
    listEl.innerHTML = '';
    for (var i = 0; i < games.length; i++) {
      (function (g) {
        var card = document.createElement('div');
        card.className = 'game-card';
        var badge = g.id === 'demo' ? '示例' : (g.type === 'swp' ? 'SWP' : '项目');
        var author = g.author ? (' · ' + escapeHtml(g.author)) : '';
        card.innerHTML =
          '<div class="game-cover">' + (g.id === 'demo' ? '✦' : (g.type === 'swp' ? '📦' : '📖')) + '</div>' +
          '<div class="game-info">' +
          '<div class="game-name">' + escapeHtml(g.title || g.id) + '<span class="game-badge' + (g.id === 'demo' ? ' demo' : '') + '">' + badge + '</span></div>' +
          '<div class="game-meta">' + escapeHtml(g.id) + author + '</div>' +
          '</div>' +
          '<button class="btn small primary">▶ 开始</button>';
        var start = function (ev) { ev.stopPropagation(); startGame(g.id); };
        card.addEventListener('click', start);
        card.querySelector('button').addEventListener('click', start);
        listEl.appendChild(card);
      })(games[i]);
    }
  }

  /* ---------------- input handling ---------------- */

  function bindTap(id, fn) {
    var el = $(id);
    if (el) el.addEventListener('click', function (ev) { ev.stopPropagation(); fn(ev); });
  }

  function bindUi() {
    bindTap('btnDemo', function () { startGame('demo'); });
    bindTap('btnOpenSwp', function () {
      if (N) N.pickSwp(); else toast('请在 StarWeave 应用内使用');
    });
    bindTap('btnOpenDir', function () {
      if (N) N.pickProject(); else toast('请在 StarWeave 应用内使用');
    });
    bindTap('btnRefreshGames', function () { refreshGames(); toast('已刷新'); });
    bindTap('btnAbout', function () { openPanel('about'); });
    bindTap('btnGameBack', function () { openPanel('menu'); });
    bindTap('btnMenu', function () { openPanel('menu'); });
    bindTap('btnAuto', function () { if (current) current.toggleAuto(); });
    bindTap('btnSkip', function () { if (current) current.toggleSkip(); });
    bindTap('btnEndTitle', function () { goHome(); });
    bindTap('btnEndReplay', function () { if (current) startGame(current.id); });

    $('stage').addEventListener('click', function (ev) {
      if (!current || panelKind) return;
      if (ev.target && ev.target.closest && ev.target.closest('button, #choices, #gameTop, .overlay')) return;
      current.advance();
    });
    $('panelOverlay').addEventListener('click', function (ev) {
      if (ev.target === $('panelOverlay')) closePanel();
    });

    window.addEventListener('keydown', function (ev) {
      if (!current) return;
      var key = ev.key;
      if (key === 'Escape') {
        if (panelKind) closePanel(); else openPanel('menu');
        ev.preventDefault(); return;
      }
      if (panelKind) return;
      if (key === ' ' || key === 'Enter') { ev.preventDefault(); current.advance(); }
      else if (key >= '1' && key <= '9') {
        var idx = parseInt(key, 10) - 1;
        if (current.vm.state === 'choice' && idx < (current.vm.choices || []).length) current.choose(idx);
      } else if (key === 'h' || key === 'H') openPanel('history');
      else if (key === 'a' || key === 'A') current.toggleAuto();
      else if (key === 's' || key === 'S') current.toggleSkip();
      else if (key === 'F5') { ev.preventDefault(); saveSlot('quick'); }
      else if (key === 'F9') { ev.preventDefault(); loadSlot('quick'); }
      else if (key === 'PageUp' || key === 'Backspace' || key === 'ArrowLeft') { ev.preventDefault(); current.rollback(); }
    });
  }

  /* ---------------- native callbacks ---------------- */

  window.swRefreshGames = function () { refreshGames(); };
  window.swRefreshAndOpen = function (id) {
    refreshGames().then(function () {
      if (id) startGame(id);
    });
  };
  window.onGamePicked = function (id) { window.swRefreshAndOpen(id); };
  window.swBack = function () {
    if (panelKind) { closePanel(); return true; }
    if (current) {
      if (current.auto || current.skip) { current.stopAuto(); current.stopSkip(); return true; }
      openPanel('menu');
      return true;
    }
    if ($('home').classList.contains('active')) return false;
    goHome();
    return true;
  };

  window.addEventListener('error', function (ev) {
    if (ev && ev.message) console.error('window error:', ev.message);
  });

  applySettings();
  bindUi();
  showScreen('home');
  refreshGames();
})();

/* ---- external engine games / cloud build (StarWeave Virtual parity) ---- */
(function(){
  function $(id){ return document.getElementById(id); }
  function openPanel(html){
    var ov=$('panelOverlay'), pn=$('panel');
    if(!ov||!pn) return;
    pn.innerHTML=html+'<div class="row"><button class="btn" id="extraClose">关闭</button></div>';
    ov.classList.remove('hidden');
    var c=$('extraClose'); if(c) c.onclick=function(){ ov.classList.add('hidden'); };
  }
  function showExternal(){
    var N=window.StarWeaveNative; if(!N||!N.listExternalGames) return;
    var arr=[]; try{ arr=JSON.parse(N.listExternalGames()||'[]'); }catch(e){}
    if(!arr.length){ openPanel('<h2>外部引擎游戏</h2><p class="muted">未找到 RP / KiriKiri / ONScripter / TyranoScript 游戏。请把游戏放到 /sdcard/Download、/sdcard/Games、/sdcard/RinLoom 或 /sdcard/StarWeave 后重试。</p>'); return; }
    var html='<h2>外部引擎游戏</h2><p class="muted">点击游戏启动；未安装引擎插件会打开浏览器直链下载。</p>';
    arr.forEach(function(g,i){
      html+='<div class="slot" style="margin-bottom:8px"><div style="flex:1"><b>'+String(g.title||'').replace(/[<>&]/g,'')+'</b><small style="display:block;color:#9a94c2">'+g.engine+' · '+String(g.path||'')+'</small></div><button class="btn" data-ext="'+i+'">启动</button></div>';
    });
    openPanel(html);
    var btns=document.querySelectorAll('#panel [data-ext]');
    btns.forEach(function(b){ b.onclick=function(){ var g=arr[parseInt(b.getAttribute('data-ext'),10)]; if(N.launchExternal) N.launchExternal(g.path, g.engine); }; });
  }
  function init(){
    var b=$('btnExternalGames'); if(b) b.onclick=showExternal;
    var c=$('btnCloudBuild'); if(c) c.onclick=function(){
      var N=window.StarWeaveNative;
      openPanel('<h2>APK 云端打包 / 工具</h2><p class="muted">电脑端转换工具不能直接在 Android 上运行；手机端通过 GitHub Actions 云端构建或打开工具 Release。</p><div class="row"><button class="btn primary" id="goActions">打开 GitHub Actions 云端打包</button><button class="btn" id="goTools">打开 APK 转换工具 Release</button></div>');
      var a=$('goActions'); if(a) a.onclick=function(){ if(N.openCloudBuild) N.openCloudBuild(); };
      var t=$('goTools'); if(t) t.onclick=function(){ if(N.openTools) N.openTools(); };
    };
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init); else init();
})();
