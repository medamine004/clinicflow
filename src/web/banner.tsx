import { DemoApi } from "./api.ts";
import type { Api } from "./api.ts";

export function DemoBanner({ api }: { api: Api }) {
  if (api.mode !== "demo") return null;
  return (
    <div className="demo-banner" role="note">
      <span><strong>Demo mode.</strong> Fictional clinic, staff and patients. Everything runs and stays in this browser.</span>
      <button className="link" onClick={() => { DemoApi.reset(); location.hash = "/"; location.reload(); }}>Reset demo data</button>
    </div>
  );
}
