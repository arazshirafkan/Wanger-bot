// The game's texts in the core's 13 languages, one module each in ./lang/ (en.js is the source). createBot()
// merges them with the core's; test/unit.test.mjs checks keys, placeholders and tags.
import ar from './lang/ar.js';
import de from './lang/de.js';
import en from './lang/en.js';
import es from './lang/es.js';
import fa from './lang/fa.js';
import fr from './lang/fr.js';
import id from './lang/id.js';
import pt from './lang/pt.js';
import ru from './lang/ru.js';
import tr from './lang/tr.js';
import uk from './lang/uk.js';
import uz from './lang/uz.js';
import zh from './lang/zh.js';

export const texts = { ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr };
