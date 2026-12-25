// The bot's own texts (buttons, settings, privacy, the owner's desk) in the core's 13 languages, one module
// each in ui/; the travelers' voices are in voices/. Every key exists in all 13 (test/unit.test.mjs).
import ar from './ui/ar.js';
import de from './ui/de.js';
import en from './ui/en.js';
import es from './ui/es.js';
import fa from './ui/fa.js';
import fr from './ui/fr.js';
import id from './ui/id.js';
import pt from './ui/pt.js';
import ru from './ui/ru.js';
import tr from './ui/tr.js';
import uk from './ui/uk.js';
import uz from './ui/uz.js';
import zh from './ui/zh.js';

export const texts = { ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr };
