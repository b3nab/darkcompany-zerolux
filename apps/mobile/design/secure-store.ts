export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 0;
export const getItemAsync = async (key: string) =>
  localStorage.getItem(`secure:${key}`);
export const getItem = (key: string) => localStorage.getItem(`secure:${key}`);
export const setItemAsync = async (key: string, value: string) =>
  localStorage.setItem(`secure:${key}`, value);
export const setItem = (key: string, value: string) =>
  localStorage.setItem(`secure:${key}`, value);
export const deleteItemAsync = async (key: string) =>
  localStorage.removeItem(`secure:${key}`);
