/* QR code generator (byte mode, versions 1-40, error correction L/M/Q/H), written for AnesPilot.
   Follows ISO/IEC 18004. Runs fully offline. Exposes QR.encode(bytes|string, {ecl:'L'|'M'|'Q'|'H', minVersion, maxVersion})
   -> {version, size, modules: [[bool]]} or throws 'too long'; QR.svg(qr, {border, dark, light}) -> SVG text. */
var QR = (function(){
  'use strict';
  var ECL = {L: {fb: 1, i: 0}, M: {fb: 0, i: 1}, Q: {fb: 3, i: 2}, H: {fb: 2, i: 3}};
  var ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]];
  var NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]];

  function rawModules(ver){
    var r = (16 * ver + 128) * ver + 64;
    if(ver >= 2){ var na = Math.floor(ver / 7) + 2; r -= (25 * na - 10) * na - 55; if(ver >= 7) r -= 36; }
    return r;
  }
  function dataCodewords(ver, e){ return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[e][ver] * NUM_BLOCKS[e][ver]; }
  function alignPos(ver, size){
    if(ver === 1) return [];
    var na = Math.floor(ver / 7) + 2, step = Math.floor((ver * 8 + na * 3 + 5) / (na * 4 - 4)) * 2, out = [6];
    for(var pos = size - 7; out.length < na; pos -= step) out.splice(1, 0, pos);
    return out;
  }
  /* GF(256), polynomial 0x11D */
  function mul(x, y){ var z = 0; for(var i = 7; i >= 0; i--){ z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; }
  function divisor(deg){
    var r = []; for(var i = 0; i < deg - 1; i++) r.push(0); r.push(1);
    var root = 1;
    for(var k = 0; k < deg; k++){
      for(var j = 0; j < r.length; j++){ r[j] = mul(r[j], root); if(j + 1 < r.length) r[j] ^= r[j + 1]; }
      root = mul(root, 0x02);
    }
    return r;
  }
  function remainder(data, div){
    var r = div.map(function(){ return 0; });
    data.forEach(function(b){ var f = b ^ r.shift(); r.push(0); div.forEach(function(c, i){ r[i] ^= mul(c, f); }); });
    return r;
  }
  function toBytes(x){ if(typeof x === 'string') return Array.prototype.slice.call(new TextEncoder().encode(x)); return Array.prototype.slice.call(x); }

  function encode(input, opts){
    opts = opts || {};
    var e = ECL[opts.ecl || 'L'] || ECL.L, bytes = toBytes(input), ver, cap;
    for(ver = opts.minVersion || 1; ver <= (opts.maxVersion || 40); ver++){
      cap = dataCodewords(ver, e.i) * 8;
      var need = 4 + (ver <= 9 ? 8 : 16) + bytes.length * 8;
      if(need <= cap) break;
    }
    if(ver > (opts.maxVersion || 40)) throw new Error('too long');
    // bits: byte mode, count, data, terminator, pad
    var bits = [];
    function put(v, n){ for(var i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); }
    put(4, 4); put(bytes.length, ver <= 9 ? 8 : 16); bytes.forEach(function(b){ put(b, 8); });
    put(0, Math.min(4, cap - bits.length)); put(0, (8 - bits.length % 8) % 8);
    for(var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = []; for(var i = 0; i < bits.length; i += 8){ var v = 0; for(var j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; data.push(v); }
    // error correction and interleaving
    var nb = NUM_BLOCKS[e.i][ver], el = ECC_PER_BLOCK[e.i][ver], raw = Math.floor(rawModules(ver) / 8), nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
    var div = divisor(el), blocks = [];
    for(var b = 0, k = 0; b < nb; b++){
      var dat = data.slice(k, k + shortLen - el + (b < nShort ? 0 : 1)); k += dat.length;
      var ecc = remainder(dat, div); if(b < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var cw = [];
    for(var c = 0; c < blocks[0].length; c++) blocks.forEach(function(bl, j){ if(c !== shortLen - el || j >= nShort) cw.push(bl[c]); });
    // modules
    var size = ver * 4 + 17, M = [], F = [];
    for(var y = 0; y < size; y++){ M.push(new Array(size).fill(false)); F.push(new Array(size).fill(false)); }
    function setF(x, y, d){ M[y][x] = d; F[y][x] = true; }
    for(i = 0; i < size; i++){ setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function(p){
      for(var dy = -4; dy <= 4; dy++) for(var dx = -4; dx <= 4; dx++){ var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = p[0] + dx, yy = p[1] + dy; if(xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4); }
    });
    var ap = alignPos(ver, size), na = ap.length;
    for(i = 0; i < na; i++) for(j = 0; j < na; j++){
      if((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) continue;
      for(var dy2 = -2; dy2 <= 2; dy2++) for(var dx2 = -2; dx2 <= 2; dx2++) setF(ap[i] + dx2, ap[j] + dy2, Math.max(Math.abs(dx2), Math.abs(dy2)) !== 1);
    }
    function drawFormat(mask){
      var d = e.fb << 3 | mask, r = d; for(var q = 0; q < 10; q++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      var fb = ((d << 10) | r) ^ 0x5412, bit = function(n){ return ((fb >>> n) & 1) !== 0; };
      for(var t = 0; t <= 5; t++) setF(8, t, bit(t));
      setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
      for(t = 9; t < 15; t++) setF(14 - t, 8, bit(t));
      for(t = 0; t < 8; t++) setF(size - 1 - t, 8, bit(t));
      for(t = 8; t < 15; t++) setF(8, size - 15 + t, bit(t));
      setF(8, size - 8, true);
    }
    drawFormat(0); // reserve the format areas
    if(ver >= 7){
      var r2 = ver; for(i = 0; i < 12; i++) r2 = (r2 << 1) ^ ((r2 >>> 11) * 0x1F25);
      var vb = ver << 12 | r2;
      for(i = 0; i < 18; i++){ var on = ((vb >>> i) & 1) !== 0, a = size - 11 + i % 3, bb = Math.floor(i / 3); setF(a, bb, on); setF(bb, a, on); }
    }
    // data (zigzag)
    var bi = 0;
    for(var right = size - 1; right >= 1; right -= 2){
      if(right === 6) right = 5;
      for(var vert = 0; vert < size; vert++) for(j = 0; j < 2; j++){
        var x = right - j, up = ((right + 1) & 2) === 0, yy2 = up ? size - 1 - vert : vert;
        if(!F[yy2][x] && bi < cw.length * 8){ M[yy2][x] = ((cw[bi >>> 3] >>> (7 - (bi & 7))) & 1) !== 0; bi++; }
      }
    }
    // masks: pick the lowest penalty
    var MASKS = [function(x, y){ return (x + y) % 2 === 0; }, function(x, y){ return y % 2 === 0; }, function(x){ return x % 3 === 0; }, function(x, y){ return (x + y) % 3 === 0; },
      function(x, y){ return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; }, function(x, y){ return x * y % 2 + x * y % 3 === 0; },
      function(x, y){ return (x * y % 2 + x * y % 3) % 2 === 0; }, function(x, y){ return ((x + y) % 2 + x * y % 3) % 2 === 0; }];
    function applyMask(m){ for(var y = 0; y < size; y++) for(var x = 0; x < size; x++) if(!F[y][x] && MASKS[m](x, y)) M[y][x] = !M[y][x]; }
    function penalty(){
      var p = 0, dark = 0, y, x;
      for(y = 0; y < size; y++){ // runs in rows and columns
        for(var dir = 0; dir < 2; dir++){
          var run = 1;
          for(x = 1; x < size; x++){ var c1 = dir ? M[x][y] : M[y][x], c0 = dir ? M[x - 1][y] : M[y][x - 1];
            if(c1 === c0){ run++; if(run === 5) p += 3; else if(run > 5) p++; } else run = 1; }
        }
      }
      for(y = 0; y < size - 1; y++) for(x = 0; x < size - 1; x++){ var c = M[y][x]; if(c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
      var pat = [true, false, true, true, true, false, true, false, false, false, false], pat2 = pat.slice().reverse();
      for(y = 0; y < size; y++) for(x = 0; x <= size - 11; x++){
        var h1 = true, h2 = true, v1 = true, v2 = true;
        for(var t = 0; t < 11; t++){ if(M[y][x + t] !== pat[t]) h1 = false; if(M[y][x + t] !== pat2[t]) h2 = false; if(M[x + t][y] !== pat[t]) v1 = false; if(M[x + t][y] !== pat2[t]) v2 = false; }
        p += 40 * ((h1 ? 1 : 0) + (h2 ? 1 : 0) + (v1 ? 1 : 0) + (v2 ? 1 : 0));
      }
      for(y = 0; y < size; y++) for(x = 0; x < size; x++) if(M[y][x]) dark++;
      var tot = size * size; p += 10 * Math.floor(Math.abs(dark * 20 - tot * 10) / tot);
      return p;
    }
    var best = 0, bestP = Infinity;
    for(var m = 0; m < 8; m++){ applyMask(m); drawFormat(m); var pp = penalty(); if(pp < bestP){ bestP = pp; best = m; } applyMask(m); }
    applyMask(best); drawFormat(best);
    return {version: ver, size: size, modules: M, ecl: opts.ecl || 'L', mask: best};
  }
  function svg(q, o){
    o = o || {}; var b = o.border == null ? 4 : o.border, n = q.size + b * 2, d = '';
    for(var y = 0; y < q.size; y++) for(var x = 0; x < q.size; x++) if(q.modules[y][x]) d += 'M' + (x + b) + ',' + (y + b) + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges" role="img" aria-label="' + (o.label || 'QR code') + '">' +
      '<rect width="100%" height="100%" fill="' + (o.light || '#fff') + '"/><path d="' + d + '" fill="' + (o.dark || '#000') + '"/></svg>';
  }
  function capacity(ver, ecl){ return Math.floor((dataCodewords(ver, (ECL[ecl] || ECL.L).i) * 8 - 4 - (ver <= 9 ? 8 : 16)) / 8); }
  return {encode: encode, svg: svg, capacity: capacity};
})();
