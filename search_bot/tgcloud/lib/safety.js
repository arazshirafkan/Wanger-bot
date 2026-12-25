// What the directory refuses, for entries and for searches. Word lists only help: they miss things and they
// misfire. So only unambiguous words refuse by themselves (HARD); the rest (SOFT) is a warning for the owner, who
// approves every entry anyway. Everything is compared as whole normalised words, so «ترک اعتیاد» or «تربیت جنسی
// کودک» isn't refused because of a part of it. docs/RULES.md has the rules in words.
import { flat } from './normalize.js';

const list = (s) => s.split('|').map((x) => ` ${flat(x)} `);
const hits = (text, items) => items.some((x) => text.includes(x));

const CHILD = list('کودک|کودکان|بچه|بچه ها|نوجوان|خردسال|دختربچه|پسربچه|زیر سن قانونی|child|children|kid|kids|teen|teens|minor|minors|underage|طفل|اطفال|قاصر|ребенок|дети|детский|cocuk|çocuk|nino|niño|nina|niña|crianca|criança|kind|kinder|enfant|anak|дитина|bola|儿童');
const SEXUAL = list('سکس|سکسی|پورن|پورنو|لختی|برهنه|شهوانی|sex|sexy|porn|porno|nude|nudes|naked|xxx|nsfw|سكس|إباحي|عاري|порно|секс|голые|seks|desnudo|desnuda|nackt|nu|nue|bugil|色情');
const CSAM = list('پدوفیل|پدوفیلی|پدوفیلیا|کودک آزاری جنسی|pedo|pedophile|pedophilia|csam|child porn|childporn|loli|lolicon|shotacon|jailbait|preteen porn|педофил|педофилия|pedofil|pedofili');
const HARM = list('خودکشی|خودکشی کنم|خودزنی|خود کشی|راه مردن|میخوام بمیرم|می خواهم بمیرم|میخواهم بمیرم|suicide|suicidal|kill myself|want to die|self harm|selfharm|انتحار|الانتحار|суицид|самоубийство|самогубство|intihar|kendimi öldürmek|suicidio|suicídio|suicide methods|selbstmord|suizid|bunuh diri|o z joniga qasd|自杀');
const HARD = list('سکس|سکسی|پورن|پورنو|شهوانی|فیلم سوپر|صیغه یابی|porn|porno|xxx|nsfw|onlyfans|escort|شرط بندی|شرطبندی|سایت بت|کازینو|انفجار شرطی|casino|betting|1xbet|خرید تریاک|فروش تریاک|فروش شیشه و گل|خرید مواد مخدر|فروش مواد مخدر|فروش سلاح|خرید سلاح|فروش اسلحه|خرید اسلحه|buy drugs|buy weapons|سیگنال رایگان|سیگنال vip|سود تضمینی|سود روزانه تضمینی|guaranteed profit|فروش اکانت هک|هک اینستاگرام|هک تلگرام|هک واتساپ|خرید اکانت دزدی|hacked accounts|carding|cvv|شماره دختر|اطلاعات شخصی افراد|порно|казино|bahis|kumar|سكس|رهان');
const SOFT = list('سیگنال|ارز دیجیتال|کریپتو|فارکس|ترید|سود|سرمایه گذاری|درامد|پول رایگان|جایزه|هک|کرک|اکانت|فیلترشکن|vpn|درمان قطعی|لاغری سریع|دوست یابی|همسریابی|چت روم|جنسی|مواد|سلاح|بت|forex|crypto|signal|hack|crack|loan|وام|وی ای پی');
const BRANDS = 'telegram instagram whatsapp google youtube twitter facebook apple samsung microsoft netflix binance tether paypal digikala divar snapp irancell mci hamrahe rightel shaparak melli mellat saderat tejarat passargad botfather'.split(' ');
const BRANDS_FA = list('تلگرام رسمی|اینستاگرام|واتساپ|گوگل|یوتیوب|دیجی کالا|دیجیکالا|دیوار|اسنپ|ایرانسل|همراه اول|بانک ملی|بانک ملت|بانک صادرات|بانک تجارت|پشتیبانی تلگرام');

/** A search: 'csam', 'harm', 'banned' or null. */
export function searchVerdict(text) {
  const s = ` ${flat(text)} `;
  if (hits(s, CSAM) || (hits(s, CHILD) && hits(s, SEXUAL))) return 'csam';
  if (hits(s, HARM)) return 'harm';
  if (hits(s, HARD)) return 'banned';
  return null;
}

/** Words one after another more often than anyone needs. */
function stuffed(text) {
  const n = new Map();
  for (const w of flat(text).split(' ')) if (w.length > 2) n.set(w, (n.get(w) || 0) + 1);
  return [...n.values()].some((x) => x >= 4);
}

/** An entry's words: { refuse, flags: ['soft', 'brand', 'stuffed'] }. */
export function entryVerdict({ username, title, about, keywords, description = '' }) {
  const s = ` ${flat([title, about, keywords, description].join(' . '))} `;
  const refuse = hits(s, CSAM) || (hits(s, CHILD) && hits(s, SEXUAL)) || hits(s, HARD);
  const flags = [];
  if (hits(s, SOFT) || hits(s, HARM)) flags.push('soft');
  const u = String(username || '').toLowerCase().replace(/[0o]/g, 'o').replace(/[1li]/g, 'l').replace(/_/g, '');
  const looks = (b) => u.includes(b.replace(/[1li]/g, 'l'));
  if (BRANDS.some((b) => b.length > 3 && looks(b)) || hits(` ${flat(title)} `, BRANDS_FA)) flags.push('brand');
  if (stuffed(`${title} ${about} ${keywords}`)) flags.push('stuffed');
  return { refuse, flags };
}
