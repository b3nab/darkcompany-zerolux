import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** The quiet name above a section. */
export function Eyebrow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Text className={cn("text-[13.5px] text-faint", className)}>
      {children}
    </Text>
  );
}
