const NUMBER = new Intl.NumberFormat("en-US");

/** A count and the noun it counts, singular for exactly one: "1 role", "41 roles". */
export function countOf(count: number, noun: string, plural = `${noun}s`): string {
  return `${NUMBER.format(count)} ${count === 1 ? noun : plural}`;
}
