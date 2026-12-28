import { View } from "react-native";

export const registerGlobals = () => {};
export const VideoView = ({ style }: { style?: object }) => (
  <View style={[{ backgroundColor: "#0008" }, style]} />
);
export const AudioSession = {
  startAudioSession: async () => {},
  stopAudioSession: async () => {},
  configureAudio: async () => {},
};
export const mediaDevices = {};
export const permissions = {
  query: async () => true,
  request: async () => true,
};
