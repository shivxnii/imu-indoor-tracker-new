import { useSyncExternalStore } from "react";
import { phoneLink } from "../sync/phoneLink";

export default function LinkStatus() {
  const l = useSyncExternalStore(phoneLink.subscribe, phoneLink.getSnapshot);
  const txt = l.status === "open" ? (l.dashboards ? `connected, ${l.dashboards} laptop monitor${l.dashboards > 1 ? "s" : ""} watching` : "connected, no laptop monitor open") : l.status === "connecting" ? "connecting…" : l.status === "unavailable" ? "not available" : "disconnected, retrying…";
  return <p className="note" style={{ margin: "6px 0" }}><span className={"pill " + (l.status === "open" ? "on" : "off")}><i className="dot" />Laptop link: <b>{txt}</b></span> <span className="meta">session {l.sid.slice(0, 8)}</span></p>;
}
