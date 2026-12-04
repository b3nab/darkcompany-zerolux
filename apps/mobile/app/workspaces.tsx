import { useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { Kernels } from "@/components/kernels";
import { Text } from "@/components/ui/text";

/** The workspaces on this phone, one a tap away from the other. */
export default function Workspaces() {
  const router = useRouter();
  // The sheet sizes its first child to itself only when it is the scroll view.
  return (
    <ScrollView contentContainerClassName="gap-2 px-5 pt-6 pb-10">
      <Text className="text-[21px] font-semibold">Workspaces</Text>
      <Kernels opened={() => router.back()} />
    </ScrollView>
  );
}
