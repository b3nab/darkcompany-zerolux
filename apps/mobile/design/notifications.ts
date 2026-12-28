const none = async () => {};
export const setNotificationHandler = () => {};
export const dismissNotificationAsync = none;
export const clearLastNotificationResponse = () => {};
export const getLastNotificationResponse = () => null;
export const scheduleNotificationAsync = async () => "";
export const addNotificationResponseReceivedListener = () => ({ remove() {} });
export const getPermissionsAsync = async () => ({
  granted: true,
  canAskAgain: true,
  status: "granted",
});
export const requestPermissionsAsync = getPermissionsAsync;
export const setNotificationChannelAsync = none;
export const AndroidImportance = { DEFAULT: 3, HIGH: 4 };
export const PermissionStatus = {
  GRANTED: "granted",
  DENIED: "denied",
  UNDETERMINED: "undetermined",
};
