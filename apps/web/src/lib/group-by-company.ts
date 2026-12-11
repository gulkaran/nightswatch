export interface CompanyGroupOf<T> {
  company: string;
  companyLogoUrl: string | null;
  items: T[];
}

/** Groups items by company in first-seen order, keeping each company's items in input order. */
export function groupByCompany<T extends { company: string; companyLogoUrl: string | null }>(
  items: readonly T[],
): CompanyGroupOf<T>[] {
  const groups = new Map<string, CompanyGroupOf<T>>();
  for (const item of items) {
    const group = groups.get(item.company);
    if (group) {
      group.items.push(item);
      group.companyLogoUrl ??= item.companyLogoUrl;
    } else {
      groups.set(item.company, {
        company: item.company,
        companyLogoUrl: item.companyLogoUrl,
        items: [item],
      });
    }
  }
  return [...groups.values()];
}
