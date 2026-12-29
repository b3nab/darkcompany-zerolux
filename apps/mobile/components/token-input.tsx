import { useBack } from "@/src/back";
import * as Haptics from "expo-haptics";
import { XIcon } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { HostInstance, TextInputInstance } from "react-native";
import { useCSSVariable } from "uniwind";
import type { Suggestion, TokenInputProps } from "@zerolux/ui";
import { isAddress, parseAddress, splitAddresses } from "@zerolux/ui/host";
import { PersonMark } from "@/components/person-mark";
import { useReveal } from "@/components/view-scroll";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * A list pasted with only spaces between addresses, as a one-line field leaves a pasted
 * column: a comma after each address, so it splits as a written list does.
 */
const listed = (text: string) =>
  (text.match(/@/g)?.length ?? 0) > 1
    ? text.replace(/(@[^\s,;<>]+>?)\s+(?=\S)/g, "$1, ")
    : text;

/**
 * Values as chips in one field, the label before them: what is typed becomes a chip on
 * Return, a comma or leaving the field; Backspace in an empty field takes the last back; a
 * pasted list becomes chips; suggestions show under the field as it is typed. Plain, as a
 * message's fields: no box, a hairline under it, what goes with it at the end of its line.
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
  const [focused, setFocused] = useState(false);
  const [choices, setChoices] = useState<Suggestion[]>([]);
  const field = useRef<TextInputInstance>(null);
  const frame = useRef<HostInstance>(null);
  const reveal = useReveal(frame);
  const faint = String(useCSSVariable("--color-faint"));
  const asked = text.trim();
  useBack(focused && choices.length > 0, () => setChoices([]));

  useEffect(() => {
    if (!suggest || !asked) return setChoices([]);
    let live = true;
    void Promise.resolve(suggest(asked)).then(
      (found) =>
        live && setChoices(found.filter((one) => !values.includes(one.value))),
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
    if (fresh.length) {
      void Haptics.selectionAsync();
      onChange([...values, ...fresh]);
    }
    setText("");
    setChoices([]);
  };
  const remove = (value: string) => {
    void Haptics.selectionAsync();
    onChange(values.filter((one) => one !== value));
  };

  return (
    <View className="gap-1.5">
      <Pressable
        ref={frame}
        accessible={false}
        accessibilityState={{ disabled: disabled }}
        disabled={disabled}
        onPress={() => field.current?.focus()}
        style={
          plain ? { borderBottomWidth: StyleSheet.hairlineWidth } : undefined
        }
        className={cn(
          "min-h-11 flex-row flex-wrap content-center items-center gap-1.5",
          plain
            ? "border-border py-1"
            : cn(
                "rounded-xl border bg-background px-2 py-1.5",
                focused ? "border-ring" : "border-input",
              ),
          disabled && "opacity-50",
        )}
      >
        {label ? (
          <Text className={cn("text-[15.5px] text-faint", !plain && "pl-1")}>
            {label}
          </Text>
        ) : null}
        {values.map((value) => {
          const { name, address } = parseAddress(value);
          const wrong = addresses && !isAddress(value);
          return (
            <View
              key={value}
              className={cn(
                "min-h-7 max-w-full flex-row items-center gap-1.5 rounded-full pr-0.5",
                addresses && !wrong ? "pl-0.5" : "pl-2.5",
                wrong
                  ? "border border-destructive/40 bg-destructive/10"
                  : "bg-accent",
              )}
            >
              {addresses && !wrong ? (
                <PersonMark name={name ?? address} email={address} size="xs" />
              ) : null}
              <Text
                numberOfLines={1}
                className={cn(
                  "shrink text-[15px]",
                  wrong && "text-destructive",
                )}
              >
                {name ?? address}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${name ?? address}`}
                accessibilityState={{ disabled: disabled }}
                disabled={disabled}
                onPress={() => remove(value)}
                hitSlop={8}
                className="size-6 items-center justify-center rounded-full active:bg-muted"
              >
                <XIcon color={faint} size={13} strokeWidth={2} />
              </Pressable>
            </View>
          );
        })}
        <TextInput
          ref={field}
          value={text}
          accessibilityState={{
            disabled,
            expanded: focused && choices.length > 0,
          }}
          editable={!disabled}
          autoFocus={autoFocus}
          accessibilityLabel={
            label || placeholder || (addresses ? "Addresses" : "Values")
          }
          placeholder={values.length ? undefined : placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={addresses ? "email-address" : "default"}
          // The system offers its own addresses only where the view offers none.
          autoComplete={addresses && !suggest ? "email" : "off"}
          textContentType={addresses && !suggest ? "emailAddress" : "none"}
          returnKeyType="done"
          submitBehavior="submit"
          onFocus={() => {
            setFocused(true);
            reveal();
          }}
          onBlur={() => {
            setFocused(false);
            add(splitAddresses(text));
          }}
          onChangeText={(typed) => {
            // A comma, a semicolon or a line ends a value, as Return does.
            const written =
              typed.length - text.length > 1 ? listed(typed) : typed;
            if (!/[,;\n]/.test(written)) return setText(written);
            const parts = splitAddresses(written);
            const last = /[,;\n]\s*$/.test(written) ? "" : (parts.pop() ?? "");
            add(parts);
            setText(last);
          }}
          onSubmitEditing={() =>
            choices[0] && !asked.includes("@")
              ? add([choices[0].value])
              : add(splitAddresses(text))
          }
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key === "Backspace" && !text && values.length)
              remove(values.at(-1)!);
          }}
          className={cn(
            "min-h-7 min-w-24 flex-1 px-1 text-foreground placeholder:text-faint",
            plain ? "text-[16px]" : "text-[15.5px]",
          )}
        />
        {accessory ? (
          <View className="-my-1 -mr-2 ml-auto flex-row items-center">
            {accessory}
          </View>
        ) : null}
      </Pressable>
      {focused && choices.length ? (
        <View className="overflow-hidden rounded-xl border border-border bg-popover">
          {choices.slice(0, 6).map((choice, at) => {
            const { address } = parseAddress(choice.value);
            return (
              <Pressable
                key={choice.value}
                accessibilityRole="button"
                onPress={() => add([choice.value])}
                className={cn(
                  "flex-row items-center gap-3 px-3 py-2.5 active:bg-accent",
                  at > 0 && "border-t border-border",
                )}
              >
                {addresses ? (
                  <PersonMark name={choice.label} email={address} />
                ) : null}
                <View className="min-w-0 flex-1">
                  <Text numberOfLines={1} className="text-[15.5px]">
                    {choice.label}
                  </Text>
                  {choice.detail ? (
                    <Text
                      numberOfLines={1}
                      className="text-[14.5px] text-muted-foreground"
                    >
                      {choice.detail}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
