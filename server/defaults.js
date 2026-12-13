"use strict";

/* Настройки по умолчанию. Сервер — источник истины; те же значения лежат
   в app.js как офлайн-фолбэк. */
const DEFAULTS = {
  name: "Гарант авто",
  tagline: "Ремонт и обслуживание автомобилей",
  phone: "+7 (495) 857-01-21",
  address: "Москва, улица Адмирала Корнилова, вл1а ст5",
  hours: "Ежедневно 9:00–20:00",
  telegram: "https://t.me/+79686073131",
  gis: "https://2gis.com/firm/70000001048812984",
  accent: "#ff5a1f",
  hero: "assets/photos/hero-workshop.jpg",
  services: [
    { id: "s1", name: "Компьютерная диагностика", desc: "Причина неисправности и смета ремонта.", price: "от 1 500 ₽", photo: "assets/photos/srv-diagnostic.jpg" },
    { id: "s2", name: "Техническое обслуживание", desc: "Масло, фильтры и технические жидкости.", price: "от 800 ₽", photo: "assets/photos/srv-oil.jpg" },
    { id: "s3", name: "Ремонт ходовой и подвески", desc: "Амортизаторы, рычаги, стойки, подшипники.", price: "от 2 500 ₽", photo: "assets/photos/srv-suspension.jpg" },
    { id: "s4", name: "Развал-схождение", desc: "Углы установки колёс на стенде.", price: "от 2 000 ₽", photo: "assets/photos/srv-alignment.jpg" },
    { id: "s5", name: "Ремонт АКПП и МКПП", desc: "Диагностика и ремонт АКПП и МКПП.", price: "от 15 000 ₽", photo: "assets/photos/srv-gearbox.jpg" },
    { id: "s6", name: "Кузовной ремонт", desc: "Геометрия, покраска, устранение вмятин.", price: "от 8 000 ₽", photo: "assets/photos/srv-body.jpg" }
  ]
};

module.exports = { DEFAULTS };
