import { mirror } from "@/src/direction";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { errorMessage } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { Eyebrow } from "@/components/meter";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";

/** A page of the settings: its title over what it holds. */
export function Page({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <Screen back title={title} subtitle={subtitle}>
      <FieldScroll contentContainerClassName="gap-7 px-4 pt-3 pb-10">
        {children}
      </FieldScroll>
    </Screen>
  );
}

/** A group of settings in a card, titled or not, as on More and in Settings. */
export function Section({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      {title ? <Eyebrow>{title}</Eyebrow> : null}
      <View className="overflow-hidden rounded-2xl border border-border bg-card">
        {children}
      </View>
    </View>
  );
}

/** One line of a section: an icon, a label and what sits on its right. */
export function Row({
  icon: Icon,
  label,
  onPress,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  trailing?: ReactNode;
}) {
  const muted = String(useCSSVariable("--color-muted-foreground"));
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="min-h-12.5 flex-row items-center gap-3.5 px-4 py-2.5 active:bg-accent"
    >
      <Icon color={muted} size={20} strokeWidth={1.6} />
      <Text numberOfLines={1} className="min-w-0 flex-1 text-base">
        {label}
      </Text>
      {trailing}
    </Pressable>
  );
}

/** A line of a section that opens what it holds, closed at first. */
export function Disclosure({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="flex-row items-center gap-1.5 border-t border-border px-4 py-3 active:bg-accent"
      >
        <Chevron
          style={open ? undefined : mirror}
          color={muted}
          size={16}
          strokeWidth={1.5}
        />
        <Text className="text-sm text-muted-foreground">{label}</Text>
      </Pressable>
      {open ? children : null}
    </>
  );
}

/** A name changed in place: its button opens a field, saved or left as it was. */
export function Rename({
  name,
  label,
  save,
}: {
  name: string;
  /** What the field holds, said to a screen reader. */
  label: string;
  save: (name: string) => Promise<unknown>;
}) {
  const [typed, setTyped] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    const next = typed?.trim();
    if (busy || !next) return;
    setBusy(true);
    setError("");
    try {
      await save(next);
      setTyped(undefined);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  if (typed === undefined)
    return (
      <Button variant="outline" onPress={() => setTyped(name)}>
        <Text>Rename</Text>
      </Button>
    );
  return (
    <View className="gap-3">
      <Input
        accessibilityLabel={label}
        value={typed}
        onChangeText={setTyped}
        editable={!busy}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        <Button disabled={busy || !typed.trim()} onPress={() => void submit()}>
          <Text>{busy ? "Saving…" : "Save"}</Text>
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onPress={() => {
            setTyped(undefined);
            setError("");
          }}
        >
          <Text>Cancel</Text>
        </Button>
      </View>
    </View>
  );
}
