import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { CopyIcon, RotateCcwIcon } from "lucide-react";
import { errorMessage } from "@zerolux/chat";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

/** Something that broke while it was drawn, as it is kept for whoever looks into it. */
interface Fault {
  at: string;
  where: string;
  said: string;
  /** The code it broke in. */
  stack: string;
  /** The components it was drawn by, the innermost first. */
  drawn: string;
}

const FAULTS = "zerolux-faults";
const KEPT = 20;

/** Keeps the latest ones in this browser only. */
function keepFault(fault: Fault) {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(FAULTS) ?? "[]");
    const list = Array.isArray(kept) ? (kept as Fault[]) : [];
    localStorage.setItem(
      FAULTS,
      JSON.stringify([fault, ...list].slice(0, KEPT)),
    );
  } catch {
    // Storage that refuses it: the console has it.
  }
}

/**
 * What breaks inside says so in its place and opens again from there; all around it goes on,
 * a call included. Without one, React takes away the whole window.
 */
export class Guard extends Component<
  {
    /** What is in it, as its address: once that changes it is drawn anew. */
    of?: string;
    /** The whole window is in it: it is loaded again. */
    whole?: boolean;
    /** A part of a page, in a line. */
    small?: boolean;
    children: ReactNode;
  },
  { fault?: Fault; of?: string }
> {
  state: { fault?: Fault; of?: string } = {};
  static getDerivedStateFromProps(
    { of }: { of?: string },
    state: { fault?: Fault; of?: string },
  ) {
    return of === state.of ? null : { of, fault: undefined };
  }
  static getDerivedStateFromError(error: unknown) {
    return {
      fault: {
        at: new Date().toISOString(),
        where: window.location.pathname,
        said: errorMessage(error),
        stack: error instanceof Error ? (error.stack ?? "") : "",
        drawn: "",
      },
    };
  }
  componentDidCatch(_: unknown, info: ErrorInfo) {
    const { fault } = this.state;
    if (!fault) return;
    fault.drawn = info.componentStack ?? "";
    keepFault(fault);
  }
  again = () =>
    this.props.whole
      ? window.location.reload()
      : this.setState({ fault: undefined });
  render() {
    const { fault } = this.state;
    const { whole, small, children } = this.props;
    if (!fault) return children;
    return (
      <div
        role="alert"
        data-fault
        className={cn(
          "flex min-w-0",
          small
            ? "flex-wrap items-center gap-2 p-3"
            : "min-h-0 flex-1 flex-col items-start justify-center gap-4 p-8",
          whole && "h-dvh",
          !small && "mx-auto w-full max-w-120",
        )}
      >
        <div className="min-w-0">
          <p className={small ? "text-sm" : "text-[17px] font-medium"}>
            {whole ? "ZeroLux stopped" : "This part stopped"}
          </p>
          <p className="mt-1 line-clamp-3 text-sm break-words text-muted-foreground">
            {fault.said}
          </p>
        </div>
        <span className="flex gap-2">
          <Button size="sm" onClick={this.again}>
            <RotateCcwIcon />
            Open again
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void navigator.clipboard
                .writeText(JSON.stringify(fault, null, 2))
                .catch(() => {})
            }
          >
            <CopyIcon />
            Copy details
          </Button>
        </span>
      </div>
    );
  }
}
