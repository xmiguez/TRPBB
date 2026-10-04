import { divIcon } from "leaflet";
import type { LiveBus } from "@/lib/types";

export function pinIcon(label: string, color: string, mark: "letter" | "chip" = "chip") {
  if (mark === "letter") {
    return divIcon({
      className: "live-bus-icon",
      iconSize: [22, 22],
      iconAnchor: [11, 11],
      html: `<div style="display:flex;width:22px;height:22px;align-items:center;justify-content:center;transform:scale(var(--pin-letter-scale,1));border-radius:999px;border:2px solid #fff;background:${color};color:#fff;font:700 11px/1 ui-sans-serif,system-ui,sans-serif;box-shadow:0 1px 4px rgba(15,23,42,.4)">${label}</div>`,
    });
  }
  const width = Math.max(36, 14 + label.length * 6.4);
  return divIcon({
    className: "live-bus-icon",
    iconSize: [width, 28],
    iconAnchor: [width / 2, 28],
    html: `<div style="display:flex;width:${width}px;flex-direction:column;align-items:center;transform:scale(var(--pin-scale,1));transform-origin:50% 100%"><div style="height:20px;padding:0 7px;border-radius:999px;background:${color};color:#fff;font:600 10px/20px ui-sans-serif,system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 4px rgba(15,23,42,.35)">${label}</div><div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid ${color}"></div></div>`,
  });
}

export function fleetBusIcon(bus: Pick<LiveBus, "plate" | "code" | "color">) {
  const color = bus.color ?? "#1e293b";
  const label = bus.code ?? bus.plate;
  const width = Math.max(44, 30 + label.length * 6.2);
  return divIcon({
    className: "live-bus-icon",
    iconSize: [width, 20],
    iconAnchor: [width / 2, 10],
    html: `<div style="display:flex;align-items:center;justify-content:center;gap:4px;height:20px;padding:0 6px 0 5px;transform:scale(var(--fleet-scale,1));border-radius:999px;border:1.5px solid #fff;background:${color};color:#fff;font:700 10px/1 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 4px rgba(15,23,42,.45)">
      <svg width="15" height="11" viewBox="0 0 16 12" aria-hidden="true">
        <rect x="0.5" y="0.5" width="15" height="8.5" rx="2.2" fill="#fff"/>
        <rect x="2" y="2" width="3.2" height="3.4" rx="0.7" fill="${color}"/>
        <rect x="6.4" y="2" width="3.2" height="3.4" rx="0.7" fill="${color}"/>
        <rect x="10.8" y="2" width="3.2" height="3.4" rx="0.7" fill="${color}"/>
        <rect x="1.5" y="6.4" width="13" height="1" fill="${color}" opacity="0.35"/>
        <circle cx="4.2" cy="9.6" r="1.7" fill="#fff" stroke="${color}" stroke-width="0.9"/>
        <circle cx="11.8" cy="9.6" r="1.7" fill="#fff" stroke="${color}" stroke-width="0.9"/>
      </svg>
      <span>${label}</span>
    </div>`,
  });
}

export function busMarkerIcon(plate: string, rawBearing: number, color: string) {
  const bearing = Number.isFinite(rawBearing) ? rawBearing : 0;
  return divIcon({
    className: "live-bus-icon",
    iconSize: [60, 53],
    iconAnchor: [30, 19],
    html: `<div style="display:flex;width:60px;flex-direction:column;align-items:center;gap:2px;transform:scale(var(--bus-scale,1));transform-origin:30px 19px">
      <div style="display:flex;width:38px;height:38px;align-items:center;justify-content:center;transform:rotate(${bearing}deg);filter:drop-shadow(0 2px 3px rgba(15,23,42,.5))">
        <svg width="18" height="38" viewBox="-2 0 28 56" aria-hidden="true">
          <rect x="-0.4" y="10" width="3" height="4.5" rx="1.2" fill="#0f172a"/>
          <rect x="21.4" y="10" width="3" height="4.5" rx="1.2" fill="#0f172a"/>
          <rect x="2" y="1" width="20" height="54" rx="6.5" fill="${color}" stroke="#ffffff" stroke-width="2"/>
          <path d="M5.2 8.2 Q12 5.2 18.8 8.2 L18.2 16 H5.8 Z" fill="#0f172a" opacity="0.88"/>
          <path d="M7 9.4 Q12 7.6 17 9.4" fill="none" stroke="#fff" stroke-width="0.9" stroke-linecap="round" opacity="0.55"/>
          <rect x="5.5" y="19" width="13" height="29" rx="2.5" fill="#ffffff" opacity="0.3"/>
          <rect x="7.5" y="23" width="9" height="4.2" rx="1" fill="#ffffff" opacity="0.75"/>
          <rect x="7.5" y="33" width="9" height="4.2" rx="1" fill="#ffffff" opacity="0.75"/>
          <rect x="6.2" y="49.5" width="11.6" height="3" rx="1.2" fill="#0f172a" opacity="0.75"/>
          <circle cx="6.2" cy="3.6" r="1.1" fill="#fde68a"/>
          <circle cx="17.8" cy="3.6" r="1.1" fill="#fde68a"/>
        </svg>
      </div>
      <span style="max-width:60px;overflow:hidden;text-overflow:ellipsis;border-radius:999px;background:#0f172a;padding:2px 5px;color:#f8fafc;font:600 9px/1 ui-sans-serif,system-ui,sans-serif;white-space:nowrap">${plate}</span>
    </div>`,
  });
}
