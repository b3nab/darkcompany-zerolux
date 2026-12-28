import { useEffect, useState } from "react";
import { View } from "react-native";
import { cn } from "@/lib/utils";

/** How long nothing shows, so that what comes at once does not blink. */
const SOON = 250;
const lengths = ["w-2/3", "w-1/2", "w-3/5", "w-2/5"];

/** Rows on their way: what is there is not known yet, so nothing says it is empty. */
export function Coming({ rows = 3 }: { rows?: number }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SOON);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading">
      {late
        ? Array.from({ length: rows }, (_, i) => (
            <View key={i} className="h-15 flex-row items-center gap-3 px-4">
              <View className="size-9 rounded-[10px] bg-foreground/7" />
              <View className="min-w-0 flex-1 gap-2.5">
                <View
                  className={cn(
                    "h-3 rounded-full bg-foreground/9",
                    lengths[i % 4],
                  )}
                />
                <View
                  className={cn(
                    "h-2.5 rounded-full bg-foreground/5",
                    lengths[(i + 2) % 4],
                  )}
                />
              </View>
            </View>
          ))
        : null}
    </View>
  );
}
