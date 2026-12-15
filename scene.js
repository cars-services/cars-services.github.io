/* Сцена героя: колесо в перспективе, нарисованное на canvas.
   Без библиотек и без WebGL: одна геометрия, своя проекция и мягкое свечение.
   Поэтому сцена не тянет сотни килобайт, работает офлайн и не ломается на
   слабом железе. На узких экранах и при reduced-motion не включается —
   остаётся фото и статичная композиция. */
(function () {
  "use strict";

  var canvas = document.getElementById("hero-scene");
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  var card = canvas.closest(".hero-card");
  if (!card) return;

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var wide = window.matchMedia("(min-width: 900px)");
  var connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (connection && connection.saveData) return;

  var TAU = Math.PI * 2;
  var accent = [255, 90, 31];

  function readAccent() {
    var raw = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb");
    var parts = String(raw).split(",");
    if (parts.length === 3) {
      var nums = parts.map(function (v) { return parseInt(v, 10); });
      if (nums.every(function (n) { return n >= 0 && n <= 255; })) accent = nums;
    }
  }

  /* ---------- Геометрия колеса ---------- */

  var segments = [];

  function add(x1, y1, z1, x2, y2, z2, kind) {
    segments.push([x1, y1, z1, x2, y2, z2, kind]);
  }

  function ring(radius, z, steps, kind, start) {
    var a = start || 0;
    for (var i = 0; i < steps; i++) {
      var t0 = a + (i / steps) * TAU;
      var t1 = a + ((i + 1) / steps) * TAU;
      add(
        Math.cos(t0) * radius, Math.sin(t0) * radius, z,
        Math.cos(t1) * radius, Math.sin(t1) * radius, z,
        kind
      );
    }
  }

  function build() {
    segments = [];

    /* Обод покрышки: два кольца и редкие перемычки протектора. */
    ring(1, 0.13, 34, 1);
    ring(1, -0.13, 34, 1);
    for (var i = 0; i < 17; i++) {
      var a = (i / 17) * TAU;
      add(
        Math.cos(a), Math.sin(a), 0.13,
        Math.cos(a), Math.sin(a), -0.13,
        1
      );
    }

    /* Полка диска. */
    ring(0.8, 0.16, 30, 0);
    ring(0.72, 0.16, 30, 1);

    /* Спицы: шесть лучей от ступицы к полке. */
    for (var k = 0; k < 6; k++) {
      var base = (k / 6) * TAU;
      var halfIn = 0.115;
      var halfOut = 0.075;

      var inA = base - halfIn;
      var inB = base + halfIn;
      var outA = base - halfOut;
      var outB = base + halfOut;

      var rIn = 0.24;
      var rOut = 0.8;

      add(Math.cos(inA) * rIn, Math.sin(inA) * rIn, 0.16, Math.cos(outA) * rOut, Math.sin(outA) * rOut, 0.16, 0);
      add(Math.cos(inB) * rIn, Math.sin(inB) * rIn, 0.16, Math.cos(outB) * rOut, Math.sin(outB) * rOut, 0.16, 0);
      add(Math.cos(inA) * rIn, Math.sin(inA) * rIn, 0.16, Math.cos(inB) * rIn, Math.sin(inB) * rIn, 0.16, 1);
      add(Math.cos(outA) * rOut, Math.sin(outA) * rOut, 0.16, Math.cos(outB) * rOut, Math.sin(outB) * rOut, 0.16, 1);
    }

    /* Ступица и болты. */
    ring(0.24, 0.18, 18, 0);
    for (var b = 0; b < 5; b++) {
      var ba = (b / 5) * TAU;
      var bx = Math.cos(ba) * 0.15;
      var by = Math.sin(ba) * 0.15;
      add(bx - 0.022, by, 0.18, bx + 0.022, by, 0.18, 0);
      add(bx, by - 0.022, 0.18, bx, by + 0.022, 0.18, 0);
    }

    /* Тормозной диск за спицами: кольцо и перфорация. */
    ring(0.62, -0.04, 26, 1);
    for (var h = 0; h < 10; h++) {
      var ha = (h / 10) * TAU + 0.2;
      var hx = Math.cos(ha) * 0.44;
      var hy = Math.sin(ha) * 0.44;
      for (var p = 0; p < 5; p++) {
        var p0 = (p / 5) * TAU;
        var p1 = ((p + 1) / 5) * TAU;
        add(
          hx + Math.cos(p0) * 0.035, hy + Math.sin(p0) * 0.035, -0.04,
          hx + Math.cos(p1) * 0.035, hy + Math.sin(p1) * 0.035, -0.04,
          1
        );
      }
    }
  }

  build();
  readAccent();

  /* ---------- Проекция ---------- */

  var size = { w: 0, h: 0, s: 160, cx: 0, cy: 0, dpr: 1 };

  function measure() {
    var rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    size.w = rect.width;
    size.h = rect.height;
    size.dpr = dpr;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);

    /* Колесо стоит в правом верхнем углу: текст слева внизу остаётся чистым. */
    size.s = Math.min(rect.height * 0.24, rect.width * 0.2);
    size.cx = rect.width - size.s * 1.06;
    size.cy = size.s * 1.08;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  var FOCUS = 3.4;

  function project(x, y, z, spin, tiltX, tiltY) {
    var cs = Math.cos(spin);
    var sn = Math.sin(spin);
    var rx = x * cs - y * sn;
    var ry = x * sn + y * cs;

    var cy2 = Math.cos(tiltY);
    var sy2 = Math.sin(tiltY);
    var rx2 = rx * cy2 + z * sy2;
    var rz2 = -rx * sy2 + z * cy2;

    var cx2 = Math.cos(tiltX);
    var sx2 = Math.sin(tiltX);
    var ry3 = ry * cx2 - rz2 * sx2;
    var rz3 = ry * sx2 + rz2 * cx2;

    var k = FOCUS / (FOCUS - rz3);
    return {
      x: size.cx + rx2 * k * size.s,
      y: size.cy + ry3 * k * size.s,
      z: rz3
    };
  }

  /* ---------- Отрисовка ---------- */

  function draw(spin, tiltX, tiltY, glow) {
    var w = size.w;
    var h = size.h;
    if (!w || !h) return;

    /* Цвет сайта приходит из настроек уже после старта скрипта, поэтому
       читаем его перед каждой отрисовкой — сцена всегда в цвете акцента. */
    readAccent();

    ctx.clearRect(0, 0, w, h);

    /* Ореол за колесом. */
    var halo = ctx.createRadialGradient(size.cx, size.cy, 0, size.cx, size.cy, size.s * 1.5);
    halo.addColorStop(0, "rgba(" + accent.join(",") + "," + (0.26 * glow).toFixed(3) + ")");
    halo.addColorStop(0.45, "rgba(" + accent.join(",") + "," + (0.08 * glow).toFixed(3) + ")");
    halo.addColorStop(1, "rgba(" + accent.join(",") + ",0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    ctx.lineCap = "round";

    /* Дальние линии рисуем первыми: так глубина читается без 3D-движка. */
    var projected = new Array(segments.length);
    for (var i = 0; i < segments.length; i++) {
      var s = segments[i];
      var a = project(s[0], s[1], s[2], spin, tiltX, tiltY);
      var b = project(s[3], s[4], s[5], spin, tiltX, tiltY);
      projected[i] = [a, b, s[6], (a.z + b.z) / 2];
    }
    projected.sort(function (p, q) { return p[3] - q[3]; });

    /* Сначала широкий мягкий след (свечение), потом тонкая яркая линия. */
    for (var pass = 0; pass < 2; pass++) {
      for (var j = 0; j < projected.length; j++) {
        var seg = projected[j];
        var depth = Math.max(0, Math.min(1, (seg[3] + 0.3) / 0.6));
        var main = seg[2] === 0;
        var alpha = (main ? 0.3 + 0.68 * depth : 0.12 + 0.3 * depth) * glow;
        ctx.strokeStyle = "rgba(" + accent.join(",") + "," + alpha.toFixed(3) + ")";
        ctx.lineWidth = pass === 0 ? (main ? 5.5 + depth * 2 : 3.5) : main ? 1.5 + depth * 0.7 : 1;
        ctx.globalAlpha = pass === 0 ? 0.16 : 1;
        ctx.beginPath();
        ctx.moveTo(seg[0].x, seg[0].y);
        ctx.lineTo(seg[1].x, seg[1].y);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ---------- Анимация ---------- */

  var spin = 0;
  var tiltX = 0;
  var tiltY = 0;
  var targetX = 0;
  var targetY = 0;
  var glow = 0;
  var last = 0;
  var raf = 0;
  var visible = true;
  var active = false;

  function frame(now) {
    raf = 0;
    if (!active) return;

    var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;

    spin = (spin + dt * 0.24) % TAU;
    tiltX += (targetX - tiltX) * 0.06;
    tiltY += (targetY - tiltY) * 0.06;
    glow += (1 - glow) * 0.05;

    draw(spin + (window.scrollY || 0) * 0.0009, tiltX, tiltY, Math.min(1, glow));

    if (visible && !document.hidden && !reduce.matches) {
      raf = window.requestAnimationFrame(frame);
    }
  }

  function kick() {
    if (!active || raf || !visible || document.hidden) return;
    last = 0;
    raf = window.requestAnimationFrame(frame);
  }

  function onPointer(event) {
    if (!active || reduce.matches) return;
    var rect = card.getBoundingClientRect();
    var nx = (event.clientX - rect.left) / rect.width - 0.5;
    var ny = (event.clientY - rect.top) / rect.height - 0.5;
    targetY = Math.max(-0.34, Math.min(0.34, nx * 0.7));
    targetX = Math.max(-0.2, Math.min(0.2, -ny * 0.5));
  }

  function start() {
    if (!wide.matches || !measure()) return;

    card.classList.add("is-live");
    active = true;

    if (reduce.matches) {
      draw(0.6, 0.12, -0.18, 1);
      return;
    }

    glow = 0;
    kick();

    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", kick, { passive: true });

    if (typeof ResizeObserver === "function") {
      new ResizeObserver(function () {
        if (measure()) draw(spin, tiltX, tiltY, Math.min(1, glow));
      }).observe(card);
    }

    if (typeof IntersectionObserver === "function") {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        if (visible) kick();
      }, { threshold: 0 }).observe(card);
    }

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) kick();
    });

    reduce.addEventListener && reduce.addEventListener("change", function () {
      if (reduce.matches) {
        draw(0.6, 0.12, -0.18, 1);
      } else {
        kick();
      }
    });
  }

  start();
})();
