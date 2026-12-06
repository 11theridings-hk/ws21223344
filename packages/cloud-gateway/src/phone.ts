/** Normalize phones to digit-only form for routing comparisons. */
export function normalizePhone(input: string): string {
  return input.replace(/\D/g, "");
}

export function normalizePhones(phones: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const phone of phones) {
    const n = normalizePhone(phone);
    if (!n || seen.has(n)) {
      continue;
    }
    seen.add(n);
    out.push(n);
  }
  return out;
}
