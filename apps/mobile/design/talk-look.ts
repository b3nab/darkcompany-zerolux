import { useReadMark as useMark } from "../../web/src/read-mark";
import { useTalkLook } from "../../web/src/talk-look";
export type { TalkLook } from "../../web/src/talk-look";
export { useTalkLook };
export const useReadMark = (session: string, lights: boolean) =>
  useMark(session, () => document.body, lights, useTalkLook() === "presence");
if (!document.getElementById("talk-marks"))
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style id="talk-marks">::highlight(read){background-color:color-mix(in oklab,var(--color-agent) 20%,transparent)}::highlight(unread){color:color-mix(in oklab,var(--color-foreground) 34%,var(--color-background))}</style>`,
  );
