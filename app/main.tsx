import "@fontsource-variable/inter";
import "./globals.css";
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import Backdrop from "./components/Backdrop";
import { APPEARANCE_KEY, applyAppearance, readAppearance } from "./components/ui/appearance";
import Button from "./components/ui/Button";
import ConfirmDialog from "./components/ui/ConfirmDialog";
import NewTab from "./NewTab";
import { STORAGE_KEY } from "@/lib/storage/dashboard";
import { registerSystemWidgets } from "@/lib/widgets/system";

registerSystemWidgets();

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (readAppearance() === "system") applyAppearance("system");
});

window.addEventListener("storage", (e) => {
  if (e.key === APPEARANCE_KEY) applyAppearance(readAppearance());
});

type RecoveryState = { status: "ok" | "failed" | "confirming" };

class Recovery extends Component<{ children: ReactNode }, RecoveryState> {
  state: RecoveryState = { status: "ok" };

  static getDerivedStateFromError(): RecoveryState {
    return { status: "failed" };
  }

  render() {
    if (this.state.status === "ok") return this.props.children;
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <section className="card max-w-sm p-6">
          <h1 className="text-[15px] font-semibold">Widget Box couldn’t load</h1>
          <p className="mt-1 text-[13px] leading-relaxed text-secondary text-pretty">
            Something in your saved dashboard broke this page. Resetting the dashboard clears your widgets and
            dashboard settings. API keys and photos are kept.
          </p>
          <div className="mt-5 flex justify-end">
            <Button variant="danger" onClick={() => this.setState({ status: "confirming" })}>
              Reset dashboard
            </Button>
          </div>
        </section>
        {this.state.status === "confirming" && (
          <ConfirmDialog
            title="Reset dashboard?"
            description="Your widgets, their layout, and dashboard settings are deleted. This can’t be undone."
            confirmLabel="Reset dashboard"
            onConfirm={() => {
              localStorage.removeItem(STORAGE_KEY);
              location.reload();
            }}
            onCancel={() => this.setState({ status: "failed" })}
          />
        )}
      </main>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Recovery>
      <Backdrop />
      <NewTab />
    </Recovery>
  </StrictMode>
);
