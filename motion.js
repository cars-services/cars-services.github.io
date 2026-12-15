/* Движение интерфейса: появление блоков при прокрутке, свет под курсором,
   наклон панели, параллакс фото и линия прогресса.
   Скрипт необязательный: без него страница статична и полностью рабочая,
   а при prefers-reduced-motion не включается вовсе. */
(function () {
  "use strict";

  var doc = document;
  var root = doc.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var fine = window.matchMedia("(hover: hover) and (pointer: fine)");
  var wide = window.matchMedia("(min-width: 900px)");

  function motionOn() {
    return !reduce.matches;
  }

  /* ---------- Линия прогресса и состояние шапки ---------- */

  var line = null;
  var bar = doc.querySelector(".app-bar");
  var scrollQueued = false;

  function onScrollFrame() {
    scrollQueued = false;
    var top = window.scrollY || root.scrollTop || 0;
    var height = root.scrollHeight - window.innerHeight;
    if (line) {
      var p = height > 0 ? Math.min(1, Math.max(0, top / height)) : 0;
      line.style.transform = "scaleX(" + p.toFixed(3) + ")";
    }
    if (bar) bar.classList.toggle("is-scrolled", top > 8);
    parallax(top);
  }

  function onScroll() {
    if (scrollQueued) return;
    scrollQueued = true;
    window.requestAnimationFrame(onScrollFrame);
  }

  /* ---------- Параллакс фото в герое ---------- */

  var heroCard = doc.querySelector(".hero-card");
  var heroPhoto = doc.getElementById("hero-photo");

  function parallax(top) {
    if (!heroPhoto || !heroCard || !motionOn()) return;
    if (!fine.matches && !wide.matches) return;
    var rect = heroCard.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return;
    var shift = Math.max(-28, Math.min(28, -top * 0.05));
    heroPhoto.style.setProperty("--parallax", shift.toFixed(1) + "px");
  }

  /* ---------- Свет под курсором ---------- */

  var GLOW = ".hero-card, .booking-card, .service-card, .contact-row";

  function setGlow(el, x, y) {
    var rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", (x - rect.left).toFixed(0) + "px");
    el.style.setProperty("--my", (y - rect.top).toFixed(0) + "px");
  }

  function onPointerMove(event) {
    if (!motionOn()) return;
    var el = event.target && event.target.closest ? event.target.closest(GLOW) : null;
    if (!el) return;
    setGlow(el, event.clientX, event.clientY);
  }

  /* ---------- Наклон героя ---------- */

  function enableTilt() {
    if (!heroCard || !fine.matches || !wide.matches || !motionOn()) return;

    var frame = 0;
    var pendingX = 0;
    var pendingY = 0;

    function apply() {
      frame = 0;
      heroCard.style.setProperty("--tilt-x", pendingX.toFixed(2) + "deg");
      heroCard.style.setProperty("--tilt-y", pendingY.toFixed(2) + "deg");
    }

    heroCard.addEventListener("pointermove", function (event) {
      var rect = heroCard.getBoundingClientRect();
      var nx = (event.clientX - rect.left) / rect.width - 0.5;
      var ny = (event.clientY - rect.top) / rect.height - 0.5;
      pendingY = nx * 3.2;
      pendingX = -ny * 2.4;
      if (!frame) frame = window.requestAnimationFrame(apply);
    });

    heroCard.addEventListener("pointerleave", function () {
      pendingX = 0;
      pendingY = 0;
      if (!frame) frame = window.requestAnimationFrame(apply);
    });
  }

  /* ---------- Появление блоков при прокрутке ---------- */

  var REVEAL = ".trust-row, .service-card, .contact-row, .booking-item, .empty-state";
  var observed = new WeakSet();
  var observer = null;

  function showAll() {
    var list = doc.querySelectorAll(".rv");
    for (var i = 0; i < list.length; i++) list[i].classList.add("is-in");
  }

  function observe(el, index) {
    if (observed.has(el)) return;
    observed.add(el);

    /* Видимый блок, который уже на экране, не прячем: анимация не должна мигать.
       Блок в скрытом экране, наоборот, можно подготовить — он проявится,
       когда экран откроется. */
    var rect = el.getBoundingClientRect();
    var onScreen = el.offsetParent !== null && rect.height > 0 && rect.top < window.innerHeight * 0.92;
    if (onScreen) return;

    el.style.setProperty("--rv-delay", (index % 6) * 55 + "ms");
    el.classList.add("rv");
    if (observer) observer.observe(el);
    else el.classList.add("is-in");
  }

  function revealNow() {
    if (!motionOn()) return;
    var list = doc.querySelectorAll(REVEAL);
    for (var i = 0; i < list.length; i++) observe(list[i], i);
  }

  /* ---------- Запуск ---------- */

  function start() {
    if (!motionOn()) return;

    if (typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver(
        function (entries) {
          for (var i = 0; i < entries.length; i++) {
            if (!entries[i].isIntersecting) continue;
            entries[i].target.classList.add("is-in");
            observer.unobserve(entries[i].target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
      );
    }

    line = doc.createElement("div");
    line.className = "scroll-line";
    doc.body.appendChild(line);

    doc.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    onScroll();

    enableTilt();
    revealNow();

    /* Экраны и карточки рисуются из данных: подхватываем их после отрисовки
       и после переключения экрана (app.js помечает body[data-screen]). */
    if (typeof MutationObserver === "function") {
      var timer = 0;
      var watcher = new MutationObserver(function () {
        window.clearTimeout(timer);
        timer = window.setTimeout(revealNow, 120);
      });
      watcher.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-screen"]
      });
    }

    if (reduce.addEventListener) {
      reduce.addEventListener("change", function () {
        if (reduce.matches) showAll();
      });
    }
  }

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
