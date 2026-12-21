import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  QUIZ_OPTIONS,
  QUIZ_QUESTIONS,
  checkPhrase,
  createBackupQuiz,
} from '../src/services/recoveryPhrase.ts';
import { createMnemonic, deriveAccount } from '../src/services/stellar/keys.ts';

// Official SEP-5 test vectors (cases 1 and 3).
const PHRASE_12 = 'illness spike retreat truth genius clock brain pass fit cave bargain toe';
const PHRASE_24 =
  'bench hurt jump file august wise shallow faculty impulse spring exact slush ' +
  'thunder author capable act festival slice deposit sauce coconut afford frown better';

function messageFor(input: string): string {
  const result = checkPhrase(input);
  assert.equal(result.ok, false);
  return result.ok ? '' : result.message;
}

test('a phrase restores the account given by the SEP-5 vectors', () => {
  assert.equal(deriveAccount(PHRASE_12).publicKey, 'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
  assert.equal(deriveAccount(PHRASE_24).publicKey, 'GC3MMSXBWHL6CPOAVERSJITX7BH76YU252WGLUOM5CJX3E7UCYZBTPJQ');
});

test('a new wallet can be restored from its own phrase', () => {
  const mnemonic = createMnemonic();
  assert.equal(mnemonic.split(' ').length, 24);
  const typed = checkPhrase(`  ${mnemonic.toUpperCase().split(' ').join('\n ')}  `);
  assert.ok(typed.ok);
  assert.deepEqual(deriveAccount(typed.mnemonic), deriveAccount(mnemonic));
});

test('explains what is wrong with a phrase', () => {
  const words = PHRASE_24.split(' ');
  assert.match(messageFor('   '), /Enter your recovery phrase/);
  assert.match(messageFor(words.slice(0, 23).join(' ')), /23 words/);
  assert.match(messageFor([...words.slice(0, 4), 'augustt', ...words.slice(5)].join(' ')), /Word 5 /);
  assert.match(messageFor([words[1], words[0], ...words.slice(2)].join(' ')), /order/);
});

test('the quiz asks distinct positions and always contains the right word', () => {
  const words = PHRASE_24.split(' ');
  for (let run = 0; run < 200; run++) {
    const quiz = createBackupQuiz(PHRASE_24);
    assert.equal(quiz.length, QUIZ_QUESTIONS);
    assert.equal(new Set(quiz.map((q) => q.position)).size, QUIZ_QUESTIONS);
    for (const question of quiz) {
      assert.equal(question.answer, words[question.position - 1]);
      assert.equal(new Set(question.options).size, QUIZ_OPTIONS);
      assert.ok(question.options.includes(question.answer));
    }
  }
});
