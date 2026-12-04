import { View } from "react-native";
import { creationDateLabel, workspaceAge } from "@zerolux/chat";
import { Page, Rename, Section } from "@/components/settings";
import { Text } from "@/components/ui/text";
import { useSession } from "../../src/kernel";
import { useMe } from "../../src/me";

/** The workspace's name, for everyone in it: its owner's to change. */
export default function General() {
  const { workspace, renameWorkspace } = useSession();
  const { owner } = useMe();
  if (!owner || !workspace) return <Page title="General">{null}</Page>;
  const { name } = workspace.workspace;
  return (
    <Page title="General">
      <Section>
        <View className="gap-2 px-4 py-3">
          <Text className="text-base font-medium">{name}</Text>
          <Text className="font-mono text-xs text-faint">
            {workspaceAge(workspace.workspace)}
          </Text>
          <Text className="text-xs text-muted-foreground">
            {creationDateLabel(workspace.workspace)}
          </Text>
        </View>
      </Section>
      <Rename
        name={name}
        label="Workspace name"
        maxLength={200}
        save={renameWorkspace}
      />
    </Page>
  );
}
