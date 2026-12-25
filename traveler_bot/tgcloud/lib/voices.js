// The 13 travelers' own voices (voices/<lang>.js): each one is written for its traveler, not translated.
// Every list of whole-message frames has at least 11, so nothing comes back within FRESH_VISITS visits.
import ar from './voices/ar.js';
import de from './voices/de.js';
import en from './voices/en.js';
import es from './voices/es.js';
import fa from './voices/fa.js';
import fr from './voices/fr.js';
import id from './voices/id.js';
import pt from './voices/pt.js';
import ru from './voices/ru.js';
import tr from './voices/tr.js';
import uk from './voices/uk.js';
import uz from './voices/uz.js';
import zh from './voices/zh.js';

export const VOICES = { ru, en, fa, ar, zh, uz, es, uk, fr, id, de, pt, tr };
export const voice = (lang) => VOICES[lang] || en;
/** "🍲 soup" -> "soup" */
export const bare = (s) => String(s || '').replace(/^\S+\s+/, '');
