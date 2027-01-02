/*
 * StarWeave Virtual Engine for Android — JS runtime.
 *
 * A faithful JavaScript port of the StarWeave .swv language (parser + compiler +
 * VM), the .swp package reader (SHA-256 keystream + zlib) and the save format.
 * Runs inside the app's WebView without any network or native dependencies.
 */
(function (global) {
  'use strict';

  var HEADER_LINES = ['Made with StarWeave', 'There is no anyting'];
  var LEGACY_HEADERS = [
    ['StarWeave 文件类型 0.1.0'],
    ['# StarWeave 文件类型 0.1.0'],
    ['// StarWeave 文件类型 0.1.0']
  ];
  var ALL_HEADERS = [HEADER_LINES].concat(LEGACY_HEADERS);
  var IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

  var textEncoder = new TextEncoder();
  var textDecoder = new TextDecoder();

  function utf8(s) { return textEncoder.encode(String(s)); }
  function fromUtf8(b) { return textDecoder.decode(b); }
  function concatBytes() {
    var total = 0, i;
    for (i = 0; i < arguments.length; i++) total += arguments[i].length;
    var out = new Uint8Array(total), off = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], off); off += arguments[i].length; }
    return out;
  }

  /* ---------------- header strip (fileformat.py) ---------------- */

  function stripHeaderText(text) {
    if (text == null) return '';
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    for (var h = 0; h < ALL_HEADERS.length; h++) {
      var lines = ALL_HEADERS[h];
      var seps = ['\n', '\r\n'];
      for (var s = 0; s < seps.length; s++) {
        var prefix = lines.join(seps[s]) + seps[s];
        if (text.indexOf(prefix) === 0) return text.slice(prefix.length);
      }
      if (text === lines.join('\n')) return '';
    }
    return text;
  }

  /* ---------------- SHA-256 (pure JS, works on file://) ---------------- */

  var SHA_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256(data) {
    var len = data.length;
    var bitLenHi = Math.floor((len * 8) / 0x100000000);
    var bitLenLo = (len * 8) >>> 0;
    var paddedLen = ((len + 9 + 63) >> 6) << 6;
    var msg = new Uint8Array(paddedLen);
    msg.set(data);
    msg[len] = 0x80;
    var dv = new DataView(msg.buffer);
    dv.setUint32(paddedLen - 8, bitLenHi);
    dv.setUint32(paddedLen - 4, bitLenLo);

    var H = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    var w = new Uint32Array(64);
    for (var i = 0; i < paddedLen; i += 64) {
      var j;
      for (j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4);
      for (j = 16; j < 64; j++) {
        var s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        var s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (j = 0; j < 64; j++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA_K[j] + w[j]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32);
    var odv = new DataView(out.buffer);
    for (i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
    return out;
  }

  /* ---------------- .swp archive (archive.py) ---------------- */

  var SWP_MAGIC = 'SWPKGV1\u0000';
  var SWP_HEADER_SIZE = 44;
  var ENGINE_SECRET = utf8('StarWeave::HOS::proprietary-container::v1');

  function keystream(length, key, context) {
    if (length <= 0) return new Uint8Array(0);
    var base = sha256(concatBytes(key, utf8(context)));
    var out = new Uint8Array(length);
    var off = 0, counter = 0, counterBuf = new Uint8Array(8);
    while (off < length) {
      var dv = new DataView(counterBuf.buffer);
      dv.setUint32(0, counter >>> 0, true);
      dv.setUint32(4, Math.floor(counter / 0x100000000), true);
      var block = sha256(concatBytes(base, counterBuf));
      var n = Math.min(32, length - off);
      out.set(block.subarray(0, n), off);
      off += n; counter++;
    }
    return out;
  }

  function xorBytes(data, key, context) {
    if (!data.length) return new Uint8Array(0);
    var stream = keystream(data.length, key, context);
    var out = new Uint8Array(data.length);
    for (var i = 0; i < data.length; i++) out[i] = data[i] ^ stream[i];
    return out;
  }

  async function inflateZlib(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('此系统 WebView 不支持解压（DecompressionStream 不可用）');
    }
    var ds = new DecompressionStream('deflate');
    var writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    var buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  function startsWith(bytes, prefix) {
    if (bytes.length < prefix.length) return false;
    for (var i = 0; i < prefix.length; i++) if (bytes[i] !== prefix[i]) return false;
    return true;
  }

  function headerPrefixLength(bytes) {
    for (var h = 0; h < ALL_HEADERS.length; h++) {
      var lines = ALL_HEADERS[h];
      var seps = ['\n', '\r\n'];
      for (var s = 0; s < seps.length; s++) {
        var prefix = utf8(lines.join(seps[s]) + seps[s]);
        if (startsWith(bytes, prefix)) return prefix.length;
      }
    }
    return 0;
  }

  async function readSwp(arrayBuffer) {
    var all = new Uint8Array(arrayBuffer);
    var start = headerPrefixLength(all);
    var dv = new DataView(all.buffer, all.byteOffset + start);
    if (all.length - start < SWP_HEADER_SIZE) throw new Error('资源包损坏：文件头不完整');
    var magic = fromUtf8(all.subarray(start, start + 8));
    if (magic !== SWP_MAGIC) throw new Error('不是 StarWeave 专属资源包（.swp）');
    var version = dv.getUint16(8, true);
    if (version !== 1) throw new Error('不支持的资源包版本：' + version);
    var flags = dv.getUint16(10, true);
    var indexOff = Number(dv.getBigUint64(12, true));
    var indexSize = Number(dv.getBigUint64(20, true));
    var salt = all.slice(start + 28, start + 44);
    var key = sha256(concatBytes(ENGINE_SECRET, salt));
    if (indexOff + indexSize > all.length) throw new Error('资源包损坏：索引越界');
    var encIndex = all.subarray(indexOff, indexOff + indexSize);
    var rawIndex;
    try {
      rawIndex = await inflateZlib(xorBytes(encIndex, key, '__INDEX__'));
    } catch (e) {
      throw new Error('资源包索引损坏或被篡改：' + (e && e.message ? e.message : e));
    }
    var index;
    try { index = JSON.parse(fromUtf8(rawIndex)); }
    catch (e) { throw new Error('资源包索引损坏或被篡改：' + e.message); }
    var entries = {};
    var list = index.entries || [];
    for (var i = 0; i < list.length; i++) entries[String(list[i].name)] = list[i];

    return {
      meta: index,
      flags: flags,
      allowUnpack: !!(index.allow_unpack || (flags & 2)),
      entries: entries,
      names: function () { return Object.keys(entries).sort(); },
      has: function (name) { return Object.prototype.hasOwnProperty.call(entries, name); },
      read: async function (name) {
        var info = entries[name];
        if (!info) throw new Error('资源包中没有条目：' + name);
        var off = Number(info.offset);
        var enc = all.subarray(off, off + Number(info.size));
        var compressed = xorBytes(enc, key, name);
        var raw;
        try { raw = await inflateZlib(compressed); }
        catch (e) { throw new Error('资源包数据损坏：' + name + '（' + (e && e.message ? e.message : e) + '）'); }
        if (info.raw_size != null && raw.length !== Number(info.raw_size)) {
          throw new Error('资源包数据大小不匹配：' + name);
        }
        return raw;
      }
    };
  }

  /* ---------------- .swv parser (script.py) ---------------- */

  function SwvError(message, filename, line) {
    this.message = message;
    this.filename = filename || '';
    this.line = line || 0;
    var loc = (this.filename && this.line) ? (this.filename + ':' + this.line) : this.filename;
    this.toString = function () { return loc ? (loc + ': ' + message) : message; };
  }
  SwvError.prototype = Object.create(Error.prototype);
  SwvError.prototype.name = 'SwvError';
  SwvError.prototype.constructor = SwvError;

  function readLiteral(s) {
    s = s.replace(/^\s+/, '');
    if (!s || (s[0] !== '"' && s[0] !== "'")) throw new Error('这里需要一个用引号括起来的字符串');
    var quote = s[0], i = 1, buf = '';
    var esc = { n: '\n', t: '\t', '\\': '\\', '"': '"', "'": "'" };
    while (i < s.length) {
      var c = s[i];
      if (c === '\\' && i + 1 < s.length) {
        var nxt = s[i + 1];
        buf += (esc[nxt] !== undefined ? esc[nxt] : nxt);
        i += 2; continue;
      }
      if (c === quote) return [buf, s.slice(i + 1)];
      buf += c; i++;
    }
    throw new Error('字符串没有闭合');
  }

  function readLiterals(s) {
    var values = [], rest = s.trim();
    while (rest) {
      var r = readLiteral(rest);
      values.push(r[0]);
      rest = r[1].replace(/^\s+/, '');
    }
    return values;
  }

  function parseChoiceOption(text) {
    var r = readLiteral(text);
    var rest = r[1].trim();
    if (rest.indexOf('->') !== 0) throw new Error('选项必须写成  "文本" -> 标签名');
    var target = rest.slice(2).trim();
    if (!IDENT_RE.test(target)) throw new Error('选项目标标签名不合法：' + target);
    return [r[0], target];
  }

  function logicalLines(source) {
    source = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var lines = [], rawLines = source.split('\n');
    for (var i = 0; i < rawLines.length; i++) {
      var raw = rawLines[i];
      if (i === 0 && raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
      var expanded = raw.replace(/\t/g, '    ');
      var text = expanded.trim();
      if (!text || text.charAt(0) === '#') continue;
      var indent = expanded.length - expanded.replace(/^ +/, '').length;
      lines.push({ lineno: i + 1, indent: indent, text: text });
    }
    return lines;
  }

  function Parser(lines, filename) {
    this.lines = lines;
    this.filename = filename || '<string>';
    this.pos = 0;
  }
  Parser.prototype.peek = function () { return this.pos < this.lines.length ? this.lines[this.pos] : null; };
  Parser.prototype.error = function (message, line) {
    line = line || this.peek();
    return new SwvError(message, line ? this.filename : '', line ? line.lineno : 0);
  };
  Parser.prototype.parseProgram = function () {
    var result = [];
    while (this.pos < this.lines.length) {
      var line = this.peek();
      if (line.indent !== 0) throw this.error('顶层只能写 label 定义，不能有缩进', line);
      var m = /^label\s+([A-Za-z_][A-Za-z0-9_]*)\s*:$/.exec(line.text);
      if (!m) throw this.error('顶层只能写 label 定义，例如：label start:', line);
      var name = m[1];
      this.pos++;
      var body = this.parseBlock(0);
      if (!body.length) throw this.error('标签 ' + name + ' 下面没有任何语句', line);
      result.push({ name: name, body: body, line: line.lineno });
    }
    return result;
  };
  Parser.prototype.parseBlock = function (parentIndent) {
    if (this.pos >= this.lines.length) return [];
    var first = this.peek();
    if (first.indent <= parentIndent) return [];
    var indent = first.indent, stmts = [];
    while (this.pos < this.lines.length) {
      var line = this.peek();
      if (line.indent < indent) break;
      if (line.indent > indent) throw this.error('缩进异常：这里多缩进了一层', line);
      this.pos++;
      stmts.push(this.parseStatement(line, indent));
    }
    return stmts;
  };
  Parser.prototype.parseStatement = function (line) {
    var text = line.text, loc = { filename: this.filename, line: line.lineno };
    function mk(kind, args, body, elseBody) {
      return { kind: kind, args: args || [], body: body || [], elseBody: elseBody || [], filename: loc.filename, line: loc.line };
    }
    if (text.charAt(text.length - 1) === ':') {
      var head = text.slice(0, -1).trim();
      if (head === 'choice') return this.parseChoice(line, loc);
      if (head.indexOf('if ') === 0) {
        var expr = head.slice(3).trim();
        if (!expr) throw this.error('if 后面缺少条件表达式', line);
        var trueBody = this.parseBlock(line.indent);
        if (!trueBody.length) throw this.error('if 下面缺少语句', line);
        var falseBody = [], nxt = this.peek();
        if (nxt && nxt.indent === line.indent && nxt.text === 'else:') {
          this.pos++;
          falseBody = this.parseBlock(line.indent);
          if (!falseBody.length) throw this.error('else 下面缺少语句', nxt);
        }
        return mk('if', [expr], trueBody, falseBody);
      }
      if (head.indexOf('elif ') === 0) throw this.error('当前版本暂不支持 elif，请用嵌套 if', line);
      throw this.error('未知的块语句：' + head, line);
    }
    if (text === 'end') return mk('end');
    if (text === 'return') return mk('return');
    if (text.indexOf('say ') === 0) {
      var raw = text.slice(4).trim(), values;
      try { values = readLiterals(raw); } catch (e) { throw this.error('say 语句错误：' + e.message, line); }
      if (values.length === 1) return mk('say', [null, values[0]]);
      if (values.length === 2) return mk('say', [values[0], values[1]]);
      throw this.error('say 语句需要 1 个（旁白）或 2 个（说话人+文本）字符串', line);
    }
    if (text.indexOf('scene ') === 0) {
      var tokens = text.slice(6).trim().split(/\s+/);
      if (!tokens.length || !tokens[0]) throw this.error('scene 后面需要背景名', line);
      var effect = null, wi = tokens.indexOf('with');
      if (wi >= 0 && wi + 1 < tokens.length) effect = tokens[wi + 1];
      return mk('scene', [tokens[0], effect]);
    }
    if (text.indexOf('show ') === 0) {
      var st = text.slice(5).trim().split(/\s+/);
      if (!st.length || !st[0]) throw this.error('show 后面需要立绘名', line);
      var pos = 'center', ai = st.indexOf('at');
      if (ai >= 0 && ai + 1 < st.length) pos = st[ai + 1];
      return mk('show', [st[0], pos]);
    }
    if (text.indexOf('hide ') === 0) {
      var hn = text.slice(5).trim();
      if (!hn) throw this.error('hide 后面需要立绘名', line);
      return mk('hide', [hn]);
    }
    if (text.indexOf('jump ') === 0) {
      var jt = text.slice(5).trim();
      if (!IDENT_RE.test(jt)) throw this.error('jump 目标标签不合法：' + jt, line);
      return mk('jump', [jt]);
    }
    if (text.indexOf('call ') === 0) {
      var ct = text.slice(5).trim();
      if (!IDENT_RE.test(ct)) throw this.error('call 目标标签不合法：' + ct, line);
      return mk('call', [ct]);
    }
    if (text.indexOf('set ') === 0) {
      var rest = text.slice(4).trim(), eq = rest.indexOf('=');
      if (eq < 0) throw this.error('set 语句应写成：set 变量 = 表达式', line);
      var name = rest.slice(0, eq).trim(), expr = rest.slice(eq + 1).trim();
      if (!IDENT_RE.test(name)) throw this.error('变量名不合法：' + name, line);
      if (!expr) throw this.error('set 缺少表达式', line);
      return mk('set', [name, expr]);
    }
    if (text.indexOf('persist ') === 0) {
      var prest = text.slice(8).trim(), peq = prest.indexOf('=');
      if (peq < 0) throw this.error('persist 语句应写成：persist 变量 = 表达式', line);
      var pname = prest.slice(0, peq).trim(), pexpr = prest.slice(peq + 1).trim();
      if (!IDENT_RE.test(pname)) throw this.error('persistent 变量名不合法：' + pname, line);
      if (!pexpr) throw this.error('persist 缺少表达式', line);
      return mk('persist', [pname, pexpr]);
    }
    if (text.indexOf('play sound ') === 0) {
      var snd = text.slice(11).trim().split(/\s+/);
      if (!snd.length || !snd[0]) throw this.error('play sound 后面需要文件名', line);
      return mk('sound', ['play', snd[0], snd.length > 1 && snd[1] === 'loop']);
    }
    if (text.indexOf('stop sound') === 0) return mk('sound', ['stop', null, false]);
    if (text.indexOf('play music ') === 0) {
      var mus = text.slice(11).trim().split(/\s+/);
      if (!mus.length || !mus[0]) throw this.error('play music 后面需要文件名', line);
      return mk('music', ['play', mus[0], mus.length > 1 && mus[1] === 'loop']);
    }
    if (text.indexOf('stop music') === 0) return mk('music', ['stop', null, false]);
    throw this.error('无法识别的语句：' + text, line);
  };
  Parser.prototype.parseChoice = function (line) {
    var options = [], childIndent = null;
    while (this.pos < this.lines.length) {
      var nxt = this.lines[this.pos];
      if (nxt.indent <= line.indent) break;
      if (childIndent === null) childIndent = nxt.indent;
      if (nxt.indent !== childIndent) throw this.error('choice 选项缩进不一致', nxt);
      this.pos++;
      try { options.push(parseChoiceOption(nxt.text)); }
      catch (e) { throw this.error('choice 选项错误：' + e.message, nxt); }
    }
    if (!options.length) throw this.error('choice 下面至少要有一个选项', line);
    return { kind: 'choice', args: [options], body: [], elseBody: [], filename: this.filename, line: line.lineno };
  };

  function parseSource(source, filename) {
    var lines = logicalLines(source);
    if (!lines.length) throw new SwvError('脚本为空', filename || '', 0);
    return new Parser(lines, filename).parseProgram();
  }

  /* ---------------- compiler ---------------- */

  function compileScripts(files) {
    // files: [{name, source}] sorted by name; mirrors script.py compile_scripts()
    var program = { instructions: [], labels: {}, files: files.map(function (f) { return f.name; }) };
    var pending = [];

    function emit(stmts) {
      for (var i = 0; i < stmts.length; i++) {
        var st = stmts[i], a = st.args;
        if (st.kind === 'say') program.instructions.push({ op: 'say', speaker: a[0], text: a[1], file: st.filename, line: st.line });
        else if (st.kind === 'scene') program.instructions.push({ op: 'scene', name: a[0], effect: a[1], file: st.filename, line: st.line });
        else if (st.kind === 'show') program.instructions.push({ op: 'show', name: a[0], pos: a[1], file: st.filename, line: st.line });
        else if (st.kind === 'hide') program.instructions.push({ op: 'hide', name: a[0], file: st.filename, line: st.line });
        else if (st.kind === 'jump') {
          var ji = { op: 'jump', target: a[0], file: st.filename, line: st.line };
          pending.push([a[0], ji, st.filename, st.line]); program.instructions.push(ji);
        } else if (st.kind === 'call') {
          var ci = { op: 'call', target: a[0], file: st.filename, line: st.line };
          pending.push([a[0], ci, st.filename, st.line]); program.instructions.push(ci);
        } else if (st.kind === 'return') program.instructions.push({ op: 'return', file: st.filename, line: st.line });
        else if (st.kind === 'set') program.instructions.push({ op: 'set', name: a[0], expr: a[1], file: st.filename, line: st.line });
        else if (st.kind === 'persist') program.instructions.push({ op: 'persistent', name: a[0], expr: a[1], file: st.filename, line: st.line });
        else if (st.kind === 'music') program.instructions.push({ op: 'music', action: a[0], name: a[1], loop: !!a[2], file: st.filename, line: st.line });
        else if (st.kind === 'sound') program.instructions.push({ op: 'sound', action: a[0], name: a[1], loop: !!a[2], file: st.filename, line: st.line });
        else if (st.kind === 'choice') {
          var opts = [];
          for (var k = 0; k < a[0].length; k++) {
            pending.push([a[0][k][1], null, st.filename, st.line]);
            opts.push({ text: a[0][k][0], target: a[0][k][1] });
          }
          program.instructions.push({ op: 'choice', options: opts, file: st.filename, line: st.line });
        } else if (st.kind === 'if') {
          var cond = { op: 'jump_if_false', expr: a[0], target: null, file: st.filename, line: st.line };
          program.instructions.push(cond);
          emit(st.body);
          var jumpEnd = { op: 'jump', target: null, file: st.filename, line: st.line };
          program.instructions.push(jumpEnd);
          cond.target = program.instructions.length;
          emit(st.elseBody);
          jumpEnd.target = program.instructions.length;
        } else if (st.kind === 'end') program.instructions.push({ op: 'end', file: st.filename, line: st.line });
        else throw new SwvError('内部错误：未知节点 ' + st.kind, st.filename, st.line);
      }
    }

    for (var fi = 0; fi < files.length; fi++) {
      var f = files[fi];
      var source = f.source;
      if (source.charCodeAt(0) === 0xFEFF) source = source.slice(1);
      source = stripHeaderText(source);
      var labels = parseSource(source, f.name);
      for (var li = 0; li < labels.length; li++) {
        var lab = labels[li];
        if (Object.prototype.hasOwnProperty.call(program.labels, lab.name)) {
          throw new SwvError('标签重复定义：' + lab.name, f.name, lab.line);
        }
        program.labels[lab.name] = program.instructions.length;
        emit(lab.body);
      }
    }
    program.instructions.push({ op: 'end', file: '', line: 0 });
    for (var pi = 0; pi < pending.length; pi++) {
      var p = pending[pi], target = p[0], ins = p[1];
      if (!Object.prototype.hasOwnProperty.call(program.labels, target)) {
        throw new SwvError('找不到标签：' + target, p[2], p[3]);
      }
      if (ins) ins.target = program.labels[target];
    }
    return program;
  }

  function programFromDict(data) {
    return {
      instructions: (data && data.instructions) ? data.instructions.slice() : [],
      labels: (data && data.labels) ? data.labels : {},
      files: (data && data.files) ? data.files.slice() : []
    };
  }

  /* ---------------- VM (vm.py) ---------------- */

  function VM(program, entry, persistent) {
    entry = entry || 'start';
    if (!Object.prototype.hasOwnProperty.call(program.labels, entry)) {
      throw new Error('未找到入口标签：' + entry);
    }
    this.program = program;
    this.labels = program.labels;
    this.ins = program.instructions;
    this.ip = this.labels[entry];
    this.vars = {};
    this.callStack = [];
    this.state = 'idle';
    this.say = null;
    this.choices = null;
    this.scene = null;
    this.sprites = {};
    this.music = null;
    this.sound = null;
    this.persistent = persistent || {};
    this.dialogueLog = [];
    this._history = [];
  }

  VM.prototype._eval = function (expr) {
    try {
      var vars = this.vars, persistent = this.persistent;
      var py = expr
        .replace(/\band\b/g, '&&')
        .replace(/\bor\b/g, '||')
        .replace(/\bnot\b/g, '!')
        .replace(/\bTrue\b/g, 'true')
        .replace(/\bFalse\b/g, 'false')
        .replace(/\bNone\b/g, 'null');
      var scope = new Proxy({}, {
        has: function (t, k) {
          return typeof k === 'string' && (k in vars || k === 'persistent' || k === 'len' || k === 'int' || k === 'str' || k === 'float' || k === 'bool' || k === 'abs' || k === 'min' || k === 'max' || k === 'round');
        },
        get: function (t, k) {
          if (k === 'persistent') {
            return new Proxy(persistent, {
              get: function (o, p) { return p === Symbol.toPrimitive ? undefined : o[p]; },
              has: function (o, p) { return p in o; }
            });
          }
          if (k === 'len') return function (x) { return x == null ? 0 : (x.length != null ? x.length : Object.keys(x).length); };
          if (k === 'int') return function (x) { return parseInt(x, 10); };
          if (k === 'str') return function (x) { return String(x); };
          if (k === 'float') return function (x) { return parseFloat(x); };
          if (k === 'bool') return function (x) { return !!x; };
          if (k === 'abs') return Math.abs;
          if (k === 'min') return Math.min;
          if (k === 'max') return Math.max;
          if (k === 'round') return Math.round;
          return vars[k];
        },
        set: function () { return true; }
      });
      /* eslint-disable no-new-func */
      var fn = new Function('scope', 'with (scope) { return (' + py + '); }');
      return fn(scope);
    } catch (e) {
      throw new Error('表达式执行失败：' + expr + '（' + (e && e.message ? e.message : e) + '）');
    }
  };

  VM.prototype._target = function (ins) {
    var label = ins.target;
    if (typeof label === 'number') {
      if (label >= 0 && label < this.ins.length) return label;
      throw new Error('跳转地址越界：' + label);
    }
    if (!Object.prototype.hasOwnProperty.call(this.labels, label)) throw new Error('找不到跳转标签：' + label);
    return this.labels[label];
  };

  VM.prototype.step = function () {
    while (this.state === 'idle') {
      if (this.ip < 0 || this.ip >= this.ins.length) { this.state = 'ended'; break; }
      var ins = this.ins[this.ip], op = ins.op;
      if (op === 'say') {
        this.say = { speaker: ins.speaker == null ? null : ins.speaker, text: ins.text || '', file: ins.file, line: ins.line };
        this.ip++; this.state = 'say'; this._recordEvent();
      } else if (op === 'choice') {
        this.choices = (ins.options || []).map(function (o) { return { text: o.text, target: o.target }; });
        this.state = 'choice'; this._recordEvent();
      } else if (op === 'jump') {
        this.ip = this._target(ins);
      } else if (op === 'call') {
        this.callStack.push(this.ip + 1); this.ip = this._target(ins);
      } else if (op === 'return') {
        if (this.callStack.length) this.ip = this.callStack.pop(); else this.state = 'ended';
      } else if (op === 'set') {
        this.vars[ins.name] = this._eval(ins.expr); this.ip++;
      } else if (op === 'jump_if_false') {
        if (!this._eval(ins.expr)) this.ip = this._target(ins); else this.ip++;
      } else if (op === 'scene') {
        this.scene = ins.name; this.ip++;
      } else if (op === 'show') {
        this.sprites[ins.name] = ins.pos || 'center'; this.ip++;
      } else if (op === 'hide') {
        delete this.sprites[ins.name]; this.ip++;
      } else if (op === 'music') {
        this.music = ins.action === 'play' ? { name: ins.name, loop: !!ins.loop } : null; this.ip++;
      } else if (op === 'sound') {
        this.sound = ins.action === 'play' ? { name: ins.name, loop: !!ins.loop } : null; this.ip++;
      } else if (op === 'persistent') {
        this.persistent[ins.name] = this._eval(ins.expr); this.ip++;
      } else if (op === 'end') {
        this.state = 'ended';
      } else {
        throw new Error('未知指令：' + op);
      }
    }
    return this.state;
  };

  VM.prototype._snapshot = function () {
    var d = this.toDict();
    d.log_len = this.dialogueLog.length;
    return d;
  };

  VM.prototype._recordEvent = function () {
    if (this.state === 'say' && this.say) {
      this.dialogueLog.push({ speaker: this.say.speaker || '', text: this.say.text || '' });
      if (this.dialogueLog.length > 200) this.dialogueLog.shift();
    }
    this._history.push(this._snapshot());
    if (this._history.length > 80) this._history.shift();
  };

  VM.prototype.rollback = function () {
    if (this._history.length < 2) return false;
    this._history.pop();
    var snap = this._history[this._history.length - 1];
    var logLen = snap.log_len != null ? snap.log_len : this.dialogueLog.length;
    this.loadDict(snap);
    if (this.dialogueLog.length > logLen) this.dialogueLog = this.dialogueLog.slice(0, logLen);
    return true;
  };

  VM.prototype.advance = function () {
    if (this.state === 'say') { this.say = null; this.state = 'idle'; return this.step(); }
    if (this.state === 'idle') return this.step();
    return this.state;
  };

  VM.prototype.choose = function (index) {
    if (this.state !== 'choice' || !this.choices) throw new Error('当前不在选项状态');
    if (index < 0 || index >= this.choices.length) throw new Error('选项序号越界：' + index);
    var target = this.choices[index].target;
    if (!Object.prototype.hasOwnProperty.call(this.labels, target)) throw new Error('找不到选项目标标签：' + target);
    this.choices = null;
    this.ip = this.labels[target];
    this.state = 'idle';
    return this.step();
  };

  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

  VM.prototype.toDict = function () {
    return {
      version: 1,
      ip: this.ip,
      vars: clone(this.vars),
      call_stack: this.callStack.slice(),
      state: this.state,
      say: clone(this.say),
      choices: clone(this.choices),
      scene: this.scene,
      sprites: clone(this.sprites),
      music: clone(this.music),
      sound: clone(this.sound),
      dialogue_log: clone(this.dialogueLog)
    };
  };

  VM.prototype.loadDict = function (data) {
    if (!data) return;
    this.ip = data.ip != null ? parseInt(data.ip, 10) : this.ip;
    this.vars = data.vars ? clone(data.vars) : {};
    this.callStack = data.call_stack ? data.call_stack.slice() : [];
    this.state = data.state || 'idle';
    this.say = data.say ? clone(data.say) : null;
    this.choices = data.choices ? clone(data.choices) : null;
    this.scene = data.scene != null ? data.scene : null;
    this.sprites = data.sprites ? clone(data.sprites) : {};
    this.music = data.music ? clone(data.music) : null;
    this.sound = data.sound ? clone(data.sound) : null;
    this.dialogueLog = data.dialogue_log ? clone(data.dialogue_log) : [];
    if (this.state === 'idle') this.step();
  };

  var SW = {
    HEADER_LINES: HEADER_LINES,
    stripHeaderText: stripHeaderText,
    sha256: sha256,
    keystream: keystream,
    xorBytes: xorBytes,
    readSwp: readSwp,
    parseSource: parseSource,
    compileScripts: compileScripts,
    programFromDict: programFromDict,
    VM: VM,
    SwvError: SwvError,
    clone: clone
  };

  global.SW = SW;
  if (typeof module !== 'undefined' && module.exports) module.exports = SW;
})(typeof globalThis !== 'undefined' ? globalThis : this);
