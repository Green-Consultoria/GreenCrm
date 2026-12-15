import "bootstrap/dist/css/bootstrap.min.css";
import "./theme.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router";
import { App } from "./app";
import { ContourBackground } from "./contour";
import { SessionProvider } from "./session";
import { UiProvider } from "./ui";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ContourBackground />
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionProvider>
          <UiProvider>
            <App />
          </UiProvider>
        </SessionProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
