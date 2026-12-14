import type { ReactNode } from "react";
import { useAppStore } from "../../state/store";
import { reloadWorkspace } from "./workspaceRestore";

/** Keep form state on rejection, then discard the entire old workspace on commit. */
export default function WorkspaceRestoreBoundary({ children }: { children: ReactNode }) {
  const phase = useAppStore((state) => state.workspaceRestore);
  const pending = phase === "pending";
  return (
    <>
      {(!phase || pending) && (
        <div
          className="relative flex flex-col h-screen overflow-hidden bg-background-midnight"
          ref={(element) => { if (element) element.inert = pending; }}
          aria-hidden={pending || undefined}
        >
          {children}
        </div>
      )}
      {phase && (
        <div className="fixed inset-0 z-[10000] grid place-items-center bg-background-midnight p-6">
          <div className="ui-card max-w-md space-y-4 p-6 text-sm text-gray-300">
            {pending ? (
              <p role="status">Restoring workspace… Keep Netrix open until this finishes.</p>
            ) : (
              <>
                <p role={phase === "reloading" ? "status" : "alert"}>
                  {phase === "preferences-failed"
                    ? "Workspace restored, but local preferences could not be saved. Reload and check your settings."
                    : phase === "unconfirmed"
                      ? "Netrix could not confirm whether the workspace was replaced. Reload and check your data before trying again."
                      : "Workspace restored. Reloading your data…"}
                </p>
                <button className="ui-button ui-button-primary" onClick={reloadWorkspace}>Reload workspace</button>
                <p>If the workspace does not reload, close and reopen Netrix.</p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
