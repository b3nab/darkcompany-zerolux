import { useState } from "react";
import { TextInput, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

/** A secret typed once: shown as dots unless `plain`, sent with its button, then emptied. */
export function SecretField({
  placeholder,
  busy,
  save,
  label = "Save",
  plain,
  autoFocus,
}: {
  placeholder?: string;
  busy: boolean;
  save: (value: string) => Promise<boolean>;
  label?: string;
  /** What is typed shows: a code or an answer, not a key. */
  plain?: boolean;
  autoFocus?: boolean;
}) {
  const faint = String(useCSSVariable("--color-faint"));
  const [value, setValue] = useState("");
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      <TextInput
        accessibilityLabel={placeholder || (plain ? "Code" : "Secret")}
        value={value}
        onChangeText={setValue}
        secureTextEntry={!plain}
        // An API key, a token or a code, not a password iOS should offer to save.
        autoComplete="off"
        textContentType="oneTimeCode"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        placeholder={placeholder}
        placeholderTextColor={faint}
        className="min-w-24 flex-1 rounded-xl border border-input bg-background px-3 py-2.5 font-mono text-[13.5px] text-foreground"
      />
      <Button
        size="sm"
        disabled={busy || !value.trim()}
        onPress={() =>
          void save(value.trim()).then((saved) => saved && setValue(""))
        }
      >
        <Text>{label}</Text>
      </Button>
    </View>
  );
}
