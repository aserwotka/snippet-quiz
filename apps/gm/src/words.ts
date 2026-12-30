/** Polish plural forms: 1 pytanie, 2 pytania, 5 pytań. */
export function questionCount(n: number): string {
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? "pytanie" : few ? "pytania" : "pytań"}`;
}
