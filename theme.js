/* Иконка вкладки и приложения в цвете акцента: один знак, но у каждого сайта
   свой цвет оформления. Статичный favicon.svg — запасной вариант до загрузки
   настроек и для страниц без сайта. */
window.GarantTheme = (function () {
  "use strict";

  /* Лучи вокруг круга. Те же точки, что в favicon.svg, — иконка приложения
     должна быть тем же знаком, а не другой картинкой. */
  var RAYS = [
    [[404.7, 236.4], [428.5, 233.3], [428.5, 278.7], [404.7, 275.6]],
    [[394.6, 313.4], [416.8, 322.6], [394.0, 361.9], [375.0, 347.3]],
    [[347.3, 375.0], [361.9, 394.0], [322.6, 416.8], [313.4, 394.6]],
    [[275.6, 404.7], [278.7, 428.5], [233.3, 428.5], [236.4, 404.7]],
    [[198.6, 394.6], [189.4, 416.8], [150.1, 394.0], [164.7, 375.0]],
    [[137.0, 347.3], [118.0, 361.9], [95.2, 322.6], [117.4, 313.4]],
    [[107.3, 275.6], [83.5, 278.7], [83.5, 233.3], [107.3, 236.4]],
    [[117.4, 198.6], [95.2, 189.4], [118.0, 150.1], [137.0, 164.7]],
    [[164.7, 137.0], [150.1, 118.0], [189.4, 95.2], [198.6, 117.4]],
    [[236.4, 107.3], [233.3, 83.5], [278.7, 83.5], [275.6, 107.3]],
    [[313.4, 117.4], [322.6, 95.2], [361.9, 118.0], [347.3, 137.0]],
    [[375.0, 164.7], [394.0, 150.1], [416.8, 189.4], [394.6, 198.6]]
  ];

  function isAccent(color) {
    return typeof color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(color.trim());
  }

  function iconSvg(color, maskable) {
    var bg = maskable
      ? '<rect width="512" height="512" fill="' + color + '"/>'
      : '<rect width="512" height="512" rx="28" fill="' + color + '"/>';
    var art = [
      '<g fill="#0a0a0c"><circle cx="256" cy="256" r="150"/>',
      RAYS.map(function (r) {
        return '<polygon points="' + r.map(function (p) { return p[0] + "," + p[1]; }).join(" ") + '"/>';
      }).join(""),
      '</g><circle cx="256" cy="256" r="78" fill="' + color + '"/>'
    ].join("");
    if (maskable) art = '<g transform="translate(51.2 51.2) scale(0.8)">' + art + '</g>';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">' + bg + art + '</svg>';
  }

  function dataSvg(svg) {
    return "data:image/svg+xml," + encodeURIComponent(svg);
  }

  /* Светлый ли цвет акцента: на светлом знак должен быть тёмным, иначе
     белая шестерёнка на светлой плашке не видна. Тот же порог, что у
     inkFor в app.js: выбираем, что контрастнее — белое или тёмное. */
  function channel(value) {
    var v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function glyphFor(color) {
    var h = String(color).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(h)) return "#ffffff";
    var num = parseInt(h, 16);
    var r = (num >> 16) & 255, g = (num >> 8) & 255, b = num & 255;
    var lum = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    var onWhite = 1.05 / (lum + 0.05);
    var onBlack = (lum + 0.05) / 0.05;
    return onWhite > onBlack ? "#ffffff" : "#0a0a0c";
  }

  /* Знак сайта для логотипа в шапке и подвале: шестерёнка на плашке цвета
     акцента. Цвет шестерёнки — по контрасту с плашкой: на светлом акценте
     тёмная, на тёмном — белая. Кружок уже, чем у иконки приложения. */
  function logoSvg(color) {
    var ink = glyphFor(color);
    var ray = '<polygon points="' + RAYS.map(function (r) {
      return r.map(function (p) { return p[0] + "," + p[1]; }).join(" ");
    }).join(" ") + '"/>';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">' +
      '<g fill="' + ink + '"><circle cx="256" cy="256" r="150"/>' + ray + '</g>' +
      '<circle cx="256" cy="256" r="78" fill="' + color + '"/></svg>';
  }

  /* Ставит знак сайта во все .brand-mark. Потом приходит база с цветом
     акцента — знак перекрашивается под него. */
  function logo(color) {
    if (!isAccent(color)) return false;
    var src = dataSvg(logoSvg(color.trim()));
    var marks = document.querySelectorAll(".brand-mark");
    var found = false;
    for (var i = 0; i < marks.length; i++) {
      var img = marks[i].querySelector("img");
      if (!img) {
        img = document.createElement("img");
        img.alt = "";
        img.width = 24;
        img.height = 24;
        marks[i].appendChild(img);
      }
      img.setAttribute("src", src);
      var svg = marks[i].querySelector("svg");
      if (svg) svg.setAttribute("hidden", "");
      found = true;
    }
    return found;
  }

  /* Перекрашивает все <link rel="icon">; если их нет — создаёт ссылку. */
  function favicon(color) {
    if (!isAccent(color)) return false;
    var href = dataSvg(iconSvg(color.trim(), false));
    var links = document.querySelectorAll('link[rel~="icon"]');
    if (!links.length) {
      var link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/svg+xml";
      document.head.appendChild(link);
      links = [link];
    }
    for (var i = 0; i < links.length; i++) {
      links[i].setAttribute("href", href);
      if (!links[i].getAttribute("type")) links[i].setAttribute("type", "image/svg+xml");
    }
    return true;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* PNG рисуем сами, а не растрируем SVG: canvas не зависит от загрузки
     картинки и от того, поддержит ли браузер SVG в манифесте. */
  function iconPng(color, size, maskable) {
    try {
      var canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      var ctx = canvas.getContext("2d");
      if (!ctx) return "";
      var scale = size / 512;
      if (maskable) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, size, size);
        ctx.translate(size * 0.1, size * 0.1);
        ctx.scale(0.8, 0.8);
      } else {
        roundRect(ctx, 0, 0, size, size, size * 28 / 512);
        ctx.fillStyle = color;
        ctx.fill();
      }
      ctx.scale(scale, scale);
      ctx.fillStyle = "#0a0a0c";
      ctx.beginPath();
      ctx.arc(256, 256, 150, 0, Math.PI * 2);
      ctx.fill();
      RAYS.forEach(function (ray) {
        ctx.beginPath();
        ray.forEach(function (p, i) { i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
        ctx.closePath();
        ctx.fill();
      });
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(256, 256, 78, 0, Math.PI * 2);
      ctx.fill();
      return canvas.toDataURL("image/png");
    } catch (e) {
      return "";
    }
  }

  var manifestHref = "";

  function setManifest(manifest) {
    var next = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" }));
    var link = document.querySelector('link[rel~="manifest"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "manifest";
      document.head.appendChild(link);
    }
    var prev = manifestHref;
    link.href = next;
    manifestHref = next;
    /* Предыдущий blob освобождаем с запасом: браузер может дочитать его
       асинхронно уже после смены ссылки. */
    if (prev) setTimeout(function () { try { URL.revokeObjectURL(prev); } catch (e) {} }, 60000);
  }

  /* Манифест установки для конкретного сайта: /slug/#zapis, а не корень
     домена, и иконка в цвете оформления этого сайта. */
  function manifest(opts) {
    var o = opts || {};
    var slug = String(o.slug || "").replace(/^\/+|\/+$/g, "");
    if (!slug || typeof document === "undefined") return false;
    var color = isAccent(o.accent) ? o.accent.trim() : "#ff5a1f";
    var name = String(o.name || "Автосервис").trim() || "Автосервис";
    var tagline = String(o.tagline || "").trim();
    var root = location.origin + "/" + encodeURIComponent(slug) + "/";
    var svg = dataSvg(iconSvg(color, false));
    var maskSvg = dataSvg(iconSvg(color, true));
    var png192 = iconPng(color, 192, false);
    var png512 = iconPng(color, 512, false);
    var pngMask = iconPng(color, 512, true);

    var icons = [];
    if (png192) icons.push({ src: png192, sizes: "192x192", type: "image/png", purpose: "any" });
    if (png512) icons.push({ src: png512, sizes: "512x512", type: "image/png", purpose: "any" });
    if (pngMask) icons.push({ src: pngMask, sizes: "512x512", type: "image/png", purpose: "maskable" });
    if (!icons.length) {
      icons = [
        { src: svg, sizes: "any", type: "image/svg+xml", purpose: "any" },
        { src: maskSvg, sizes: "any", type: "image/svg+xml", purpose: "maskable" }
      ];
    }

    var data = {
      id: root,
      name: name,
      short_name: name.length > 12 ? name.slice(0, 12).trim() : name,
      description: tagline || "Запись на ремонт и обслуживание по дням.",
      lang: "ru",
      dir: "ltr",
      start_url: root + "#zapis",
      scope: root,
      display: "standalone",
      display_override: ["standalone", "minimal-ui"],
      orientation: "portrait",
      background_color: "#0a0b0d",
      theme_color: color,
      categories: ["business", "travel", "utilities"],
      icons: icons,
      shortcuts: [
        { name: "Записаться в сервис", short_name: "Запись", url: root + "#zapis", icons: [{ src: png192 || svg, sizes: png192 ? "192x192" : "any", type: png192 ? "image/png" : "image/svg+xml" }] },
        { name: "Услуги и цены", short_name: "Услуги", url: root + "#uslugi", icons: [{ src: png192 || svg, sizes: png192 ? "192x192" : "any", type: png192 ? "image/png" : "image/svg+xml" }] },
        { name: "Контакты", short_name: "Контакты", url: root + "#kontakty", icons: [{ src: png192 || svg, sizes: png192 ? "192x192" : "any", type: png192 ? "image/png" : "image/svg+xml" }] }
      ]
    };
    setManifest(data);

    /* На iOS домашняя иконка берётся из apple-touch-icon, манифест там
       вторичен. PNG 180×180 в цвете сайта. */
    if (png192) {
      var apple = iconPng(color, 180, false);
      if (apple) {
        var link = document.querySelector('link[rel="apple-touch-icon"]');
        if (!link) {
          link = document.createElement("link");
          link.rel = "apple-touch-icon";
          document.head.appendChild(link);
        }
        link.setAttribute("href", apple);
        link.setAttribute("sizes", "180x180");
      }
    }
    return true;
  }

  return { favicon: favicon, logo: logo, manifest: manifest };
})();
