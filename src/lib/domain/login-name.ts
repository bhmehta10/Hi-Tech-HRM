/**
 * Login names: staff sign in with their first name ("rahul") instead of an employee code.
 * When two people share a first name, the later one gets the surname initial ("rahuls"),
 * then the full surname ("rahulsharma"), then a number. Names already given never change.
 */
export interface NamedPerson {
  id: number;
  name: string;
  loginName: string | null;
}

const clean = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

export function normaliseLoginName(s: string): string {
  return clean(s.trim());
}

function candidates(name: string, id: number): string[] {
  const words = name.trim().split(/\s+/).map(clean).filter(Boolean);
  const first = words[0] || `user${id}`;
  const last = words.length > 1 ? words[words.length - 1] : "";
  const out = [first];
  if (last) out.push(first + last[0], first + last);
  for (let n = 2; n < 100; n++) out.push(`${first}${n}`);
  return out;
}

/** Returns new login names for the people who have none, keyed by id. */
export function assignLoginNames(people: NamedPerson[]): Map<number, string> {
  const taken = new Set(people.map((p) => p.loginName).filter((x): x is string => !!x));
  const result = new Map<number, string>();
  for (const p of [...people].sort((a, b) => a.id - b.id)) {
    if (p.loginName) continue;
    const pick = candidates(p.name, p.id).find((c) => !taken.has(c)) ?? `user${p.id}`;
    taken.add(pick);
    result.set(p.id, pick);
  }
  return result;
}
