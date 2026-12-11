import { createFileRoute } from "@tanstack/react-router";

import { TabletApp } from "@/components/tablet/TabletApp";

export const Route = createFileRoute("/tablet")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Table tablet — Ichiban Waiter Calls" },
      { name: "description", content: "Table tablet: show, fire, waiter call and table reset." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Table tablet — Ichiban Waiter Calls" },
      {
        property: "og:description",
        content: "Table tablet: show, fire, waiter call and table reset.",
      },
    ],
  }),
  component: TabletApp,
});
