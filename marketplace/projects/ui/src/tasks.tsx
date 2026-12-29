import { useState } from "react";
import {
  Button,
  Empty,
  List,
  Spinner,
  Stack,
  Text,
  useActionResult,
  useActors,
  useEvent,
  useSpace,
} from "@zerolux/ui";
import { byUrgency, labelsOf } from "./parts/model";
import type { Project, Status, Task } from "./parts/model";
import { NewTask } from "./parts/new-task";
import type { Start } from "./parts/new-task";
import { TaskSheet } from "./parts/task-sheet";
import { StatusHeading, TaskRow } from "./parts/task-views";

/** What the agent is on first, then what waits, then what is finished. */
const ORDER: Status[] = [
  "in_progress",
  "in_review",
  "todo",
  "backlog",
  "done",
  "cancelled",
];

/** Done or dropped: folded until asked for, the latest first. */
const finished = (status: Status) =>
  status === "done" || status === "cancelled";

/**
 * Beside a session, the tasks of its agent by state: what is still to do, then all it has
 * done or dropped, and a new task given to it.
 */
export default function SessionTasks() {
  const { context } = useSpace();
  const agent = context.actor_id;
  const name = useActors().find((actor) => actor.id === agent)?.name;
  // A session without an agent asks for nobody's tasks.
  const tasks = useActionResult<{
    tasks: Task[];
    errors: { source: string; error: string }[];
  }>("tasks", {
    assignee: agent ?? "",
  });
  const projects = useActionResult<{ projects: Project[] }>("projects");
  // Read again when Projects says so, and at once after a change made here.
  const reload = () => {
    void tasks.reload();
    void projects.reload();
  };
  useEvent("changed", reload);
  const [shown, setShown] = useState<string>();
  const [start, setStart] = useState<Start>();
  const [unfolded, setUnfolded] = useState(false);
  if (!agent) return <Empty>No agent</Empty>;
  const all = tasks.data?.tasks ?? [];
  const live = projects.data?.projects.filter((p) => !p.archived) ?? [];
  const groups = ORDER.map((value) => ({
    value,
    tasks: all
      .filter((task) => task.status === value)
      .sort(
        finished(value)
          ? (a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)
          : byUrgency,
      ),
  })).filter((group) => group.tasks.length);
  // A tracker out of reach: what it holds is missing from the list.
  const error = tasks.error || projects.error || tasks.data?.errors[0]?.error;
  return (
    <Stack gap={16}>
      <Button
        title={name ? `New task for ${name}` : "New task"}
        variant="secondary"
        disabled={!live.length}
        onPress={() => setStart({ assignee: agent })}
      />
      {error ? <Text tone="danger">{error}</Text> : null}
      {!tasks.data ? (
        error ? null : (
          <Spinner />
        )
      ) : groups.length ? (
        groups.map((group) => (
          <Stack key={group.value} gap={8}>
            <StatusHeading status={group.value} count={group.tasks.length}>
              {finished(group.value) ? (
                <Button
                  title={unfolded ? "Hide" : "Show"}
                  variant="ghost"
                  onPress={() => setUnfolded(!unfolded)}
                />
              ) : null}
            </StatusHeading>
            {finished(group.value) && !unfolded ? null : (
              <List plain>
                {group.tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    onPress={() => setShown(task.id)}
                  />
                ))}
              </List>
            )}
          </Stack>
        ))
      ) : (
        <Empty>No tasks</Empty>
      )}
      <TaskSheet
        task={all.find((task) => task.id === shown)}
        known={labelsOf(all)}
        onChanged={reload}
        onClose={() => setShown(undefined)}
      />
      <NewTask
        start={start}
        projects={live}
        onCreated={reload}
        onClose={() => setStart(undefined)}
      />
    </Stack>
  );
}
