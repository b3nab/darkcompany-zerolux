import { useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import {
  agentModelOption,
  agentModelValue,
  settingChoices,
  type AgentModelOption,
} from "@zerolux/chat";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

interface Choices {
  value: string;
  models: AgentModelOption[];
  custom?: boolean;
  disabled?: boolean;
  none?: string;
  onChange(value: string): void;
}

/** Search or enter an ID. Only a selected option changes the model. */
export function ModelChoices({
  value,
  models,
  custom,
  disabled,
  none,
  onChange,
}: Choices) {
  const [search, setSearch] = useState("");
  const options = Object.fromEntries(
    models.map((model) => [model.value, model.label]),
  );
  const selected = agentModelValue(models, value);
  const choices = settingChoices(options, search, custom);
  const choose = (next: string) => {
    if (disabled) return;
    onChange(next);
    setSearch("");
  };
  return (
    <Command label="Model" shouldFilter={false} className="h-auto">
      <CommandInput
        disabled={disabled}
        value={search}
        onValueChange={setSearch}
        placeholder={custom ? "Search or enter a model ID" : "Search models"}
        aria-label="Model"
      />
      <CommandList>
        {none && !search && (
          <CommandItem
            value=""
            disabled={disabled}
            data-checked={!selected}
            onSelect={() => choose("")}
          >
            {none}
          </CommandItem>
        )}
        {choices.map((choice) => (
          <CommandItem
            key={choice.value}
            value={choice.value}
            disabled={disabled}
            data-checked={selected === choice.value}
            onSelect={() => choose(choice.value)}
          >
            <span className="truncate">{choice.label}</span>
          </CommandItem>
        ))}
        {search && !choices.length && (
          <p className="px-2 py-1.5 text-[13px] text-faint">
            No model by that name.
          </p>
        )}
      </CommandList>
    </Command>
  );
}

export function ModelSelect({
  id,
  onOpen,
  ...choices
}: Choices & { id?: string; onOpen(): void }) {
  const [open, setOpen] = useState(false);
  const { models, value, disabled, none, onChange } = choices;
  const selected = agentModelOption(models, value);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onOpen();
      }}
    >
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            className="w-full min-w-0 justify-between font-normal"
            aria-label="Model"
          />
        }
      >
        <span className="truncate">
          {selected?.label ?? (value || none || "Model")}
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <ModelChoices
          {...choices}
          onChange={(value) => {
            onChange(value);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Retry only the read, never a change whose result might be unknown. */
export function CatalogStatus({
  catalog,
  retry,
  disabled,
}: {
  catalog: {
    data?: { models: AgentModelOption[] };
    loading: boolean;
    error: string;
  };
  retry(): void;
  disabled?: boolean;
}) {
  if (!catalog.error && (catalog.loading || catalog.data?.models.length !== 0))
    return null;
  return (
    <div className="flex items-center gap-2 p-2 text-xs text-muted-foreground">
      {catalog.error ? (
        <p role="alert" className="min-w-0 break-words text-attention">
          {catalog.error}
        </p>
      ) : (
        <p>Connect this harness to load its models.</p>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || catalog.loading}
        onClick={retry}
      >
        Refresh
      </Button>
    </div>
  );
}
