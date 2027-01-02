import { useReadMark as useMark } from "../../web/src/read-mark";
import {
  setTalkLook,
  useTalkFigure,
  useTalkLook,
} from "../../web/src/talk-look";
export type { TalkFigure, TalkLook } from "../../web/src/talk-look";
export { setTalkLook, useTalkFigure, useTalkLook };
export const useReadMark = (session: string) => {
  const look = useTalkLook();
  const page = look === "page" || look === "companion";
  useMark(session, () => document.body, page, !page);
};
if (!document.getElementById("talk-marks"))
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style id="talk-marks">::highlight(read){background-color:color-mix(in oklab,var(--color-agent) 20%,transparent)}::highlight(unread){color:color-mix(in oklab,var(--color-foreground) 45%,var(--color-background))}</style>`,
  );
