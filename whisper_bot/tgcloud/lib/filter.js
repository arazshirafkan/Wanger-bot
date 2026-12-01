// Content filters for anonymous messages, applied by the recipient's settings: offensive words
// (in all of the bot's languages, plus Finglish — on by default), links and @mentions, phone numbers (on by
// default: pasting someone else's number is a way to harass), and the recipient's own blocked words. A filtered message isn't delivered; it waits in the recipient's "filtered" folder, so a
// false positive is never lost, and the sender isn't told (that would teach abusers to evade).
//
// Evasion handling: letters normalized (Arabic/Persian variants, ё→е, case), zero-width characters
// and tatweel removed, repeated letters squeezed ("fuuuck"), leetspeak (f*ck, 5h1t), Latin
// look-alikes inside Cyrillic words. Short Persian roots are matched as whole words only, because
// e.g. «کس» also means "person" («هیچ کس»). Finglish (Persian in Latin letters) likewise: short words
// whole only, and none of the forms that are everyday words too ("kon", "koni" = do, "migam" = I say).
// Arabic words are matched in their normalized (Persian-letter) form and never where the same letters
// are an everyday Persian word («نیک» = good, «لوطی»). Turkish keeps ı apart from i («sık sık» = often).
// The other Latin-script languages share one list, so a word that is everyday in any of them stays out
// («suka» = "like" in Indonesian, «con» = "with" in Spanish, «bite» in English); Chinese has no spaces,
// so its words are found anywhere in the text.
import { toAsciiDigits } from './util.js';

/** Lowercase, unified letters, no zero-width / diacritics: for search and word matching. */
export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ً-ٰٟـ]/g, '') // harakat, tatweel
    .replace(/[​-‏⁠﻿]/g, '') // zero-width joiners/non-joiners, marks
    .replace(/\u0307/g, '') // the dot "İ" leaves behind once lowercased (i̇ → i)
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i', '*': '' };
const LATIN_TO_CYR = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', u: 'и' };

/** Words of a normalized text. */
function tokens(norm) {
  return norm.split(/[^\p{L}\p{N}*@$!]+/u).filter(Boolean);
}

/** A word as written, and with repeated letters squeezed ("کیییر" → "کیر", "fuuuck" → "fuck"). */
function variants(w) {
  const out = new Set();
  for (const base of [w, w.replace(/^[*@$!]+|[*@$!]+$/g, '')]) { // "bitch!" as well as "$hit"
    const two = base.replace(/(.)\1{2,}/gu, '$1$1');
    out.add(base).add(two).add(two.replace(/(.)\1+/gu, '$1'));
  }
  out.delete('');
  return [...out];
}

const FA_WORDS = new Set([
  'کیر', 'کص', 'کون', 'جنده', 'جندع', 'کونی', 'کیری', 'لاشی', 'جاکش', 'کسکش', 'کصکش', 'کسخل', 'کصخل', 'کسده', 'کصده',
  'حرومزاده', 'حرامزاده', 'مادرجنده', 'ننهجنده', 'خارکسده', 'خوارکسده', 'خارکصده', 'پدرسگ', 'بیناموس', 'دیوث', 'گاییدم',
  'گاییدن', 'میگام', 'بگا', 'تخمی', 'پفیوز', 'کسکشی', 'کیرم', 'کسشر', 'کصشر', 'کسننت', 'کصننت', 'عنتر',
]);
const EN_WORDS = new Set([
  'fuck', 'fucking', 'fucker', 'fucked', 'motherfucker', 'shit', 'bullshit', 'bitch', 'cunt', 'dick', 'dickhead', 'pussy',
  'whore', 'slut', 'bastard', 'asshole', 'faggot', 'fag', 'retard', 'nigger', 'nigga', 'twat', 'wanker', 'cock', 'prick',
  'kys', 'stfu', 'fck', 'fuk', 'shitty', 'bitches',
]);
const EN_STEMS = ['fuck', 'motherf', 'nigger', 'faggot']; // inside longer words too (not "cunt": Scunthorpe)
const FINGLISH_WORDS = new Set(['kos', 'kir', 'kiri', 'kiram', 'kiret', 'kiresh', 'jende', 'jendeh', 'jakesh', 'lashi',
  'dayus', 'dayos', 'binamus', 'binamos', 'gaidam', 'gayidam']);
const FINGLISH_STEMS = ['koskesh', 'kosekesh', 'koskhol', 'kosnan', 'kosmadar', 'kosshe', 'madarjend', 'jendeh',
  'pedarsag', 'pedarsokh', 'pedarsukh', 'haromzad', 'harumzad', 'haramzad', 'kirkhar', 'kiretkhar', 'kirekhar'];
// Two words written apart ("madar jende", "kos nanat"): only these, joined, count.
const FINGLISH_PAIRS = ['kosnan', 'kosmadar', 'kosekesh', 'madarjend', 'pedarsag', 'pedarsokh', 'kirkhar', 'kiretkhar'];
// Roots matched at the start of a word, after an optional prefix. Kept specific on purpose: a bare
// "еб" would hit «себе», «манда» would hit «мандарин».
const RU_ROOTS = ['хуй', 'хуе', 'хуя', 'хуи', 'пизд', 'ебат', 'ебан', 'ебал', 'ебло', 'ебуч', 'ебну', 'бля',
  'сука', 'суки', 'сучк', 'мудак', 'мудил', 'пидор', 'пидар', 'пидр', 'шлюх', 'гандон', 'залуп', 'долбоеб', 'уеб'];
const RU_PREFIXES = ['', 'за', 'на', 'по', 'вы', 'от', 'у', 'до', 'раз', 'рас', 'при', 'пере', 'недо', 'об', 'съ', 'под', 'ах', 'с'];

// Arabic, normalized like everything else (ي→ی, ك→ک, ة→ه, أ→ا). Whole words, then a few roots.
const AR_WORDS = new Set(['کسمک', 'کسختک', 'کسامک', 'شرموط', 'شرموطه', 'شرامیط', 'عاهره', 'منیوک', 'منیوکه', 'متناک', 'متناکه',
  'زب', 'زبی', 'طیز', 'طیزک', 'خول', 'قحبه', 'قحاب', 'عرص', 'معرص', 'منیک', 'نیکک', 'انیکک']);
const AR_STEMS = ['شرموط', 'منیوک', 'متناک', 'قحبه', 'کسمک', 'کسختک'];
const AR_PAIRS = new Set(['کسامک', 'کساختک']); // «کس امک» written apart (exactly: «کس امکان» is Persian)
// Turkish. Marks are folded (ş→s, ğ→g, ç→c, ö→o, ü→u) because people often type without them, but ı stays
// ı; words that would collide with English once folded («göt» → "got", «piç» → "pic") count only as written.
const TR_EXACT = new Set(['göt', 'götü', 'götün', 'piç', 'piçler', 'oç']);
const TR_WORDS = new Set(['sik', 'sikik', 'siktir', 'sikerim', 'sikeyim', 'amk', 'amq', 'aq', 'amcık', 'amcik', 'orospu', 'orosbu',
  'ibne', 'kahpe', 'gavat', 'kaltak', 'yavsak', 'serefsiz', 'yarak', 'yarrak', 'pezevenk', 'gotveren']);
const TR_STEMS = ['siktir', 'sikey', 'siker', 'sikis', 'sikik', 'orospu', 'yarrak', 'pezevenk', 'amcık', 'amcik', 'amınakoy',
  'aminakoy', 'gotveren'];
const TR_PAIRS = ['amınakoy', 'aminakoy', 'ananısik', 'ananisik', 'orospucocu']; // «amına koyayım», «ananı sikeyim»
const foldTr = (w) => w.replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ç/g, 'c').replace(/ö/g, 'o').replace(/ü/g, 'u');

// Spanish, Portuguese, French, German, Indonesian and Uzbek, accents folded («cabrón» → "cabron", ß → ss).
// LAT_EXACT: only as written, because the folded form is an everyday word («coño» → "cono" = cone, «pédé» → "pede" = asks).
const LAT_EXACT = new Set(['coño', 'pédé', 'pédés']);
const LAT_WORDS = new Set([
  'puta', 'putas', 'puto', 'putos', 'mierda', 'joder', 'jodete', 'pendejo', 'pendeja', 'pendejos', 'cabron', 'cabrona', 'cabrones',
  'gilipollas', 'malparido', 'malparida', 'culero', 'culera', 'maricon', 'maricones', 'marica', 'verga', 'chinga', 'chingada',
  'chingado', 'chingar', 'chingue', 'follar', // es
  'caralho', 'caralhos', 'merda', 'foda', 'foder', 'fodase', 'fodido', 'fodida', 'viado', 'arrombado', 'arrombada', 'buceta',
  'cuzao', 'vsf', 'pqp', 'krl', // pt
  'putain', 'pute', 'putes', 'salope', 'salopes', 'salopard', 'connard', 'connarde', 'connasse', 'conne', 'encule', 'enculer',
  'encules', 'enfoire', 'enfoires', 'merde', 'nique', 'niquer', 'niquez', 'ntm', 'batard', // fr
  'scheisse', 'scheiss', 'hure', 'huren', 'fick', 'ficken', 'fickt', 'ficker', 'fickst', 'gefickt', 'fickdich', 'schwuchtel',
  'spast', 'spasti', 'kanake', 'kanaken', 'neger', 'drecksau', 'wixer', 'wixxer', 'votze', // de
  'bangsat', 'bajingan', 'kontol', 'memek', 'ngentot', 'entot', 'jancok', 'jancuk', 'goblok', 'tolol', 'pepek', 'jembut',
  'lonte', 'perek', 'keparat', 'brengsek', // id
  'jalab', 'jalap', 'qanjiq', 'qotoq', 'skay', 'sikay', 'dalbayob', 'dalbayop', 'gandon', 'pidaras', 'pidaraz', 'pidor', 'blyat',
  'жалаб', 'қанжиқ', 'қотоқ', // uz (Latin and Cyrillic)
  'nmsl', 'cnm', // zh, typed in Latin letters
]);
const LAT_STEMS = ['hijueput', 'hijoput', 'hijodeput', 'hijadeput', 'gilipoll', 'malparid', 'chingad', 'caralh', 'arrombad',
  'filhodaput', 'filhadaput', 'encul', 'enfoir', 'connard', 'connass', 'scheiss', 'arschloch', 'hurensohn', 'wichser', 'fotze',
  'schlampe', 'missgeburt', 'ngentot', 'kontol', 'dalbayob'];
const LAT_FOLD = { á: 'a', à: 'a', â: 'a', ä: 'a', ã: 'a', å: 'a', é: 'e', è: 'e', ê: 'e', ë: 'e', í: 'i', ì: 'i', î: 'i', ï: 'i',
  ó: 'o', ò: 'o', ô: 'o', ö: 'o', õ: 'o', ú: 'u', ù: 'u', û: 'u', ü: 'u', ç: 'c', ñ: 'n', ß: 'ss', œ: 'oe', 'ʻ': '', 'ʼ': '', "'": '' };
const foldLat = (w) => w.replace(/[áàâäãåéèêëíìîïóòôöõúùûüçñßœʻʼ']/g, (c) => LAT_FOLD[c]);
// Ukrainian, after the Russian roots: «ї», «і» and «й» spellings (a Latin "i" typed for «і» counts too).
const UK_ROOTS = ['їба', 'йоба', 'йобн', 'підор', 'підар', 'курв', 'довбойоб', 'уйоб'];
const UK_PREFIXES = ['', 'за', 'на', 'по', 'ви', 'від', 'у', 'до', 'роз', 'при', 'пере', 'недо', 'об', 'з', 'під'];
// Chinese (Simplified and Traditional): found anywhere in the text. Only words with no everyday meaning.
const ZH = ['操你', '肏', '屄', '傻逼', '傻b', '煞笔', '他妈的', '他媽的', '妈逼', '媽逼', '妈了个逼', '日你妈', '干你娘', '干你妈',
  '幹你娘', '幹你媽', '婊子', '贱人', '賤人', '狗日的', '王八蛋', '鸡巴', '雞巴', '你妈死了', '草泥马'];
const hasZh = (s) => ZH.some((x) => s.includes(x));

function deleet(w) {
  return w.replace(/[013457@$!*]/g, (c) => LEET[c]);
}

function toCyr(w) {
  return /[а-я]/.test(w) ? w.replace(/[a-z]/g, (c) => LATIN_TO_CYR[c] || c) : w;
}

function offensiveWord(w) {
  if (FA_WORDS.has(w)) return true;
  if (AR_WORDS.has(w) || AR_STEMS.some((s) => w.includes(s))) return true;
  if (TR_EXACT.has(w) || LAT_EXACT.has(w)) return true;
  const tr = deleet(foldTr(w));
  if (TR_WORDS.has(tr) || TR_STEMS.some((s) => tr.includes(s))) return true;
  const lat = deleet(foldLat(w));
  if (LAT_WORDS.has(lat) || LAT_STEMS.some((s) => lat.includes(s))) return true;
  const en = deleet(w);
  if (EN_WORDS.has(en) || EN_STEMS.some((s) => en.includes(s))) return true;
  if (FINGLISH_WORDS.has(en) || FINGLISH_STEMS.some((s) => en.includes(s))) return true;
  const ru = toCyr(en);
  if (!/[а-я]/.test(ru)) return false;
  if (RU_ROOTS.some((root) => RU_PREFIXES.some((p) => ru.startsWith(p + root)))) return true;
  const uk = ru.replace(/i/g, 'і');
  return UK_ROOTS.some((root) => UK_PREFIXES.some((p) => uk.startsWith(p + root)));
}

const offensiveToken = (w) => variants(w).some(offensiveWord);

/** True if the normalized text contains an offensive word in any of the languages. */
export function isOffensive(norm) {
  if (hasZh(norm)) return true;
  const toks = tokens(norm);
  if (toks.some(offensiveToken)) return true;
  for (let i = 0; i + 1 < toks.length; i += 1) {
    const pair = toks[i] + toks[i + 1];
    if (/^[a-z0-9*@$!]+$/.test(pair) && variants(pair).some((v) => FINGLISH_PAIRS.some((s) => deleet(v).includes(s)))) return true;
    if (AR_PAIRS.has(pair)) return true;
    if (variants(pair).some((v) => { const f = deleet(foldTr(v)); return TR_PAIRS.some((s) => f.includes(s)); })) return true;
  }
  // "f u c k" / "к и р" / "傻 逼" spelled with spaces or dots between single letters
  const joined = toks.filter((w) => w.length === 1).join('');
  return (joined.length >= 2 && hasZh(joined)) || (joined.length >= 3 && tokens(joined).some(offensiveToken));
}

const LINK = /(https?:\/\/|www\.|t\.me\/|telegram\.(me|dog)\/|tg:\/\/|\b[a-z0-9-]{2,}\.(com|ir|net|org|me|io|ru|app|link|xyz|info|site|online|top|shop|club)\b|(^|\s)@[a-z][a-z0-9_]{3,})/i;

/** Links or @mentions, in the text or in Telegram's entities. */
export function hasLink(text, entities) {
  if (Array.isArray(entities) && entities.some((e) => ['url', 'text_link', 'mention', 'text_mention'].includes(e.type))) return true;
  return LINK.test(String(text || ''));
}

/**
 * A phone number: an Iranian mobile (09…, +98 9…, 0098 9…) or any international one (+ and 10-14 digits),
 * also written with Persian digits, spaces, dashes, dots or brackets in between.
 */
export function hasPhone(text) {
  const s = toAsciiDigits(String(text || '')).replace(/[\s\-().‌]/g, '');
  return /(?<!\d)(?:\+98|0098|0)9\d{9}(?!\d)/.test(s) || /\+\d{10,14}(?!\d)/.test(s);
}

/** The user's own words: substrings of the normalized text (whole words for 1-2 letters). */
export function hasOwnWord(norm, words) {
  if (!words.length) return false;
  const toks = new Set(tokens(norm).flatMap(variants));
  return words.some((w) => (w.length <= 2 ? toks.has(w) : norm.includes(w)));
}

/** Which filter (if any) hides this message from `owner`: 'offensive' | 'link' | 'phone' | 'word' | null. */
export function filterReason(owner, words, text, entities) {
  const norm = normalize(text);
  if (owner.aFilter && norm && isOffensive(norm)) return 'offensive';
  if (owner.aLinks && hasLink(text, entities)) return 'link';
  if (owner.aPhone && hasPhone(text)) return 'phone';
  if (norm && hasOwnWord(norm, words)) return 'word';
  return null;
}
