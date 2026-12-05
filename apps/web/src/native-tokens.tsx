import { useEffect, useId, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import type { Suggestion, TokenInputProps } from "@zerolux/ui";
import { isAddress, parseAddress, splitAddresses } from "@zerolux/ui/host";
import { cn } from "cn";
import { PersonMark } from "./native-marks";

/**
 * Values as chips in one field, the label before them: what is typed becomes a chip on Enter,
 * a comma or leaving the field; Backspace in an empty field takes the last back; a pasted list
 * becomes chips; suggestions as it is typed, chosen with the arrows and Enter or Tab.
 */
export function TokenInput({
  values,
  onChange,
  label,
  placeholder,
  suggest,
  addresses,
  disabled,
  autoFocus,
  plain,
  accessory,
}: TokenInputProps) {
  const [text, setText] = useState("");
  const [choices, setChoices] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  // What ends its line is pressed, not tabbed through: Tab goes on to the next field.
  const end = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    for (const button of end.current?.querySelectorAll("button, a") ?? [])
      button.setAttribute("tabindex", "-1");
  });
  const list = useId();
  const asked = text.trim();

  useEffect(() => {
    if (!suggest || !asked) return setChoices([]);
    let live = true;
    void Promise.resolve(suggest(asked)).then(
      (found) => {
        if (!live) return;
        setChoices(found.filter((one) => !values.includes(one.value)));
        setActive(0);
      },
      () => live && setChoices([]),
    );
    return () => {
      live = false;
    };
    // `values` changes with what is added, which clears the text: no new question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, suggest]);

  const add = (typed: string[]) => {
    const fresh = typed.filter(
      (value, at) => !values.includes(value) && typed.indexOf(value) === at,
    );
    if (fresh.length) onChange([...values, ...fresh]);
    setText("");
    setChoices([]);
  };
  const commit = () => add(splitAddresses(text));
  const remove = (value: string) =>
    onChange(values.filter((one) => one !== value));

  return (
    <div className="relative min-w-0">
      <div
        onMouseDown={(event) => {
          // A press on the box, not on a chip's button, lands in the field.
          if (event.target === event.currentTarget) {
            event.preventDefault();
            field.current?.focus();
          }
        }}
        className={cn(
          "flex w-full min-w-0 flex-wrap items-center gap-1 bg-transparent text-sm transition-colors",
          plain
            ? "min-h-10 border-b border-border/70 py-1.5 focus-within:border-ring/70"
            : "min-h-9 rounded-md border border-input px-2 py-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20",
          disabled && "pointer-events-none opacity-50",
        )}
      >
        {label && (
          <span
            className={cn(
              "shrink-0 text-[13px]",
              plain
                ? "mr-2 w-14 text-muted-foreground"
                : "mr-0.5 pl-0.5 text-faint",
            )}
          >
            {label}
          </span>
        )}
        {values.map((value) => {
          const { name, address } = parseAddress(value);
          const wrong = addresses && !isAddress(value);
          return (
            <span
              key={value}
              title={value}
              className={cn(
                "inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-accent py-0.5 pr-0.5 text-[12.5px]",
                addresses && !wrong ? "pl-0.5" : "pl-2.5",
                wrong &&
                  "bg-destructive/10 text-destructive ring-1 ring-destructive/40 ring-inset",
              )}
            >
              {addresses && !wrong && (
                <PersonMark
                  name={name ?? address}
                  email={address}
                  className="size-5 text-[9px] ring-0"
                />
              )}
              <span className="truncate">{name ?? address}</span>
              <button
                type="button"
                aria-label={`Remove ${name ?? address}`}
                disabled={disabled}
                onClick={() => remove(value)}
                className="grid size-5 shrink-0 place-items-center rounded-full text-faint hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          );
        })}
        <input
          ref={field}
          value={text}
          disabled={disabled}
          autoFocus={autoFocus}
          aria-label={label ?? placeholder}
          placeholder={values.length ? undefined : placeholder}
          role="combobox"
          aria-expanded={choices.length > 0}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={
            choices.length ? `${list}-${active}` : undefined
          }
          onChange={(event) => {
            const typed = event.target.value;
            // A comma or a semicolon ends a value, as Enter does.
            if (/[,;]/.test(typed)) {
              const parts = splitAddresses(typed);
              const last = /[,;]\s*$/.test(typed) ? "" : (parts.pop() ?? "");
              add(parts);
              setText(last);
            } else setText(typed);
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (!/[,;\n]/.test(pasted)) return;
            event.preventDefault();
            add(splitAddresses(text + pasted));
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const chosen = choices[active];
            if (event.key === "ArrowDown" && choices.length) {
              event.preventDefault();
              setActive((at) => (at + 1) % choices.length);
            } else if (event.key === "ArrowUp" && choices.length) {
              event.preventDefault();
              setActive((at) => (at - 1 + choices.length) % choices.length);
            } else if (
              (event.key === "Enter" || event.key === "Tab") &&
              chosen
            ) {
              event.preventDefault();
              add([chosen.value]);
            } else if (event.key === "Enter" && asked) {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape" && choices.length) {
              event.preventDefault();
              setChoices([]);
            } else if (event.key === "Backspace" && !text && values.length)
              remove(values.at(-1)!);
          }}
          className={cn(
            "h-6 min-w-24 flex-1 bg-transparent px-1 outline-none placeholder:text-faint",
            plain ? "text-sm" : "text-[13px]",
          )}
        />
        {accessory && (
          <span
            ref={end}
            className="ml-auto flex shrink-0 items-center gap-0.5"
          >
            {accessory}
          </span>
        )}
      </div>
      {choices.length > 0 && (
        <ul
          id={list}
          role="listbox"
          aria-label={label ?? "Suggestions"}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-md bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {choices.map((choice, at) => {
            const { address } = parseAddress(choice.value);
            return (
              <li
                key={choice.value}
                id={`${list}-${at}`}
                role="option"
                aria-selected={at === active}
                // Chosen before the field loses its focus, which would add what was typed.
                onMouseDown={(event) => {
                  event.preventDefault();
                  add([choice.value]);
                }}
                onMouseEnter={() => setActive(at)}
                className={cn(
                  "flex cursor-default items-center gap-2.5 rounded-sm px-2 py-1.5",
                  at === active && "bg-accent",
                )}
              >
                {addresses && (
                  <PersonMark
                    name={choice.label}
                    email={address}
                    className="size-6 text-[10px]"
                  />
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-[13px]">{choice.label}</span>
                  {choice.detail && (
                    <span className="truncate text-xs text-muted-foreground">
                      {choice.detail}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
