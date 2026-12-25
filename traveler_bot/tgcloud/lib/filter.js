// The automatic part of checking a keepsake: links, usernames, phone and card numbers, addresses, ads,
// insults and sexual words. It misses things; the owner's approval is the real gate. Also: words that say
// someone may be in serious trouble, so the bot drops the character (it can't catch every wording).
import { asciiDigits, charLength } from './core/text.js';

const strip = (s) => asciiDigits(s).normalize('NFKC').replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD\u0640]/g, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase();

const LINK = /https?:|www\.|t\.me|telegram\.(me|dog)|[a-z0-9-]{2,}\s?(\.|\[\.\]|\(dot\)|\bdot\b)\s?(com|net|org)\b|[a-z0-9-]{2,}\.(ir|ru|io|me|co|info|xyz|site|shop|online|link|app|uz|ua|de|fr|es|br|tr|id|cn|top|club|live|tv|gg|ly)\b|\w@\w|(^|[^\w])@\w{3,}|\/\/\w/;
const ADDRESS = /پلاک\s*\d|کد ?پستی|واحد\s*\d+|شارع\s.{2,30}\d|رقم الهاتف|\b\d+\s+\w+\s+(street|st\.|road|rd\.|avenue|ave\.?)\b|\b(calle|rua|rue|jalan|jl\.)\s.{2,30}\d|(straße|strasse)\s*\d|улиц[аеу]\s.{2,30}\d|ул\.\s.{2,30}\d|вул(\.|иц)\S*\s.{2,30}\d|sokak\D{0,12}\d|\d+\s?号|ko.chasi\D{0,12}\d/;
const AD = /تخفیف ویژه|خرید فوری|فروش ویژه|کانال ما|عضو (کانال|گروه)|کسب درآمد|شرط ?بندی|اشترك في|قناتنا|خصم خاص|subscribe|join (my|our) (channel|group)|promo ?code|buy now|casino|crypto signal|подпишись|подписывай|наш(ем|его)? канал|казино|скидк|промокод|підпишись|підписуй|знижк|suscr[ií]bete|descuento|nuestro canal|abonnez|inscreva-se|desconto|unser(em|en)? kanal|rabattcode|kanalımız|indirim kodu|abone ol|kanalimiz|obuna bo|diskon|gabung (grup|channel)|加群|优惠码|关注我们|微信|赌场/;
const RUDE = new RegExp([
  '(^|\\s)کیر(ی|م|ت|\\s|$)', 'کس ?کش', 'کس ?ننه', '(^|\\s)جنده', '(^|\\s)کونی', 'گاییدن', 'گایید', 'حرومزاده', 'حرامزاده', 'سکس(ی|\\s|$)', 'پورن', '(^|\\s)لاشی', 'بی ?ناموس',
  'شرموط', 'قحبة', 'کس ام', 'منیوک', 'اباحی', 'fuck', 'cunt', 'bitch', 'nigg', 'faggot', 'whore', 'porn', '\\bsex', 'blowjob', '\\bdick\\b', 'pussy', '\\bcock\\b', '\\brap(e|ed|ist)\\b',
  'ху[йеяё]', 'пизд', '(^|[^а-яё])[её]б', '(^|[^а-яё])бля(д|т|[^а-яё]|$)', 'муда[кч]', '(^|[^а-яёіїєґ])порн', 'секс', 'шлюх', 'пид[оа]р', 'хуї', 'курв', 'повія', 'mierda', '\\bput[ao]s?\\b', 'cabr[oó]n', 'follar', 'coño', 'porno', 'sexo', 'maric[oó]n',
  'putain', 'salope', 'encul', 'connard', '\\bputes?\\b', '\\bsexe', 'caralho', 'porra', 'foder', 'foda', '\\bviado', 'buceta', 'ficken', 'fotze', 'hurensohn', 'schlampe', 'wichs', 'arschloch',
  'orospu', 'siktir', 'sikey', '(^|\\s)amına', 'piç', 'yarrak', 'seks', 'kontol', 'memek', 'ngentot', 'bangsat', 'bokep', 'pelacur', 'jalab', 'qotoq', 'sikaman', 'onangni', 'fohisha',
  '操你', '傻逼', '他妈', '婊子', '鸡巴', '色情', '做爱', '裸照',
].join('|'));

/** Why a keepsake can't be taken: 'long' | 'link' | 'phone' | 'address' | 'ad' | 'rude', or null when it looks fine. */
export function problem(text, max) {
  if (charLength(text) > max) return 'long';
  const s = strip(text);
  if (LINK.test(s)) return 'link';
  if (/(\+|00)?\d([\s\-().]{0,2}\d){6,}/.test(s)) return 'phone';
  if (ADDRESS.test(s)) return 'address';
  if (AD.test(s)) return 'ad';
  if (RUDE.test(s)) return 'rude';
  return null;
}

const TROUBLE = new RegExp([
  'خودکشی', 'خودم رو (بکشم|میکشم|می ?کشم)', 'خودمو (بکشم|میکشم|می ?کشم)', 'نمی ?خوا(م|هم) زنده', 'دیگه نمی ?خوا(م|هم) باشم', 'کتکم می ?زن', 'خودزنی',
  'انتحار', 'اقتل نفسی', 'سانتحر', 'لا ارید ان اعیش', 'kill myself', 'killing myself', 'suicid', 'want to die', 'wanna die', 'end my life', 'hurt myself', 'don.?t want to live',
  'самоуби', 'покончить с собой', 'не хочу жить', 'хочу умереть', 'убить себя', 'самогуб', 'не хочу жити', 'хочу померти', 'вбити себе', 'suicidarme', 'matarme', 'quiero morir', 'no quiero vivir',
  'me suicider', 'me tuer', 'envie de mourir', 'veux mourir', 'veux plus vivre', 'me matar', 'suicíd', 'quero morrer', 'não quero (mais )?viver', 'selbstmord', 'suizid', 'mich umbringen', 'will sterben', 'nicht mehr leben',
  'intihar', 'kendimi öldür', 'ölmek istiyorum', 'yaşamak istemiyorum', 'bunuh diri', 'ingin mati', 'pengen mati', 'mau mati', 'oʻzimni oʻldir', "o['‘’`]zimni o['‘’`]ldir", 'yashashni xohlamayman', 'oʻlgim kel', "o['‘’`]lgim kel",
  '自杀', '不想活', '想死', '自残', '结束生命',
].join('|'));
export const inTrouble = (text) => TROUBLE.test(strip(text));
