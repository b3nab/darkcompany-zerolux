import { Kernels } from "@/components/kernels";
import { Screen } from "@/components/screen";
import { ScrollView } from "react-native";

/** The workspaces as a page: the bar's button opens them in a sheet, this is what is under it. */
export default function Workspace() {
  return (
    <Screen title="Workspaces">
      <ScrollView contentContainerClassName="px-5 pb-10">
        <Kernels />
      </ScrollView>
    </Screen>
  );
}
