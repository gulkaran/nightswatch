import { router } from "@/router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* Drags the macOS window by its top edge; hidden everywhere else. */}
      <div aria-hidden="true" className="titlebar-drag-region" />
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
