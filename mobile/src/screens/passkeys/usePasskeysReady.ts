import { useEffect, useState } from "react";

import { backend } from "@/services";

export type PasskeysReady = { on: boolean | null; can: boolean };

/** Whether passkeys are on and this phone can use one; null until known, when nothing about them shows. */
export function usePasskeysReady(): PasskeysReady | null {
  const [ready, setReady] = useState<PasskeysReady | null>(null);
  useEffect(() => {
    let live = true;
    void backend.passkeys.ready().then((now) => {
      if (live) setReady(now);
    });
    return () => {
      live = false;
    };
  }, []);
  return ready;
}
