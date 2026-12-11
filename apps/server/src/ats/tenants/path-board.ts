import type { TenantAdapter } from "./contract.js";

const reserved = /^(?:api|robots\.txt|sitemap.*|favicon\.ico|assets|static|oneclick-ui|j)$/i;

export function pathBoard(
  hosts: string[],
  jobPath: RegExp,
): Pick<TenantAdapter, "crawlPatterns" | "parseUrl"> {
  return {
    crawlPatterns: hosts.map((host) => ({ kind: "path", host })),
    parseUrl(url) {
      if (
        !["https:", "http:"].includes(url.protocol) ||
        !hosts.includes(url.host) ||
        url.username ||
        url.password
      )
        return null;
      const match = /^\/([\w-][\w.-]*)(\/.*)?$/.exec(url.pathname);
      const boardToken = match?.[1];
      if (!boardToken || reserved.test(boardToken)) return null;
      const path = match?.[2];
      if (!path || path === "/") return { boardToken, externalId: null };
      const posting = jobPath.exec(path);
      return posting ? { boardToken, externalId: posting[1] ?? null } : null;
    },
  };
}
