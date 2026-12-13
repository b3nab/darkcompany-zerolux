/** One of the choices a long press on a message offers. */
export interface Choice {
  label: string;
  run: () => void;
}

/** A text read aloud: whether it reads now, and reading it or stopping it. */
export interface Listening {
  reading: boolean;
  toggle: () => void;
}

/**
 * What a long press on a message of a session offers, in order: with the agent's words, a
 * fork from after them and hearing them; with one's own, editing and resending them and
 * putting the files back to before them; then what extensions do with a message. Either is
 * copied. A choice not given is not offered.
 */
export const messageChoices = ({
  fork,
  listen,
  edit,
  rewind,
  extensions = [],
  copy,
}: {
  fork?: () => void;
  listen?: Listening;
  edit?: () => void;
  rewind?: () => void;
  extensions?: Choice[];
  copy: () => void;
}): Choice[] =>
  [
    fork && { label: "Fork from here", run: fork },
    listen && {
      label: listen.reading ? "Stop reading aloud" : "Listen",
      run: listen.toggle,
    },
    edit && { label: "Edit and resend", run: edit },
    rewind && { label: "Put files back to before this", run: rewind },
    ...extensions,
    { label: "Copy", run: copy },
  ].filter((choice): choice is Choice => !!choice);
