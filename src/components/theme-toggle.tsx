"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Switch } from "@/components/ui/switch";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const dark = mounted && resolvedTheme === "dark";

  return (
    <div className="flex items-center gap-2">
      <Sun className="size-3.5 text-muted-foreground" aria-hidden />
      <Switch
        checked={dark}
        onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")}
        aria-label={dark ? "Desactivar modo oscuro" : "Activar modo oscuro"}
        className={mounted ? undefined : "[&_[data-slot=switch-thumb]]:transition-none"}
      />
      <Moon className="size-3.5 text-muted-foreground" aria-hidden />
    </div>
  );
}
