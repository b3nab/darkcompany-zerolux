import type { ReactNode } from "react";
import type { MenuEntry } from "@zerolux/ui";
import { Avatar, Badge, Card, Icon, ListItem, Stack, Text } from "@zerolux/ui";
import { dueLabel, dueTone, priorityOf, statusOf } from "./model";
import type { Status, Task } from "./model";

/** What a task carries besides its title, in a line: its key, its due day, its labels. */
const details = (task: Task) =>
  [task.key, task.due ? dueLabel(task.due) : "", ...task.labels]
    .filter(Boolean)
    .join(" · ");

/** A state's name with its icon and how many tasks are in it, then what it offers. */
export function StatusHeading({
  status,
  count,
  children,
}: {
  status: Status;
  count: number;
  children?: ReactNode;
}) {
  const { label, icon } = statusOf(status);
  return (
    <Stack direction="row" justify="between" align="center" gap={8}>
      <Stack direction="row" align="center" gap={6}>
        <Icon name={icon} size={16} />
        <Text size="sm">{`${label} · ${count}`}</Text>
      </Stack>
      {children}
    </Stack>
  );
}

/** What a task offers where it shows: its menu, whether it is open, and where it can be dropped. */
export interface TaskPlace {
  menu?: MenuEntry[];
  selected?: boolean;
  drag?: string;
  onDrop?: (ids: string[]) => void;
}

/** A task on the board, with its menu beside the title and its details underneath. */
export function TaskCard({
  task,
  onPress,
  ...place
}: {
  task: Task;
  onPress: () => void;
} & TaskPlace) {
  const priority = priorityOf(task.priority);
  return (
    <Card title={task.title} onPress={onPress} {...place}>
      <Stack gap={6}>
        <Stack direction="row" align="center" gap={6}>
          {task.priority === "none" ? null : (
            <Icon
              name={priority.icon}
              size={14}
              tone={task.priority === "urgent" ? "danger" : "muted"}
            />
          )}
          <Text size="sm" mono tone="muted">
            {task.key}
          </Text>
        </Stack>
        {task.labels.length ? (
          <Text size="sm" tone="muted">
            {task.labels.join(" · ")}
          </Text>
        ) : null}
        {task.due || task.assignee ? (
          <Stack direction="row" justify="between" align="center" gap={6}>
            {task.due ? (
              <Badge tone={dueTone(task)}>{dueLabel(task.due)}</Badge>
            ) : null}
            {task.assignee ? (
              <Avatar actorId={task.assignee} size="sm" />
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Card>
  );
}

/** A task in a list: its priority before the title, its details below, its assignee after. */
export function TaskRow({
  task,
  onPress,
  ...place
}: {
  task: Task;
  onPress: () => void;
} & TaskPlace) {
  const priority = priorityOf(task.priority);
  return (
    <ListItem
      title={task.title}
      subtitle={details(task)}
      leading={
        <Icon
          name={priority.icon}
          size={16}
          tone={task.priority === "urgent" ? "danger" : "muted"}
        />
      }
      accessory={
        task.assignee ? <Avatar actorId={task.assignee} size="sm" /> : undefined
      }
      onPress={onPress}
      {...place}
    />
  );
}
