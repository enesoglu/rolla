/**
 * Harf başına bir soru seçimi. DB sorgusu (status='active' filtresi) route'ta
 * kalır — bu fonksiyon saf: verilen listeyi harfe göre gruplar, her gruptan
 * rng ile bir tane seçer. Havuzda hiç sorusu olmayan bir harf girişte hiç
 * yoksa çıkışta da olmaz — "soru bulunamayan harfler atlanır" kuralı burada
 * kendiliğinden sağlanır.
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
