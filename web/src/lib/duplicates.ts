// Possible duplicate clients, for management. Pure: also imported by test/duplicates.test.ts.

/** A name in letters only: "Nick O´Brien" and "nick o brien" are both "nickobrien". */
const letters = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z]/g, '');

/**
 * Groups of client ids that may be the same person, each with 2 or more, sorted by the first member's name.
 * Two clients match on equal phone digits (9 or more) or on equal names in letters only; matches are transitive.
 */
export function findDuplicates(customers: { id: number; name: string; phone: string }[]): number[][] {
  // Union-find over the list positions.
  const parent = customers.map((_, i) => i);
  const root = (i: number): number => {
    if (parent[i] !== i) parent[i] = root(parent[i]);
    return parent[i];
  };
  const firstWith = new Map<string, number>();
  const link = (key: string, i: number) => {
    const j = firstWith.get(key);
    if (j === undefined) firstWith.set(key, i);
    else parent[root(i)] = root(j);
  };
  customers.forEach((c, i) => {
    const digits = c.phone.replace(/\D/g, '');
    if (digits.length >= 9) link(`p:${digits}`, i);
    const name = letters(c.name);
    if (name) link(`n:${name}`, i);
  });
  const groups = new Map<number, number[]>();
  for (const i of customers.keys()) groups.set(root(i), [...(groups.get(root(i)) ?? []), i]);
  return [...groups.values()]
    .filter((g) => g.length >= 2)
    .map((g) => g.map((i) => customers[i]))
    .sort((a, b) => a[0].name.localeCompare(b[0].name, 'de'))
    .map((g) => g.map((c) => c.id));
}
