// The 20 categories. Their names are texts (cat_1 … cat_20); the words here connect a search to a category (for
// "related categories" when nothing is found) and go into the index of every entry of that category.
export const CATS = [
  [1, '📰', 'خبر اخبار رسانه روزنامه news'],
  [2, '🗣', 'زبان انگلیسی آلمانی فرانسوی ترکی آیلتس تافل مکالمه گرامر لغت english ielts language'],
  [3, '🎓', 'درس دانشگاه مدرسه کنکور جزوه دانشجو امتحان معلم study'],
  [4, '💻', 'فناوری تکنولوژی برنامه‌نویسی کد پایتون هوش‌مصنوعی موبایل کامپیوتر لینوکس programming tech ai'],
  [5, '🔬', 'علم دانستنی نجوم فیزیک شیمی زیست تاریخ ریاضی science'],
  [6, '📚', 'کتاب شعر رمان داستان ادبیات book'],
  [7, '🎬', 'فیلم سریال سینما انیمیشن مستند movie'],
  [8, '🎵', 'موسیقی آهنگ پادکست ساز گیتار پیانو music podcast'],
  [9, '🎨', 'هنر عکس عکاسی طراحی گرافیک نقاشی والپیپر design art photo'],
  [10, '🎮', 'بازی گیم کنسول شطرنج game'],
  [11, '😂', 'طنز سرگرمی میم معما جوک خنده fun meme'],
  [12, '⚽️', 'ورزش فوتبال بدنسازی تناسب‌اندام یوگا والیبال sport'],
  [13, '🩺', 'سلامت روانشناسی روان تغذیه پزشکی آرامش health'],
  [14, '🍲', 'آشپزی غذا شیرینی کیک نوشیدنی دسر cooking food'],
  [15, '🏡', 'خانه دکوراسیون باغبانی گل گیاه خیاطی مد لباس حیوان‌خانگی گربه سگ home'],
  [16, '👨‍👩‍👧', 'خانواده فرزند کودک بارداری تربیت مادر family'],
  [17, '✈️', 'سفر گردشگری طبیعت کوهنوردی شهر travel'],
  [18, '💼', 'کار کسب‌وکار استخدام شغل اقتصاد مهارت بازاریابی job business'],
  [19, '🛍', 'خرید فروشگاه تخفیف خودرو ماشین موتور shop car'],
  [20, '🕊', 'جامعه سیاست سیاسی مذهب مذهبی فرهنگ دین society'],
];
export const NO_SUGGEST = 20; // never in "a good channel" or "gems"
export const isCat = (n) => Number.isInteger(n) && n >= 1 && n <= CATS.length;
export const catEmoji = (n) => (CATS[n - 1] || [])[1] || '';
export const catWords = (n) => (CATS[n - 1] || [])[2] || '';
export const KIND_EMOJI = { 1: '📢', 2: '👥', 3: '🤖' };
