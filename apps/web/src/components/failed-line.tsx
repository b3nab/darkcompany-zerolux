import { useEffect, useState } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * What went wrong, on a line at the top of the window until it is over or closed. The same
 * said again shows again. One that is still so (`lasting`) goes only when it is over.
 */
export function FailedLine({
  said,
  lasting = false,
}: {
  said: string;
  lasting?: boolean;
}) {
  const [closed, setClosed] = useState("");
  useEffect(() => {
    if (!said) setClosed("");
  }, [said]);
  if (!said || said === closed) return null;
  return (
    <div
      role="alert"
      className="relative flex min-h-8 shrink-0 items-center justify-center px-12 pt-1.5 text-[13px] text-destructive"
    >
      {said}
      {!lasting && (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Close"
          className="absolute end-3 top-1.5"
          onClick={() => setClosed(said)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
