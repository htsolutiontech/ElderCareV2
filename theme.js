/* BMElder Care — giao diện sáng/tối và cỡ chữ. Nạp đồng bộ trong <head> để không nháy màu khi mở trang.
   Lưu theo từng máy (localStorage 'bmelder-ui'), không chứa thông tin người bệnh. */
(function(){
  'use strict';
  var KEY = 'bmelder-ui', SCALES = [1, 1.15, 1.3];
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function read(){ try { var o = JSON.parse(localStorage.getItem(KEY) || '{}'); return {theme:(o.theme === 'light' || o.theme === 'dark') ? o.theme : 'auto', scale:SCALES.indexOf(+o.scale) >= 0 ? +o.scale : 1}; } catch (e) { return {theme:'auto', scale:1}; } }
  var ui = read();
  function effective(){ return ui.theme === 'auto' ? (mq && mq.matches ? 'dark' : 'light') : ui.theme; }
  function apply(){
    var t = effective();
    root.setAttribute('data-theme', t);
    root.style.setProperty('--scale', String(ui.scale));
    root.style.colorScheme = t;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', t === 'dark' ? '#0d2a28' : '#0f6e6a');
    var bt = document.getElementById('tTheme'), bs = document.getElementById('tSize');
    if (bt) { bt.textContent = t === 'dark' ? '☀️' : '🌙'; bt.setAttribute('aria-label', t === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'); bt.title = bt.getAttribute('aria-label'); }
    if (bs) { var i = SCALES.indexOf(ui.scale); bs.textContent = ['A', 'A+', 'A++'][i]; bs.setAttribute('aria-label', 'Cỡ chữ: ' + ['vừa', 'lớn', 'rất lớn'][i] + '. Bấm để đổi'); bs.title = bs.getAttribute('aria-label'); }
  }
  function save(){ try { localStorage.setItem(KEY, JSON.stringify(ui)); } catch (e) {} apply(); }
  window.BMTheme = {
    get: function(){ return {theme:ui.theme, scale:ui.scale, effective:effective()}; },
    set: function(o){ if (o.theme === 'auto' || o.theme === 'light' || o.theme === 'dark') ui.theme = o.theme; if (SCALES.indexOf(+o.scale) >= 0) ui.scale = +o.scale; save(); },
    toggleTheme: function(){ ui.theme = effective() === 'dark' ? 'light' : 'dark'; save(); },
    nextSize: function(){ ui.scale = SCALES[(SCALES.indexOf(ui.scale) + 1) % SCALES.length]; save(); },
    scales: SCALES, apply: apply
  };
  if (mq) { var on = function(){ if (ui.theme === 'auto') apply(); }; if (mq.addEventListener) mq.addEventListener('change', on); else if (mq.addListener) mq.addListener(on); }
  apply();
  document.addEventListener('DOMContentLoaded', function(){
    var bt = document.getElementById('tTheme'), bs = document.getElementById('tSize');
    if (bt) bt.addEventListener('click', window.BMTheme.toggleTheme);
    if (bs) bs.addEventListener('click', window.BMTheme.nextSize);
    apply();
  });
})();
