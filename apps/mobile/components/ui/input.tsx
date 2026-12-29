import { cn } from "@/lib/utils";
import { Platform, TextInput } from "react-native";

// Uniwind styles the placeholder through the `placeholder:` variant, not a separate prop.
function Input({
  className,
  ...props
}: React.ComponentProps<typeof TextInput> & React.RefAttributes<TextInput>) {
  return (
    <TextInput
      className={cn(
        "min-h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3.5 font-sans text-[16px] text-foreground",
        props.editable === false &&
          cn(
            "opacity-50",
            Platform.select({
              web: "disabled:pointer-events-none disabled:cursor-not-allowed",
            }),
          ),
        Platform.select({
          web: cn(
            "placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground outline-none transition-[color,box-shadow] md:text-sm",
            "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
            "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
          ),
          native: "placeholder:text-faint",
        }),
        className,
      )}
      accessibilityLabel={props.placeholder}
      {...props}
      accessibilityState={{
        ...props.accessibilityState,
        disabled:
          props.editable === false ||
          props.readOnly ||
          props.accessibilityState?.disabled,
      }}
    />
  );
}

export { Input };
