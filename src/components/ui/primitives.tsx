// Adapted from shadcn/ui card and table (MIT). See licenses/LICENSE-shadcn.md.
import type { ComponentProps } from "react";
export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={"rounded-2xl bg-white border border-line " + className}
      {...props}
    />
  );
}
export function Table({ className = "", ...props }: ComponentProps<"table">) {
  return (
    <div
      className="overflow-x-auto w-full"
      data-slot="table-container"
      tabIndex={0}
      role="region"
      aria-label={props["aria-label"]}
    >
      <table
        data-slot="table"
        className={"w-full caption-bottom text-sm " + className}
        {...props}
      />
    </div>
  );
}
