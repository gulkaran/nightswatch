import {
  PREP_NODE_TYPES,
  type PrepDocNode,
  type PrepPageDetail,
  type PrepPageSummary,
} from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { PrepPageRowContent } from "./PrepBadges";

/** Child pages with no row in the document, which would otherwise be unreachable from it. */
export function findUnlinkedPages({ doc, children }: PrepPageDetail): PrepPageSummary[] {
  const linked = new Set<unknown>();
  const visit = (node: PrepDocNode) => {
    if (node.type === PREP_NODE_TYPES.childPage) linked.add(node.attrs?.pageId);
    node.content?.forEach(visit);
  };
  doc.content.forEach(visit);
  return children.filter((child) => !linked.has(child.id));
}

export function UnlinkedPages({ detail }: { detail: PrepPageDetail }) {
  const pages = findUnlinkedPages(detail);
  if (pages.length === 0) return null;
  return (
    <section aria-label="Unlinked pages" className="mt-8 border-t border-border pt-3">
      <h2 className="text-xs font-medium text-muted-foreground">Unlinked pages</h2>
      <ul className="-mx-2 mt-1">
        {pages.map((page) => (
          <li key={page.id}>
            <Link
              to="/prep/$pageId"
              params={{ pageId: page.id }}
              className="flex h-9 min-w-0 items-center gap-2 rounded-md px-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PrepPageRowContent page={page} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
