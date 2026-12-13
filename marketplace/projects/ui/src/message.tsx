import { useState } from "react";
import {
  Empty,
  Sheet,
  Spinner,
  Text,
  useActionResult,
  useToast,
} from "@zerolux/ui";
import { titleOf } from "./parts/model";
import type { Origin, Project } from "./parts/model";
import { NewTask } from "./parts/new-task";

/**
 * From a message's menu, in a chat or a session: a new task titled by the message, which keeps
 * the message it came from for those who may read it.
 */
export default function TaskFromMessage() {
  // The place fills in which message: a chat's, or a session's.
  const message = useActionResult<{ message: Origin }>("message");
  const projects = useActionResult<{ projects: Project[] }>("projects");
  const toast = useToast();
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);
  const live = projects.data?.projects.filter((p) => !p.archived) ?? [];
  const said = message.data?.message;
  const error = message.error || projects.error;
  if (said && live.length)
    return (
      <NewTask
        start={
          open
            ? {
                title: titleOf(said.text),
                origin: said.conversation_id
                  ? {
                      conversation_id: said.conversation_id,
                      message_id: said.message_id,
                    }
                  : { session_id: said.session_id, at: said.at },
              }
            : undefined
        }
        projects={live}
        onCreated={(task) =>
          toast({ title: `${task.key} created`, tone: "success" })
        }
        onClose={close}
      />
    );
  return (
    <Sheet open={open} onClose={close} title="New task">
      {error ? (
        <Text tone="danger">{error}</Text>
      ) : projects.data && said ? (
        <Empty>No projects</Empty>
      ) : (
        <Spinner />
      )}
    </Sheet>
  );
}
