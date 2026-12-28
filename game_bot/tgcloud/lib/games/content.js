/*
 * What the party games talk about, in four languages (en | fr | ru | fa), written for this bot. The state of a
 * game holds only numbers of lines here, so that every player reads the game in their own language.
 */
const LANG = { en: 0, fr: 1, ru: 2, fa: 3 };
const table = (text) => text.trim().split('\n').map((l) => l.split('|').map((x) => x.trim()));
/* The text of a line in a language. */
export const say = (row, lang) => row[LANG[lang] || 0];

/* flag, area (thousand km²), then the country and its capital in each language */
const LANDS = table(`
🇫🇷 | 644 | France | France | Франция | فرانسه | Paris | Paris | Париж | پاریس
🇮🇷 | 1648 | Iran | Iran | Иран | ایران | Tehran | Téhéran | Тегеран | تهران
🇷🇺 | 17098 | Russia | Russie | Россия | روسیه | Moscow | Moscou | Москва | مسکو
🇬🇧 | 244 | United Kingdom | Royaume-Uni | Великобритания | بریتانیا | London | Londres | Лондон | لندن
🇩🇪 | 358 | Germany | Allemagne | Германия | آلمان | Berlin | Berlin | Берлин | برلین
🇮🇹 | 301 | Italy | Italie | Италия | ایتالیا | Rome | Rome | Рим | رم
🇪🇸 | 506 | Spain | Espagne | Испания | اسپانیا | Madrid | Madrid | Мадрид | مادرید
🇵🇹 | 92 | Portugal | Portugal | Португалия | پرتغال | Lisbon | Lisbonne | Лиссабон | لیسبون
🇬🇷 | 132 | Greece | Grèce | Греция | یونان | Athens | Athènes | Афины | آتن
🇹🇷 | 784 | Turkey | Turquie | Турция | ترکیه | Ankara | Ankara | Анкара | آنکارا
🇪🇬 | 1002 | Egypt | Égypte | Египет | مصر | Cairo | Le Caire | Каир | قاهره
🇯🇵 | 378 | Japan | Japon | Япония | ژاپن | Tokyo | Tokyo | Токио | توکیو
🇨🇳 | 9597 | China | Chine | Китай | چین | Beijing | Pékin | Пекин | پکن
🇮🇳 | 3287 | India | Inde | Индия | هند | New Delhi | New Delhi | Нью-Дели | دهلی نو
🇧🇷 | 8516 | Brazil | Brésil | Бразилия | برزیل | Brasília | Brasilia | Бразилиа | برازیلیا
🇦🇷 | 2780 | Argentina | Argentine | Аргентина | آرژانتین | Buenos Aires | Buenos Aires | Буэнос-Айрес | بوئنوس آیرس
🇨🇦 | 9985 | Canada | Canada | Канада | کانادا | Ottawa | Ottawa | Оттава | اتاوا
🇺🇸 | 9834 | United States | États-Unis | США | آمریکا | Washington | Washington | Вашингтон | واشنگتن
🇲🇽 | 1964 | Mexico | Mexique | Мексика | مکزیک | Mexico City | Mexico | Мехико | مکزیکوسیتی
🇦🇺 | 7692 | Australia | Australie | Австралия | استرالیا | Canberra | Canberra | Канберра | کانبرا
🇳🇱 | 42 | Netherlands | Pays-Bas | Нидерланды | هلند | Amsterdam | Amsterdam | Амстердам | آمستردام
🇧🇪 | 31 | Belgium | Belgique | Бельгия | بلژیک | Brussels | Bruxelles | Брюссель | بروکسل
🇨🇭 | 41 | Switzerland | Suisse | Швейцария | سوئیس | Bern | Berne | Берн | برن
🇦🇹 | 84 | Austria | Autriche | Австрия | اتریش | Vienna | Vienne | Вена | وین
🇵🇱 | 313 | Poland | Pologne | Польша | لهستان | Warsaw | Varsovie | Варшава | ورشو
🇸🇪 | 450 | Sweden | Suède | Швеция | سوئد | Stockholm | Stockholm | Стокгольм | استکهلم
🇳🇴 | 385 | Norway | Norvège | Норвегия | نروژ | Oslo | Oslo | Осло | اسلو
🇫🇮 | 338 | Finland | Finlande | Финляндия | فنلاند | Helsinki | Helsinki | Хельсинки | هلسینکی
🇩🇰 | 43 | Denmark | Danemark | Дания | دانمارک | Copenhagen | Copenhague | Копенгаген | کپنهاگ
🇮🇪 | 70 | Ireland | Irlande | Ирландия | ایرلند | Dublin | Dublin | Дублин | دوبلین
🇮🇸 | 103 | Iceland | Islande | Исландия | ایسلند | Reykjavik | Reykjavik | Рейкьявик | ریکیاویک
🇺🇦 | 604 | Ukraine | Ukraine | Украина | اوکراین | Kyiv | Kiev | Киев | کی‌یف
🇭🇺 | 93 | Hungary | Hongrie | Венгрия | مجارستان | Budapest | Budapest | Будапешт | بوداپست
🇨🇿 | 79 | Czechia | Tchéquie | Чехия | چک | Prague | Prague | Прага | پراگ
🇰🇷 | 100 | South Korea | Corée du Sud | Южная Корея | کره جنوبی | Seoul | Séoul | Сеул | سئول
🇹🇭 | 513 | Thailand | Thaïlande | Таиланд | تایلند | Bangkok | Bangkok | Бангкок | بانکوک
🇻🇳 | 331 | Vietnam | Viêt Nam | Вьетнам | ویتنام | Hanoi | Hanoï | Ханой | هانوی
🇮🇩 | 1905 | Indonesia | Indonésie | Индонезия | اندونزی | Jakarta | Jakarta | Джакарта | جاکارتا
🇮🇶 | 438 | Iraq | Irak | Ирак | عراق | Baghdad | Bagdad | Багдад | بغداد
🇸🇦 | 2150 | Saudi Arabia | Arabie saoudite | Саудовская Аравия | عربستان | Riyadh | Riyad | Эр-Рияд | ریاض
🇦🇫 | 653 | Afghanistan | Afghanistan | Афганистан | افغانستان | Kabul | Kaboul | Кабул | کابل
🇲🇦 | 447 | Morocco | Maroc | Марокко | مراکش | Rabat | Rabat | Рабат | رباط
🇰🇪 | 580 | Kenya | Kenya | Кения | کنیا | Nairobi | Nairobi | Найроби | نایروبی
🇨🇺 | 110 | Cuba | Cuba | Куба | کوبا | Havana | La Havane | Гавана | هاوانا
🇵🇪 | 1285 | Peru | Pérou | Перу | پرو | Lima | Lima | Лима | لیما
🇨🇱 | 756 | Chile | Chili | Чили | شیلی | Santiago | Santiago | Сантьяго | سانتیاگو
`);
export const COUNTRIES = LANDS.map((r) => ({ flag: r[0], area: Number(r[1]), name: r.slice(2, 6), capital: r.slice(6, 10) }));

/* Is it true? The answers are kept with the rules (party.js), not here. */
export const FACTS = table(`
Honey can stay good for thousands of years. | Le miel peut se garder des milliers d'années. | Мёд может храниться тысячи лет. | عسل می‌تواند هزاران سال سالم بماند.
An octopus has three hearts. | Une pieuvre a trois cœurs. | У осьминога три сердца. | هشت‌پا سه قلب دارد.
The Sun is a planet. | Le Soleil est une planète. | Солнце это планета. | خورشید یک سیاره است.
Bats are blind. | Les chauves-souris sont aveugles. | Летучие мыши слепые. | خفاش‌ها کور هستند.
Bananas are berries. | Les bananes sont des baies. | Банан с точки зрения ботаники ягода. | موز از نظر گیاه‌شناسی یک توت است.
A day on Venus is longer than its year. | Un jour sur Vénus dure plus que son année. | День на Венере длиннее её года. | یک روز زهره از سالش بلندتر است.
Penguins live at the North Pole. | Les manchots vivent au pôle Nord. | Пингвины живут на Северном полюсе. | پنگوئن‌ها در قطب شمال زندگی می‌کنند.
A snail can have thousands of teeth. | Un escargot peut avoir des milliers de dents. | У улитки могут быть тысячи зубов. | حلزون می‌تواند هزاران دندان داشته باشد.
Water boils at a lower temperature on a high mountain. | L'eau bout à plus basse température en haute montagne. | Высоко в горах вода кипит при меньшей температуре. | آب بالای کوه بلند در دمای کمتری می‌جوشد.
Sharks are mammals. | Les requins sont des mammifères. | Акулы млекопитающие. | کوسه‌ها پستاندارند.
The human body has 206 bones when grown up. | Le corps adulte compte 206 os. | У взрослого человека 206 костей. | بدن آدم بزرگسال ۲۰۶ استخوان دارد.
Gold is lighter than water. | L'or est plus léger que l'eau. | Золото легче воды. | طلا از آب سبک‌تر است.
Chess has 64 squares. | Un échiquier a 64 cases. | На шахматной доске 64 клетки. | صفحه‌ی شطرنج ۶۴ خانه دارد.
Spiders are insects. | Les araignées sont des insectes. | Пауки это насекомые. | عنکبوت‌ها حشره‌اند.
Sound travels faster in water than in air. | Le son va plus vite dans l'eau que dans l'air. | Звук в воде быстрее, чем в воздухе. | صدا در آب سریع‌تر از هوا حرکت می‌کند.
The Moon gives off its own light. | La Lune produit sa propre lumière. | Луна светит своим светом. | ماه از خودش نور دارد.
A marathon is a bit more than 42 kilometres. | Un marathon fait un peu plus de 42 kilomètres. | Марафон чуть больше 42 километров. | ماراتن کمی بیشتر از ۴۲ کیلومتر است.
Ostriches can fly short distances. | Les autruches peuvent voler sur de courtes distances. | Страусы могут немного летать. | شترمرغ می‌تواند مسیر کوتاهی پرواز کند.
Hot water has no taste of salt because salt can't dissolve in it. | Le sel ne se dissout pas dans l'eau chaude. | Соль не растворяется в горячей воде. | نمک در آب داغ حل نمی‌شود.
Koalas sleep most of the day. | Les koalas dorment presque toute la journée. | Коалы спят почти весь день. | کوالا بیشتر روز را می‌خوابد.
Mount Everest is the highest mountain above the sea. | L'Everest est la plus haute montagne au-dessus de la mer. | Эверест самая высокая гора над уровнем моря. | اورست بلندترین کوه از سطح دریاست.
Goldfish forget everything after three seconds. | Un poisson rouge oublie tout en trois secondes. | Золотая рыбка всё забывает за три секунды. | ماهی قرمز بعد از سه ثانیه همه‌چیز را فراموش می‌کند.
Lightning can strike the same place twice. | La foudre peut frapper deux fois au même endroit. | Молния может ударить дважды в одно место. | صاعقه می‌تواند دو بار به یک جا بزند.
A blue whale is the largest animal ever known. | La baleine bleue est le plus grand animal connu. | Синий кит самое большое известное животное. | نهنگ آبی بزرگ‌ترین جانور شناخته‌شده است.
Saturn is the only planet with rings. | Saturne est la seule planète avec des anneaux. | Кольца есть только у Сатурна. | فقط زحل حلقه دارد.
Cows have four parts in their stomach. | L'estomac d'une vache a quatre parties. | Желудок коровы из четырёх частей. | معده‌ی گاو چهار بخش دارد.
Diamonds are made of carbon. | Les diamants sont faits de carbone. | Алмазы состоят из углерода. | الماس از کربن ساخته شده است.
Sugar makes children run wild, science has proved it. | La science a prouvé que le sucre excite les enfants. | Наука доказала, что от сахара дети бесятся. | علم ثابت کرده شکر بچه‌ها را بیش‌فعال می‌کند.
The heart of a shrimp is in its head. | Le cœur d'une crevette est dans sa tête. | Сердце креветки находится в голове. | قلب میگو در سرش است.
Glass is made from sand. | Le verre est fait avec du sable. | Стекло делают из песка. | شیشه را از شن می‌سازند.
Africa is a country. | L'Afrique est un pays. | Африка это страна. | آفریقا یک کشور است.
A football match lasts ninety minutes. | Un match de football dure quatre-vingt-dix minutes. | Футбольный матч длится девяносто минут. | بازی فوتبال نود دقیقه است.
Polar bears have black skin under their fur. | L'ours polaire a la peau noire sous la fourrure. | Под мехом у белого медведя чёрная кожа. | خرس قطبی زیر موهایش پوست سیاه دارد.
Tomatoes came to Europe from America. | Les tomates sont venues d'Amérique en Europe. | Помидоры попали в Европу из Америки. | گوجه‌فرنگی از آمریکا به اروپا آمد.
Snakes can't hear anything at all. | Les serpents n'entendent rien du tout. | Змеи совсем ничего не слышат. | مارها اصلاً چیزی نمی‌شنوند.
A leap year has 366 days. | Une année bissextile a 366 jours. | В високосном году 366 дней. | سال کبیسه ۳۶۶ روز دارد.
Butterflies taste with their feet. | Les papillons goûtent avec leurs pattes. | Бабочки чувствуют вкус лапками. | پروانه با پایش مزه را می‌فهمد.
The Great Wall of China is easy to see from the Moon. | La Grande Muraille se voit facilement depuis la Lune. | Китайскую стену легко увидеть с Луны. | دیوار چین از ماه به‌راحتی دیده می‌شود.
Coffee is made from the seeds of a fruit. | Le café vient des graines d'un fruit. | Кофе делают из семян плода. | قهوه از دانه‌ی یک میوه درست می‌شود.
A strawberry carries its seeds on the outside. | La fraise porte ses graines à l'extérieur. | У клубники семена снаружи. | دانه‌های توت‌فرنگی بیرونش است.
`);

/* Prompts with a gap (___), and cards to fill it with. */
export const PROMPTS = table(`
The secret of a happy family is ___. | Le secret d'une famille heureuse, c'est ___. | Секрет счастливой семьи: ___. | راز یک خانواده‌ی خوشبخت: ___.
Doctors now say you should start the day with ___. | Les médecins conseillent de commencer la journée par ___. | Врачи советуют начинать день так: ___. | پزشک‌ها می‌گویند روز را باید با این شروع کرد: ___.
I opened the fridge at midnight and found ___. | J'ai ouvert le frigo à minuit et j'ai trouvé ___. | Открываю в полночь холодильник, а там ___. | نصف‌شب در یخچال را باز کردم و دیدم: ___.
The new sport at the Olympic Games: ___. | La nouvelle épreuve des Jeux olympiques : ___. | Новый вид спорта на Олимпиаде: ___. | رشته‌ی تازه‌ی المپیک: ___.
My cat is planning ___. | Mon chat prépare ___. | Мой кот замышляет ___. | گربه‌ام دارد نقشه می‌کشد برای: ___.
The teacher took away my phone and gave me ___. | Le prof a pris mon téléphone et m'a donné ___. | Учитель забрал телефон и дал мне взамен: ___. | معلم گوشی‌ام را گرفت و به جایش داد: ___.
The first thing aliens will ask us about is ___. | La première question des extraterrestres : ___. | Первое, о чём спросят инопланетяне: ___. | اولین چیزی که آدم‌فضایی‌ها می‌پرسند: ___.
What really killed the dinosaurs? ___. | Ce qui a vraiment tué les dinosaures : ___. | Что на самом деле погубило динозавров? ___. | واقعاً چه چیزی دایناسورها را نابود کرد؟ ___.
Grandma's soup has one secret ingredient: ___. | La soupe de mamie a un ingrédient secret : ___. | Секрет бабушкиного супа: ___. | راز سوپ مادربزرگ: ___.
On my first day at work they asked me for ___. | Le premier jour au travail, on m'a demandé ___. | В первый день на работе с меня спросили ___. | روز اول کار از من خواستند: ___.
Nothing says "I love you" like ___. | Rien ne dit « je t'aime » comme ___. | Лучшее признание в любви: ___. | هیچ‌چیز مثل این نمی‌گوید «دوستت دارم»: ___.
The museum's strangest exhibit: ___. | L'objet le plus étrange du musée : ___. | Самый странный экспонат музея: ___. | عجیب‌ترین چیز موزه: ___.
This year's fashion is all about ___. | Cette année, la mode, c'est ___. | В этом году в моде ___. | مُد امسال: ___.
I was late because of ___. | Je suis en retard à cause de ceci : ___. | Я опоздал, и причина тому ___. | دیر رسیدم و دلیلش این بود: ___.
The superhero nobody asked for has the power of ___. | Le super-héros dont personne ne veut a ce pouvoir : ___. | Сила самого ненужного супергероя: ___. | قدرت ابرقهرمانی که هیچ‌کس نمی‌خواست: ___.
Under my bed there is ___. | Sous mon lit, il y a ___. | У меня под кроватью ___. | زیر تخت من این هست: ___.
The wedding was perfect until ___. | Le mariage était parfait, puis il y a eu ___. | Свадьба шла прекрасно, а потом началось: ___. | عروسی عالی بود تا اینکه پیدا شد: ___.
Scientists have taught a robot ___. | Des savants ont appris ceci à un robot : ___. | Учёные научили робота: ___. | دانشمندها به یک ربات یاد دادند: ___.
The best excuse for no homework: ___. | La meilleure excuse pour les devoirs : ___. | Лучшее оправдание без домашки: ___. | بهترین بهانه برای مشق ننوشتن: ___.
If I were king, everyone would get ___. | Si j'étais roi, tout le monde aurait ___. | Будь я королём, все получили бы ___. | اگر شاه بودم به همه می‌دادم: ___.
The bank robbers left behind only ___. | Les voleurs n'ont laissé que ___. | Грабители банка оставили только ___. | دزدهای بانک فقط این را جا گذاشتند: ___.
The app everybody will have next year: one for ___. | L'appli de l'année prochaine sert à ceci : ___. | Приложение будущего года: ___. | برنامه‌ای که سال بعد همه نصب می‌کنند: ___.
The hotel was five stars except for ___. | Un hôtel cinq étoiles, à part ceci : ___. | Отель пять звёзд, если бы не ___. | هتل پنج‌ستاره بود، به‌جز: ___.
My autobiography will be called "___". | Mon autobiographie s'appellera « ___ ». | Моя автобиография будет называться «___». | اسم زندگی‌نامه‌ام می‌شود: «___».
The dragon doesn't guard gold but ___. | Le dragon ne garde pas de l'or mais ___. | Дракон стережёт не золото, а ___. | اژدها از طلا نگهبانی نمی‌کند، از این می‌کند: ___.
What keeps me awake at night? ___. | Ce qui m'empêche de dormir : ___. | Что не даёт мне спать? ___. | چه چیزی شب‌ها بیدارم نگه می‌دارد؟ ___.
The neighbours complained about ___. | Les voisins se plaignent de ceci : ___. | Соседи жалуются на такое: ___. | همسایه‌ها از این شکایت کردند: ___.
For my birthday I only want ___. | Pour mon anniversaire, je veux seulement ___. | На день рождения хочу только ___. | برای تولدم فقط این را می‌خواهم: ___.
The weather tomorrow: sunny, with a chance of ___. | Demain : du soleil, avec un risque de ___. | Завтра солнечно, местами ___. | هوای فردا: آفتابی، همراه با ___.
A good leader must never forget ___. | Un bon chef n'oublie jamais ceci : ___. | Хороший начальник всегда помнит: ___. | رئیس خوب هیچ‌وقت این را فراموش نمی‌کند: ___.
The treasure chest was full of ___. | Le coffre au trésor était rempli de ceci : ___. | Сундук с сокровищами, а внутри ___. | صندوق گنج پر بود از: ___.
Step one of every great plan: ___. | Première étape de tout grand plan : ___. | Первый шаг великого плана: ___. | قدم اول هر نقشه‌ی بزرگ: ___.
`);
export const ANSWERS = table(`
a very angry goose | une oie très fâchée | очень злой гусь | یک غاز خیلی عصبانی
cold pizza | de la pizza froide | холодная пицца | پیتزای سرد
three days without sleep | trois jours sans sommeil | три дня без сна | سه روز بی‌خوابی
a dancing potato | une pomme de terre qui danse | танцующая картошка | سیب‌زمینی رقصان
my mother's slipper | la pantoufle de ma mère | мамин тапок | دمپایی مامانم
the last biscuit | le dernier biscuit | последнее печенье | آخرین بیسکویت
a hundred unread messages | cent messages non lus | сто непрочитанных сообщений | صد پیام نخوانده
an invisible friend | un ami invisible | невидимый друг | یک دوست نامرئی
singing in the shower | chanter sous la douche | пение в душе | آواز خواندن زیر دوش
socks with sandals | des chaussettes dans les sandales | носки с сандалиями | جوراب با صندل
a moustache | une moustache | усы | سبیل
too much garlic | beaucoup trop d'ail | слишком много чеснока | یک عالمه سیر
a nap | une sieste | дневной сон | یک چرت
a talking parrot | un perroquet bavard | говорящий попугай | طوطی سخنگو
free Wi-Fi | du Wi-Fi gratuit | бесплатный Wi-Fi | وای‌فای رایگان
a suspicious smell | une odeur suspecte | подозрительный запах | یک بوی مشکوک
my ex's wedding photos | les photos de mariage de mon ex | свадебные фото моей бывшей любви | عکس‌های عروسی عشق قدیمی‌ام
crying in the car | pleurer dans la voiture | слёзы в машине | گریه توی ماشین
a llama in a hat | un lama avec un chapeau | лама в шляпе | یک لاما با کلاه
the wrong trousers | le mauvais pantalon | не те штаны | شلوار اشتباهی
eleven cups of tea | onze tasses de thé | одиннадцать чашек чая | یازده فنجان چای
a plan with no second step | un plan sans deuxième étape | план без второго шага | نقشه‌ای که قدم دوم ندارد
pretending to work | faire semblant de travailler | вид бурной деятельности | تظاهر به کار کردن
a broken lift | un ascenseur en panne | сломанный лифт | آسانسور خراب
glitter everywhere | des paillettes partout | блёстки повсюду | اکلیل همه‌جا
an apology from a cat | les excuses d'un chat | извинения от кота | عذرخواهی یک گربه
wild dancing at 7 a.m. | danser comme un fou à 7 heures | дикие танцы в семь утра | رقص دیوانه‌وار ساعت هفت صبح
a pickle | un cornichon | солёный огурец | خیارشور
someone else's umbrella | le parapluie d'un autre | чужой зонт | چتر یکی دیگر
the group chat | le groupe de discussion | общий чат | گروه خانوادگی
a trampoline | un trampoline | батут | ترامپولین
doing nothing, but well | ne rien faire, mais bien | ничегонеделание высшего класса | هیچ کاری نکردن، ولی حرفه‌ای
a very small horse | un tout petit cheval | очень маленькая лошадь | یک اسب خیلی کوچک
two left shoes | deux chaussures gauches | два левых ботинка | دو لنگه کفش چپ
grandma's advice | les conseils de mamie | бабушкины советы | نصیحت‌های مادربزرگ
bubble wrap | du papier bulle | пузырчатая плёнка | نایلون حباب‌دار
an owl with glasses | un hibou à lunettes | сова в очках | جغد عینکی
one more episode | encore un épisode | ещё одна серия | فقط یک قسمت دیگر
a mysterious button | un mystérieux bouton | таинственная кнопка | یک دکمه‌ی مرموز
dramatic music | une musique dramatique | драматичная музыка | موسیقی حماسی
the world's longest queue | la plus longue file du monde | самая длинная очередь в мире | طولانی‌ترین صف دنیا
an army of ducks | une armée de canards | армия уток | لشکر اردک‌ها
an old potato chip | une vieille chips | старый чипс | یک چیپس قدیمی
tax papers | les papiers des impôts | налоговая декларация | برگه‌ی مالیات
a high five from a stranger | un « tope là » d'un inconnu | «дай пять» от незнакомца | بزن‌قدش با یک غریبه
a haircut done at home | une coupe de cheveux maison | домашняя стрижка | موی کوتاه‌شده در خانه
the sound of chewing | le bruit de quelqu'un qui mâche | громкое чавканье | صدای ملچ‌مولوچ
twenty-seven alarms | vingt-sept réveils | двадцать семь будильников | بیست‌وهفت زنگ بیدارباش
an elephant in the lift | un éléphant dans l'ascenseur | слон в лифте | فیل توی آسانسور
kindness | la gentillesse | доброта | مهربانی
a ninja in slippers | un ninja en pantoufles | ниндзя в тапочках | نینجای دمپایی‌پوش
falling asleep in a meeting | s'endormir en réunion | сон на совещании | خواب رفتن وسط جلسه
lots and lots of cheese | énormément de fromage | очень много сыра | یک عالمه پنیر
my browser history | l'historique de mon navigateur | история моего браузера | تاریخچه‌ی مرورگرم
a snowman in summer | un bonhomme de neige en été | снеговик летом | آدم‌برفی در تابستان
karaoke | un karaoké | караоке | کارائوکه
an unexpected item | un objet inattendu | неопознанный предмет | یک چیز غیرمنتظره
a chicken crossing the road | une poule qui traverse la route | курица, переходящая дорогу | مرغی که از خیابان رد می‌شود
the smell of new books | l'odeur des livres neufs | запах новых книг | بوی کتاب نو
a very long goodbye | des adieux interminables | очень долгое прощание | خداحافظی خیلی طولانی
the neighbour's drum kit | la batterie du voisin | барабаны соседа | درام همسایه
a wizard on a scooter | un magicien en trottinette | волшебник на самокате | جادوگر اسکوترسوار
burnt toast | du pain grillé brûlé | подгоревший тост | نان سوخته
a bathtub full of jelly | une baignoire de gelée | ванна желе | وان پر از ژله
the moon, but bigger | la Lune, en plus grand | луна, только больше | ماه، ولی بزرگ‌تر
my forgotten password | mon mot de passe oublié | мой забытый пароль | رمزی که یادم رفته
someone named Steve | un certain Steve | некий Стив | یک نفر به اسم استیو
an emergency cake | un gâteau d'urgence | экстренный торт | کیک اضطراری
a goat with a diploma | une chèvre diplômée | коза с дипломом | بز مدرک‌دار
jumping in puddles | sauter dans les flaques | прыжки по лужам | پریدن توی چاله‌ی آب
forty-two balloons | quarante-deux ballons | сорок два шарика | چهل‌ودو بادکنک
awkward silence | un silence gênant | неловкое молчание | سکوت معذب‌کننده
a pirate's homework | les devoirs d'un pirate | домашка пирата | مشق یک دزد دریایی
the good scissors | les bons ciseaux | хорошие ножницы | قیچی خوبه
a sneeze at the wrong time | un éternuement au mauvais moment | чих не вовремя | عطسه‌ی بی‌موقع
extra spicy sauce | une sauce extra-piquante | очень острый соус | سس خیلی تند
a hedgehog's hug | le câlin d'un hérisson | объятия ежа | بغل جوجه‌تیغی
a robot who is afraid of the dark | un robot qui a peur du noir | робот, который боится темноты | رباتی که از تاریکی می‌ترسد
three wishes and a sandwich | trois vœux et un sandwich | три желания и бутерброд | سه آرزو و یک ساندویچ
the end of the holidays | la fin des vacances | конец каникул | آخر تعطیلات
`);

/* What is drawn and guessed. Several spellings are split with a slash. */
export const DRAWN = table(`
sun | soleil | солнце | خورشید
house | maison | дом | خانه
tree | arbre | дерево | درخت
flower | fleur | цветок | گل
fish | poisson | рыба | ماهی
star | étoile | звезда | ستاره
heart | cœur | сердце | قلب
boat / ship | bateau | лодка / корабль | قایق / کشتی
snowman | bonhomme de neige | снеговик | آدم برفی
umbrella | parapluie | зонт / зонтик | چتر
ladder | échelle | лестница | نردبان
cup / mug | tasse | чашка / кружка | فنجان / لیوان
moon | lune | луна / месяц | ماه
balloon | ballon | шар / шарик | بادکنک
key | clé / clef | ключ | کلید
mountain | montagne | гора / горы | کوه
cat | chat | кот / кошка | گربه
dog | chien | собака / пёс | سگ
car | voiture | машина / автомобиль | ماشین
apple | pomme | яблоко | سیب
banana | banane | банан | موز
bicycle / bike | vélo / bicyclette | велосипед | دوچرخه
plane / airplane | avion | самолёт | هواپیما
train | train | поезд | قطار
bird | oiseau | птица | پرنده
butterfly | papillon | бабочка | پروانه
snake | serpent | змея | مار
elephant | éléphant | слон | فیل
giraffe | girafe | жираф | زرافه
rabbit | lapin | кролик / заяц | خرگوش
mouse | souris | мышь | موش
turtle | tortue | черепаха | لاک پشت
spider | araignée | паук | عنکبوت
duck | canard | утка | اردک
hat | chapeau | шляпа | کلاه
shoe | chaussure | ботинок / туфля | کفش
glasses | lunettes | очки | عینک
book | livre | книга | کتاب
pencil | crayon | карандаш | مداد
scissors | ciseaux | ножницы | قیچی
clock / watch | horloge / montre | часы | ساعت
phone | téléphone | телефон | تلفن / موبایل
television / tv | télévision / télé | телевизор | تلویزیون
chair | chaise | стул | صندلی
table | table | стол | میز
bed | lit | кровать | تخت / تختخواب
lamp | lampe | лампа | لامپ / چراغ
door | porte | дверь | در
window | fenêtre | окно | پنجره
bridge | pont | мост | پل
castle | château | замок | قلعه
rocket | fusée | ракета | موشک
robot | robot | робот | ربات
ghost | fantôme | привидение / призрак | روح / شبح
pizza | pizza | пицца | پیتزا
ice cream | glace | мороженое | بستنی
cake | gâteau | торт | کیک
egg | œuf | яйцо | تخم مرغ
carrot | carotte | морковь / морковка | هویج
mushroom | champignon | гриб | قارچ
cactus | cactus | кактус | کاکتوس
rain | pluie | дождь | باران
rainbow | arc-en-ciel | радуга | رنگین کمان
cloud | nuage | облако / туча | ابر
fire | feu | огонь / костёр | آتش
candle | bougie | свеча / свечка | شمع
guitar | guitare | гитара | گیتار
drum | tambour | барабан | طبل
ball | ballon / balle | мяч | توپ
crown | couronne | корона | تاج
sword | épée | меч | شمشیر
flag | drapeau | флаг | پرچم
island | île | остров | جزیره
volcano | volcan | вулкан | آتشفشان
camel | chameau | верблюд | شتر
lion | lion | лев | شیر
crab | crabe | краб | خرچنگ
octopus | pieuvre / poulpe | осьминог | هشت پا
whale | baleine | кит | نهنگ
penguin | manchot / pingouin | пингвин | پنگوئن
tent | tente | палатка | چادر
suitcase | valise | чемодан | چمدان
toothbrush | brosse à dents | зубная щётка | مسواک
spoon | cuillère | ложка | قاشق
fork | fourchette | вилка | چنگال
bottle | bouteille | бутылка | بطری
camera | appareil photo | камера / фотоаппарат | دوربین
kite | cerf-volant | воздушный змей | بادبادک
snail | escargot | улитка | حلزون
eye | œil | глаз | چشم
hand | main | рука / ладонь | دست
tooth | dent | зуб | دندان
helicopter | hélicoptère | вертолёт | هلیکوپتر
bus | bus / autobus | автобус | اتوبوس
watermelon | pastèque | арбуз | هندوانه
pineapple | ananas | ананас | آناناس
anchor | ancre | якорь | لنگر
magnet | aimant | магнит | آهنربا
gift / present | cadeau | подарок | هدیه / کادو
bee | abeille | пчела | زنبور
`);
