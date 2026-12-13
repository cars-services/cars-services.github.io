"use strict";

/* Настройки по умолчанию для локального сервера: демо-данные,
   а не чей-то реальный сайт. В бою всё приходит из базы. */
const DEFAULTS = {
  name: "Демо-сервис",
  tagline: "Ремонт и обслуживание автомобилей",
  phone: "+7 (900) 000-00-00",
  address: "Москва, Демо-улица, 1",
  hours: "Ежедневно 9:00–20:00",
  telegram: "",
  gis: "",
  accent: "#ff5a1f",
  hero: "assets/photos/hero-workshop.jpg",
  services: [
    { id: "s1", name: "Диагностика", desc: "Поиск неисправности и смета.", price: "от 1 500 ₽", photo: "assets/photos/srv-diagnostic.jpg" },
    { id: "s2", name: "Техническое обслуживание", desc: "Масло, фильтры, жидкости.", price: "от 800 ₽", photo: "assets/photos/srv-oil.jpg" },
    { id: "s3", name: "Ходовая часть", desc: "Подвеска, стойки, рычаги.", price: "от 2 500 ₽", photo: "assets/photos/srv-suspension.jpg" },
    { id: "s4", name: "Развал-схождение", desc: "Углы установки колёс.", price: "от 2 000 ₽", photo: "assets/photos/srv-alignment.jpg" },
    { id: "s5", name: "АКПП и МКПП", desc: "Диагностика и ремонт.", price: "от 15 000 ₽", photo: "assets/photos/srv-gearbox.jpg" },
    { id: "s6", name: "Кузовной ремонт", desc: "Геометрия, покраска, вмятины.", price: "от 8 000 ₽", photo: "assets/photos/srv-body.jpg" }
  ]
};

module.exports = { DEFAULTS };
