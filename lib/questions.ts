/**
 * Picks one question per letter. The DB query (`status = 'active'`) stays in
 * the route; this function is pure — it groups the given list by letter and
 * picks one per group via `rng`. Letters with no active questions are omitted.
 */

export type ActiveQuestion = {
  id: number;
  letter: string;
  clue: string;
};

export function pickOneQuestionPerLetter(
  activeQuestions: ActiveQuestion[],
  rng: () => number = Math.random,
): ActiveQuestion[] {
  const byLetter = new Map<string, ActiveQuestion[]>();
  for (const q of activeQuestions) {
    const group = byLetter.get(q.letter);
    if (group) {
      group.push(q);
    } else {
      byLetter.set(q.letter, [q]);
    }
  }

  const selected: ActiveQuestion[] = [];
  for (const group of byLetter.values()) {
    const index = Math.floor(rng() * group.length);
    selected.push(group[index]);
  }
  return selected;
}
