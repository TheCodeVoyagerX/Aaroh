/**
 * Recovery-phrase input checking and the backup quiz. Pure functions, no React Native APIs.
 */
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { isValidMnemonic, normalizeMnemonic } from './stellar/keys.ts';

const WORDS = new Set(wordlist);
/** Lengths BIP-39 allows. Aaroh creates 24 words; other SEP-5 wallets may use fewer. */
const VALID_LENGTHS = [12, 15, 18, 21, 24];

export const QUIZ_QUESTIONS = 3;
export const QUIZ_OPTIONS = 4;

export type PhraseCheck =
  | { ok: true; mnemonic: string }
  | { ok: false; message: string };

/** Validates typed or pasted input and says what to fix. Never echoes the whole phrase. */
export function checkPhrase(input: string): PhraseCheck {
  const mnemonic = normalizeMnemonic(input);
  const words = mnemonic ? mnemonic.split(' ') : [];
  if (words.length === 0) return { ok: false, message: 'Enter your recovery phrase.' };

  const unknown = words.findIndex((word) => !WORDS.has(word));
  if (unknown !== -1) {
    return { ok: false, message: `Word ${unknown + 1} is not a recovery word. Check its spelling.` };
  }
  if (!VALID_LENGTHS.includes(words.length)) {
    return { ok: false, message: `You entered ${words.length} words. An Aaroh recovery phrase has 24.` };
  }
  if (!isValidMnemonic(mnemonic)) {
    return { ok: false, message: 'These words do not form a valid phrase. Check their order and that none was swapped.' };
  }
  return { ok: true, mnemonic };
}

export interface QuizQuestion {
  /** 1-based position in the phrase. */
  position: number;
  answer: string;
  options: string[];
}

function randomInt(max: number): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] % max;
}

function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Asks for a few random words, in phrase order, each among random recovery words. */
export function createBackupQuiz(mnemonic: string): QuizQuestion[] {
  const words = normalizeMnemonic(mnemonic).split(' ');
  const positions = shuffle(words.map((_, index) => index))
    .slice(0, QUIZ_QUESTIONS)
    .sort((a, b) => a - b);

  return positions.map((index) => {
    const options = new Set([words[index]]);
    while (options.size < QUIZ_OPTIONS) options.add(wordlist[randomInt(wordlist.length)]);
    return { position: index + 1, answer: words[index], options: shuffle([...options]) };
  });
}
