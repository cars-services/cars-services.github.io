/* Иконка вкладки в цвете акцента: один знак, но у каждого сайта свой цвет
   оформления. Статичный favicon.svg — запасной вариант до загрузки настроек
   и для страниц без сайта. */
window.GarantTheme = (function () {
  "use strict";

  var FAVICON_SVG = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
    '<rect width="512" height="512" rx="28" fill="{accent}"/>',
    '<g fill="#0a0a0c">',
    '<circle cx="256" cy="256" r="150"/>',
    '<polygon points="404.7,236.4 428.5,233.3 428.5,278.7 404.7,275.6"/>',
    '<polygon points="394.6,313.4 416.8,322.6 394.0,361.9 375.0,347.3"/>',
    '<polygon points="347.3,375.0 361.9,394.0 322.6,416.8 313.4,394.6"/>',
    '<polygon points="275.6,404.7 278.7,428.5 233.3,428.5 236.4,404.7"/>',
    '<polygon points="198.6,394.6 189.4,416.8 150.1,394.0 164.7,375.0"/>',
    '<polygon points="137.0,347.3 118.0,361.9 95.2,322.6 117.4,313.4"/>',
    '<polygon points="107.3,275.6 83.5,278.7 83.5,233.3 107.3,236.4"/>',
    '<polygon points="117.4,198.6 95.2,189.4 118.0,150.1 137.0,164.7"/>',
    '<polygon points="164.7,137.0 150.1,118.0 189.4,95.2 198.6,117.4"/>',
    '<polygon points="236.4,107.3 233.3,83.5 278.7,83.5 275.6,107.3"/>',
    '<polygon points="313.4,117.4 322.6,95.2 361.9,118.0 347.3,137.0"/>',
    '<polygon points="375.0,164.7 394.0,150.1 416.8,189.4 394.6,198.6"/>',
    '</g>',
    '<circle cx="256" cy="256" r="78" fill="{accent}"/>',
    '</svg>'
  ].join("");

  function isAccent(color) {
    return typeof color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(color.trim());
  }

  /* Перекрашивает все <link rel="icon">; если их нет — создаёт ссылку. */
  function favicon(color) {
    if (!isAccent(color)) return false;
    var svg = FAVICON_SVG.split("{accent}").join(color.trim());
    var href = "data:image/svg+xml," + encodeURIComponent(svg);
    var links = document.querySelectorAll('link[rel~="icon"]');
    if (!links.length) {
      var link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
      links = [link];
    }
    Array.prototype.forEach.call(links, function (icon) {
      icon.setAttribute("type", "image/svg+xml");
      icon.setAttribute("href", href);
    });
    return true;
  }

  return { favicon: favicon };
})();
