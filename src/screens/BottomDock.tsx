import { Bookmark, Camera, House, SlidersHorizontal } from "lucide-react";
import { tap } from "../lib/haptics";

export type MainView = "home" | "capture" | "saved" | "taste" | "blend";

interface BottomDockProps {
  active: MainView;
  onNavigate: (view: MainView) => void;
  onShutter: () => void;
}

const items = [
  { view: "home" as const, label: "Home", icon: House },
  { view: "saved" as const, label: "Saved", icon: Bookmark },
  { view: "taste" as const, label: "Taste", icon: SlidersHorizontal },
];

export function BottomDock({
  active,
  onNavigate,
  onShutter,
}: BottomDockProps) {
  return (
    <nav className="motif-bottom-dock" aria-label="Main navigation">
      {items.slice(0, 2).map(({ view, label, icon: Icon }) => (
        <button
          key={view}
          onClick={() => {
            tap();
            onNavigate(view);
          }}
          className={`motif-dock-item${active === view ? " is-active" : ""}`}
          aria-current={active === view ? "page" : undefined}
        >
          <Icon size={19} strokeWidth={1.7} />
          <span>{label}</span>
        </button>
      ))}
      <button
        className={`motif-dock-capture${active === "capture" ? " is-active" : ""}`}
        onClick={() => {
          if (active !== "capture") tap();
          onShutter();
        }}
        aria-label="Capture a feeling"
        aria-current={active === "capture" ? "page" : undefined}
      >
        <Camera size={21} strokeWidth={1.8} />
      </button>
      {items.slice(2).map(({ view, label, icon: Icon }) => (
        <button
          key={view}
          onClick={() => {
            tap();
            onNavigate(view);
          }}
          className={`motif-dock-item${active === view ? " is-active" : ""}`}
          aria-current={active === view ? "page" : undefined}
        >
          <Icon size={19} strokeWidth={1.7} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
