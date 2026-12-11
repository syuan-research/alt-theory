import { initialSettingsPath } from "@/lib/settingsLocation";
import { Shell } from "@/components/shell/Shell";
import { AppProvider } from "@/context/AppProvider";
import { ShellProvider } from "@/context/ShellContext";
import { MainViewProvider } from "@/context/MainView";
import { TooltipRoot } from "@/components/ui/Tooltip";

const settingsPath = initialSettingsPath(window.location.pathname);
if (settingsPath) window.history.replaceState(null, "", settingsPath);

export default function App() {
  return (
    <>
      <TooltipRoot />
      {window.location.pathname === "/" ? (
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
