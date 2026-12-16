/**
 * Maximum length of a submitted answer. Both `app/api/answer` and the answer
 * input (`app/play/answer-form`) read this constant so the client never lets
 * a player type something the server rejects.
 *
 * The server counts Unicode code points (matching Postgres `char_length`),
 * while `<input maxLength>` counts UTF-16 code units; the input is therefore
 * the stricter side and never truncates server-side.
 */
export const ANSWER_MAX_LENGTH = 100;

/** Stops counting as soon as the limit is exceeded so huge payloads stay cheap. */
export function isAnswerTooLong(answer: string): boolean {
  let characters = 0;
  for (const _character of answer) {
    characters++;
    if (characters > ANSWER_MAX_LENGTH) return true;
  }
  return false;
}
