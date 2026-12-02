// Структуровані дані Schema.org (JSON-LD) про компанію: бренд, шоурум, сайт.
// Пов'язані через стабільні @id — однакові на головній, /shourum і /pro-nas.
// Лише підтверджені дані: без рейтингів, відгуків і вигаданих характеристик.
import { GOOGLE_RATING } from "./brand";

const SITE = "https://www.svitloplaza.store";
export const ORG_ID = `${SITE}/#organization`;
export const STORE_ID = `${SITE}/#store`;
export const WEBSITE_ID = `${SITE}/#website`;

export const GEO = { lat: 49.4290939, lng: 32.0783016 };
const MAPS = GOOGLE_RATING.url; // профіль у Google Maps («Світло Плаза (SvitloPlaza ex. Світло Стиль)»)
const PHONE = "+380983836014";
const EMAIL = "svitloplaza@gmail.com";
const LOGO = { "@type": "ImageObject", "@id": `${SITE}/#logo`, url: `${SITE}/brand/logo.png`, contentUrl: `${SITE}/brand/logo.png`, width: 1120, height: 194, caption: "Svitlo Plaza" };
export const OG_IMAGE = `${SITE}/brand/og-home.jpg`;

/** Офіційні соцмережі (таблиця social_accounts) + Google Maps. */
const SAME_AS = [
  "https://www.instagram.com/svitloplaza.insta",
  "https://www.facebook.com/svitloplazafb",
  "https://www.youtube.com/@SvitloPlazaStore",
  "https://www.tiktok.com/@svitloplaza.tiktok",
  "https://t.me/svitlo_plaza",
  MAPS,
];

export const DESCRIPTION =
  "Svitlo Plaza — спеціалізований магазин і шоурум сучасного освітлення в Черкасах. Декоративне, технічне, архітектурне, трекове й розумне освітлення, LED-стрічки: люстри, підвісні світильники, бра, стельові, настільні, торшери й вуличне світло. Співпрацюємо з дизайнерами інтер'єру та архітекторами. Доставка по Україні.";

const KNOWS_ABOUT = [
  "Декоративне освітлення", "Технічне освітлення", "Архітектурне освітлення", "Трекове освітлення",
  "Розумне освітлення", "LED-стрічки", "Люстри", "Підвісні світильники", "Бра", "Стельові світильники",
  "Настільні лампи", "Торшери", "Вуличне освітлення", "Підбір освітлення для дизайнерів і архітекторів",
];

const ADDRESS = {
  "@type": "PostalAddress", streetAddress: "вул. Кривалівська, 38", addressLocality: "Черкаси",
  addressRegion: "Черкаська область", postalCode: "18000", addressCountry: "UA",
};

const ORGANIZATION = {
  "@type": "Organization", "@id": ORG_ID,
  name: "Svitlo Plaza", alternateName: ["Світло Плаза", "SvitloPlaza", "Світло Стиль"],
  url: SITE, logo: LOGO, image: OG_IMAGE, description: DESCRIPTION,
  email: EMAIL, telephone: PHONE, address: ADDRESS,
  legalName: "ФОП Савченко Вадим Іванович", taxID: "2404208952",
  areaServed: { "@type": "Country", name: "Україна" },
  knowsAbout: KNOWS_ABOUT, sameAs: SAME_AS,
  contactPoint: { "@type": "ContactPoint", contactType: "customer service", telephone: PHONE, email: EMAIL, availableLanguage: ["uk"], areaServed: "UA" },
  department: { "@id": STORE_ID },
};

const STORE = {
  "@type": "Store", "@id": STORE_ID,
  name: "Svitlo Plaza", alternateName: ["Світло Плаза", "Шоурум освітлення Svitlo Plaza"],
  url: `${SITE}/shourum`, logo: LOGO, image: OG_IMAGE, description: DESCRIPTION,
  telephone: PHONE, email: EMAIL, address: ADDRESS,
  geo: { "@type": "GeoCoordinates", latitude: GEO.lat, longitude: GEO.lng },
  openingHoursSpecification: [{
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], opens: "09:00", closes: "17:00",
  }],
  hasMap: MAPS, sameAs: SAME_AS,
  areaServed: [{ "@type": "City", name: "Черкаси" }, { "@type": "Country", name: "Україна" }],
  knowsAbout: KNOWS_ABOUT, currenciesAccepted: "UAH", priceRange: "₴₴",
  legalName: "ФОП Савченко Вадим Іванович", taxID: "2404208952",
  parentOrganization: { "@id": ORG_ID }, brand: { "@id": ORG_ID },
};

const WEBSITE = {
  "@type": "WebSite", "@id": WEBSITE_ID,
  url: SITE, name: "Svitlo Plaza", alternateName: "svitloplaza.store",
  description: "Інтернет-магазин світильників Svitlo Plaza: каталог люстр, підвісних світильників, бра, торшерів і вуличного світла з доставкою по Україні.",
  inLanguage: "uk-UA", publisher: { "@id": ORG_ID },
};

/** Головна: усі три сутності одним @graph. */
export const HOME_LD = { "@context": "https://schema.org", "@graph": [ORGANIZATION, STORE, WEBSITE] };
/** /shourum і /pro-nas: шоурум + бренд (ті самі @id). */
export const STORE_LD = { "@context": "https://schema.org", "@graph": [STORE, ORGANIZATION] };

/** Безпечний рядок для <script type="application/ld+json">. */
export const ldJson = (x: unknown) => JSON.stringify(x).replace(/</g, "\\u003c");
