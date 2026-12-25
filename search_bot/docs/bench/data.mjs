// Phase 0: a made-up directory (no real channel). Entry number `id` is always the same, so the benchmark on
// this machine and the one on Telegram Serverless (../probe/) use the same data.
import { deletes, words } from './normalize.mjs';

let seed = 7;
export const rnd = () => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
export const reseed = (n) => {
  seed = Math.imul(n, 2654435761) | 0;
};
export const pick = (a) => a[Math.floor(rnd() * a.length)];

export const TOPICS = ['آشپزی گیاهی شیرینی کیک غذا رژیمی دسر نان', 'آموزش زبان انگلیسی آلمانی واژه گرامر مکالمه آیلتس', 'فیلم سریال سینما نقد انیمیشن مستند بازیگر',
  'موسیقی آهنگ سنتی پاپ گیتار پیانو کنسرت', 'برنامه‌نویسی پایتون جاوا وب لینوکس هوش‌مصنوعی کد', 'کتاب رمان داستان شعر ادبیات کتاب‌های‌صوتی', 'عکاسی دوربین طراحی گرافیک نقاشی هنر',
  'سفر گردشگری طبیعت کوهنوردی هتل جاده', 'ورزش فوتبال بدنسازی یوگا دویدن والیبال', 'روانشناسی آرامش مدیتیشن رشد‌فردی خانواده', 'خبر اخبار روز جهان ایران اقتصاد', 'خانه‌داری دکوراسیون گل گیاه باغبانی خیاطی',
  'ماشین خودرو موتور تعمیر رانندگی', 'بازی گیم کنسول موبایل شطرنج', 'علم نجوم فیزیک زیست‌شناسی ریاضی تاریخ'].map((s) => s.split(' '));
const COMMON = 'آموزش رایگان بهترین جدید روزانه فارسی ایرانی نکته‌ها دنیای مجله رسمی دوستداران حرفه‌ای مبتدی'.split(' ');
const AB = 'ابپتجچحخدرزسشعفقکگلمنوهی';
const RARE = Array.from({ length: 60000 }, () => Array.from({ length: 4 + Math.floor(rnd() * 5) }, () => AB[Math.floor(rnd() * AB.length)]).join(''));
const rare = () => RARE[Math.floor(RARE.length * rnd() ** 3)]; // some rare words are much more common than others

/** One made-up entry: { row, w } where row is an `entries` row and w maps each index word to its weight. */
export function entry(id) {
  reseed(id);
  const cat = Math.floor(rnd() * TOPICS.length);
  const T = TOPICS[cat];
  const title = [pick(COMMON), pick(T), rnd() < 0.6 ? rare() : pick(T)].join(' ');
  const about = [pick(T), pick(COMMON), pick(T), rare(), pick(COMMON), rare(), pick(T), rare()].join(' ');
  const keywords = [pick(T), pick(T), rare()].join(' ');
  const members = Math.floor(10 ** (1 + rnd() * 5));
  const r = Math.floor(rnd() * 100);
  const kind = rnd() < 0.7 ? 1 : rnd() < 0.7 ? 2 : 3;
  const size = members < 1000 ? 1 : members < 20000 ? 2 : 3;
  const w = new Map();
  for (const [text, weight] of [[about, 2], [keywords, 6], [title, 8]]) for (const x of words(text)) w.set(x, Math.max(weight, w.get(x) || 0));
  return { row: [id, -1000000000000 - id, `demo_${id}`, kind, cat + 1, 'fa', title, about, keywords, members, r, [...w.keys()].join(' ')], w, r, kind, cat: cat + 1, size };
}

export const typoRows = (term) => (term.length >= 4 ? deletes(term).map((d) => [d, term]) : []);

export const SETS = {
  'one common word': [['آموزش'], ['فارسی'], ['فیلم'], ['کتاب']],
  'two words': [['آشپزی گیاهی'], ['آموزش آلمانی'], ['کتابهای صوتی'], ['نجوم فارسی']],
  'four words': [['آموزش رایگان زبان انگلیسی'], ['بهترین مجله نقد فیلم']],
  typo: [['اشپزی گیاهی'], ['موسیفی'], ['برنامه نویسی پایتوم'], ['فوتبل']],
  'inline, 3 letters typed': [['آشپ'], ['موس'], ['برن'], ['گیا']],
  'filter: small groups': [['آموزش', { kind: 2, size: 1 }], ['فارسی', { kind: 3, size: 1 }], ['فیلم', { cat: 3 }]],
  'nothing found': [['ژژژژژژ'], ['qqqqwwww']],
};
