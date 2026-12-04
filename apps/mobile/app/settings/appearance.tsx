import {
  CheckIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  SunIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import { themes } from "@zerolux/theme/themes";
import { Page, Row, Section } from "@/components/settings";
import { chooseLight, chooseTheme, useTheme } from "../../src/theme";
import type { Light } from "../../src/theme";

const lights: [Light, string, LucideIcon][] = [
  ["system", "System", MonitorIcon],
  ["light", "Daylight", SunIcon],
  ["dark", "Night", MoonIcon],
];

/** The theme and its light on this phone. */
export default function Appearance() {
  const { theme, light } = useTheme();
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const check = <CheckIcon color={muted} size={18} strokeWidth={2} />;
  return (
    <Page title="Appearance">
      <Section title="Theme">
        {themes.map((t) => (
          <Row
            key={t.id}
            icon={PaletteIcon}
            label={t.name}
            onPress={() => void chooseTheme(t.id)}
            trailing={theme === t.id ? check : null}
          />
        ))}
      </Section>
      <Section title="Light">
        {lights.map(([value, label, Icon]) => (
          <Row
            key={value}
            icon={Icon}
            label={label}
            onPress={() => void chooseLight(value)}
            trailing={light === value ? check : null}
          />
        ))}
      </Section>
    </Page>
  );
}
