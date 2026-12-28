import { Stack } from "expo-router";
import { useCSSVariable } from "uniwind";

/** Extensions: what the workspace has, each marketplace, and what is made here. */
export default function ExtensionsLayout() {
  const background = useCSSVariable("--color-background");
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: String(background) },
      }}
    >
      <Stack.Screen name="new" options={{ presentation: "modal" }} />
    </Stack>
  );
}
