import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ListFilter, Search } from "lucide-react";

export function SidebarSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 px-2">
      <Input
        type="search"
        variant="ghost"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onChange("");
            event.currentTarget.blur();
          }
        }}
        placeholder="Search"
        aria-label="Search applications"
        startIcon={<Search />}
        className="min-w-0 flex-1"
      />
      {/* TODO: Open a filter menu for status, ATS, and company once filter facets exist. */}
      <Button variant="ghost" size="icon-sm" aria-label="Filter applications" className="shrink-0">
        <ListFilter aria-hidden="true" />
      </Button>
    </div>
  );
}
