"use client";

import { useEffect } from "react";
import { useTheme } from "next-themes";
import { BROWSER_CHROME } from "@/lib/browser-chrome";

/** Keep Safari / Chrome UI in sync with the resolved light or dark background. */
export function ThemeColor() {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const color = resolvedTheme === "dark" ? BROWSER_CHROME.dark : BROWSER_CHROME.light;
    const tags = Array.from(document.querySelectorAll('meta[name="theme-color"]'));
    const sticky = tags[0] ?? document.createElement("meta");
    if (!sticky.parentNode) {
      sticky.setAttribute("name", "theme-color");
      document.head.appendChild(sticky);
    }
    sticky.removeAttribute("media");
    sticky.setAttribute("content", color);
    for (const tag of tags.slice(1)) tag.remove();
  }, [resolvedTheme]);

  return null;
}
