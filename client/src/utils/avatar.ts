// ── Deterministic initials + colour derivation (003 research §7, M14) ─────
// Pure module: the same normalised full name always yields the same initials
// and colour, so a person renders identically on every surface (header,
// lists, profile). Namesakes colliding identically is by design.

export interface AvatarIdentity {
  initials: string;
  color: string;
}

/** Six deep, white-text-safe tones aligned with the navy/gold identity. */
export const AVATAR_PALETTE = [
  '#082773', // deep navy
  '#0f766e', // deep teal
  '#7f1d3a', // burgundy
  '#556b2f', // olive
  '#5b3a7a', // plum
  '#475569', // slate
] as const;

const TITLE_TOKENS = new Set(['د', 'دكتور', 'أ', 'أستاذ', 'م', 'مهندس']);
const AL_PREFIX = 'ال';

/** First code point of a string (Arabic-safe; never splits a surrogate pair). */
function firstLetter(value: string): string {
  return [...value][0] ?? '';
}

/**
 * Normalisation shared by initials and hashing: trim, collapse every
 * whitespace run (incl. NBSP) to a single space, strip tatweel (U+0640) and
 * Arabic diacritics (U+064B–U+0652). The hash form additionally unifies
 * أ إ آ → ا; the display form keeps letters as written.
 */
function normaliseName(fullName: string, unifyAlef: boolean): string {
  let result = (fullName ?? '')
    .replace(/\u0640/g, '')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
  if (unifyAlef) {
    result = result.replace(/[\u0623\u0625\u0622]/g, '\u0627');
  }
  return result;
}

interface NameUnit {
  /** The letter this unit contributes to the initials. */
  letter: string;
  /** For a single-unit name: the unit's first two contributed letters. */
  firstTwo: string;
}

function tokenToUnit(token: string): NameUnit | null {
  if (token === AL_PREFIX) return null; // a standalone «ال» token is skipped
  if (token.startsWith(AL_PREFIX) && [...token].length > 2) {
    // A «الـ»-prefixed token contributes the first letter AFTER «الـ»; for a
    // single-unit name its first two letters are the two letters after «الـ»
    // (the prefix is an article, not part of the name's identity letters).
    const rest = [...token.slice(AL_PREFIX.length)];
    return { letter: rest[0] ?? '', firstTwo: rest.slice(0, 2).join('') };
  }
  const letters = [...token];
  return { letter: letters[0] ?? '', firstTwo: letters.slice(0, 2).join('') };
}

function deriveUnits(displayForm: string): NameUnit[] {
  if (!displayForm) return [];
  const tokens = displayForm.split(/[ -]+/).filter(Boolean);

  // Drop leading title tokens repeatedly (compare with any trailing '.').
  while (tokens.length > 0 && TITLE_TOKENS.has(tokens[0].replace(/\.+$/, ''))) {
    tokens.shift();
  }

  const units: NameUnit[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === 'عبد' && index + 1 < tokens.length) {
      // «عبد» merges with the following token into one compound unit; the
      // unit's letter is عبد's first letter, its two letters are عبد's own.
      units.push({ letter: firstLetter(token), firstTwo: [...token].slice(0, 2).join('') });
      index += 1;
      continue;
    }
    const unit = tokenToUnit(token);
    if (unit && unit.letter) units.push(unit);
  }
  return units;
}

/** FNV-1a hash — stable across runs and platforms. */
function hashName(value: string): number {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return Math.abs(hash | 0);
}

export function getAvatarIdentity(fullName: string): AvatarIdentity {
  const displayForm = normaliseName(fullName, false);
  const hashForm = normaliseName(fullName, true);
  // A blank name has no hash identity: it falls back to the first palette tone.
  const color = hashForm
    ? AVATAR_PALETTE[hashName(hashForm) % AVATAR_PALETTE.length]
    : AVATAR_PALETTE[0];

  const units = deriveUnits(displayForm);
  let initials = '';
  if (units.length >= 2) {
    initials = units[0].letter + units[1].letter;
  } else if (units.length === 1) {
    initials = units[0].firstTwo;
  }
  return { initials, color };
}
