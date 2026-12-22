import { initialSettingsPath } from "@/lib/settingsLocation";
import { Shell } from "@/components/shell/Shell";
import { LabApp } from "@/components/lab/LabApp";
import { AppProvider } from "@/context/AppProvider";
import { ShellProvider } from "@/context/ShellContext";
import { MainViewProvider } from "@/context/MainView";
import { TooltipRoot } from "@/components/ui/Tooltip";

const settingsPath = initialSettingsPath(window.location.pathname);
if (settingsPath) window.history.replaceState(null, "", settingsPath);

const isLabSurface = new URLSearchParams(window.location.search).get("surface") === "lab";

export default function App() {
  return (
    <>
      <TooltipRoot />
      {isLabSurface ? (
        <LabApp />
      ) : window.location.pathname === "/" ? (
        <AppProvider>
          <ShellProvider>
            <MainViewProvider>
              <Shell />
            </MainViewProvider>
          </ShellProvider>
        </AppProvider>
      ) : null}
    </>
  );
}
